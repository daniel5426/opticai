"""Authenticated clinic configuration and order terminal operations."""
import hashlib
import json
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field, SecretStr
from sqlalchemy import or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from auth import encrypt_secret, get_current_user
from config import settings
from database import get_db
from models import Clinic, User
from security.scope import assert_clinic_scope
from services import terminal_checkout as checkout
from services import terminal_providers as provider
from terminal_payment_models import ACTIVE_STATES, TerminalCheckout, TerminalConnection, TerminalOperation


router = APIRouter(prefix="/terminal-payments", tags=["terminal-payments"])


class PayPlusSetup(BaseModel):
    api_key: SecretStr | None = None
    secret_key: SecretStr | None = None
    connection_id: int | None = None
    device_uid: UUID | None = None


class SumitSetup(BaseModel):
    organization_id: int = Field(gt=0)
    private_key: SecretStr


class Policy(BaseModel):
    enabled: bool
    deposit_document: int = Field(ge=1, le=2)
    final_document: int = Field(ge=1, le=2)
    invoice_description: str = Field(default="", max_length=100)


class Payment(BaseModel):
    amount_minor: int = Field(gt=0, le=100_000_000, strict=True)
    request_key: UUID
    receipt_only: bool = False
    email_document: bool = False


class Refund(BaseModel):
    amount_minor: int = Field(gt=0, le=100_000_000, strict=True)
    request_key: UUID
    reason: str = Field(min_length=1, max_length=250)


def admin(db, user, clinic_id):
    if (user.role_level or 1) < 3:
        checkout.fail("terminal_forbidden", 403)
    assert_clinic_scope(db, user, clinic_id)


def has_pending_operation(db, clinic_id):
    return db.query(TerminalOperation.id).filter_by(clinic_id=clinic_id).filter(
        TerminalOperation.state.in_(ACTIVE_STATES)
    ).first() is not None


def config_for_write(db, user, clinic_id, *, allow_rotation=False):
    admin(db, user, clinic_id)
    if not checkout.eligible(clinic_id):
        checkout.fail("terminal_unavailable")
    clinic = db.query(Clinic).filter_by(id=clinic_id).with_for_update().one()
    if not allow_rotation and has_pending_operation(db, clinic_id):
        checkout.fail("terminal_busy")
    config = db.get(TerminalCheckout, clinic_id)
    if config and config.environment != settings.CLINIC_TERMINAL_ENV:
        checkout.fail("terminal_environment_changed")
    if not config:
        config = TerminalCheckout(clinic_id=clinic_id, environment=settings.CLINIC_TERMINAL_ENV)
        db.add(config)
        db.flush()
    return clinic, config


def save(db):
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        checkout.fail("terminal_connection_in_use")


def api_key(secret):
    value = secret.get_secret_value().strip() if secret else ""
    if not value or len(value) > 1024:
        checkout.fail("terminal_invalid_credentials", 422)
    return value


def store_connection(db, clinic, provider_name, reference, label, secrets):
    row = db.query(TerminalConnection).filter_by(
        company_id=clinic.company_id, provider=provider_name,
        environment=settings.CLINIC_TERMINAL_ENV, account_ref=reference,
    ).first()
    if row and row.owner_clinic_id != clinic.id:
        checkout.fail("terminal_connection_in_use")
    if not row:
        row = TerminalConnection(company_id=clinic.company_id, owner_clinic_id=clinic.id,
                                 provider=provider_name, environment=settings.CLINIC_TERMINAL_ENV,
                                 account_ref=reference, encrypted_credentials="", label=label)
        db.add(row)
    row.label = label
    row.encrypted_credentials = encrypt_secret(json.dumps(secrets))
    db.flush()
    return row


@router.get("/settings/{clinic_id}")
def get_settings(clinic_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    admin(db, user, clinic_id)
    if not checkout.eligible(clinic_id):
        return {"available": False}
    config = db.get(TerminalCheckout, clinic_id)
    if config and config.environment != settings.CLINIC_TERMINAL_ENV:
        return {"available": False}
    account = db.get(TerminalConnection, config.sumit_id) if config and config.sumit_id else None
    query = db.query(TerminalConnection).filter_by(company_id=user.company_id, provider="payplus",
                                                  environment=settings.CLINIC_TERMINAL_ENV)
    if (user.role_level or 1) < 4:
        query = query.filter(or_(TerminalConnection.owner_clinic_id == clinic_id,
                                 TerminalConnection.id == (config.payplus_id if config else None)))
    connections = [{"id": row.id, "label": row.label} for row in query.order_by(TerminalConnection.id).all()]
    return {
        "available": True, "live": settings.CLINIC_TERMINAL_ENV == "production",
        "enabled": bool(config and config.enabled),
        "payplus_id": config.payplus_id if config else None, "device_uid": config.device_uid if config else None,
        "device_label": config.device_label if config else None, "connections": connections,
        "sumit_label": account.label if account else None,
        "deposit_document": config.deposit_document if config else 2, "final_document": config.final_document if config else 2,
        "invoice_description": config.invoice_description if config else None,
    }


@router.put("/settings/{clinic_id}/payplus")
def connect_payplus(clinic_id: int, body: PayPlusSetup, db: Session = Depends(get_db),
                    user: User = Depends(get_current_user)):
    clinic, config = config_for_write(db, user, clinic_id, allow_rotation=True)
    if body.connection_id:
        candidate = db.query(TerminalConnection).filter_by(
            id=body.connection_id, company_id=clinic.company_id, provider="payplus", environment=config.environment,
        ).first()
        if not candidate or ((user.role_level or 1) < 4 and candidate.owner_clinic_id != clinic_id
                             and config.payplus_id != candidate.id):
            checkout.fail("terminal_forbidden", 403)
        secrets = None
    else:
        secrets = {"key": api_key(body.api_key), "secret": api_key(body.secret_key)}
        candidate = TerminalConnection(environment=config.environment, encrypted_credentials=encrypt_secret(json.dumps(secrets)))
    try:
        if not body.device_uid:
            found = provider.devices(candidate)
            return {"devices": found}
        device = str(body.device_uid)
        terminal_uid, label = provider.verify_device(candidate, device)
    except provider.ProviderError as exc:
        checkout.fail("terminal_device_unavailable" if body.device_uid else
                      "terminal_invalid_credentials" if exc.rejected else "terminal_provider_unavailable", 422)

    same_device = (config.device_uid, config.terminal_uid) == (device, terminal_uid)
    old = db.get(TerminalConnection, config.payplus_id) if config.payplus_id else None
    rotating = bool(secrets and old and old.owner_clinic_id == clinic.id and same_device)
    if not rotating and has_pending_operation(db, clinic_id):
        checkout.fail("terminal_busy")
    if rotating:
        # Preserve the connection ID so checks and refunds use the new credentials.
        old.encrypted_credentials = candidate.encrypted_credentials
        candidate = old
    elif secrets:
        reference = hashlib.sha256(secrets["key"].encode()).hexdigest()
        candidate = store_connection(db, clinic, "payplus", reference, clinic.name, secrets)
    config.payplus_id = candidate.id
    config.device_uid, config.device_label, config.terminal_uid = device, label, terminal_uid
    if not rotating:
        config.enabled = False
    save(db)
    return get_settings(clinic_id, db, user)


@router.put("/settings/{clinic_id}/sumit")
def connect_sumit(clinic_id: int, body: SumitSetup, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    clinic, config = config_for_write(db, user, clinic_id)
    secrets = {"CompanyID": body.organization_id, "APIKey": api_key(body.private_key)}
    reference = str(body.organization_id)
    candidate = TerminalConnection(environment=config.environment, account_ref=reference,
                                   encrypted_credentials=encrypt_secret(json.dumps(secrets)))
    if not checkout.check_document_environment(candidate):
        checkout.fail("terminal_test_organization", 422)
    try:
        business = provider.sumit(candidate, "/website/companies/getdetails/").get("Company") or {}
        provider.sumit(candidate, "/accounting/documents/list/",
                       {"Paging": {"StartIndex": 0, "PageSize": 10}})
        if not business.get("Name"):
            raise provider.ProviderError(rejected=True)
    except provider.ProviderError as exc:
        checkout.fail("terminal_sumit_unavailable" if exc.rejected else "terminal_provider_unavailable", 422)
    existing = db.query(TerminalConnection).filter_by(
        company_id=clinic.company_id, provider="sumit", environment=config.environment, account_ref=reference
    ).first()
    if existing and existing.owner_clinic_id != clinic.id:
        if (user.role_level or 1) < 4:
            checkout.fail("terminal_connection_in_use")
        existing.encrypted_credentials = candidate.encrypted_credentials
        connection = existing
    else:
        connection = store_connection(db, clinic, "sumit", reference, str(business["Name"])[:200], secrets)
    config.sumit_id, config.enabled = connection.id, False
    save(db)
    return get_settings(clinic_id, db, user)


@router.put("/settings/{clinic_id}/policy")
def update_policy(clinic_id: int, body: Policy, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    _, config = config_for_write(db, user, clinic_id)
    description = body.invoice_description.strip()
    if 1 in (body.deposit_document, body.final_document) and not description:
        checkout.fail("terminal_description_required", 422)
    config.enabled = body.enabled
    if body.enabled and not checkout.settings_ready(db, config):
        checkout.fail("terminal_unavailable")
    config.deposit_document, config.final_document = body.deposit_document, body.final_document
    config.invoice_description = description or None
    save(db)
    return get_settings(clinic_id, db, user)


@router.delete("/settings/{clinic_id}/{name}")
def disconnect(clinic_id: int, name: str, db: Session = Depends(get_db),
               user: User = Depends(get_current_user)):
    _, config = config_for_write(db, user, clinic_id)
    if name == "payplus":
        config.payplus_id = config.device_uid = config.device_label = config.terminal_uid = None
    elif name == "sumit":
        config.sumit_id = None
    else:
        checkout.fail("terminal_unavailable", 404)
    config.enabled = False
    save(db)
    return get_settings(clinic_id, db, user)


@router.get("/billing/{billing_id}")
def history(billing_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    billing, _, clinic_id = checkout.billing_context(db, user, billing_id)
    config = db.get(TerminalCheckout, clinic_id) if checkout.eligible(clinic_id) else None
    operations = db.query(TerminalOperation).filter_by(billing_id=billing_id, clinic_id=clinic_id,
                                                       company_id=user.company_id).order_by(
                                                           TerminalOperation.created_at.desc()).all()
    return {
        "charge_enabled": bool((user.role_level or 1) >= 2 and billing.currency == "ILS"
                               and checkout.can_charge(clinic_id) and checkout.settings_ready(db, config)),
        "refund_enabled": bool((user.role_level or 1) >= 3 and checkout.can_charge(clinic_id)
                               and settings.CLINIC_TERMINAL_REFUNDS_ENABLED),
        "manage_documents": (user.role_level or 1) >= 3,
        "device_label": config.device_label if config else None,
        "balance_minor": (provider.minor(billing.total_after_discount or 0) or 0)
                         - (provider.minor(billing.prepayment_amount or 0) or 0),
        "operations": [checkout.operation_view(item) for item in operations],
    }


@router.post("/billing/{billing_id}/charges", status_code=202)
def charge(billing_id: int, body: Payment, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return checkout.begin(db, user, billing_id, body)


@router.post("/billing/{billing_id}/refunds/{original_id}", status_code=202)
def refund(billing_id: int, original_id: UUID, body: Refund, db: Session = Depends(get_db),
           user: User = Depends(get_current_user)):
    if not body.reason.strip():
        checkout.fail("terminal_reason_required", 422)
    return checkout.begin(db, user, billing_id, body, str(original_id))


def scoped_operation(db, user, operation_id):
    operation = checkout.lock_operation(db, str(operation_id))
    if not operation or operation.company_id != user.company_id:
        checkout.fail("terminal_payment_missing", 404)
    assert_clinic_scope(db, user, operation.clinic_id)
    return operation


@router.post("/operations/{operation_id}/cancel", status_code=202)
def cancel(operation_id: UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if (user.role_level or 1) < 2:
        checkout.fail("terminal_forbidden", 403)
    operation = scoped_operation(db, user, operation_id)
    if operation.original_id or operation.state not in ACTIVE_STATES:
        checkout.fail("terminal_cancel_unavailable")
    if operation.state == "queued":
        operation.state = "canceled"
        db.commit()
        return checkout.operation_view(operation)
    if operation.cancel_requested:
        return checkout.operation_view(operation)
    operation.cancel_requested = True
    try:
        provider.cancel(db.get(TerminalConnection, operation.payplus_id), operation)
    except provider.ProviderError:
        pass  # Lookup remains authoritative after a lost cancellation response.
    # Hold the reservation until the cancel request returns. This prevents a late
    # device-wide cancellation from canceling the next customer's payment.
    if operation.state == "checking":
        operation.work_at = checkout.now()
    db.commit()
    return checkout.operation_view(operation)


@router.post("/operations/{operation_id}/document", status_code=202)
def check_document(operation_id: UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if (user.role_level or 1) < 3:
        checkout.fail("terminal_forbidden", 403)
    operation = scoped_operation(db, user, operation_id)
    if operation.document_state == "rejected":
        operation.document_state = "ready"
    elif operation.document_state != "checking":
        return checkout.operation_view(operation)
    operation.document_work_at = checkout.now()
    db.commit()
    return checkout.operation_view(operation)


def wake_from_callback(db, operation_id, raw, payload, signature, user_agent):
    operation = db.get(TerminalOperation, str(operation_id))
    if not operation:
        raise HTTPException(404)
    connection = db.get(TerminalConnection, operation.payplus_id)
    try:
        secret = provider.credentials(connection)["secret"]
    except provider.ProviderError:
        raise HTTPException(503) from None
    if not provider.valid_callback(secret, raw, payload, signature, user_agent):
        raise HTTPException(403)
    # A callback accelerates the authoritative lookup and never posts a ledger entry itself.
    operation = checkout.lock_operation(db, str(operation_id))
    if operation.state == "checking":
        operation.work_at = checkout.now()
        db.commit()


@router.api_route("/webhook/{operation_id}", methods=["GET", "POST"], status_code=204)
async def webhook(operation_id: UUID, request: Request, db: Session = Depends(get_db)):
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > 64 * 1024:
            raise HTTPException(413)
        raw.extend(chunk)
    try:
        payload = json.loads(raw) if raw else dict(request.query_params)
    except ValueError:
        raise HTTPException(400) from None
    if not isinstance(payload, dict):
        raise HTTPException(400)
    await run_in_threadpool(wake_from_callback, db, operation_id, raw, payload,
                            request.headers.get("hash"), request.headers.get("user-agent"))
    return Response(status_code=204)
