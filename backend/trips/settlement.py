"""
Settlement: turn net balances into the smallest practical list of payments.

This module is deliberately *pure* — no Django, no database. It works on plain
mappings of ``member -> net balance in paise`` so it is trivial to unit test and
easy to reason about in isolation.

Sign convention
---------------
* ``balance > 0``  -> the member is a **creditor** (the group owes them money).
* ``balance < 0``  -> the member is a **debtor** (they owe the group money).
* ``balance == 0`` -> already settled; never appears in a transfer.

All amounts are integers (paise). Integers make the arithmetic exact, so there
is no floating point drift and the invariant ``sum(balances) == 0`` holds
exactly.

Algorithm (greedy minimum cash flow)
------------------------------------
1. Put creditors in a max-heap keyed by amount owed to them, debtors in a
   max-heap keyed by amount they owe.
2. Pop the largest debtor ``d`` and the largest creditor ``c``.
3. ``d`` pays ``c`` the smaller of the two amounts. At least one of them is now
   fully settled; whoever has a remainder is pushed back onto their heap.
4. Repeat until the heaps are empty.

Because every iteration fully settles at least one person, a group with ``n``
non-zero balances needs **at most n - 1 transfers**.

Note: finding the *true* minimum number of transfers is NP-hard (it reduces to
partitioning the group into the largest number of zero-sum subsets). The greedy
approach is the standard practical choice: it is fast, deterministic and never
exceeds the n - 1 bound. See ``docs/settlement-algorithm.md`` for a walkthrough.
"""

from __future__ import annotations

import heapq
from collections.abc import Hashable, Iterable, Mapping
from dataclasses import dataclass
from typing import Generic, TypeVar

K = TypeVar("K", bound=Hashable)


@dataclass(frozen=True)
class Transfer(Generic[K]):
    """A single payment: ``debtor`` pays ``creditor`` ``amount`` paise."""

    debtor: K
    creditor: K
    amount: int


class UnbalancedLedgerError(ValueError):
    """Raised when balances do not sum to zero (money was created or lost)."""


def validate_balances(balances: Mapping[K, int]) -> None:
    """Check that balances are integers and that they sum to exactly zero.

    Time: O(n). Space: O(1).
    """
    for member, amount in balances.items():
        # bool is a subclass of int; reject it explicitly to catch bugs early.
        if not isinstance(amount, int) or isinstance(amount, bool):
            raise TypeError(f"Balance for {member!r} must be an int number of paise, got {amount!r}")
    total = sum(balances.values())
    if total != 0:
        raise UnbalancedLedgerError(f"Balances must sum to zero, got {total} paise")


def minimize_transfers(balances: Mapping[K, int]) -> list[Transfer[K]]:
    """Compute a short list of transfers that settles every balance.

    Args:
        balances: ``member -> net balance`` in paise. Must sum to zero.

    Returns:
        Transfers ordered as they were generated (largest amounts first).
        Applying them all brings every balance to exactly zero.

    Complexity:
        Time  O(n log n) — building the heaps is O(n); there are at most n - 1
              iterations, each doing a constant number of O(log n) heap ops.
        Space O(n) for the two heaps and the result list.

    Determinism:
        Ties are broken by the member's position in ``balances`` (insertion
        order), so the same input always yields the same output. This matters
        for stable UIs and reproducible tests.
    """
    validate_balances(balances)

    # heapq is a min-heap, so we store negated amounts to get a max-heap.
    # The middle element (insertion index) breaks ties deterministically and
    # means we never have to compare member keys themselves.
    creditors: list[tuple[int, int, K]] = []
    debtors: list[tuple[int, int, K]] = []
    for index, (member, amount) in enumerate(balances.items()):
        if amount > 0:
            creditors.append((-amount, index, member))
        elif amount < 0:
            debtors.append((amount, index, member))  # already negative == -abs(amount)
    heapq.heapify(creditors)
    heapq.heapify(debtors)

    transfers: list[Transfer[K]] = []
    while creditors and debtors:
        neg_credit, c_index, creditor = heapq.heappop(creditors)
        neg_debt, d_index, debtor = heapq.heappop(debtors)
        credit, debt = -neg_credit, -neg_debt

        amount = min(credit, debt)
        transfers.append(Transfer(debtor=debtor, creditor=creditor, amount=amount))

        # Push back whoever still has an outstanding balance.
        if credit > amount:
            heapq.heappush(creditors, (-(credit - amount), c_index, creditor))
        if debt > amount:
            heapq.heappush(debtors, (-(debt - amount), d_index, debtor))

    # Both heaps empty together because the balances summed to zero.
    assert not creditors and not debtors, "ledger invariant violated"
    return transfers


def net_pairwise_debts(obligations: Iterable[tuple[K, K, int]]) -> dict[tuple[K, K], int]:
    """Collapse raw "A owes B x" obligations into one net debt per pair.

    If A owes B ₹500 for dinner and B owes A ₹200 for a cab, the pair nets to a
    single "A owes B ₹300". Pairs that cancel out completely are dropped.

    Args:
        obligations: ``(debtor, creditor, amount_paise)`` tuples. Self-debts
            (debtor == creditor) and zero amounts are ignored.

    Returns:
        ``{(debtor, creditor): amount}`` with every amount > 0.

    Complexity: Time O(m) for m obligations; Space O(p) for p distinct pairs.
    """
    # Store each unordered pair once, under a canonical (first_seen, second) key.
    order: dict[K, int] = {}
    net: dict[tuple[K, K], int] = {}
    for debtor, creditor, amount in obligations:
        if debtor == creditor or amount == 0:
            continue
        order.setdefault(debtor, len(order))
        order.setdefault(creditor, len(order))
        if order[debtor] < order[creditor]:
            key, signed = (debtor, creditor), amount
        else:
            key, signed = (creditor, debtor), -amount
        net[key] = net.get(key, 0) + signed

    result: dict[tuple[K, K], int] = {}
    for (a, b), amount in net.items():
        if amount > 0:
            result[(a, b)] = amount
        elif amount < 0:
            result[(b, a)] = -amount
    return result


def naive_transfer_count(obligations: Iterable[tuple[K, K, int]]) -> int:
    """How many payments are needed if everyone pays each creditor directly.

    This is the "no optimisation" baseline: every pair of people with a net
    debt between them settles that debt with its own payment. The UI uses it
    to show "settle in N transfers instead of M".

    Complexity: Time O(m), Space O(p) — see :func:`net_pairwise_debts`.
    """
    return len(net_pairwise_debts(obligations))


def balances_from_obligations(obligations: Iterable[tuple[K, K, int]]) -> dict[K, int]:
    """Derive net balances (creditor positive) from raw obligations.

    Useful for tests and for cross-checking the database aggregation.
    Time O(m), Space O(n).
    """
    balances: dict[K, int] = {}
    for debtor, creditor, amount in obligations:
        balances[debtor] = balances.get(debtor, 0) - amount
        balances[creditor] = balances.get(creditor, 0) + amount
    return balances


def apply_transfers(balances: Mapping[K, int], transfers: Iterable[Transfer[K]]) -> dict[K, int]:
    """Return the balances after applying ``transfers`` (a debtor paying raises
    their balance towards zero; the creditor receiving lowers theirs).

    Handy for asserting that a settlement plan really zeroes everyone out.
    Time O(n + t), Space O(n).
    """
    result = dict(balances)
    for t in transfers:
        result[t.debtor] = result.get(t.debtor, 0) + t.amount
        result[t.creditor] = result.get(t.creditor, 0) - t.amount
    return result
