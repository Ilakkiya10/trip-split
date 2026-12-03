"""Receipt parsing helpers, reconciliation and the Anthropic adapter (mocked)."""

from decimal import Decimal
from types import SimpleNamespace

import pytest

from trips.services.receipts import (
    AnthropicVisionParser,
    FakeReceiptParser,
    InvalidReceiptImage,
    ParsedItem,
    ParsedReceipt,
    ReceiptParseError,
    get_receipt_parser,
    parse_tool_payload,
    reconcile,
    to_paise,
    validate_image,
)


@pytest.mark.parametrize(
    ("value", "expected"),
    [(120, 12000), ("1,234.50", 123450), ("₹ 45", 4500), (0.1, 10), ("39.745", 3975), ("", 0)],
)
def test_to_paise(value, expected):
    assert to_paise(value) == expected


def test_to_paise_rejects_garbage():
    with pytest.raises(ReceiptParseError):
        to_paise("abc")


def receipt(items, tax=0, service=0, total=None):
    parsed_items = [ParsedItem(n, Decimal(q), u, t) for n, q, u, t in items]
    subtotal = sum(i.total_paise for i in parsed_items)
    return ParsedReceipt("Shop", None, "INR", parsed_items, tax, service, subtotal + tax + service if total is None else total)


def test_fake_receipt_reconciles():
    check = reconcile(FakeReceiptParser().parse(b"", "image/png"))
    assert check.ok
    assert check.items_subtotal_paise == 79500
    assert check.computed_total_paise == check.stated_total_paise == 91425


def test_mismatched_total_is_flagged():
    check = reconcile(receipt([("Tea", "1", 2000, 2000)], tax=100, total=5000))
    assert not check.ok
    assert check.difference_paise == 2900
    assert any("do not add up" in w for w in check.warnings)


def test_round_off_within_tolerance_is_ok():
    check = reconcile(receipt([("Tea", "1", 1975, 1975)], total=2000))
    assert check.ok and check.difference_paise == 25


def test_line_total_mismatch_is_flagged():
    check = reconcile(receipt([("Idli", "3", 3000, 8000)]))
    assert not check.ok
    assert any("Idli" in w for w in check.warnings)


def test_parse_tool_payload_converts_to_paise():
    parsed = parse_tool_payload(
        {
            "merchant": "Chai Point",
            "date": "2026-02-01",
            "items": [{"name": "Masala chai", "quantity": 2, "unit_price": 30.5, "total": 61}],
            "tax": 3.05,
            "service_charge": 0,
            "total": 64.05,
        }
    )
    assert parsed.items[0].unit_price_paise == 3050
    assert parsed.tax_paise == 305 and parsed.total_paise == 6405
    assert reconcile(parsed).ok


def test_anthropic_parser_uses_forced_tool_call():
    calls = {}

    class FakeMessages:
        def create(self, **kwargs):
            calls.update(kwargs)
            block = SimpleNamespace(
                type="tool_use",
                input={"merchant": "X", "items": [{"name": "A", "quantity": 1, "unit_price": 10, "total": 10}],
                       "tax": 0, "service_charge": 0, "total": 10},
            )
            return SimpleNamespace(content=[block])

    parser = AnthropicVisionParser(api_key="k", model="claude-test", client=SimpleNamespace(messages=FakeMessages()))
    parsed = parser.parse(b"img", "image/png")
    assert parsed.total_paise == 1000
    assert calls["model"] == "claude-test"
    assert calls["tool_choice"] == {"type": "tool", "name": "record_receipt"}
    assert calls["messages"][0]["content"][0]["source"]["media_type"] == "image/png"


def test_anthropic_parser_wraps_sdk_errors():
    class Boom:
        def create(self, **kwargs):
            raise RuntimeError("network down")

    parser = AnthropicVisionParser(api_key="k", model="m", client=SimpleNamespace(messages=Boom()))
    with pytest.raises(ReceiptParseError):
        parser.parse(b"img", "image/png")


def test_parser_selection(settings):
    settings.ANTHROPIC_API_KEY = ""
    assert get_receipt_parser().is_demo
    settings.ANTHROPIC_API_KEY = "sk-test"
    assert isinstance(get_receipt_parser(), AnthropicVisionParser)


def test_validate_image(png_bytes):
    assert validate_image(png_bytes) == "image/png"
    with pytest.raises(InvalidReceiptImage):
        validate_image(b"definitely not an image")
