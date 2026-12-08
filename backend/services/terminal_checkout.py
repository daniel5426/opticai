"""Durable checkout. A possibly dispatched write is recovered by lookup, never replayed."""
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError

from config import settings
from models import Billing, BillingPayment, Client, Clinic, ContactLensOrder, Order, OrderGroup
from security.scope import assert_clinic_scope, get_scoped_billing
from services import terminal_providers as provider
from services.order_group_service import ensure_standalone_group, get_group, group_write
from terminal_payment_models import ACTIVE_STATES, TerminalCheckout, TerminalConnection, TerminalOperation


ISRAEL = ZoneInfo("Asia/Jerusalem")
RECEIPT, INVOICE_RECEIPT = 2, 1
CREDIT = {RECEIPT: 7, INVOICE_RECEIPT: 6}


def now():
    return datetime.now(timezone.utc)


def fail(code, status=409):
    raise HTTPException(status, detail={"code": code})


def eligible(clinic_id):
    return settings.CLINIC_TERMINAL_ENV in provider.PAYPLUS_URL and (
        "*" in configured(settings.CLINIC_TERMINAL_CLINICS) or str(clinic_id) in configured(settings.CLINIC_TERMINAL_CLINICS)
    )


def configured(value):
    return {part.strip() for part in value.split(",") if part.strip()}


def can_charge(clinic_id):
    return settings.CLINIC_TERMINAL_ENABLED and eligible(clinic_id)


def check_document_environment(connection):
    return connection.environment == "production" or connection.account_ref in configured(settings.CLINIC_TERMINAL_SUMIT_TEST_IDS)


def billing_context(db, user, billing_id, *, bind=False):
    billing = get_scoped_billing(db, user, billing_id)
    group = get_group(db, user, billing.order_group_id, lock=bind) if billing.order_group_id else None
    order = None if group else (db.get(Order, billing.order_id) if billing.order_id else db.get(ContactLensOrder, billing.contact_lens_id))
    record = group or order
    if not record or record.deleted_at is not None:
        fail("terminal_order_missing", 404)
    assert_clinic_scope(db, user, record.clinic_id)
    if bind:
        if not group:
            db.refresh(order, with_for_update=True)
            with group_write(db):
                group = ensure_standalone_group(db, order, isinstance(order, ContactLensOrder))
                db.flush()
            db.refresh(group, with_for_update=True)
        db.refresh(billing, with_for_update=True)
    return billing, group, record.clinic_id


def billing_is_reserved(db, billing_id):
    return db.query(TerminalOperation.id).filter_by(billing_id=billing_id).filter(
        TerminalOperation.state.in_(ACTIVE_STATES)).first() is not None


def guard_billing(db, billing_id):
    if billing_is_reserved(db, billing_id):
        fail("terminal_busy")


def guard_group(db, group_id):
    billing_id = db.query(Billing.id).filter_by(order_group_id=group_id).scalar()
    if billing_id is not None:
        guard_billing(db, billing_id)


def protect_payment(db, payment_id):
    if db.query(TerminalOperation.id).filter_by(payment_id=payment_id).first():
        fail("terminal_payment_protected")


def settings_ready(db, checkout):
    if not checkout or not checkout.enabled or checkout.environment != settings.CLINIC_TERMINAL_ENV:
        return False
    sumit = db.get(TerminalConnection, checkout.sumit_id) if checkout.sumit_id else None
    return bool(checkout.payplus_id and checkout.device_uid and checkout.terminal_uid and sumit
                and check_document_environment(sumit))


def payer_payload(db, group, description, email_document):
    payer = db.get(Client, group.payer_client_id) if group.payer_client_id else None
    if not payer or payer.deleted_at is not None:
        fail("terminal_payer_required", 422)
    name = " ".join(part.strip() for part in (payer.first_name, payer.last_name) if part and part.strip())
    if not name:
        fail("terminal_payer_required", 422)
    result = {"Customer": {"Name": name, "ExternalIdentifier": f"opticai-client-{payer.id}"}}
    if payer.email and email_document:
        result["SendByEmail"] = {"EmailAddress": payer.email, "Original": True}
    if description:
        result["Description"] = description
    return result


def operation_view(row):
    return {
        "id": row.id, "original_id": row.original_id, "amount_minor": row.amount_minor,
        "state": row.state, "cancel_requested": row.cancel_requested,
        "document_state": row.document_state, "document_number": row.document_number,
        "document_url": row.document_url, "payment_id": row.payment_id,
        "created_at": row.created_at, "provider_uid": row.provider_uid,
    }


def begin(db, user, billing_id, payload, original_id=None):
    required_role = 3 if original_id else 2
    if (user.role_level or 1) < required_role:
        fail("terminal_forbidden", 403)
    billing, group, clinic_id = billing_context(db, user, billing_id, bind=True)
    key = str(payload.request_key)
    existing = db.query(TerminalOperation).filter_by(company_id=user.company_id, request_key=key).first()
    if existing:
        if (existing.billing_id, existing.original_id, existing.amount_minor) != (billing_id, original_id, payload.amount_minor):
            fail("terminal_conflict")
        return operation_view(existing)
    db.query(Clinic).filter_by(id=clinic_id).with_for_update().one()
    if not can_charge(clinic_id):
        fail("terminal_unavailable")
    if billing.currency != "ILS":
        fail("terminal_currency")
    if billing_is_reserved(db, billing.id):
        fail("terminal_busy")

    checkout = db.get(TerminalCheckout, clinic_id)
    if original_id:
        if not settings.CLINIC_TERMINAL_REFUNDS_ENABLED:
            fail("terminal_refunds_unavailable")
        original = db.query(TerminalOperation).filter_by(
            id=original_id, billing_id=billing_id, clinic_id=clinic_id, company_id=user.company_id,
            original_id=None, state="approved", environment=settings.CLINIC_TERMINAL_ENV).first()
        if not original or not original.provider_uid:
            fail("terminal_payment_missing", 404)
        returned = db.query(func.coalesce(func.sum(TerminalOperation.amount_minor), 0)).filter_by(
            original_id=original.id, state="approved").scalar()
        if payload.amount_minor > original.amount_minor - returned or payload.amount_minor > (provider.minor(billing.prepayment_amount or 0) or 0):
            fail("terminal_amount", 422)
        values = {key: getattr(original, key) for key in ("payplus_id", "sumit_id", "device_uid", "terminal_uid")}
        document_type = CREDIT[original.document_type]
        document_payload = original.document_payload
    else:
        if not settings_ready(db, checkout):
            fail("terminal_unavailable")
        balance = (provider.minor(billing.total_after_discount or 0) or 0) - (provider.minor(billing.prepayment_amount or 0) or 0)
        if payload.amount_minor > balance:
            fail("terminal_amount", 422)
        values = {key: getattr(checkout, key) for key in ("payplus_id", "sumit_id", "device_uid", "terminal_uid")}
        document_type = (RECEIPT if payload.receipt_only else checkout.deposit_document
                         if payload.amount_minor < balance else checkout.final_document)
        document_payload = payer_payload(db, group, checkout.invoice_description if document_type == INVOICE_RECEIPT else None,
                                         payload.email_document)

    operation = TerminalOperation(
        id=str(uuid4()), request_key=key, company_id=user.company_id, clinic_id=clinic_id,
        billing_id=billing.id, user_id=user.id, original_id=original_id,
        environment=settings.CLINIC_TERMINAL_ENV, amount_minor=payload.amount_minor,
        reason=payload.reason if original_id else None, state="queued", work_at=now(),
        document_type=document_type, document_payload=document_payload, **values,
    )
    db.add(operation)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = db.query(TerminalOperation).filter_by(company_id=user.company_id, request_key=key).first()
        if existing and (existing.billing_id, existing.original_id, existing.amount_minor) == (billing_id, original_id, payload.amount_minor):
            return operation_view(existing)
        fail("terminal_busy")
    return operation_view(operation)


def lock_operation(db, operation_id):
    return db.query(TerminalOperation).filter_by(id=operation_id).populate_existing().with_for_update().first()


def settle(db, operation_id, result):
    snapshot = db.get(TerminalOperation, operation_id)
    billing = db.get(Billing, snapshot.billing_id)
    group = None
    if billing.order_group_id:
        group = db.query(OrderGroup).filter_by(id=billing.order_group_id).with_for_update().first()
    db.refresh(billing, with_for_update=True)
    operation = lock_operation(db, operation_id)
    if operation.state not in ACTIVE_STATES:
        db.rollback()
        return
    operation.state, operation.provider_uid = result.state, result.uid
    if result.state == "approved":
        amount = operation.amount_minor * (-1 if operation.original_id else 1)
        operation.paid_at = result.occurred_at or now()
        payment = BillingPayment(billing_id=billing.id, amount=amount / 100, currency="ILS",
                                 paid_at=operation.paid_at.astimezone(ISRAEL).date(),
                                 kind="adjustment" if operation.original_id else "payment")
        with group_write(db):
            billing.prepayment_amount = ((provider.minor(billing.prepayment_amount or 0) or 0) + amount) / 100
            if group:
                group.revision += 1
            db.add(payment)
            db.flush()
            operation.payment_id = payment.id
            operation.document_payload = {**operation.document_payload, "card": result.card}
            operation.document_state, operation.document_work_at = "ready", now()
            db.commit()
        return
    db.commit()


def next_payment(db):
    operation = db.query(TerminalOperation).filter(
        TerminalOperation.state.in_(ACTIVE_STATES), TerminalOperation.work_at <= now(),
    ).order_by(TerminalOperation.work_at).with_for_update(skip_locked=True).first()
    if not operation:
        return False
    dispatch = operation.state == "queued"
    if dispatch and (not can_charge(operation.clinic_id) or operation.environment != settings.CLINIC_TERMINAL_ENV
                     or (operation.original_id and not settings.CLINIC_TERMINAL_REFUNDS_ENABLED)):
        operation.state = "canceled"
        db.commit()
        return True
    operation.state = "sending" if dispatch else "checking"
    operation.work_at = now() + timedelta(seconds=125 if dispatch else 30)
    operation_id = operation.id
    db.commit()
    connection = db.get(TerminalConnection, operation.payplus_id)
    try:
        if dispatch:
            if operation.original_id:
                original = db.get(TerminalOperation, operation.original_id)
                response = provider.refund(connection, operation, original.provider_uid)
            else:
                response = provider.charge(connection, operation)
        else:
            response = provider.lookup(connection, operation)
        result = provider.transaction(response, operation, direct=dispatch)
    except provider.ProviderError:
        result = None

    if result:
        settle(db, operation_id, result)
    elif dispatch:
        row = lock_operation(db, operation_id)
        if row.state == "sending":
            row.state, row.work_at = "checking", now() + timedelta(seconds=5)
        db.commit()
    return True


def document_amount(value, expected):
    amount = provider.minor(value)
    return amount is not None and abs(amount) == expected


def lookup_document(connection, operation):
    date = operation.paid_at.replace(tzinfo=operation.paid_at.tzinfo or timezone.utc).astimezone(ISRAEL).date()
    data = {"DocumentTypes": [operation.document_type], "DateFrom": str(date - timedelta(days=1)),
            "DateTo": str(date + timedelta(days=1))}
    matches = []
    for offset in range(0, 2000, 100):
        response = provider.sumit(connection, "/accounting/documents/list/",
                                  {**data, "Paging": {"StartIndex": offset, "PageSize": 100}})
        matches.extend(row for row in response.get("Documents") or []
                       if row.get("ExternalReference") == operation.id
                       and document_amount(row.get("DocumentValue"), operation.amount_minor))
        if not response.get("HasNextPage"):
            return matches[0] if len(matches) == 1 else None
    return None


def submit_document(connection, operation, original_document_id):
    snapshot = dict(operation.document_payload)
    card = snapshot.pop("card", {"Payments": 1})
    paid_at = operation.paid_at.replace(tzinfo=operation.paid_at.tzinfo or timezone.utc).astimezone(ISRAEL)
    amount = operation.amount_minor / 100
    details = {**snapshot, "Type": operation.document_type, "Currency": 0,
               "Date": paid_at.date().isoformat(), "ExternalReference": operation.id}
    payload = {"Details": details, "Payments": [{"Amount": amount, "Details_CreditCard": card}]}
    if operation.document_type in (INVOICE_RECEIPT, CREDIT[INVOICE_RECEIPT]):
        payload.update(Items=[{"Item": {"Name": details["Description"]}, "UnitPrice": amount, "Quantity": 1}],
                       VATIncluded=True)
    if original_document_id:
        payload["OriginalDocumentID"] = int(original_document_id)
    return provider.sumit(connection, "/accounting/documents/create/", payload)


def safe_document_url(value):
    if not isinstance(value, str):
        return None
    try:
        url = urlsplit(value)
    except ValueError:
        return None
    host = url.hostname or ""
    known_host = host == "sumit.co.il" or host.endswith(".sumit.co.il") or host == "officeguy-live.s3.eu-west-1.amazonaws.com"
    return value if url.scheme == "https" and known_host and not url.username and not url.password else None


def next_document(db):
    operation = db.query(TerminalOperation).filter(
        TerminalOperation.document_state.in_(("ready", "issuing", "checking")),
        TerminalOperation.document_work_at <= now(),
    ).order_by(TerminalOperation.document_work_at).with_for_update(skip_locked=True).first()
    if not operation:
        return False
    connection = db.get(TerminalConnection, operation.sumit_id)
    original = db.get(TerminalOperation, operation.original_id) if operation.original_id else None
    if original and not original.document_id or not check_document_environment(connection):
        operation.document_work_at = now() + timedelta(minutes=5)
        db.commit()
        return True
    original_document_id = original.document_id if original else None
    issue = operation.document_state == "ready"
    operation.document_state = "issuing" if issue else "checking"
    operation.document_work_at = now() + timedelta(seconds=90)
    operation_id = operation.id
    db.commit()

    result, rejected = None, False
    try:
        result = submit_document(connection, operation, original_document_id) if issue else lookup_document(connection, operation)
    except provider.ProviderError as exc:
        rejected = issue and exc.rejected
    row = lock_operation(db, operation_id)
    if row.document_state not in ("issuing", "checking"):
        db.rollback()
        return True
    if result and result.get("DocumentID") and result.get("DocumentNumber"):
        row.document_state = "issued"
        row.document_id = str(result["DocumentID"])
        row.document_number = str(result["DocumentNumber"])
        row.document_url = safe_document_url(result.get("DocumentDownloadURL"))
    elif rejected:
        row.document_state = "rejected"
    else:
        row.document_state = "checking"
        row.document_work_at = now() + timedelta(seconds=30 if issue else 180)
    db.commit()
    return True
