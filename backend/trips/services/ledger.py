"""
Ledger queries and money writes that touch the database.

Views stay thin: they validate input with serializers and call these
functions. Every write that moves money runs inside `transaction.atomic()` so
an expense is never saved without its splits (or vice versa).
"""

from __future__ import annotations

from dataclasses import dataclass

from django.db import transaction
from django.db.models import Sum

from .. import settlement
from ..models import Activity, Expense, ExpenseItem, ExpenseSplit, Member, Payment, Trip
from . import splits as split_math


def log_activity(trip: Trip, actor, verb: str, message: str, **data) -> Activity:
    return Activity.objects.create(trip=trip, actor=actor, verb=verb, message=message, data=data)


def format_inr(paise: int) -> str:
    """Human readable rupees for activity messages, e.g. 123456 -> '₹1,234.56'."""
    sign = "-" if paise < 0 else ""
    rupees, p = divmod(abs(paise), 100)
    return f"{sign}₹{rupees:,}.{p:02d}"


# --- Expenses -------------------------------------------------------------------


@dataclass
class ExpenseInput:
    """Validated, normalised expense data produced by the serializer."""

    description: str
    date: object
    paid_by: Member
    split_mode: str
    amount_paise: int | None = None
    # equal: [member]; exact: {member: paise}; shares: {member: shares}
    participants: list | None = None
    values: dict | None = None
    # itemised
    items: list[dict] | None = None
    tax_paise: int = 0
    service_charge_paise: int = 0
    receipt: object = None


def compute_splits(data: ExpenseInput) -> tuple[int, dict[Member, int], dict[Member, int] | None]:
    """Return (amount, {member: owed}, {member: raw input value} or None).

    Raises `splits.SplitError` with a user-friendly message on bad input.
    """
    mode = data.split_mode
    if mode == Expense.SplitMode.EQUAL:
        return data.amount_paise, split_math.split_equal(data.amount_paise, data.participants), None
    if mode == Expense.SplitMode.EXACT:
        return data.amount_paise, split_math.split_exact(data.amount_paise, data.values), data.values
    if mode == Expense.SplitMode.SHARES:
        return data.amount_paise, split_math.split_shares(data.amount_paise, data.values), data.values
    if mode == Expense.SplitMode.ITEMISED:
        result = split_math.split_itemised(
            [split_math.Item(total=i["total_paise"], members=i["assigned_to"], name=i["name"]) for i in data.items],
            tax=data.tax_paise,
            service_charge=data.service_charge_paise,
        )
        if data.amount_paise is not None and data.amount_paise != result.amount:
            raise split_math.SplitError(
                f"Items + tax + service charge = {result.amount} paise, but amount is {data.amount_paise} paise"
            )
        return result.amount, result.owed, None
    raise split_math.SplitError(f"Unknown split mode {mode!r}")


@transaction.atomic
def save_expense(trip: Trip, user, data: ExpenseInput, instance: Expense | None = None) -> Expense:
    """Create or replace an expense together with its splits and items."""
    amount, owed, raw_values = compute_splits(data)
    if amount <= 0:
        raise split_math.SplitError("Expense amount must be greater than zero")

    is_new = instance is None
    expense = instance or Expense(trip=trip, created_by=user)
    expense.description = data.description
    expense.date = data.date
    expense.paid_by = data.paid_by
    expense.split_mode = data.split_mode
    expense.amount_paise = amount
    expense.tax_paise = data.tax_paise if data.split_mode == Expense.SplitMode.ITEMISED else 0
    expense.service_charge_paise = data.service_charge_paise if data.split_mode == Expense.SplitMode.ITEMISED else 0
    if data.receipt is not None:
        expense.receipt = data.receipt
    expense.save()

    # Simplest correct approach for edits: rebuild child rows from scratch.
    expense.splits.all().delete()
    expense.items.all().delete()
    ExpenseSplit.objects.bulk_create(
        ExpenseSplit(
            expense=expense,
            member=member,
            owed_paise=value,
            input_value=raw_values.get(member) if raw_values else None,
        )
        for member, value in owed.items()
    )
    for item in data.items or []:
        row = ExpenseItem.objects.create(
            expense=expense,
            name=item["name"],
            quantity=item.get("quantity", 1),
            unit_price_paise=item.get("unit_price_paise", 0),
            total_paise=item["total_paise"],
        )
        row.assigned_to.set(item["assigned_to"])

    verb = Activity.Verb.EXPENSE_ADDED if is_new else Activity.Verb.EXPENSE_UPDATED
    action = "added" if is_new else "updated"
    log_activity(
        trip,
        user,
        verb,
        f'{user.name} {action} "{expense.description}" ({format_inr(amount)}, paid by {data.paid_by.display_name})',
        expense_id=expense.id,
        amount_paise=amount,
    )
    return expense


@transaction.atomic
def delete_expense(expense: Expense, user) -> None:
    trip, description, amount = expense.trip, expense.description, expense.amount_paise
    expense.delete()
    log_activity(
        trip, user, Activity.Verb.EXPENSE_DELETED, f'{user.name} deleted "{description}" ({format_inr(amount)})'
    )


@transaction.atomic
def record_payment(trip: Trip, user, from_member: Member, to_member: Member, amount: int, note: str = "") -> Payment:
    payment = Payment.objects.create(
        trip=trip, from_member=from_member, to_member=to_member, amount_paise=amount, note=note, created_by=user
    )
    log_activity(
        trip,
        user,
        Activity.Verb.PAYMENT_RECORDED,
        f"{from_member.display_name} paid {to_member.display_name} {format_inr(amount)}",
        payment_id=payment.id,
        amount_paise=amount,
    )
    return payment


# --- Balances & settlement --------------------------------------------------------


def _sum_by(queryset, key: str, value: str) -> dict[int, int]:
    return {row[key]: row["total"] or 0 for row in queryset.values(key).annotate(total=Sum(value))}


def compute_balances(trip: Trip) -> list[dict]:
    """Per-member totals. `net = (paid + sent) - (owed + received)`; positive = is owed money.

    Uses four aggregate queries regardless of how many expenses the trip has.
    """
    members = list(trip.members.all())
    paid = _sum_by(Expense.objects.filter(trip=trip), "paid_by", "amount_paise")
    owed = _sum_by(ExpenseSplit.objects.filter(expense__trip=trip), "member", "owed_paise")
    sent = _sum_by(Payment.objects.filter(trip=trip), "from_member", "amount_paise")
    received = _sum_by(Payment.objects.filter(trip=trip), "to_member", "amount_paise")

    rows = []
    for m in members:
        p, o, s, r = paid.get(m.id, 0), owed.get(m.id, 0), sent.get(m.id, 0), received.get(m.id, 0)
        rows.append(
            {
                "member": m.id,
                "name": m.display_name,
                "paid_paise": p,
                "owed_paise": o,
                "payments_sent_paise": s,
                "payments_received_paise": r,
                "net_paise": (p + s) - (o + r),
            }
        )
    return rows


def obligations(trip: Trip) -> list[tuple[int, int, int]]:
    """Raw "debtor owes creditor" edges: every split owes its payer, and every
    recorded payment reduces what the sender owes the receiver."""
    edges = [
        (debtor, creditor, amount)
        for debtor, creditor, amount in ExpenseSplit.objects.filter(expense__trip=trip).values_list(
            "member_id", "expense__paid_by_id", "owed_paise"
        )
    ]
    # A payment from A to B is equivalent to B now owing A that amount back.
    edges += [
        (to_id, from_id, amount)
        for from_id, to_id, amount in Payment.objects.filter(trip=trip).values_list(
            "from_member_id", "to_member_id", "amount_paise"
        )
    ]
    return edges


def settlement_plan(trip: Trip) -> dict:
    balances = compute_balances(trip)
    names = {row["member"]: row["name"] for row in balances}
    transfers = settlement.minimize_transfers({row["member"]: row["net_paise"] for row in balances})
    return {
        "balances": balances,
        "transfers": [
            {
                "from_member": t.debtor,
                "from_name": names[t.debtor],
                "to_member": t.creditor,
                "to_name": names[t.creditor],
                "amount_paise": t.amount,
            }
            for t in transfers
        ],
        "optimized_transfer_count": len(transfers),
        "naive_transfer_count": settlement.naive_transfer_count(obligations(trip)),
        "is_settled": not transfers,
    }
