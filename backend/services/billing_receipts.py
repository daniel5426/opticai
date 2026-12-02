"""Issue Prysm's accounting documents independently of payment settlement."""
import hashlib
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

import httpx

from billing_receipt_models import BillingReceipt, now, uid
from config import settings
from services import allpay

ISRAEL = ZoneInfo("Asia/Jerusalem")
LEASE = timedelta(minutes=2)
DIGITAL_METHODS = {"bit": "bit", "applepay": "Apple Pay", "googlepay": "Google Pay"}


def aware(value):
    return value.replace(tzinfo=value.tzinfo or timezone.utc)


def minor(value):
    try:
        result = Decimal(str(value)) * 100
        return int(result) if result.is_finite() and result == result.to_integral_value() else None
    except (InvalidOperation, ValueError, OverflowError):
        return None


def paid_time(payload):
    try:
        return datetime.fromtimestamp(int(payload["ts"]), timezone.utc)
    except (KeyError, ValueError, OverflowError, OSError, TypeError):
        return None


def active(test_mode, paid_at):
    if not settings.BILLING_SUMIT_ENABLED or settings.BILLING_SUMIT_TEST_MODE != test_mode:
        return False
    try:
        start = datetime.fromisoformat(settings.BILLING_SUMIT_ACTIVATED_AT)
        return start.tzinfo is not None and aware(paid_at) >= start
    except ValueError:
        return False


def payment_details(payload):
    method = payload.get("method")
    if method == "card":
        card = {}
        last_four = str(payload.get("card_mask") or "")[-4:]
        if len(last_four) == 4 and last_four.isascii() and last_four.isdecimal():
            card["Last4Digits"] = last_four
        brand = payload.get("card_brand")
        if isinstance(brand, str) and brand.strip():
            card["CardBrand"] = brand.strip()[:32]
        installments = payload.get("inst")
        if isinstance(installments, str) and installments.isascii() and installments.isdecimal():
            try:
                installments = int(installments)
            except ValueError:
                installments = None
        if type(installments) is int and installments > 0:
            card["Payments"] = installments
        return {"Details_CreditCard": card}
    if isinstance(method, str) and method in DIGITAL_METHODS:
        return {"Details_Digital": {"Type": DIGITAL_METHODS[method], "Description": "Allpay"}}
    return None


def enqueue(db, *, company_id, source, source_id, order_id, test_mode, payload,
            amount_minor, description, fallback_date=None, name=None, email=None,
            provider_login=None, event_key=None, original=None, track=False):
    settled_at = paid_time(payload) or (aware(fallback_date) if fallback_date else None)
    if not settled_at or amount_minor <= 0:
        return None
    issue_receipt = active(test_mode, settled_at) and not payload.get("receipt") and (not original or original.state != "not_issued")
    if not issue_receipt and not track:
        return None
    key = event_key or f"allpay:charge:{order_id}"
    existing = db.query(BillingReceipt).filter_by(event_key=key).first()
    if existing:
        return existing
    name = str(name or payload.get("client_name") or "").strip()[:320]
    email = str(email or payload.get("client_email") or "").strip()[:320]
    payment = payment_details(payload) or (original.payment_details if original else None)
    row = BillingReceipt(
        id=uid(), company_id=company_id, source=source, source_id=source_id, order_id=order_id,
        event_key=key, amount_minor=amount_minor, description=description[:200],
        payer_name=name or None, payer_email=email or None, provider_login=provider_login, test_mode=test_mode,
        payment_details=payment,
        original_id=original.id if original else None, paid_at=settled_at,
        state=("pending" if name else "needs_review") if issue_receipt else "not_issued",
        error_code="missing_payer" if issue_receipt and not name else None,
    )
    db.add(row)
    return row


def flag_refunds(db, order_id):
    if not settings.BILLING_SUMIT_ENABLED:
        return
    db.query(BillingReceipt).filter_by(order_id=order_id, original_id=None).update(
        {"refund_check_at": now()}, synchronize_session=False,
    )


def public(row):
    return {"has_document": bool(row.document_id), "payment_reference": row.event_key, **{key: getattr(row, key) for key in (
        "id", "source", "source_id", "order_id", "description", "amount_minor", "paid_at", "state",
        "document_url", "error_code", "original_id", "test_mode",
    )}}


def states(db, source, ids):
    if not ids:
        return {}
    rows = db.query(BillingReceipt).filter(
        BillingReceipt.source == source, BillingReceipt.source_id.in_(ids), BillingReceipt.original_id.is_(None)
    ).order_by(BillingReceipt.paid_at).all()
    return {row.source_id: row.state for row in rows}


class SumitError(Exception):
    def __init__(self, *, rejected=False):
        self.rejected = rejected


def sumit(path, payload):
    if not settings.BILLING_SUMIT_API_KEY or not settings.BILLING_SUMIT_COMPANY_ID.isdecimal():
        raise SumitError(rejected=True)
    try:
        response = httpx.post(
            "https://api.sumit.co.il/accounting/documents/" + path + "/", timeout=15,
            json={**payload, "Credentials": {
                "CompanyID": int(settings.BILLING_SUMIT_COMPANY_ID), "APIKey": settings.BILLING_SUMIT_API_KEY,
            }},
        )
        result = response.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise SumitError() from exc
    if isinstance(result, dict) and result.get("Status") == 0 and response.is_success:
        return result.get("Data") or {}
    raise SumitError(rejected=response.status_code in (400, 401, 403, 422)
                     or (response.is_success and isinstance(result, dict) and result.get("Status") == 1))


def document_url(value):
    try:
        url = urlsplit(value or "")
        host = url.hostname or ""
        allowed = host == "sumit.co.il" or host.endswith(".sumit.co.il") or host == "officeguy-live.s3.eu-west-1.amazonaws.com"
        return value if allowed and url.scheme == "https" and not url.username and not url.password else None
    except (TypeError, ValueError):
        return None


def document_type(job):
    return 6 if job.original_id else 1


def issue(job, original):
    amount = job.amount_minor / 100
    payment = job.payment_details or {"Details_Other": {"Type": "Allpay", "Description": "Allpay"}}
    payer_key = hashlib.sha256(f"{job.company_id}:{(job.payer_email or '').casefold()}".encode()).hexdigest()
    data = {
        "Details": {
            "Type": document_type(job), "Currency": 0, "Date": job.document_date,
            "Description": job.description, "ExternalReference": job.id,
            "Customer": {"Name": job.payer_name, "EmailAddress": job.payer_email,
                         "ExternalIdentifier": "prysm-" + payer_key, "SearchMode": 2},
        },
        "Items": [{"Item": {"Name": job.description}, "Quantity": 1, "UnitPrice": amount}],
        "Payments": [{"Amount": amount, **payment}],
        "VATIncluded": True,
    }
    if original:
        data["OriginalDocumentID"] = int(original.document_id)
    return sumit("create", data)


def lookup(job):
    rows = []
    for offset in range(0, 2000, 100):
        result = sumit("list", {
            "DocumentTypes": [document_type(job)], "DateFrom": job.document_date, "DateTo": job.document_date,
            "Paging": {"StartIndex": offset, "PageSize": 100},
        })
        rows.extend(row for row in result.get("Documents") or [] if row.get("ExternalReference") == job.id)
        if not result.get("HasNextPage"):
            break
    else:
        return None
    if len(rows) == 1 and abs(minor(rows[0].get("DocumentValue")) or 0) == job.amount_minor:
        return rows[0]
    return None


def persist_document(db, job, result):
    if not str(result.get("DocumentID", "")).isdigit():
        return False
    job.document_id = str(result["DocumentID"])
    job.document_url = document_url(result.get("DocumentDownloadURL"))
    job.state, job.error_code, job.attempts, job.work_at = "issued", None, 0, now()
    if job.source == "subscription":
        from models import SubscriptionInvoice
        if job.original_id:
            return True
        target = db.get(SubscriptionInvoice, job.source_id)
    elif job.source == "topup" and not job.original_id:
        from campaign_models import MessagingTopup
        target = db.get(MessagingTopup, job.source_id)
    else:
        target = None
    if target and job.document_url and not target.receipt_url:
        target.receipt_url = job.document_url
    return True


def process_one(db):
    if not settings.BILLING_SUMIT_ENABLED or not settings.BILLING_SUMIT_API_KEY:
        return False
    job = db.query(BillingReceipt).filter(
        BillingReceipt.state.in_(("pending", "issuing", "checking", "issued", "sending")),
        BillingReceipt.test_mode == settings.BILLING_SUMIT_TEST_MODE, BillingReceipt.work_at <= now(),
    ).order_by(BillingReceipt.work_at, BillingReceipt.id).with_for_update(skip_locked=True).first()
    if not job:
        return False
    original = db.get(BillingReceipt, job.original_id) if job.original_id else None
    if original and not original.document_id:
        job.work_at = now() + timedelta(minutes=5)
        db.commit()
        return True
    state = job.state
    if job.test_mode and job.payer_email not in {
        email.strip() for email in settings.BILLING_SUMIT_TEST_RECIPIENTS.split(",") if email.strip()
    }:
        job.state, job.error_code = "needs_review", "test_recipient_not_allowed"
        db.commit()
        return True
    if state == "sending" or state == "issued" and not job.payer_email:
        job.state = "needs_review"
        job.error_code = "email_uncertain" if state == "sending" else "missing_email"
        db.commit()
        return True
    job.state = {"pending": "issuing", "issuing": "checking", "checking": "checking", "issued": "sending"}[state]
    if state == "pending":
        job.document_date = aware(job.paid_at).astimezone(ISRAEL).date().isoformat()
    job.attempts += 1
    job.work_at = now() + LEASE
    db.commit()
    try:
        if state == "issued":
            sumit("send", {"EntityID": int(job.document_id), "EmailAddress": job.payer_email, "Original": True})
            job.state, job.error_code = "emailed", None
        else:
            result = issue(job, original) if state == "pending" else lookup(job)
            if not result or not persist_document(db, job, result):
                job.state = "needs_review" if job.attempts >= 4 else "checking"
                job.error_code = "document_uncertain"
                job.work_at = now() + timedelta(minutes=2)
    except SumitError as exc:
        if state == "issued":
            job.state, job.error_code = "needs_review", "email_rejected" if exc.rejected else "email_uncertain"
        elif state == "pending" and exc.rejected:
            job.state, job.error_code = "needs_review", "document_rejected"
        else:
            job.state = "needs_review" if job.attempts >= 4 else "checking"
            job.error_code = "document_uncertain"
            job.work_at = now() + timedelta(minutes=2)
    db.commit()
    return True


def provider_transactions(params, *, test_mode, provider_login=None, messaging=False):
    expected_mode = str(int(test_mode))
    for page in range(1, 101):
        response = allpay.request("gettransactions", {**params, "page": page}, messaging=messaging,
                                  integration_login=provider_login, test_mode=test_mode, api_version="api16")
        transactions = response.get("transactions")
        if not isinstance(transactions, list):
            raise allpay.AllpayError("unexpected_transactions")
        page_mode = response.get("test_mode")
        if page_mode is not None and str(page_mode) != expected_mode:
            raise allpay.AllpayError("payment_environment_mismatch")
        for row in transactions:
            if not isinstance(row, dict):
                raise allpay.AllpayError("unexpected_transactions")
            # Allpay's export can mix live and test transactions on the same page.
            row_mode = str(row.get("test_mode", page_mode))
            if row_mode not in {"0", "1"}:
                raise allpay.AllpayError("payment_environment_mismatch")
            if row_mode == expected_mode:
                yield row
        last_page = int(response.get("next_page") or 0)
        if not last_page:
            return
        if last_page != page + 1:
            break
    raise allpay.AllpayError("unexpected_transactions")


def scan_refunds(db):
    if not settings.BILLING_SUMIT_ENABLED:
        return False
    charge = db.query(BillingReceipt).filter(
        BillingReceipt.original_id.is_(None), BillingReceipt.source.in_(("subscription", "topup")),
        BillingReceipt.refund_check_at <= now(),
        BillingReceipt.test_mode == settings.BILLING_SUMIT_TEST_MODE,
    ).order_by(BillingReceipt.refund_check_at).with_for_update(skip_locked=True).first()
    if not charge:
        return False
    today = now().astimezone(ISRAEL).date()
    paid_date = aware(charge.paid_at).astimezone(ISRAEL).date()
    options = {"test_mode": charge.test_mode, "provider_login": charge.provider_login, "messaging": charge.source == "topup"}
    try:
        rows = list(provider_transactions({
            "date_from": str(max(paid_date, today - timedelta(days=29))), "date_to": str(today),
            "order_id": charge.order_id,
        }, **options))
        payments = [
            row for row in rows if row.get("type") == "payment" and row.get("order_id") == charge.order_id
            and row.get("transaction_id") and row.get("currency_payment") == "ILS"
            and minor(row.get("amount")) == charge.amount_minor
        ]
        payment_ids = {str(row["transaction_id"]) for row in payments}
        if not payment_ids and paid_date < today - timedelta(days=29):
            original_rows = provider_transactions({
                "date_from": str(paid_date - timedelta(days=1)), "date_to": str(paid_date + timedelta(days=1)),
                "order_id": charge.order_id, "type": "payment",
            }, **options)
            payment_ids = {
                str(row["transaction_id"]) for row in original_rows if row.get("type") == "payment"
                and row.get("order_id") == charge.order_id and row.get("transaction_id")
            }
    except allpay.AllpayError:
        charge.refund_check_at = now() + timedelta(minutes=5)
        db.commit()
        return True
    if charge.state == "verifying":
        payment = payments[0] if len(payments) == 1 else None
        settled_at = paid_time(payment) if payment else None
        if not settled_at or not active(charge.test_mode, settled_at) or payment.get("receipt"):
            charge.error_code = "payment_not_verified"
            charge.refund_check_at = now() + timedelta(hours=1)
            db.commit()
            return True
        charge.paid_at = settled_at
        charge.state, charge.error_code = "pending", None

    db.flush()
    seen = set()
    for row in rows:
        amount = minor(row.get("amount"))
        reference = row.get("transaction_id")
        if (row.get("type") != "refund" or not reference or str(row.get("parent_transaction_id")) not in payment_ids
                or row.get("currency_payment") != "ILS" or amount is None or not -charge.amount_minor <= amount < 0):
            continue
        if reference in seen:
            continue
        seen.add(reference)
        enqueue(db, company_id=charge.company_id, source=charge.source, source_id=charge.source_id,
                order_id=charge.order_id, test_mode=charge.test_mode, payload=row, amount_minor=-amount,
                description=charge.description, name=charge.payer_name, email=charge.payer_email,
                event_key=f"allpay:refund:{reference}", original=charge)
    if charge.source == "subscription":
        from models import SubscriptionInvoice

        parent = db.get(SubscriptionInvoice, charge.source_id)
        expected = parent.refunded_minor if parent else 0
    else:
        from campaign_models import MessagingTopup

        parent = db.get(MessagingTopup, charge.source_id)
        expected = parent.reversed // 10_000 if parent else 0
    db.flush()
    refunded = sum(row.amount_minor for row in db.query(BillingReceipt).filter_by(original_id=charge.id).all())
    charge.refund_check_at = None if refunded >= expected else now() + timedelta(hours=1)
    db.commit()
    return True
