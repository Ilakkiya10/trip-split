from django.contrib.auth import get_user_model
from rest_framework import serializers

from .models import Activity, Expense, ExpenseItem, ExpenseSplit, Member, Payment, Receipt, Trip
from .services import ledger
from .services.splits import SplitError

User = get_user_model()

MAX_AMOUNT_PAISE = 10_000_000_00  # ₹1 crore per expense is plenty for a trip


class MemberSerializer(serializers.ModelSerializer):
    is_guest = serializers.BooleanField(read_only=True)
    email = serializers.SerializerMethodField()

    class Meta:
        model = Member
        fields = ["id", "display_name", "is_guest", "user", "email", "joined_at"]
        read_only_fields = fields

    def get_email(self, obj):
        return obj.user.email if obj.user_id else None


class AddMemberSerializer(serializers.Serializer):
    """Add either a registered user (by email) or a named guest."""

    email = serializers.EmailField(required=False)
    name = serializers.CharField(required=False, max_length=80)

    def validate(self, attrs):
        trip: Trip = self.context["trip"]
        email, name = attrs.get("email"), (attrs.get("name") or "").strip()
        if not email and not name:
            raise serializers.ValidationError("Provide an email (registered user) or a name (guest).")

        user = None
        if email:
            user = User.objects.filter(email__iexact=email).first()
            if user is None:
                raise serializers.ValidationError({"email": "No TripSplit account uses this email. Add them as a guest."})
            if trip.members.filter(user=user).exists():
                raise serializers.ValidationError({"email": "This person is already in the trip."})
            name = name or user.name
        if trip.members.filter(display_name__iexact=name).exists():
            raise serializers.ValidationError({"name": f'A member called "{name}" already exists.'})
        attrs["user"], attrs["display_name"] = user, name
        return attrs


class TripSerializer(serializers.ModelSerializer):
    members = MemberSerializer(many=True, read_only=True)
    created_by = serializers.PrimaryKeyRelatedField(read_only=True)
    total_spent_paise = serializers.IntegerField(read_only=True, default=0)
    my_member_id = serializers.SerializerMethodField()

    class Meta:
        model = Trip
        fields = [
            "id",
            "name",
            "description",
            "currency",
            "created_by",
            "created_at",
            "members",
            "total_spent_paise",
            "my_member_id",
        ]
        read_only_fields = ["id", "currency", "created_by", "created_at"]

    def get_my_member_id(self, obj):
        user = self.context["request"].user
        return next((m.id for m in obj.members.all() if m.user_id == user.id), None)


class ExpenseSplitSerializer(serializers.ModelSerializer):
    member_name = serializers.CharField(source="member.display_name", read_only=True)

    class Meta:
        model = ExpenseSplit
        fields = ["member", "member_name", "owed_paise", "input_value"]


class ExpenseItemSerializer(serializers.ModelSerializer):
    class Meta:
        model = ExpenseItem
        fields = ["id", "name", "quantity", "unit_price_paise", "total_paise", "assigned_to"]


# --- Write-side helpers ----------------------------------------------------------


class SplitInputSerializer(serializers.Serializer):
    member = serializers.IntegerField()
    # paise for exact mode, share count for shares mode, ignored for equal mode
    value = serializers.IntegerField(required=False, min_value=0, default=1)


class ItemInputSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=200)
    quantity = serializers.DecimalField(max_digits=8, decimal_places=2, min_value=0, default=1)
    unit_price_paise = serializers.IntegerField(min_value=0, default=0)
    total_paise = serializers.IntegerField(min_value=0, max_value=MAX_AMOUNT_PAISE)
    assigned_to = serializers.ListField(child=serializers.IntegerField(), allow_empty=False)


class ExpenseSerializer(serializers.ModelSerializer):
    """Read: full expense with splits/items. Write: validated split input.

    Payload shape (amounts in paise):
        equal:    {"amount_paise": 1000, "splits": [{"member": 1}, {"member": 2}]}
        exact:    {"amount_paise": 1000, "splits": [{"member": 1, "value": 600}, ...]}
        shares:   {"amount_paise": 1000, "splits": [{"member": 1, "value": 2}, ...]}
        itemised: {"items": [...], "tax_paise": 50, "service_charge_paise": 0, "receipt": 7}
    """

    paid_by_name = serializers.CharField(source="paid_by.display_name", read_only=True)
    splits = ExpenseSplitSerializer(many=True, read_only=True)
    items = ExpenseItemSerializer(many=True, read_only=True)
    receipt_image = serializers.SerializerMethodField()
    created_by_name = serializers.CharField(source="created_by.name", read_only=True, default=None)

    amount_paise = serializers.IntegerField(required=False, min_value=1, max_value=MAX_AMOUNT_PAISE)
    split_inputs = SplitInputSerializer(many=True, required=False, write_only=True, source="splits_in")
    item_inputs = ItemInputSerializer(many=True, required=False, write_only=True, source="items_in")
    tax_paise = serializers.IntegerField(required=False, min_value=0, default=0)
    service_charge_paise = serializers.IntegerField(required=False, min_value=0, default=0)

    class Meta:
        model = Expense
        fields = [
            "id",
            "description",
            "date",
            "amount_paise",
            "paid_by",
            "paid_by_name",
            "split_mode",
            "splits",
            "items",
            "split_inputs",
            "item_inputs",
            "tax_paise",
            "service_charge_paise",
            "receipt",
            "receipt_image",
            "created_by_name",
            "created_at",
        ]
        read_only_fields = ["id", "created_at"]

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        trip = self.context.get("trip")
        if trip is not None:
            # Only members/receipts of *this* trip are valid choices.
            self.fields["paid_by"].queryset = trip.members.all()
            self.fields["receipt"].queryset = trip.receipts.all()

    def get_receipt_image(self, obj):
        return receipt_url(obj.receipt, self.context.get("request")) if obj.receipt_id else None

    def validate_description(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Description is required.")
        return value

    def validate_receipt(self, receipt):
        if receipt is None:
            return None
        existing = getattr(receipt, "expense", None)  # reverse one-to-one; None if unused
        if existing is not None and existing != self.instance:
            raise serializers.ValidationError("This receipt is already attached to another expense.")
        return receipt

    def validate(self, attrs):
        trip = self.context["trip"]
        members = {m.id: m for m in trip.members.all()}

        def member(member_id):
            if member_id not in members:
                raise serializers.ValidationError(f"Member {member_id} is not part of this trip.")
            return members[member_id]

        mode = attrs.get("split_mode")
        splits_in = attrs.pop("splits_in", None) or []
        items_in = attrs.pop("items_in", None) or []
        data = ledger.ExpenseInput(
            description=attrs["description"],
            date=attrs["date"],
            paid_by=attrs["paid_by"],
            split_mode=mode,
            amount_paise=attrs.get("amount_paise"),
            tax_paise=attrs.get("tax_paise", 0),
            service_charge_paise=attrs.get("service_charge_paise", 0),
            receipt=attrs.get("receipt"),
        )

        if mode == Expense.SplitMode.ITEMISED:
            if not items_in:
                raise serializers.ValidationError({"item_inputs": "Itemised expenses need at least one item."})
            data.items = [
                {**item, "assigned_to": [member(mid) for mid in dict.fromkeys(item["assigned_to"])]}
                for item in items_in
            ]
        else:
            if data.amount_paise is None:
                raise serializers.ValidationError({"amount_paise": "Amount is required."})
            if not splits_in:
                raise serializers.ValidationError({"split_inputs": "Choose who shares this expense."})
            ids = [s["member"] for s in splits_in]
            if len(set(ids)) != len(ids):
                raise serializers.ValidationError({"split_inputs": "Each member can appear only once."})
            if mode == Expense.SplitMode.EQUAL:
                data.participants = [member(mid) for mid in ids]
            else:
                data.values = {member(s["member"]): s["value"] for s in splits_in}

        # Run the real split maths now so errors (e.g. exact amounts that don't
        # add up) come back as 400s with a clear message.
        try:
            ledger.compute_splits(data)
        except SplitError as exc:
            raise serializers.ValidationError({"split_inputs": str(exc)}) from exc
        return {"expense_input": data}

    def create(self, validated_data):
        return ledger.save_expense(self.context["trip"], self.context["request"].user, validated_data["expense_input"])

    def update(self, instance, validated_data):
        return ledger.save_expense(
            self.context["trip"], self.context["request"].user, validated_data["expense_input"], instance=instance
        )


class PaymentSerializer(serializers.ModelSerializer):
    from_name = serializers.CharField(source="from_member.display_name", read_only=True)
    to_name = serializers.CharField(source="to_member.display_name", read_only=True)
    amount_paise = serializers.IntegerField(min_value=1, max_value=MAX_AMOUNT_PAISE)

    class Meta:
        model = Payment
        fields = ["id", "from_member", "from_name", "to_member", "to_name", "amount_paise", "note", "created_at"]
        read_only_fields = ["id", "created_at"]

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        trip = self.context.get("trip")
        if trip is not None:
            self.fields["from_member"].queryset = trip.members.all()
            self.fields["to_member"].queryset = trip.members.all()

    def validate(self, attrs):
        if attrs["from_member"] == attrs["to_member"]:
            raise serializers.ValidationError("A member cannot pay themselves.")
        return attrs

    def create(self, validated_data):
        return ledger.record_payment(
            self.context["trip"],
            self.context["request"].user,
            validated_data["from_member"],
            validated_data["to_member"],
            validated_data["amount_paise"],
            validated_data.get("note", ""),
        )


class ActivitySerializer(serializers.ModelSerializer):
    actor_name = serializers.CharField(source="actor.name", read_only=True, default=None)

    class Meta:
        model = Activity
        fields = ["id", "verb", "message", "actor_name", "data", "created_at"]


def receipt_url(receipt: Receipt, request) -> str | None:
    """Local storage returns a relative path; S3 returns a presigned absolute URL."""
    if not receipt or not receipt.image:
        return None
    url = receipt.image.url
    return request.build_absolute_uri(url) if request and url.startswith("/") else url


class ReceiptSerializer(serializers.ModelSerializer):
    image_url = serializers.SerializerMethodField()
    expense = serializers.SerializerMethodField()

    class Meta:
        model = Receipt
        fields = ["id", "status", "parser", "parsed_data", "error", "image_url", "expense", "created_at"]

    def get_image_url(self, obj):
        return receipt_url(obj, self.context.get("request"))

    def get_expense(self, obj):
        expense = getattr(obj, "expense", None)
        return expense.id if expense else None


class ReceiptUploadSerializer(serializers.Serializer):
    image = serializers.FileField()
