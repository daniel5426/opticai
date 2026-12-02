"""Allpay promo checkouts. Payment tracking never changes subscription access."""
import hashlib
import hmac
from datetime import timedelta

from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError

from billing_receipt_models import BillingPromo, BillingReceipt, now, uid
from config import settings
from models import Company
from services import allpay, billing_receipts as receipts


def reject(code, status=409):
    raise HTTPException(status, detail={"code": code})


def dashboard_secret(identifier):
    secret = settings.BILLING_PROMO_DASHBOARD_SECRET
    if len(secret) < 32:
        return None
    return hmac.new(secret.encode(), identifier.encode(), hashlib.sha256).hexdigest()


def dashboard_available(test_mode):
    return bool(dashboard_secret("configuration-check") and (test_mode or settings.BILLING_PROMO_DASHBOARD_LIVE_ENABLED))


def callback_url(promo):
    base = settings.MESSAGING_PAYMENT_PUBLIC_URL if promo.test_mode else None
    return (base or settings.API_PUBLIC_URL).rstrip("/") + settings.API_V1_STR + (
        "/subscriptions/webhooks/allpay/promos/" + promo.id
    )


def provider_options(promo):
    return {"test_mode": promo.test_mode, "integration_login": promo.provider_login}


def public(promo):
    result = {key: getattr(promo, key) for key in (
        "id", "source", "description", "amount_minor", "schedule", "charge_count",
        "status", "checkout_url", "dashboard_ref", "test_mode", "created_at",
    )}
    if promo.source == "dashboard":
        result.update(callback_url=callback_url(promo), webhook_secret=dashboard_secret(promo.id))
    return result


def create(db, company_id, values, actor_id):
    if not settings.BILLING_PROMO_ENABLED:
        reject("promo_disabled", 503)
    company = db.query(Company).filter_by(id=company_id).with_for_update().first()
    if not company:
        reject("customer_not_found", 404)
    existing = db.query(BillingPromo).filter_by(company_id=company_id, request_key=values["request_key"]).first()
    if existing:
        if any(getattr(existing, key) != value for key, value in values.items()):
            reject("request_conflict")
        if existing.test_mode != settings.ALLPAY_TEST_MODE:
            reject("payment_environment_mismatch")
        if existing.status == "creating" and receipts.aware(existing.created_at) > now() - timedelta(minutes=2):
            reject("payment_reconciling")
        if existing.status not in ("creating", "uncertain", "failed"):
            return existing
        row = existing
    else:
        provider_login = None
        if values["source"] == "dashboard":
            if not dashboard_available(settings.ALLPAY_TEST_MODE):
                reject("dashboard_promo_not_configured", 503)
            if db.query(BillingPromo).filter_by(dashboard_ref=values["dashboard_ref"]).first():
                reject("dashboard_link_already_enrolled")
        else:
            # Standalone links need Allpay to collect the payer's name and email.
            provider_login = settings.MESSAGING_ALLPAY_API_LOGIN
            if (settings.MESSAGING_ALLPAY_CHECKOUT_MODE != "redirect" or not provider_login
                    or not settings.MESSAGING_ALLPAY_API_KEY or provider_login == settings.ALLPAY_API_LOGIN
                    or settings.MESSAGING_ALLPAY_TEST_MODE != settings.ALLPAY_TEST_MODE):
                reject("payment_unavailable", 503)
        row = BillingPromo(id=uid(), company_id=company_id, test_mode=settings.ALLPAY_TEST_MODE,
                           provider_login=provider_login,
                           status="awaiting_webhook" if values["source"] == "dashboard" else "creating", **values)
        db.add(row)
        from services.saas_billing import audit

        audit(db, company_id, actor_id, "promo_created", "Owner configured a promotional payment link",
              {}, {"promo_id": row.id, "source": row.source, "amount_minor": row.amount_minor,
                   "schedule": row.schedule, "charge_count": row.charge_count, "test_mode": row.test_mode})
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        reject("request_conflict")
    if row.source == "dashboard":
        return row

    payload = {
        "order_id": row.id, "items": [{"name": row.description, "qty": 1, "price": row.amount_minor / 100, "vat": 1}],
        "currency_display": "ILS", "currency_payment": "ILS", "webhook_url": callback_url(row),
        "expire": int((receipts.aware(row.created_at) + timedelta(days=7)).timestamp()),
    }
    if row.schedule != "once":
        payload.update(show_bit=0, show_applepay=0, show_googlepay=0, subscription={
            "start_type": 1, "end_type": 3 if row.charge_count else 1,
            **({"end_n": row.charge_count} if row.charge_count else {}),
        })
    try:
        result = allpay.request("getpayment", payload, api_version="api16", **provider_options(row))
        if str(result.get("test_mode")) != str(int(row.test_mode)):
            raise allpay.AllpayError("payment_environment_mismatch", uncertain=True)
        url = result.get("payment_url")
        if not isinstance(url, str) or not url.startswith("https://allpay.to/"):
            raise allpay.AllpayError("unexpected_checkout", uncertain=True)
        row = db.query(BillingPromo).filter_by(id=row.id).with_for_update().populate_existing().one()
        row.checkout_url = url
        if row.status in ("creating", "uncertain", "failed"):
            row.status = "open"
    except allpay.AllpayError as exc:
        row = db.query(BillingPromo).filter_by(id=row.id).with_for_update().populate_existing().one()
        if row.status in ("creating", "uncertain", "failed"):
            row.status = "uncertain" if exc.uncertain else "failed"
        db.commit()
        reject("payment_reconciling" if exc.uncertain else "payment_unavailable", 503)
    db.commit()
    return row


def receive(db, promo_id, payload):
    promo = db.query(BillingPromo).filter_by(id=promo_id).with_for_update().first()
    if not promo:
        reject("promo_not_found", 404)
    if promo.source == "dashboard":
        if not dashboard_available(promo.test_mode):
            reject("dashboard_promo_not_configured", 503)
        key = dashboard_secret(promo.id)
        signature = payload.get("sign")
        valid = key and isinstance(signature, str) and hmac.compare_digest(allpay.signature(payload, key), signature)
    else:
        valid = allpay.verify(payload, integration_login=promo.provider_login) and str(payload.get("order_id")) == promo.id
    if not valid:
        reject("invalid_signature", 400)
    if promo.test_mode != settings.ALLPAY_TEST_MODE or (
        "test_mode" in payload and str(payload["test_mode"]) != str(int(promo.test_mode))
    ):
        reject("payment_environment_mismatch")
    if promo.source == "dashboard":
        return receive_dashboard(db, promo, payload)
    if str(payload.get("status")) == "0":
        return {"received": True}

    today = now().astimezone(receipts.ISRAEL).date()
    anchor = (receipts.paid_time(payload) or now()).astimezone(receipts.ISRAEL).date()
    params = {"date_from": str(anchor - timedelta(days=1)), "date_to": str(min(today, anchor + timedelta(days=1)))}
    params["order_id"] = promo.id
    try:
        rows = [row for row in receipts.provider_transactions(params, test_mode=promo.test_mode, provider_login=promo.provider_login)
                if row.get("order_id") == promo.id]
    except allpay.AllpayError as exc:
        raise HTTPException(503, detail={"code": "reconciliation_pending"}) from exc
    if not rows and str(payload.get("status")) in ("1", "3", "4"):
        reject("reconciliation_pending", 503)
    for row in sorted(rows, key=lambda item: item.get("type") != "payment"):
        if row.get("type") in ("payment", "refund") and not record_transaction(db, promo, row):
            reject("payment_mismatch", 409)
    db.commit()
    return {"received": True}


def receive_dashboard(db, promo, payload):
    # Dashboard transactions are outside the API login export. Only a signed,
    # complete event can prove the identity of a charge or refund.
    if not payload.get("transaction_id") or not receipts.paid_time(payload) or payload.get("currency_payment") != "ILS":
        promo.status = "verification_required"
        db.commit()
        return {"received": True, "verification_required": True}
    if payload.get("paypage_id") is not None and str(payload["paypage_id"]) != promo.dashboard_ref:
        reject("payment_mismatch", 400)
    if str(payload.get("test_mode")) != str(int(promo.test_mode)):
        reject("payment_environment_mismatch")
    event = dict(payload)
    event["type"] = "payment" if str(payload.get("status")) == "1" else payload.get("type")
    if not record_transaction(db, promo, event):
        reject("reconciliation_pending", 503)
    db.commit()
    return {"received": True}


def record_transaction(db, promo, transaction):
    reference = transaction.get("transaction_id")
    amount = receipts.minor(transaction.get("amount"))
    kind = transaction.get("type")
    paid_at = receipts.paid_time(transaction)
    if not reference or not paid_at or paid_at < receipts.aware(promo.created_at) - timedelta(minutes=1) or transaction.get("currency_payment") != "ILS" or amount is None:
        return
    original = None
    if kind == "payment" and amount == promo.amount_minor:
        event_key = f"allpay:promo:{reference}"
    elif kind == "refund" and amount < 0:
        original = db.query(BillingReceipt).filter_by(
            event_key=f"allpay:promo:{transaction.get('parent_transaction_id')}", source_id=promo.id,
        ).first()
        if not original or -amount > original.amount_minor:
            return
        event_key = f"allpay:refund:{reference}"
    else:
        return
    existing = db.query(BillingReceipt).filter_by(event_key=event_key).first()
    if existing and existing.source_id != promo.id:
        reject("payment_mismatch", 400)
    row = receipts.enqueue(
        db, company_id=promo.company_id, source="promo", source_id=promo.id,
        order_id=str(transaction.get("order_id") or promo.id), test_mode=promo.test_mode,
        payload=transaction, amount_minor=abs(amount), description=promo.description,
        provider_login=promo.provider_login,
        event_key=event_key, original=original, track=True,
        name=original.payer_name if original else None, email=original.payer_email if original else None,
    )
    if kind == "payment" and row:
        db.flush()
        charges = db.query(BillingReceipt).filter_by(source="promo", source_id=promo.id, original_id=None).count()
        if promo.status != "cancelled":
            promo.status = "completed" if promo.schedule == "once" or promo.charge_count and charges >= promo.charge_count else "active"
    return bool(row)


def reconcile(db, company_id, promo_id):
    promo = db.query(BillingPromo).filter_by(id=promo_id, company_id=company_id).with_for_update().first()
    if not promo or promo.source != "api":
        reject("promo_not_found", 404)
    if promo.test_mode != settings.ALLPAY_TEST_MODE:
        reject("payment_environment_mismatch")
    today = now().astimezone(receipts.ISRAEL).date()
    params = {"order_id": promo.id, "date_from": str(today - timedelta(days=29)), "date_to": str(today)}
    try:
        rows = [row for row in receipts.provider_transactions(params, test_mode=promo.test_mode, provider_login=promo.provider_login)
                if row.get("order_id") == promo.id]
        endpoint = "paymentstatus" if promo.schedule == "once" else "subscriptionstatus"
        provider = allpay.request(endpoint, {"order_id": promo.id}, api_version="api16", **provider_options(promo))
    except allpay.AllpayError as exc:
        raise HTTPException(503, detail={"code": "reconciliation_pending"}) from exc
    if provider.get("order_id") != promo.id:
        reject("payment_mismatch")
    for row in sorted(rows, key=lambda item: item.get("type") != "payment"):
        if row.get("type") in ("payment", "refund") and not record_transaction(db, promo, row):
            reject("payment_mismatch")
    if promo.schedule == "once" and provider.get("cancelled"):
        promo.status = "cancelled"
    elif promo.schedule != "once":
        state = {1: "active", 2: "completed", 3: "failed", 4: "cancelled"}.get(provider.get("status"))
        if state:
            promo.status = state
    db.commit()
    return promo
