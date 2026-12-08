from datetime import timedelta
import os
from uuid import uuid4
import threading
from concurrent.futures import ThreadPoolExecutor

from fastapi import HTTPException
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from auth import get_current_user
from config import settings
from database import get_db
from EndPoints.terminal_payments import Payment
from main import app
from models import Base, Billing, BillingPayment, Client, Clinic, Company, OrderGroup, User
from services import terminal_checkout as checkout
from services import terminal_providers as providers
from terminal_payment_models import TerminalConnection, TerminalOperation


DEVICE = "249ed3e7-04b1-4bce-a17c-e0caf4a6ceba"
TERMINAL = "14c49633-28d7-4d0a-9561-57237696d263"


def approval(operation, *, kind="Charge", code="000", reference=None):
    return {"results": {"status": "success", "code": 0}, "data": [{
        "transaction": {"transaction_uid": str(uuid4()), "transaction_type": kind, "status_code": code,
                        "currency": "ILS", "amount": operation.amount_minor / 100,
                        "more_info": reference or operation.id},
        "data": {"terminal_uid": TERMINAL, "card_information": {"four_digits": "1234", "token": "discard"}},
    }]}


def fixtures(engine):
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, autoflush=False)
    with factory() as db:
        company = Company(name="Checkout Test", owner_full_name="Test")
        db.add(company)
        db.flush()
        clinic = Clinic(company_id=company.id, name="Test clinic", unique_id="checkout-test")
        db.add(clinic)
        db.flush()
        payer = Client(company_id=company.id, clinic_id=clinic.id, first_name="Test payer")
        manager = User(company_id=company.id, clinic_id=clinic.id, role_level=3, username="manager")
        worker = User(company_id=company.id, clinic_id=clinic.id, role_level=2, username="cashier")
        db.add_all([payer, manager, worker])
        db.flush()
        group = OrderGroup(clinic_id=clinic.id, payer_client_id=payer.id)
        db.add(group)
        db.flush()
        bill = Billing(order_group_id=group.id, total_after_discount=100, prepayment_amount=0, currency="ILS")
        db.add(bill)
        db.commit()
        return factory, clinic.id, manager.id, worker.id, bill.id


@pytest.fixture
def clinic(monkeypatch, request):
    url = request.param if hasattr(request, "param") else "sqlite:///:memory:"
    options = {"poolclass": StaticPool, "connect_args": {"check_same_thread": False}} if url.startswith("sqlite") else {}
    engine = create_engine(url, **options)
    if engine.dialect.name == "sqlite":
        @event.listens_for(engine, "connect")
        def foreign_keys(connection, _record):
            connection.execute("PRAGMA foreign_keys=ON")
    factory, clinic_id, manager_id, worker_id, bill_id = fixtures(engine)
    monkeypatch.setattr(settings, "CLINIC_TERMINAL_ENV", "staging")
    monkeypatch.setattr(settings, "CLINIC_TERMINAL_CLINICS", str(clinic_id))
    monkeypatch.setattr(settings, "CLINIC_TERMINAL_ENABLED", True)
    monkeypatch.setattr(settings, "CLINIC_TERMINAL_REFUNDS_ENABLED", True)
    monkeypatch.setattr(settings, "CLINIC_TERMINAL_SUMIT_TEST_IDS", "13")
    monkeypatch.setattr(providers, "verify_device", lambda connection, device: (TERMINAL, "Counter"))
    who = [manager_id]

    def db_override():
        with factory() as db:
            yield db

    def user_override():
        with factory() as db:
            return db.get(User, who[0])

    monkeypatch.setitem(app.dependency_overrides, get_db, db_override)
    monkeypatch.setitem(app.dependency_overrides, get_current_user, user_override)
    client = TestClient(app)
    calls = []

    def sumit(_connection, path, payload=None):
        calls.append((path, payload))
        if path.endswith("/getdetails/"):
            return {"Company": {"Name": "Test issuer"}}
        return {"Documents": []}

    monkeypatch.setattr(providers, "sumit", sumit)
    path = f"/api/v1/terminal-payments/settings/{clinic_id}"
    assert client.put(path + "/payplus", json={
        "api_key": "test-api-key", "secret_key": "test-payplus-secret", "device_uid": DEVICE,
    }).status_code == 200
    assert client.put(path + "/sumit", json={"organization_id": 13, "private_key": "test-sumit-secret"}).status_code == 200
    result = client.put(path + "/policy", json={"enabled": True, "deposit_document": 2, "final_document": 1,
                                               "invoice_description": "Glasses"})
    assert result.status_code == 200
    assert not any("secret" in str(value) for value in result.json().values())
    assert [item[0] for item in calls] == ["/website/companies/getdetails/", "/accounting/documents/list/"]
    yield factory, clinic_id, manager_id, worker_id, bill_id, client, who
    engine.dispose()


def test_charge_recovery_never_dispatches_twice_and_recovers_receipt(clinic, monkeypatch):
    factory, _, manager, worker, bill_id, client, who = clinic
    who[0] = worker
    path = f"/api/v1/terminal-payments/billing/{bill_id}"
    query = {"request_key": str(uuid4()), "amount_minor": 4500, "receipt_only": True}
    assert client.get(path).json()["charge_enabled"] is True
    response = client.post(path + "/charges", json=query)
    assert response.status_code == 202
    operation_id = response.json()["id"]
    assert client.post(path + "/charges", json=query).json()["id"] == operation_id
    assert client.post(path + "/charges", json={**query, "request_key": str(uuid4())}).status_code == 409
    writes = []

    def charge(_connection, operation):
        writes.append(operation.id)
        raise providers.ProviderError()

    monkeypatch.setattr(providers, "charge", charge)
    monkeypatch.setattr(providers, "lookup", lambda conn, op: approval(op))
    with factory() as db:
        assert checkout.next_payment(db)
        operation = db.get(TerminalOperation, operation_id)
        assert operation.state == "checking"
        operation.work_at = checkout.now() - timedelta(seconds=1)
        db.commit()
        assert checkout.next_payment(db)
        assert writes == [operation_id]
        assert db.get(Billing, bill_id).prepayment_amount == 45
        assert db.query(BillingPayment).one().kind == "payment"
        assert db.get(TerminalOperation, operation_id).document_state == "ready"
        assert not checkout.next_payment(db)

    create_calls = []

    def sumit(_connection, path, payload):
        if path.endswith("/create/"):
            create_calls.append(payload)
            raise providers.ProviderError()
        return {"Documents": [{"DocumentID": 345, "DocumentNumber": 45,
                               "DocumentValue": 45, "ExternalReference": operation_id,
                               "DocumentDownloadURL": "https://app.sumit.co.il/document/45"}]}

    monkeypatch.setattr(providers, "sumit", sumit)
    with factory() as db:
        checkout.next_document(db)
        assert create_calls[0]["Payments"] == [{"Amount": 45, "Details_CreditCard": {"Payments": 1, "Last4Digits": "1234"}}]
        operation = db.get(TerminalOperation, operation_id)
        assert operation.document_state == "checking"
        operation.document_work_at = checkout.now() - timedelta(seconds=1)
        db.commit()
        checkout.next_document(db)
        assert db.get(TerminalOperation, operation_id).document_number == "45"
        assert len(create_calls) == 1

    who[0] = manager
    payment_id = client.get(path).json()["operations"][0]["payment_id"]
    assert client.delete(f"/api/v1/billing/{bill_id}/payments/{payment_id}").status_code == 409


def test_refund_is_linked_and_uses_credit_document(clinic, monkeypatch):
    factory, _, manager, worker, bill_id, client, who = clinic
    path = f"/api/v1/terminal-payments/billing/{bill_id}"
    response = client.post(path + "/charges", json={"request_key": str(uuid4()), "amount_minor": 10000})
    charge = response.json()
    documents = []

    def sumit(_connection, path, payload):
        documents.append(payload)
        return {"DocumentID": 90 + len(documents), "DocumentNumber": 10 + len(documents)}

    monkeypatch.setattr(providers, "sumit", sumit)
    monkeypatch.setattr(providers, "charge", lambda conn, op: approval(op))
    monkeypatch.setattr(providers, "refund", lambda conn, op, original: approval(op, kind="Refund"))
    with factory() as db:
        checkout.next_payment(db)
        checkout.next_document(db)
    refund_path = path + f"/refunds/{charge['id']}"
    payload = {"request_key": str(uuid4()), "amount_minor": 2500, "reason": "Test return"}
    who[0] = worker
    assert client.post(refund_path, json=payload).status_code == 403
    who[0] = manager
    assert client.post(refund_path, json=payload).status_code == 202
    with factory() as db:
        checkout.next_payment(db)
        checkout.next_document(db)
        assert db.get(Billing, bill_id).prepayment_amount == 75
        assert sorted(item.amount for item in db.query(BillingPayment)) == [-25, 100]
    assert documents[0]["Details"]["Type"] == 1
    assert documents[1]["Details"]["Type"] == 6
    assert documents[1]["OriginalDocumentID"] == 91
    assert client.post(refund_path, json={**payload, "request_key": str(uuid4()), "amount_minor": 7501}).status_code == 422


def test_cancel_unsent_operation(clinic):
    factory, _, _, _, bill_id, client, _ = clinic
    path = f"/api/v1/terminal-payments/billing/{bill_id}"
    data = client.post(path + "/charges", json={"request_key": str(uuid4()), "amount_minor": 1000}).json()
    response = client.post(f"/api/v1/terminal-payments/operations/{data['id']}/cancel")
    assert response.status_code == 202
    with factory() as db:
        assert db.get(TerminalOperation, data["id"]).state == "canceled"
        assert not checkout.next_payment(db)


def test_response_from_wrong_reference_does_not_post(clinic, monkeypatch):
    factory, _, _, _, bill_id, client, _ = clinic
    path = f"/api/v1/terminal-payments/billing/{bill_id}"
    charge = client.post(path + "/charges", json={"request_key": str(uuid4()), "amount_minor": 1000}).json()
    monkeypatch.setattr(providers, "charge", lambda conn, op: approval(op, reference=str(uuid4())))
    with factory() as db:
        checkout.next_payment(db)
        assert db.get(TerminalOperation, charge["id"]).state == "checking"
        assert db.query(BillingPayment).count() == 0


POSTGRES_URL = os.environ.get("TEST_TERMINAL_DATABASE_URL")


@pytest.mark.skipif(not POSTGRES_URL, reason="Requires a disposable local PostgreSQL database")
@pytest.mark.parametrize("clinic", [POSTGRES_URL], indirect=True)
def test_two_postgres_sessions_cannot_reserve_the_same_order(clinic):
    factory, _, manager, _, bill_id, _, _ = clinic
    start = threading.Barrier(2)

    def try_charge():
        with factory() as db:
            user = db.get(User, manager)
            start.wait(timeout=10)
            try:
                checkout.begin(db, user, bill_id, Payment(request_key=uuid4(), amount_minor=1000))
                return "queued"
            except HTTPException as exc:
                return exc.detail["code"]

    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(try_charge) for _ in range(2)]
        assert sorted(future.result(timeout=15) for future in futures) == ["queued", "terminal_busy"]


def test_callback_authentication_and_scope(clinic, monkeypatch):
    import base64
    import hmac

    factory, clinic_id, _, _, bill_id, client, who = clinic
    path = f"/api/v1/terminal-payments/billing/{bill_id}"
    charge = client.post(path + "/charges", json={"request_key": str(uuid4()), "amount_minor": 1000}).json()
    monkeypatch.setattr(providers, "charge", lambda conn, op: {})
    with factory() as db:
        checkout.next_payment(db)
        connection = db.query(TerminalConnection).filter_by(provider="payplus").one()
        assert "test-payplus-secret" not in connection.encrypted_credentials
        other = Clinic(company_id=connection.company_id, name="Other branch", unique_id="other-checkout")
        db.add(other)
        db.flush()
        manager = User(company_id=connection.company_id, clinic_id=other.id, role_level=3, username="other-manager")
        db.add(manager)
        db.commit()
        who[0] = manager.id
    assert client.get(path).status_code == 403
    assert client.get(f"/api/v1/terminal-payments/settings/{clinic_id}").status_code == 403

    webhook = f"/api/v1/terminal-payments/webhook/{charge['id']}"
    raw = b'{"test":"checkout"}'
    headers = {"user-agent": "PayPlus", "hash": "invalid"}
    assert client.post(webhook, content=raw, headers=headers).status_code == 403
    headers["hash"] = base64.b64encode(hmac.digest(b"test-payplus-secret", raw, "sha256")).decode()
    assert client.post(webhook, content=raw, headers=headers).status_code == 204
    assert client.post(webhook, content=raw, headers=headers).status_code == 204
    with factory() as db:
        assert db.get(TerminalOperation, charge["id"]).state == "checking"
        assert db.query(BillingPayment).count() == 0


def test_payplus_discovery_handles_the_documented_terminal_array(monkeypatch):
    def payplus(_connection, path, **kwargs):
        if path == "/MyTerminals":
            return [{"uuid": TERMINAL, "name_terminal": "Counter", "status": True}]
        assert path == "/Device/List"
        if kwargs["params"].get("terminal_uid"):
            assert kwargs["params"]["terminal_uid"] == TERMINAL
        return {"results": {"status": "success", "code": 0},
                "data": [{"terminal_uid": TERMINAL, "device_uid": DEVICE, "device_name": "Reader 1"}]}

    monkeypatch.setattr(providers, "payplus", payplus)
    assert providers.devices(None) == [{"terminal_uid": TERMINAL, "uid": DEVICE, "label": "Reader 1"}]
    assert providers.verify_device(None, DEVICE) == (TERMINAL, "Reader 1")
    with pytest.raises(providers.ProviderError):
        providers.verify_device(None, str(uuid4()))
