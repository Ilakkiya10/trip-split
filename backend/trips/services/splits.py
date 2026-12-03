"""
Split calculations: who owes what for a single expense.

Pure functions over integers (paise). Each returns ``{member_id: owed_paise}``
whose values always sum to exactly the expense amount — no paisa is ever lost
or invented by rounding.

Rounding strategy: the *largest remainder method*. Everyone first gets the
floor of their exact share; the few leftover paise go to the people with the
largest fractional remainders (ties -> earlier member in the input order).
This is fair, deterministic and mirrors `frontend/src/lib/splits.ts`.
"""

from __future__ import annotations

from collections.abc import Hashable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import TypeVar

K = TypeVar("K", bound=Hashable)


class SplitError(ValueError):
    """Raised when a split request is invalid (bad weights, sums don't match...)."""


def allocate_proportionally(total: int, weights: Sequence[int]) -> list[int]:
    """Split ``total`` paise in proportion to integer ``weights``.

    >>> allocate_proportionally(100, [1, 1, 1])
    [34, 33, 33]

    Time O(n log n) (sorting remainders), Space O(n).
    """
    if total < 0:
        raise SplitError("Total cannot be negative")
    if not weights:
        raise SplitError("At least one participant is required")
    if any(w < 0 for w in weights):
        raise SplitError("Weights cannot be negative")
    weight_sum = sum(weights)
    if weight_sum == 0:
        raise SplitError("Weights must not all be zero")

    # Integer division gives floor shares; remainders tell us who was "closest"
    # to getting the next paisa.
    shares = [total * w // weight_sum for w in weights]
    remainders = [total * w % weight_sum for w in weights]
    leftover = total - sum(shares)

    # Highest remainder first; stable sort keeps input order for ties.
    order = sorted(range(len(weights)), key=lambda i: -remainders[i])
    for i in order[:leftover]:
        shares[i] += 1
    return shares


def _ensure_unique(members: Sequence[K]) -> None:
    if len(set(members)) != len(members):
        raise SplitError("A member can only appear once in a split")


def split_equal(amount: int, members: Sequence[K]) -> dict[K, int]:
    """Everyone pays the same (±1 paisa)."""
    _ensure_unique(members)
    return dict(zip(members, allocate_proportionally(amount, [1] * len(members))))


def split_shares(amount: int, shares: Mapping[K, int]) -> dict[K, int]:
    """Split by integer shares, e.g. a couple = 2 shares, a single = 1."""
    if any(s <= 0 for s in shares.values()):
        raise SplitError("Each share must be a positive whole number")
    members = list(shares)
    return dict(zip(members, allocate_proportionally(amount, [shares[m] for m in members])))


def split_exact(amount: int, exact: Mapping[K, int]) -> dict[K, int]:
    """Caller specifies each person's amount; they must add up to the total."""
    if not exact:
        raise SplitError("At least one participant is required")
    if any(v < 0 for v in exact.values()):
        raise SplitError("Amounts cannot be negative")
    total = sum(exact.values())
    if total != amount:
        raise SplitError(f"Exact amounts add up to {total} paise but the expense is {amount} paise")
    return dict(exact)


@dataclass
class Item:
    """One receipt line, already assigned to the members who shared it."""

    total: int
    members: Sequence[Hashable]
    name: str = ""


@dataclass
class ItemisedResult:
    owed: dict = field(default_factory=dict)  # member -> total owed incl. charges
    subtotals: dict = field(default_factory=dict)  # member -> items only
    charges: dict = field(default_factory=dict)  # member -> share of tax + service
    amount: int = 0  # grand total


def split_itemised(items: Sequence[Item], tax: int = 0, service_charge: int = 0) -> ItemisedResult:
    """Split a receipt item by item, then share tax/service proportionally.

    1. Each item is split equally among the members assigned to it.
    2. Tax + service charge are distributed in proportion to each member's
       item subtotal (you pay more GST if you ordered more).

    The grand total is ``sum(items) + tax + service_charge``.

    Time O(i·k + n log n) for i items with up to k assignees, n members.
    """
    if tax < 0 or service_charge < 0:
        raise SplitError("Tax and service charge cannot be negative")
    if not items:
        raise SplitError("At least one item is required")

    subtotals: dict = {}
    for item in items:
        label = item.name or "item"
        if item.total < 0:
            raise SplitError(f"{label}: total cannot be negative")
        if not item.members:
            raise SplitError(f"{label}: assign it to at least one member")
        for member, share in split_equal(item.total, list(item.members)).items():
            subtotals[member] = subtotals.get(member, 0) + share

    members = list(subtotals)
    charges_total = tax + service_charge
    items_total = sum(subtotals.values())
    if charges_total and items_total == 0:
        raise SplitError("Cannot distribute charges when all items are free")
    if charges_total:
        charge_list = allocate_proportionally(charges_total, [subtotals[m] for m in members])
    else:
        charge_list = [0] * len(members)
    charges = dict(zip(members, charge_list))

    owed = {m: subtotals[m] + charges[m] for m in members}
    return ItemisedResult(owed=owed, subtotals=subtotals, charges=charges, amount=items_total + charges_total)
