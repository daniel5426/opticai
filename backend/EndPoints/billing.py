from fastapi import APIRouter, Depends, Header, HTTPException, Query
from services.order_group_service import billing_for_order, ensure_standalone_group, group_write
from services import legacy_order_compatibility as legacy_orders
from services.request_keys import claim_request
from sqlalchemy import or_
from sqlalchemy.orm import Session
from typing import Annotated, List, Optional
from database import get_db
from models import Billing, BillingPayment, Clinic, Company, ContactLensOrder, Order, OrderLineItem, OrderGroup, User
from currency import DEFAULT_CURRENCY, normalize_currency
from auth import get_current_user
from security.scope import (
    get_record_clinic_ids,
    get_scoped_billing,
    get_scoped_client,
    get_scoped_contact_lens_order,
    get_scoped_order,
    get_scoped_order_line_item,
    resolve_company_id,
)
from schemas import (
    BillingCreate,
    BillingPayment as BillingPaymentSchema,
    BillingPaymentCreate,
    BillingUpdate,
    Billing as BillingSchema,
    OrderLineItem as OrderLineItemSchema,
    OrderLineItemCreate,
    OrderLineItemUpdate,
)

router = APIRouter(prefix="/billing", tags=["billing"])


def _scope_billing_payload(db: Session, current_user: User, payload: dict) -> None:
    if payload.get("order_id"):
        get_scoped_order(db, current_user, payload["order_id"])
    if payload.get("contact_lens_id"):
        get_scoped_contact_lens_order(db, current_user, payload["contact_lens_id"])
    if not payload.get("order_id") and not payload.get("contact_lens_id"):
        raise HTTPException(status_code=422, detail="order_id or contact_lens_id is required")


def _billing_query_for_allowed_clinics(db: Session, allowed_clinic_ids: list[int]):
    return (
        db.query(Billing)
        .outerjoin(Order, Billing.order_id == Order.id)
        .outerjoin(OrderGroup, Billing.order_group_id == OrderGroup.id)
        .outerjoin(ContactLensOrder, Billing.contact_lens_id == ContactLensOrder.id)
        .filter(
            or_(
                Order.clinic_id.in_(allowed_clinic_ids),
                OrderGroup.clinic_id.in_(allowed_clinic_ids),
                ContactLensOrder.clinic_id.in_(allowed_clinic_ids),
            )
        )
    )


def _billing_clinic_id(db: Session, payload: dict) -> int | None:
    if payload.get("order_id"):
        return db.query(Order.clinic_id).filter(Order.id == payload["order_id"]).scalar()
    if payload.get("contact_lens_id"):
        return db.query(ContactLensOrder.clinic_id).filter(
            ContactLensOrder.id == payload["contact_lens_id"]
        ).scalar()
    return None


def _default_currency_for_billing(db: Session, payload: dict) -> str:
    clinic_id = _billing_clinic_id(db, payload)
    if clinic_id is None:
        return DEFAULT_CURRENCY
    value = (
        db.query(Company.default_currency)
        .join(Clinic, Clinic.company_id == Company.id)
        .filter(Clinic.id == clinic_id)
        .scalar()
    )
    return normalize_currency(value) or DEFAULT_CURRENCY


def _prepare_billing_currency(db: Session, payload: dict, existing: Billing | None = None) -> None:
    requested = normalize_currency(payload.get("currency"), default=None)
    if existing:
        if requested and requested != existing.currency:
            raise HTTPException(
                status_code=409,
                detail="Billing currency is immutable. Create a new billing record for another currency.",
            )
        payload.pop("currency", None)
        return
    payload["currency"] = requested or _default_currency_for_billing(db, payload)


@router.post("/", response_model=BillingSchema)
def create_billing(
    billing: BillingCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    line_items = billing.line_items or []
    billing_data = billing.dict(exclude={"line_items"})
    _scope_billing_payload(db, current_user, billing_data)
    existing = billing_for_order(db, billing_data.get("order_id") or billing_data.get("contact_lens_id"), bool(billing_data.get("contact_lens_id")))
    if existing and existing.order_group_id:
        group = db.get(OrderGroup, existing.order_group_id)
        if group and group.legacy_write_protected:
            # An older table can still have a pre-conversion "no billing" cache.
            # Reuse the invoice without replacing shared amounts with that cache.
            if line_items:
                from services.order_group_service import check_revision
                check_revision(group, None)
            return legacy_orders.billing_response(db, current_user, existing)
    _prepare_billing_currency(db, billing_data)

    db_billing = Billing(**billing_data)
    db.add(db_billing)
    db.commit()
    db.refresh(db_billing)

    for item in line_items:
        item_data = item.dict()
        item_data["billings_id"] = db_billing.id
        item_data["currency"] = db_billing.currency
        db.add(OrderLineItem(**item_data))
    if line_items:
        db.commit()
    return db_billing


@router.get("/", response_model=List[BillingSchema])
def get_all_billing(
    clinic_id: Optional[int] = Query(None, description="Filter by clinic ID"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    allowed_clinic_ids = get_record_clinic_ids(db, current_user, clinic_id)
    if not allowed_clinic_ids:
        return []
    return legacy_orders.billing_responses(db, current_user, _billing_query_for_allowed_clinics(db, allowed_clinic_ids).all())


@router.get("/order/{order_id}", response_model=BillingSchema)
def get_billing_by_order(
    order_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    get_scoped_order(db, current_user, order_id)
    billing = billing_for_order(db, order_id)
    if not billing:
        raise HTTPException(status_code=404, detail="Billing not found for order")
    return legacy_orders.billing_response(db, current_user, billing)


@router.get("/contact-lens/{contact_lens_id}", response_model=BillingSchema)
def get_billing_by_contact_lens(
    contact_lens_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    get_scoped_contact_lens_order(db, current_user, contact_lens_id)
    billing = billing_for_order(db, contact_lens_id, True)
    if not billing:
        raise HTTPException(status_code=404, detail="Billing not found for contact lens order")
    return legacy_orders.billing_response(db, current_user, billing)


@router.get("/client/{client_id}", response_model=List[BillingSchema])
def get_billings_by_client(
    client_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    get_scoped_client(db, current_user, client_id)
    rows = (
        db.query(Billing)
        .outerjoin(Order, Billing.order_id == Order.id)
        .outerjoin(OrderGroup, Billing.order_group_id == OrderGroup.id)
        .outerjoin(ContactLensOrder, Billing.contact_lens_id == ContactLensOrder.id)
        .filter(or_(OrderGroup.payer_client_id == client_id, (Billing.order_group_id.is_(None) & or_(Order.client_id == client_id, ContactLensOrder.client_id == client_id))))
        .all()
    )
    return legacy_orders.billing_responses(db, current_user, rows)


@router.get("/{billing_id}", response_model=BillingSchema)
def get_billing(
    billing_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return legacy_orders.billing_response(db, current_user, get_scoped_billing(db, current_user, billing_id))


@router.get("/{billing_id}/payments", response_model=List[BillingPaymentSchema])
def get_billing_payments(
    billing_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    get_scoped_billing(db, current_user, billing_id)
    return (
        db.query(BillingPayment)
        .filter(BillingPayment.billing_id == billing_id)
        .order_by(BillingPayment.paid_at.desc(), BillingPayment.id.desc())
        .all()
    )


@router.post("/{billing_id}/payments", response_model=BillingPaymentSchema)
def create_billing_payment(
    billing_id: int,
    payment: BillingPaymentCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    idempotency_key: Annotated[str | None, Header()] = None,
):
    db_billing = get_scoped_billing(db, current_user, billing_id)
    group = legacy_orders.payment_write(db, current_user, db_billing)
    claim, stored = claim_payment(db, current_user, billing_id, payment, idempotency_key)
    if stored:
        return stored
    if not group:
        return record_payment(db, db_billing, payment, claim)
    with group_write(db):
        group.revision += 1
        return record_payment(db, db_billing, payment, claim)


def claim_payment(db: Session, user: User, billing_id: int, payment: BillingPaymentCreate, key: str | None):
    """The claim for a new payment, or the payment an earlier identical request already recorded."""
    claim = claim_request(db, resolve_company_id(db, user), "billing-payments", key, {"billing_id": billing_id, "payment": payment})
    if not claim.record_id:
        return claim, None
    stored = db.query(BillingPayment).filter_by(id=claim.record_id, billing_id=billing_id).first()
    if not stored:
        raise HTTPException(409, {"code": "payment_removed"})
    return claim, stored


def record_payment(db: Session, db_billing: Billing, payment: BillingPaymentCreate, claim):
    billing_id = db_billing.id
    from services.terminal_checkout import guard_billing
    guard_billing(db, billing_id)
    if payment.kind == "payment" and payment.amount <= 0:
        raise HTTPException(status_code=422, detail="Payment amount must be positive")
    if payment.kind == "adjustment" and payment.amount == 0:
        raise HTTPException(status_code=422, detail="Adjustment amount must not be zero")
    next_paid = (db_billing.prepayment_amount or 0) + payment.amount
    if next_paid < 0:
        raise HTTPException(status_code=422, detail="Paid amount cannot be negative")

    db_payment = BillingPayment(
        billing_id=billing_id,
        currency=db_billing.currency,
        **payment.dict(),
    )
    db_billing.prepayment_amount = next_paid
    db.add(db_payment)
    db.flush()
    claim.record_id = db_payment.id
    db.commit()
    db.refresh(db_payment)
    return db_payment


@router.delete("/{billing_id}/payments/{payment_id}")
def delete_billing_payment(
    billing_id: int,
    payment_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    db_billing = get_scoped_billing(db, current_user, billing_id)
    adapted = legacy_orders.change_payment(db, current_user, db_billing, payment_id=payment_id)
    if adapted is not None:
        return adapted
    from services.terminal_checkout import guard_billing, protect_payment
    guard_billing(db, billing_id)
    protect_payment(db, payment_id)
    db_payment = (
        db.query(BillingPayment)
        .filter(BillingPayment.id == payment_id, BillingPayment.billing_id == billing_id)
        .first()
    )
    if not db_payment:
        raise HTTPException(status_code=404, detail="Billing payment not found")

    db_billing.prepayment_amount = (db_billing.prepayment_amount or 0) - db_payment.amount
    db.delete(db_payment)
    db.commit()
    return {"message": "Billing payment deleted successfully"}


@router.put("/{billing_id}", response_model=BillingSchema)
def update_billing(
    billing_id: int,
    billing: BillingUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    db_billing = get_scoped_billing(db, current_user, billing_id)
    payload = billing.dict(exclude_unset=True)
    line_items = payload.pop("line_items", None)
    adapted = legacy_orders.update_billing(db, current_user, db_billing, payload, line_items)
    if adapted is not None:
        return adapted
    from services.terminal_checkout import guard_billing
    guard_billing(db, billing_id)
    payload.pop("compatibility_token", None)

    if "order_id" in payload or "contact_lens_id" in payload:
        candidate = {
            "order_id": payload.get("order_id", db_billing.order_id),
            "contact_lens_id": payload.get("contact_lens_id", db_billing.contact_lens_id),
        }
        _scope_billing_payload(db, current_user, candidate)

    _prepare_billing_currency(db, payload, db_billing)

    for field, value in payload.items():
        setattr(db_billing, field, value)
    db.commit()
    db.refresh(db_billing)

    if line_items is not None:
        existing_items = {
            li.id: li
            for li in db.query(OrderLineItem).filter(OrderLineItem.billings_id == db_billing.id).all()
        }
        for item in line_items:
            if getattr(item, "id", None):
                li = existing_items.get(item.id)
                if not li:
                    continue
                for field, value in item.dict(exclude_unset=True).items():
                    if field in {"id", "billings_id", "currency"}:
                        continue
                    setattr(li, field, value)
            else:
                item_data = item.dict(exclude_unset=True)
                item_data["billings_id"] = db_billing.id
                item_data["currency"] = db_billing.currency
                db.add(OrderLineItem(**item_data))
        db.commit()
    return db_billing


@router.delete("/{billing_id}")
def delete_billing(
    billing_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    billing = get_scoped_billing(db, current_user, billing_id)
    from terminal_payment_models import TerminalOperation
    if db.query(TerminalOperation.id).filter_by(billing_id=billing_id).first():
        raise HTTPException(409, detail={"code": "terminal_payment_protected"})
    db.delete(billing)
    db.commit()
    return {"message": "Billing deleted successfully"}


@router.get("/{billing_id}/line-items", response_model=List[OrderLineItemSchema])
def get_billing_line_items(
    billing_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    get_scoped_billing(db, current_user, billing_id)
    return db.query(OrderLineItem).filter(OrderLineItem.billings_id == billing_id).all()


ol_router = APIRouter(prefix="/order-line-items", tags=["order-line-items"])


@ol_router.get("/billing/{billing_id}", response_model=List[OrderLineItemSchema])
def get_order_line_items_by_billing(
    billing_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    get_scoped_billing(db, current_user, billing_id)
    return db.query(OrderLineItem).filter(OrderLineItem.billings_id == billing_id).all()


@ol_router.post("/", response_model=OrderLineItemSchema)
def create_order_line_item(
    item: OrderLineItemCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    billing = get_scoped_billing(db, current_user, item.billings_id)
    adapted = legacy_orders.change_line(db, current_user, billing, item.dict(exclude_unset=True))
    if adapted is not None:
        return adapted
    db_item = OrderLineItem(**item.dict())
    db.add(db_item)
    db.commit()
    db.refresh(db_item)
    return db_item


@ol_router.put("/{item_id}", response_model=OrderLineItemSchema)
def update_order_line_item(
    item_id: int,
    item: OrderLineItemUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    db_item = get_scoped_order_line_item(db, current_user, item_id)
    payload = item.dict(exclude_unset=True)
    billing = get_scoped_billing(db, current_user, db_item.billings_id)
    adapted = legacy_orders.change_line(db, current_user, billing, payload, item=db_item)
    if adapted is not None:
        return adapted
    if "billings_id" in payload:
        get_scoped_billing(db, current_user, payload["billings_id"])
    for field, value in payload.items():
        setattr(db_item, field, value)
    db.commit()
    db.refresh(db_item)
    return db_item


@ol_router.delete("/{item_id}")
def delete_order_line_item(
    item_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    db_item = get_scoped_order_line_item(db, current_user, item_id)
    billing = get_scoped_billing(db, current_user, db_item.billings_id)
    adapted = legacy_orders.change_line(db, current_user, billing, item=db_item, delete=True)
    if adapted is not None:
        return adapted
    db.delete(db_item)
    db.commit()
    return {"message": "Order line item deleted successfully"}
