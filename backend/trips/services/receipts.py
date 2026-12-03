"""
Receipt scanning.

A small provider interface (`ReceiptParser`) with two implementations:

* `AnthropicVisionParser` — sends the photo to Claude and forces a structured
  answer through *tool use*: the model must "call" a `record_receipt` tool
  whose JSON schema describes exactly the fields we want. No regex scraping of
  free text.
* `FakeReceiptParser` — returns a fixed sample receipt. Used automatically
  when `ANTHROPIC_API_KEY` is not set ("demo mode") and in tests.

All money leaves this module as integer paise.
"""

from __future__ import annotations

import base64
import io
import logging
from dataclasses import asdict, dataclass, field
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any, Protocol

from django.conf import settings

logger = logging.getLogger(__name__)

ALLOWED_FORMATS = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}

# Allow a small difference before flagging a mismatch: receipts often round the
# grand total to the nearest rupee ("round off" lines).
RECONCILE_TOLERANCE_PAISE = 100


class ReceiptParseError(Exception):
    """The image could not be turned into a structured receipt."""


class InvalidReceiptImage(ValueError):
    """The upload is not an image we accept."""


# --- Data shapes --------------------------------------------------------------


@dataclass
class ParsedItem:
    name: str
    quantity: Decimal
    unit_price_paise: int
    total_paise: int


@dataclass
class ParsedReceipt:
    merchant: str
    date: str | None  # ISO date (YYYY-MM-DD) if readable
    currency: str
    items: list[ParsedItem]
    tax_paise: int
    service_charge_paise: int
    total_paise: int

    def to_dict(self) -> dict[str, Any]:
        data = asdict(self)
        for item in data["items"]:
            item["quantity"] = str(item["quantity"])
        return data


@dataclass
class Reconciliation:
    """Do items + charges add up to the printed grand total?"""

    items_subtotal_paise: int
    charges_paise: int
    computed_total_paise: int
    stated_total_paise: int
    difference_paise: int
    ok: bool
    warnings: list[str] = field(default_factory=list)


def to_paise(value: Any) -> int:
    """Convert a rupee amount (number or string like "1,234.50") to paise."""
    try:
        amount = Decimal(str(value).replace(",", "").replace("₹", "").strip() or "0")
    except InvalidOperation as exc:
        raise ReceiptParseError(f"Not a valid amount: {value!r}") from exc
    return int((amount * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def reconcile(receipt: ParsedReceipt) -> Reconciliation:
    """Validate that line items and charges reconcile with the stated total."""
    warnings: list[str] = []
    for item in receipt.items:
        expected = to_paise(Decimal(item.unit_price_paise) / 100 * item.quantity)
        if item.unit_price_paise and abs(expected - item.total_paise) > 1:
            warnings.append(f'"{item.name}": quantity × unit price ≠ line total')

    subtotal = sum(i.total_paise for i in receipt.items)
    charges = receipt.tax_paise + receipt.service_charge_paise
    computed = subtotal + charges
    difference = receipt.total_paise - computed
    ok = abs(difference) <= RECONCILE_TOLERANCE_PAISE
    if not ok:
        warnings.append("Items plus tax and service charge do not add up to the receipt total. Please review.")
    return Reconciliation(
        items_subtotal_paise=subtotal,
        charges_paise=charges,
        computed_total_paise=computed,
        stated_total_paise=receipt.total_paise,
        difference_paise=difference,
        ok=ok and not warnings,
        warnings=warnings,
    )


def validate_image(data: bytes) -> str:
    """Check the bytes really are a JPEG/PNG/WebP image; return its media type.

    We trust the decoded file, never the client-supplied filename or content type.
    """
    from PIL import Image, UnidentifiedImageError

    if len(data) > settings.RECEIPT_MAX_BYTES:
        raise InvalidReceiptImage("Image is too large (max 8 MB)")
    try:
        with Image.open(io.BytesIO(data)) as img:
            fmt = img.format
            img.verify()
    except (UnidentifiedImageError, OSError, SyntaxError) as exc:
        raise InvalidReceiptImage("File is not a readable image") from exc
    if fmt not in ALLOWED_FORMATS:
        raise InvalidReceiptImage("Only JPG, PNG and WebP images are supported")
    return ALLOWED_FORMATS[fmt]


# --- Parser interface ---------------------------------------------------------


class ReceiptParser(Protocol):
    name: str
    is_demo: bool

    def parse(self, image: bytes, media_type: str) -> ParsedReceipt: ...


class FakeReceiptParser:
    """Deterministic sample receipt for demo mode and tests (no network)."""

    name = "fake"
    is_demo = True

    def parse(self, image: bytes, media_type: str) -> ParsedReceipt:
        items = [
            ParsedItem("Masala Dosa", Decimal("2"), 12000, 24000),
            ParsedItem("Filter Coffee", Decimal("3"), 4500, 13500),
            ParsedItem("Paneer Tikka", Decimal("1"), 26000, 26000),
            ParsedItem("Fresh Lime Soda", Decimal("2"), 8000, 16000),
        ]
        # Subtotal ₹795.00, GST 5% ₹39.75, service charge 10% ₹79.50 -> ₹914.25
        return ParsedReceipt(
            merchant="Marina Beach Café (demo)",
            date="2026-01-14",
            currency="INR",
            items=items,
            tax_paise=3975,
            service_charge_paise=7950,
            total_paise=91425,
        )


RECEIPT_TOOL = {
    "name": "record_receipt",
    "description": "Record the structured contents of a restaurant or shop receipt.",
    "input_schema": {
        "type": "object",
        "properties": {
            "merchant": {"type": "string", "description": "Shop or restaurant name"},
            "date": {"type": ["string", "null"], "description": "Receipt date as YYYY-MM-DD, or null if unreadable"},
            "currency": {"type": "string", "description": "ISO 4217 code, e.g. INR"},
            "items": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "name": {"type": "string"},
                        "quantity": {"type": "number"},
                        "unit_price": {"type": "number", "description": "Price for one unit, in currency units"},
                        "total": {"type": "number", "description": "Line total, in currency units"},
                    },
                    "required": ["name", "quantity", "unit_price", "total"],
                },
            },
            "tax": {"type": "number", "description": "Total of all taxes (GST, CGST+SGST, VAT). 0 if none"},
            "service_charge": {"type": "number", "description": "Service charge / tip line. 0 if none"},
            "total": {"type": "number", "description": "Grand total actually payable"},
        },
        "required": ["merchant", "items", "tax", "service_charge", "total"],
    },
}

PROMPT = (
    "Extract this receipt by calling the record_receipt tool. List every purchased line item "
    "exactly once. Do not include subtotal, tax, discount or total rows as items. Combine all "
    "tax lines (e.g. CGST + SGST) into `tax`. Use plain numbers in currency units (e.g. 120.50)."
)


class AnthropicVisionParser:
    """Claude vision + forced tool use for reliable structured output."""

    name = "anthropic"
    is_demo = False

    def __init__(self, api_key: str, model: str, client: Any | None = None):
        if client is None:
            import anthropic  # imported lazily so tests never need network access

            client = anthropic.Anthropic(api_key=api_key, timeout=60, max_retries=2)
        self.client = client
        self.model = model

    def parse(self, image: bytes, media_type: str) -> ParsedReceipt:
        try:
            response = self.client.messages.create(
                model=self.model,
                max_tokens=2048,
                tools=[RECEIPT_TOOL],
                tool_choice={"type": "tool", "name": "record_receipt"},
                messages=[
                    {
                        "role": "user",
                        "content": [
                            {
                                "type": "image",
                                "source": {
                                    "type": "base64",
                                    "media_type": media_type,
                                    "data": base64.b64encode(image).decode(),
                                },
                            },
                            {"type": "text", "text": PROMPT},
                        ],
                    }
                ],
            )
        except Exception as exc:  # network / auth / rate-limit errors from the SDK
            logger.exception("Claude receipt parsing failed")
            raise ReceiptParseError("The AI service could not read this receipt. Try again.") from exc

        tool_input = next(
            (block.input for block in response.content if getattr(block, "type", None) == "tool_use"), None
        )
        if not isinstance(tool_input, dict):
            raise ReceiptParseError("The AI did not return structured receipt data")
        return parse_tool_payload(tool_input)


def parse_tool_payload(payload: dict[str, Any]) -> ParsedReceipt:
    """Turn the model's tool input (currency units) into a ParsedReceipt (paise)."""
    try:
        items = []
        for raw in payload.get("items") or []:
            quantity = Decimal(str(raw.get("quantity") or 1))
            items.append(
                ParsedItem(
                    name=str(raw.get("name") or "Item").strip()[:200],
                    quantity=quantity,
                    unit_price_paise=to_paise(raw.get("unit_price") or 0),
                    total_paise=to_paise(raw.get("total") or 0),
                )
            )
        return ParsedReceipt(
            merchant=str(payload.get("merchant") or "Unknown merchant").strip()[:200],
            date=payload.get("date") or None,
            currency=str(payload.get("currency") or "INR").upper()[:3],
            items=items,
            tax_paise=to_paise(payload.get("tax") or 0),
            service_charge_paise=to_paise(payload.get("service_charge") or 0),
            total_paise=to_paise(payload.get("total") or 0),
        )
    except (InvalidOperation, TypeError, AttributeError) as exc:
        raise ReceiptParseError("The AI returned malformed receipt data") from exc


def get_receipt_parser() -> ReceiptParser:
    """Pick the real parser when an API key is configured, else demo mode."""
    if settings.ANTHROPIC_API_KEY:
        return AnthropicVisionParser(api_key=settings.ANTHROPIC_API_KEY, model=settings.ANTHROPIC_MODEL)
    return FakeReceiptParser()
