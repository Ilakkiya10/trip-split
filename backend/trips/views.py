"""
API views. Kept thin: permissions + serializers + calls into `services/`.

Access rule: only members of a trip can see or change anything in it. Trips
the user is not in return **404** (not 403) so we don't leak which IDs exist.
"""

from django.db import transaction
from django.db.models import Prefetch, Sum
from django.db.models.deletion import ProtectedError
from django.shortcuts import get_object_or_404
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from .models import Activity, Expense, ExpenseItem, ExpenseSplit, Member, Payment, Receipt, Trip
from .serializers import (
    ActivitySerializer,
    AddMemberSerializer,
    ExpenseSerializer,
    MemberSerializer,
    PaymentSerializer,
    ReceiptSerializer,
    ReceiptUploadSerializer,
    TripSerializer,
)
from .services import ledger
from .services.receipts import InvalidReceiptImage, ReceiptParseError, get_receipt_parser, reconcile, validate_image


def trips_for(user):
    # The unique (trip, user) constraint guarantees one row per trip, so no
    # .distinct() is needed and aggregates over this queryset are not inflated.
    return Trip.objects.filter(members__user=user)


class TripViewSet(viewsets.ModelViewSet):
    serializer_class = TripSerializer

    def get_queryset(self):
        return (
            trips_for(self.request.user)
            .annotate(total_spent_paise=Sum("expenses__amount_paise"))
            .prefetch_related(Prefetch("members", queryset=Member.objects.select_related("user")))
            .order_by("-created_at")
        )

    @transaction.atomic
    def perform_create(self, serializer):
        user = self.request.user
        trip = serializer.save(created_by=user)
        # The creator is automatically the first member.
        Member.objects.create(trip=trip, user=user, display_name=user.name)
        ledger.log_activity(trip, user, Activity.Verb.TRIP_CREATED, f'{user.name} created the trip "{trip.name}"')

    def perform_destroy(self, instance):
        if instance.created_by_id != self.request.user.id:
            raise PermissionDenied("Only the trip creator can delete it.")
        instance.delete()

    # --- Nested actions that operate on the trip as a whole -----------------------

    @action(detail=True, methods=["get"])
    def balances(self, request, pk=None):
        return Response(ledger.compute_balances(self.get_object()))

    @action(detail=True, methods=["get"])
    def settlement(self, request, pk=None):
        return Response(ledger.settlement_plan(self.get_object()))


class TripScopedMixin:
    """Resolves `trip_pk` from the URL and enforces membership."""

    def get_trip(self) -> Trip:
        if not hasattr(self, "_trip"):
            self._trip = get_object_or_404(trips_for(self.request.user), pk=self.kwargs["trip_pk"])
        return self._trip

    def get_serializer_context(self):
        context = super().get_serializer_context()
        context["trip"] = self.get_trip()
        return context


class MemberViewSet(TripScopedMixin, mixins.ListModelMixin, mixins.CreateModelMixin, mixins.DestroyModelMixin,
                    viewsets.GenericViewSet):
    serializer_class = MemberSerializer
    pagination_class = None

    def get_queryset(self):
        return self.get_trip().members.select_related("user")

    def create(self, request, *args, **kwargs):
        trip = self.get_trip()
        serializer = AddMemberSerializer(data=request.data, context={"trip": trip})
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            member = Member.objects.create(
                trip=trip, user=serializer.validated_data["user"], display_name=serializer.validated_data["display_name"]
            )
            kind = "guest" if member.is_guest else "member"
            ledger.log_activity(
                trip, request.user, Activity.Verb.MEMBER_ADDED, f"{request.user.name} added {member.display_name} ({kind})"
            )
        return Response(MemberSerializer(member).data, status=status.HTTP_201_CREATED)

    def perform_destroy(self, instance):
        trip = self.get_trip()
        if instance.user_id == trip.created_by_id:
            raise ValidationError("The trip creator cannot be removed.")
        try:
            with transaction.atomic():
                name = instance.display_name
                instance.delete()
                ledger.log_activity(trip, self.request.user, Activity.Verb.MEMBER_REMOVED,
                                    f"{self.request.user.name} removed {name}")
        except ProtectedError as exc:
            raise ValidationError("This member has expenses or payments and cannot be removed.") from exc


class ExpenseViewSet(TripScopedMixin, viewsets.ModelViewSet):
    serializer_class = ExpenseSerializer
    http_method_names = ["get", "post", "put", "delete", "head", "options"]

    def get_queryset(self):
        return (
            Expense.objects.filter(trip=self.get_trip())
            .select_related("paid_by", "created_by", "receipt")
            .prefetch_related(
                Prefetch("splits", queryset=ExpenseSplit.objects.select_related("member")),
                Prefetch("items", queryset=ExpenseItem.objects.prefetch_related("assigned_to")),
            )
        )

    def perform_destroy(self, instance):
        ledger.delete_expense(instance, self.request.user)


class PaymentViewSet(TripScopedMixin, mixins.ListModelMixin, mixins.CreateModelMixin, mixins.DestroyModelMixin,
                     viewsets.GenericViewSet):
    serializer_class = PaymentSerializer

    def get_queryset(self):
        return Payment.objects.filter(trip=self.get_trip()).select_related("from_member", "to_member")

    @transaction.atomic
    def perform_destroy(self, instance):
        trip = self.get_trip()
        message = (f"{self.request.user.name} removed the payment {instance.from_member.display_name} → "
                   f"{instance.to_member.display_name} ({ledger.format_inr(instance.amount_paise)})")
        instance.delete()
        ledger.log_activity(trip, self.request.user, Activity.Verb.PAYMENT_DELETED, message)


class ActivityViewSet(TripScopedMixin, mixins.ListModelMixin, viewsets.GenericViewSet):
    serializer_class = ActivitySerializer

    def get_queryset(self):
        return Activity.objects.filter(trip=self.get_trip()).select_related("actor")


class ReceiptViewSet(TripScopedMixin, mixins.CreateModelMixin, mixins.RetrieveModelMixin, mixins.ListModelMixin,
                     viewsets.GenericViewSet):
    """Upload a receipt photo -> store it -> parse it with AI -> return items for review.

    Parsing happens synchronously: receipts take a few seconds, which is fine
    for an interactive "scan" button. A queue (SQS/Celery) would be the next
    step at scale.
    """

    serializer_class = ReceiptSerializer
    throttle_scope = "receipt_scan"

    def get_throttles(self):
        # Only rate-limit the expensive AI call, not reads.
        return super().get_throttles() if self.action == "create" else []

    def get_queryset(self):
        return Receipt.objects.filter(trip=self.get_trip()).select_related("expense")

    def create(self, request, *args, **kwargs):
        trip = self.get_trip()
        upload = ReceiptUploadSerializer(data=request.data)
        upload.is_valid(raise_exception=True)
        file = upload.validated_data["image"]

        data = file.read()
        try:
            media_type = validate_image(data)
        except InvalidReceiptImage as exc:
            raise ValidationError({"image": str(exc)}) from exc
        file.seek(0)

        parser = get_receipt_parser()
        receipt = Receipt(trip=trip, uploaded_by=request.user, parser=parser.name)
        receipt.image.save(file.name, file, save=False)
        try:
            parsed = parser.parse(data, media_type)
            check = reconcile(parsed)
            receipt.status = Receipt.Status.PARSED
            receipt.parsed_data = {**parsed.to_dict(), "reconciliation": check.__dict__}
        except ReceiptParseError as exc:
            receipt.status = Receipt.Status.FAILED
            receipt.error = str(exc)
        receipt.save()

        if receipt.status == Receipt.Status.PARSED:
            ledger.log_activity(
                trip,
                request.user,
                Activity.Verb.RECEIPT_SCANNED,
                f"{request.user.name} scanned a receipt from {receipt.parsed_data['merchant']}",
                receipt_id=receipt.id,
            )
        code = status.HTTP_201_CREATED if receipt.status == Receipt.Status.PARSED else status.HTTP_422_UNPROCESSABLE_ENTITY
        return Response(self.get_serializer(receipt).data, status=code)

