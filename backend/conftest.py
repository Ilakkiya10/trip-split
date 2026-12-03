"""Shared pytest fixtures."""

import io

import pytest
from PIL import Image
from rest_framework.test import APIClient


@pytest.fixture(autouse=True)
def _isolated_media(settings, tmp_path):
    """Uploaded receipts go to a temp dir that pytest cleans up."""
    settings.MEDIA_ROOT = tmp_path / "media"


@pytest.fixture
def make_user(django_user_model):
    def _make(email="asha@example.com", name="Asha", password="s3cure-pass-123"):
        return django_user_model.objects.create_user(email=email, name=name, password=password)

    return _make


@pytest.fixture
def api(make_user):
    """An authenticated API client for user 'Asha'."""
    client = APIClient()
    client.user = make_user()
    client.force_authenticate(client.user)
    return client


@pytest.fixture
def png_bytes():
    buffer = io.BytesIO()
    Image.new("RGB", (20, 30), "white").save(buffer, format="PNG")
    return buffer.getvalue()
