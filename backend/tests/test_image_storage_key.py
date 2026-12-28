"""Uploaded images go to a private bucket, which refuses the public key."""
from types import SimpleNamespace

import pytest

from utils import storage


@pytest.mark.parametrize("keys, used", [
    ({"SUPABASE_SERVICE_ROLE_KEY": "service", "SUPABASE_KEY": "public"}, "service"),
    ({"SUPABASE_SERVICE_ROLE_KEY": "", "SUPABASE_KEY": "only"}, "only"),
])
def test_images_use_the_service_key_when_there_is_one(monkeypatch, keys, used):
    monkeypatch.setattr(storage.config, "settings", SimpleNamespace(SUPABASE_URL="https://x.supabase.co", **keys))
    monkeypatch.setattr(storage, "create_client", lambda url, key: key)
    assert storage.get_supabase_client() == used
