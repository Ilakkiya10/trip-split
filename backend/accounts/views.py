from django.conf import settings
from rest_framework import generics, permissions
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.tokens import RefreshToken

from .serializers import RegisterSerializer, UserSerializer


class RegisterView(generics.CreateAPIView):
    """Create an account and return JWTs straight away so the user is logged in."""

    serializer_class = RegisterSerializer
    permission_classes = [permissions.AllowAny]

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        refresh = RefreshToken.for_user(user)
        return Response(
            {"user": UserSerializer(user).data, "access": str(refresh.access_token), "refresh": str(refresh)},
            status=201,
        )


class MeView(generics.RetrieveUpdateAPIView):
    serializer_class = UserSerializer

    def get_object(self):
        return self.request.user


class ConfigView(APIView):
    """Public runtime config for the SPA (e.g. to show a demo-mode banner)."""

    permission_classes = [permissions.AllowAny]

    def get(self, request):
        from trips.services.receipts import get_receipt_parser

        parser = get_receipt_parser()
        return Response(
            {
                "demo_mode": parser.is_demo,
                "receipt_parser": parser.name,
                "default_currency": "INR",
                "storage": "s3" if settings.USE_S3 else "local",
            }
        )
