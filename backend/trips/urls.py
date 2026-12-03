from django.urls import path
from rest_framework.routers import DefaultRouter

from accounts.views import ConfigView

from . import views

router = DefaultRouter()
router.register("trips", views.TripViewSet, basename="trip")
# Nested resources: /api/trips/<trip_pk>/expenses/ etc.
nested = {
    "members": views.MemberViewSet,
    "expenses": views.ExpenseViewSet,
    "payments": views.PaymentViewSet,
    "activity": views.ActivityViewSet,
    "receipts": views.ReceiptViewSet,
}
for name, viewset in nested.items():
    router.register(rf"trips/(?P<trip_pk>\d+)/{name}", viewset, basename=f"trip-{name}")

urlpatterns = [path("config/", ConfigView.as_view(), name="config"), *router.urls]
