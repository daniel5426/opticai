import os
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from pathlib import Path
from threading import Event

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ.setdefault("DATABASE_URL", "sqlite:///:memory:")
os.environ.setdefault("SECRET_KEY", "development-secret-for-tests-only")
os.environ.setdefault("TOKEN_ENCRYPTION_KEY", "development-encryption-key-for-tests")

from auth import get_password_hash, utcnow
from database import Base, get_db
from EndPoints import auth as auth_endpoint
from EndPoints import clinics as clinics_endpoint
from models import AuthSession, Clinic, ClinicDeviceTrust, ExamLayout, Subscription, User


@pytest.fixture()
def client_and_db():
    auth_endpoint._attempts.clear()
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app = FastAPI()
    app.include_router(auth_endpoint.router, prefix="/api/v1")
    app.include_router(clinics_endpoint.router, prefix="/api/v1")
    app.dependency_overrides[get_db] = override_get_db

    with TestClient(app) as client:
        yield client, TestingSessionLocal


def complete_setup(client):
    start = client.post(
        "/api/v1/auth/register/start",
        json={"email": "owner@example.com", "password": "owner-pass", "full_name": "Owner User"},
    )
    assert start.status_code == 200

    complete = client.post(
        "/api/v1/auth/register/complete",
        json={
            "setup_token": start.json()["setup_token"],
            "company": {"name": "Optic Clinic", "owner_full_name": "Owner User", "contact_email": "owner@example.com"},
            "clinic": {"name": "Main Clinic", "location": "Main Street", "email": "clinic@example.com"},
        },
    )
    assert complete.status_code == 200
    return complete.json()


def create_clinic_trust(client, session_factory, clinic_id: int):
    db = session_factory()
    try:
        clinic = db.query(Clinic).filter(Clinic.id == clinic_id).one()
        clinic.unique_id = "clinic-1"
        clinic.entry_pin_hash = get_password_hash("1234")
        db.commit()
    finally:
        db.close()

    trust = client.post(
        "/api/v1/auth/clinic/trust",
        json={"clinic_unique_id": "clinic-1", "pin": "1234", "device_id": "device-1"},
    )
    assert trust.status_code == 200
    return trust.json()["clinic_trust_token"]


def test_signup_complete_creates_backend_session(client_and_db):
    client, session_factory = client_and_db

    payload = complete_setup(client)

    assert payload["status"] == "authenticated"
    assert payload["access_token"]
    assert payload["refresh_token"]
    assert payload["user"]["email"] == "owner@example.com"
    assert payload["company"]["name"] == "Optic Clinic"
    assert payload["company"]["default_currency"] == "ILS"
    assert payload["clinic"]["name"] == "Main Clinic"

    me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {payload['access_token']}"})
    assert me.status_code == 200
    assert me.json()["user"]["email"] == "owner@example.com"

    db = session_factory()
    try:
        seeded_count = (
            db.query(ExamLayout)
            .filter(ExamLayout.clinic_id == payload["clinic"]["id"])
            .filter(ExamLayout.is_seeded_default == True)
            .count()
        )
        assert seeded_count == 4
    finally:
        db.close()


def test_clinic_trust_keeps_health_responsive_and_does_not_touch_session(client_and_db, monkeypatch):
    from main import health_check

    client, session_factory = client_and_db
    client.app.add_api_route("/health", health_check, methods=["GET"])
    setup = complete_setup(client)
    with session_factory() as db:
        last_seen = db.get(AuthSession, setup["session_id"]).last_seen_at

    entered = Event()
    release = Event()
    original_issue_trust = auth_endpoint._issue_clinic_trust

    def delayed_issue_trust(*args):
        entered.set()
        assert release.wait(timeout=5)
        return original_issue_trust(*args)

    monkeypatch.setattr(auth_endpoint, "_issue_clinic_trust", delayed_issue_trust)
    with ThreadPoolExecutor(2) as executor:
        trust = executor.submit(
            client.post,
            "/api/v1/auth/clinic/trust/authenticated",
            json={"clinic_id": setup["clinic"]["id"], "device_id": "test-device"},
            headers={"Authorization": f"Bearer {setup['access_token']}"},
        )
        try:
            assert entered.wait(timeout=5)
            health = executor.submit(client.get, "/health")
            assert health.result(timeout=2).status_code == 200
            assert not trust.done()
        finally:
            release.set()
        assert trust.result(timeout=5).status_code == 200

    with session_factory() as db:
        assert db.get(AuthSession, setup["session_id"]).last_seen_at == last_seen


def test_clinic_trust_quick_login_and_pin_version_revoke(client_and_db):
    client, session_factory = client_and_db
    setup = complete_setup(client)
    clinic_id = setup["clinic"]["id"]
    company_id = setup["company"]["id"]

    db = session_factory()
    try:
        worker = User(
            company_id=company_id,
            clinic_id=clinic_id,
            username="worker",
            full_name="Worker",
            role_level=1,
            is_active=True,
        )
        db.add(worker)
        db.commit()
    finally:
        db.close()

    trust_token = create_clinic_trust(client, session_factory, clinic_id)

    db = session_factory()
    try:
        trust = db.query(ClinicDeviceTrust).filter(ClinicDeviceTrust.device_id == "device-1").one()
        assert trust.expires_at > utcnow() + timedelta(days=3000)
    finally:
        db.close()

    quick = client.post(
        "/api/v1/auth/login/quick",
        json={"username": "worker", "device_id": "device-1"},
        headers={"Authorization": f"Bearer {trust_token}"},
    )
    assert quick.status_code == 200
    assert quick.json()["user"]["username"] == "worker"

    db = session_factory()
    try:
        clinic = db.query(Clinic).filter(Clinic.id == clinic_id).one()
        clinic.entry_pin_version += 1
        db.commit()
    finally:
        db.close()

    revoked = client.post(
        "/api/v1/auth/login/quick",
        json={"username": "worker", "device_id": "device-1"},
        headers={"Authorization": f"Bearer {trust_token}"},
    )
    assert revoked.status_code == 401


def test_no_pin_clinic_trust_and_quick_login(client_and_db):
    client, session_factory = client_and_db
    setup = complete_setup(client)
    clinic = setup["clinic"]
    company_id = setup["company"]["id"]

    db = session_factory()
    try:
        worker = User(
            company_id=company_id,
            clinic_id=clinic["id"],
            username="no-pin-worker",
            full_name="No Pin Worker",
            role_level=1,
            is_active=True,
        )
        db.add(worker)
        db.commit()
    finally:
        db.close()

    trust = client.post(
        "/api/v1/auth/clinic/trust",
        json={"clinic_unique_id": clinic["unique_id"], "device_id": "device-no-pin"},
    )
    assert trust.status_code == 200

    quick = client.post(
        "/api/v1/auth/login/quick",
        json={"username": "no-pin-worker", "device_id": "device-no-pin"},
        headers={"Authorization": f"Bearer {trust.json()['clinic_trust_token']}"},
    )
    assert quick.status_code == 200
    assert quick.json()["user"]["username"] == "no-pin-worker"


def test_pin_clinic_requires_pin_for_trust(client_and_db):
    client, session_factory = client_and_db
    setup = complete_setup(client)
    clinic_id = setup["clinic"]["id"]
    unique_id = setup["clinic"]["unique_id"]

    db = session_factory()
    try:
        clinic = db.query(Clinic).filter(Clinic.id == clinic_id).one()
        clinic.entry_pin_hash = get_password_hash("1234")
        db.commit()
    finally:
        db.close()

    missing = client.post(
        "/api/v1/auth/clinic/trust",
        json={"clinic_unique_id": unique_id, "device_id": "device-pin"},
    )
    assert missing.status_code == 400
    assert missing.json()["detail"] == "Clinic PIN is required"

    wrong = client.post(
        "/api/v1/auth/clinic/trust",
        json={"clinic_unique_id": unique_id, "pin": "9999", "device_id": "device-pin"},
    )
    assert wrong.status_code == 401

    correct = client.post(
        "/api/v1/auth/clinic/trust",
        json={"clinic_unique_id": unique_id, "pin": "1234", "device_id": "device-pin"},
    )
    assert correct.status_code == 200


def test_clinic_create_without_pin_and_remove_pin_revokes_trust(client_and_db):
    client, session_factory = client_and_db
    setup = complete_setup(client)
    token = setup["access_token"]
    company_id = setup["company"]["id"]
    clinic_id = setup["clinic"]["id"]
    unique_id = setup["clinic"]["unique_id"]

    # This PIN test needs a plan permitting a second clinic; new signups are capped.
    with session_factory() as db:
        subscription = db.query(Subscription).filter_by(company_id=company_id).one()
        subscription.plan_code = "growth"
        subscription.clinic_limit = 3
        db.commit()

    created = client.post(
        "/api/v1/clinics/",
        json={"company_id": company_id, "name": "Branch Without Pin"},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert created.status_code == 200
    assert created.json()["has_entry_pin"] is False

    db = session_factory()
    try:
        worker = User(
            company_id=company_id,
            clinic_id=clinic_id,
            username="remove-pin-worker",
            full_name="Remove Pin Worker",
            role_level=1,
            is_active=True,
        )
        clinic = db.query(Clinic).filter(Clinic.id == clinic_id).one()
        clinic.entry_pin_hash = get_password_hash("1234")
        db.add(worker)
        db.commit()
    finally:
        db.close()

    old_trust = client.post(
        "/api/v1/auth/clinic/trust",
        json={"clinic_unique_id": unique_id, "pin": "1234", "device_id": "device-remove"},
    )
    assert old_trust.status_code == 200
    old_token = old_trust.json()["clinic_trust_token"]

    removed = client.put(
        f"/api/v1/clinics/{clinic_id}",
        json={"remove_entry_pin": True},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert removed.status_code == 200
    assert removed.json()["has_entry_pin"] is False

    revoked = client.post(
        "/api/v1/auth/login/quick",
        json={"username": "remove-pin-worker", "device_id": "device-remove"},
        headers={"Authorization": f"Bearer {old_token}"},
    )
    assert revoked.status_code == 401

    new_trust = client.post(
        "/api/v1/auth/clinic/trust",
        json={"clinic_unique_id": unique_id, "device_id": "device-remove"},
    )
    assert new_trust.status_code == 200


def test_password_login_scope_refresh_and_logout(client_and_db):
    client, session_factory = client_and_db
    setup = complete_setup(client)
    clinic_id = setup["clinic"]["id"]
    company_id = setup["company"]["id"]

    db = session_factory()
    try:
        user = User(
            company_id=company_id,
            clinic_id=clinic_id,
            username="protected",
            email="protected@example.com",
            password_hash=get_password_hash("secret"),
            role_level=1,
            is_active=True,
        )
        db.add(user)
        db.commit()
    finally:
        db.close()

    trust_token = create_clinic_trust(client, session_factory, clinic_id)
    login = client.post(
        "/api/v1/auth/login/password",
        json={"identifier": "protected", "password": "secret", "clinic_id": clinic_id, "device_id": "device-1"},
        headers={"Authorization": f"Bearer {trust_token}"},
    )
    assert login.status_code == 200
    first_access_token = login.json()["access_token"]

    refresh = client.post("/api/v1/auth/refresh", json={"refresh_token": login.json()["refresh_token"]})
    assert refresh.status_code == 200

    old_me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {first_access_token}"})
    assert old_me.status_code == 401

    logout = client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": f"Bearer {refresh.json()['access_token']}"},
    )
    assert logout.status_code == 200

    logged_out = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {refresh.json()['access_token']}"})
    assert logged_out.status_code == 401


def test_ceo_password_login_does_not_require_clinic_trust(client_and_db):
    client, _ = client_and_db
    complete_setup(client)

    login = client.post(
        "/api/v1/auth/login/password",
        json={"identifier": "owner@example.com", "password": "owner-pass"},
    )

    assert login.status_code == 200
    assert login.json()["user"]["role_level"] >= 4


def test_google_selected_user_rejects_wrong_email(monkeypatch, client_and_db):
    client, session_factory = client_and_db
    setup = complete_setup(client)
    clinic_id = setup["clinic"]["id"]
    company_id = setup["company"]["id"]

    db = session_factory()
    try:
        user = User(
            company_id=company_id,
            clinic_id=clinic_id,
            username="google-user",
            email="selected@example.com",
            role_level=1,
            is_active=True,
        )
        db.add(user)
        db.commit()
        user_id = user.id
    finally:
        db.close()

    trust_token = create_clinic_trust(client, session_factory, clinic_id)
    monkeypatch.setattr(
        auth_endpoint,
        "_verify_google_user",
        lambda access_token, id_token=None: {"email": "wrong@example.com", "name": "Wrong User"},
    )

    response = client.post(
        "/api/v1/auth/login/google",
        json={"access_token": "google-access", "user_id": user_id, "device_id": "device-1"},
        headers={"Authorization": f"Bearer {trust_token}"},
    )

    assert response.status_code == 403
