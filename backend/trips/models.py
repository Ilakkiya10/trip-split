"""
Data model.

Money is always stored as integer **paise** (1 rupee = 100 paise) in
BigIntegerFields. Floats are never used for money anywhere in the backend.
"""

from django.conf import settings
from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower


class Trip(models.Model):
    name = models.CharField(max_length=120)
    description = models.TextField(blank=True)
    currency = models.CharField(max_length=3, default="INR")
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="created_trips")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return self.name


class Member(models.Model):
    """A person in a trip: either a registered user or a named guest."""

    trip = models.ForeignKey(Trip, on_delete=models.CASCADE, related_name="members")
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="memberships"
    )
    display_name = models.CharField(max_length=80)
    joined_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["joined_at", "id"]
        constraints = [
            # A registered user can only be in a trip once...
            models.UniqueConstraint(
                fields=["trip", "user"], condition=Q(user__isnull=False), name="unique_user_per_trip"
            ),
            # ...and names must be unique (case-insensitive) so people can tell members apart.
            models.UniqueConstraint(Lower("display_name"), "trip", name="unique_member_name_per_trip"),
        ]

    @property
    def is_guest(self) -> bool:
        return self.user_id is None

    def __str__(self) -> str:
        return f"{self.display_name} ({self.trip})"


class Receipt(models.Model):
    """An uploaded receipt photo plus what the AI parser extracted from it."""

    class Status(models.TextChoices):
        PARSED = "parsed", "Parsed"
        FAILED = "failed", "Failed"

    trip = models.ForeignKey(Trip, on_delete=models.CASCADE, related_name="receipts")
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True)
    image = models.FileField(upload_to="%Y/%m/")
    status = models.CharField(max_length=10, choices=Status.choices)
    parser = models.CharField(max_length=40)
    parsed_data = models.JSONField(default=dict, blank=True)
    error = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]


class Expense(models.Model):
    class SplitMode(models.TextChoices):
        EQUAL = "equal", "Equal"
        EXACT = "exact", "Exact amounts"
        SHARES = "shares", "Shares"
        ITEMISED = "itemised", "Itemised"

    trip = models.ForeignKey(Trip, on_delete=models.CASCADE, related_name="expenses")
    paid_by = models.ForeignKey(Member, on_delete=models.PROTECT, related_name="expenses_paid")
    description = models.CharField(max_length=200)
    amount_paise = models.BigIntegerField()
    date = models.DateField()
    split_mode = models.CharField(max_length=10, choices=SplitMode.choices)
    # Only used by itemised expenses; distributed proportionally to item subtotals.
    tax_paise = models.BigIntegerField(default=0)
    service_charge_paise = models.BigIntegerField(default=0)
    receipt = models.OneToOneField(Receipt, null=True, blank=True, on_delete=models.SET_NULL, related_name="expense")
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-date", "-created_at"]
        constraints = [
            models.CheckConstraint(condition=Q(amount_paise__gt=0), name="expense_amount_positive"),
            models.CheckConstraint(
                condition=Q(tax_paise__gte=0) & Q(service_charge_paise__gte=0), name="expense_charges_non_negative"
            ),
        ]
        indexes = [models.Index(fields=["trip", "-date"])]

    def __str__(self) -> str:
        return f"{self.description} ({self.amount_paise} paise)"


class ExpenseSplit(models.Model):
    """How much one member owes for one expense (sums to the expense amount)."""

    expense = models.ForeignKey(Expense, on_delete=models.CASCADE, related_name="splits")
    member = models.ForeignKey(Member, on_delete=models.PROTECT, related_name="splits")
    owed_paise = models.BigIntegerField()
    # Raw input kept for editing: shares count (shares mode) or exact paise (exact mode).
    input_value = models.BigIntegerField(null=True, blank=True)

    class Meta:
        ordering = ["id"]
        constraints = [
            models.UniqueConstraint(fields=["expense", "member"], name="unique_split_member"),
            models.CheckConstraint(condition=Q(owed_paise__gte=0), name="split_owed_non_negative"),
        ]


class ExpenseItem(models.Model):
    """A receipt line item, shared by one or more members."""

    expense = models.ForeignKey(Expense, on_delete=models.CASCADE, related_name="items")
    name = models.CharField(max_length=200)
    quantity = models.DecimalField(max_digits=8, decimal_places=2, default=1)
    unit_price_paise = models.BigIntegerField(default=0)
    total_paise = models.BigIntegerField()
    assigned_to = models.ManyToManyField(Member, related_name="items")

    class Meta:
        ordering = ["id"]
        constraints = [models.CheckConstraint(condition=Q(total_paise__gte=0), name="item_total_non_negative")]


class Payment(models.Model):
    """A recorded settlement payment: `from_member` paid `to_member`."""

    trip = models.ForeignKey(Trip, on_delete=models.CASCADE, related_name="payments")
    from_member = models.ForeignKey(Member, on_delete=models.PROTECT, related_name="payments_sent")
    to_member = models.ForeignKey(Member, on_delete=models.PROTECT, related_name="payments_received")
    amount_paise = models.BigIntegerField()
    note = models.CharField(max_length=200, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.CheckConstraint(condition=Q(amount_paise__gt=0), name="payment_amount_positive"),
            models.CheckConstraint(condition=~Q(from_member=models.F("to_member")), name="payment_not_to_self"),
        ]


class Activity(models.Model):
    """Append-only feed of what happened in a trip."""

    class Verb(models.TextChoices):
        TRIP_CREATED = "trip_created"
        MEMBER_ADDED = "member_added"
        MEMBER_REMOVED = "member_removed"
        EXPENSE_ADDED = "expense_added"
        EXPENSE_UPDATED = "expense_updated"
        EXPENSE_DELETED = "expense_deleted"
        RECEIPT_SCANNED = "receipt_scanned"
        PAYMENT_RECORDED = "payment_recorded"
        PAYMENT_DELETED = "payment_deleted"

    trip = models.ForeignKey(Trip, on_delete=models.CASCADE, related_name="activities")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True)
    verb = models.CharField(max_length=30, choices=Verb.choices)
    message = models.CharField(max_length=300)
    data = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at", "-id"]
        indexes = [models.Index(fields=["trip", "-created_at"])]
        verbose_name_plural = "activities"
