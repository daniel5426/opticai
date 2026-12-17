import re
import zlib

from security.scope import record_filter
from services import legacy_order_compatibility as legacy_orders
from services.order_numbers import order_number_column
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.orm import Session
from typing import List, Optional, Dict, Any
from datetime import date
from database import get_db
from models import Order, Client, User, Billing, OrderLineItem, ContactLensOrder, Company
from currency import DEFAULT_CURRENCY, normalize_currency
from sqlalchemy import Date, func, or_, text
from schemas import OrderCreate, OrderUpdate, Order as OrderSchema, BillingCreate, BillingUpdate, Billing as BillingSchema, OrderLineItemCreate, OrderLineItemUpdate, OrderLineItem as OrderLineItemSchema, ContactLensOrderCreate, ContactLensOrderUpdate, ContactLensOrder as ContactLensOrderSchema
from utils.column_filters import build_column_filter_conditions, lookup_filter
from utils.table_search import build_all_terms_search_condition, search_blob, spaced_concat
from auth import get_current_user
from models import Clinic
from security.scope import (
    apply_clinic_user_scope,
    assert_clinic_belongs_to_company,
    get_record_clinic_ids,
    get_scoped_billing,
    get_scoped_client,
    get_scoped_contact_lens_order,
    get_scoped_order,
    normalize_client_id,
    resolve_company_id,
)
from services.prescription_search_index import (
    delete_source_index_rows,
    rebuild_contact_lens_order_index,
    rebuild_order_index,
)
from services.inventory_service import (
    allocation_dict,
    reconcile_order_allocations,
    release_order_allocations_for_delete,
)
from services.trash_service import move_to_trash
from services.order_group_service import ensure_standalone_group, billing_for_order, order_groups_available

router = APIRouter(prefix="/orders", tags=["orders"])


def _attach_billing_summaries(db: Session, orders: list, *, contact: bool = False) -> None:
    order_ids = [order.id for order in orders if order.id]
    if not order_ids:
        return

    from models import OrderGroup, OrderGroupEntry
    column = OrderGroupEntry.contact_lens_id if contact else OrderGroupEntry.order_id
    rows = db.query(column, Billing, OrderGroup.payer_client_id, OrderGroup.id).join(OrderGroup, OrderGroup.id == OrderGroupEntry.group_id).join(Billing, Billing.order_group_id == OrderGroup.id).filter(column.in_(order_ids)).all()
    billing_by_order_id = {row[0]: row[1] for row in rows}
    owners = {row[0]: (row[2], row[3]) for row in rows}
    legacy_column = Billing.contact_lens_id if contact else Billing.order_id
    for billing in db.query(Billing).filter(legacy_column.in_(order_ids)).all():
        billing_by_order_id.setdefault(billing.contact_lens_id if contact else billing.order_id, billing)
    representatives = {}
    if owners:
        representative_rows = db.query(OrderGroupEntry.group_id, OrderGroupEntry.order_id, OrderGroupEntry.contact_lens_id).join(OrderGroup, OrderGroup.id == OrderGroupEntry.group_id).outerjoin(Order, OrderGroupEntry.order_id == Order.id).outerjoin(ContactLensOrder, OrderGroupEntry.contact_lens_id == ContactLensOrder.id).filter(OrderGroup.id.in_([value[1] for value in owners.values()]), or_(Order.client_id == OrderGroup.payer_client_id, ContactLensOrder.client_id == OrderGroup.payer_client_id)).order_by(OrderGroupEntry.position, OrderGroupEntry.id).all()
        for group_id, regular_id, contact_id in representative_rows:
            representatives.setdefault(group_id, (regular_id, contact_id))
    seen_groups = set()

    for order in orders:
        billing = billing_by_order_id.get(order.id)
        setattr(order, "billing_id", billing.id if billing else None)
        owner = owners.get(order.id)
        counts_balance = not owner or (owner[0] == order.client_id and representatives.get(owner[1], (None, None))[1 if contact else 0] == order.id and owner[1] not in seen_groups)
        if owner and counts_balance:
            seen_groups.add(owner[1])
        setattr(order, "billing_total_after_discount", billing.total_after_discount if billing and counts_balance else 0 if billing else None)
        setattr(order, "billing_prepayment_amount", billing.prepayment_amount if billing and counts_balance else 0 if billing else None)
        setattr(order, "billing_currency", billing.currency if billing else None)


def _shared_page_billing(db, items):
    if not order_groups_available(db):
        return items
    for contact, model in ((False, Order), (True, ContactLensOrder)):
        ids = [item["id"] for item in items if bool(item.get("__contact")) == contact]
        orders = db.query(model).filter(model.id.in_(ids)).all() if ids else []
        _attach_billing_summaries(db, orders, contact=contact)
        by_id = {order.id: order for order in orders}
        for item in items:
            if bool(item.get("__contact")) == contact and item["id"] in by_id:
                for field in ("billing_id", "billing_total_after_discount", "billing_prepayment_amount", "billing_currency"):
                    item[field] = getattr(by_id[item["id"]], field)
    return items


def _default_currency_for_clinic(db: Session, clinic_id: int | None) -> str:
    if clinic_id is None:
        return DEFAULT_CURRENCY
    value = (
        db.query(Company.default_currency)
        .join(Clinic, Clinic.company_id == Company.id)
        .filter(Clinic.id == clinic_id)
        .scalar()
    )
    return normalize_currency(value) or DEFAULT_CURRENCY

@router.get("/paginated")
def get_orders_paginated(
    clinic_id: Optional[int] = Query(None, description="Filter by clinic ID"),
    limit: int = Query(25, ge=1, le=100, description="Max items to return"),
    offset: int = Query(0, ge=0, description="Items to skip"),
    order: Optional[str] = Query("date_desc", description="Sort order: date_desc|date_asc|id_desc|id_asc"),
    search: Optional[str] = Query(None, description="Search by type/examiner/client name/VA/PD/date"),
    kind: Optional[str] = Query(None, description="Filter by kind: all|regular|contact"),
    status: Optional[str] = Query(None, description="Filter by order status"),
    include_total: bool = Query(True, description="Include the exact total count"),
    count_only: bool = Query(False, description="Return only the exact total count"),
    filters: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    from sqlalchemy import literal
    from sqlalchemy import union_all, select

    allowed_clinic_ids = get_record_clinic_ids(db, current_user, clinic_id)

    order_filters = [
        record_filter(db, current_user, Order, clinic_id),
        *build_column_filter_conditions(filters, {"clinic": lookup_filter(Order.clinic_id)}),
    ]
    order_search_condition = build_all_terms_search_condition(
        search,
        text_expressions=[
            search_blob(Order.type),
            search_blob(Client.first_name, Client.last_name, Client.national_id, Client.phone_mobile, Client.email),
            search_blob(User.full_name, User.username, User.email, User.phone),
        ],
        date_columns=[Order.order_date],
    )
    if order_search_condition is not None:
        order_filters.append(order_search_condition)
        
    if status and status != "all":
        order_filters.append(
            func.json_extract_path_text(Order.order_data, 'details', 'order_status') == status
        )

    cl_filters = [
        record_filter(db, current_user, ContactLensOrder, clinic_id),
        *build_column_filter_conditions(filters, {"clinic": lookup_filter(ContactLensOrder.clinic_id)}),
    ]
    contact_search_condition = build_all_terms_search_condition(
        search,
        text_expressions=[
            search_blob(ContactLensOrder.type),
            search_blob(Client.first_name, Client.last_name, Client.national_id, Client.phone_mobile, Client.email),
            search_blob(User.full_name, User.username, User.email, User.phone),
        ],
        date_columns=[ContactLensOrder.order_date],
    )
    if contact_search_condition is not None:
        cl_filters.append(contact_search_condition)
        
    if status and status != "all":
        cl_filters.append(ContactLensOrder.order_status == status)

    normalized_kind = (kind or "all").strip().lower()

    # Counts do not need billing data. Keeping it out of this query avoids
    # multiplying work for every historical billing row.
    orders_count_from = Order.__table__
    contact_count_from = ContactLensOrder.__table__
    if order_search_condition is not None:
        orders_count_from = (
            orders_count_from
            .outerjoin(User.__table__, Order.user_id == User.id)
            .outerjoin(Client.__table__, Order.client_id == Client.id)
        )
    if contact_search_condition is not None:
        contact_count_from = (
            contact_count_from
            .outerjoin(User.__table__, ContactLensOrder.user_id == User.id)
            .outerjoin(Client.__table__, ContactLensOrder.client_id == Client.id)
        )

    def get_total() -> int:
        total = 0
        if normalized_kind != "contact":
            total += db.execute(
                select(func.count(Order.id)).select_from(orders_count_from).where(*order_filters)
            ).scalar() or 0
        if normalized_kind != "regular":
            total += db.execute(
                select(func.count(ContactLensOrder.id)).select_from(contact_count_from).where(*cl_filters)
            ).scalar() or 0
        return int(total)

    if count_only:
        return {"items": [], "total": get_total(), "has_more": False}

    order_key, _, order_direction = (order or "date_desc").rpartition("_")
    # The overwhelmingly common list view is date-desc. First choose a small,
    # correctly ordered candidate set from each source table, then join only
    # those rows to client/user/billing data. The old path joined and sorted
    # every order before applying the page limit.
    if (
        db.get_bind().dialect.name == "postgresql"
        and order_key in {"date", "order_date"}
        and order_direction != "asc"
    ):
        candidate_limit = offset + limit + 1
        candidate_queries = []

        if normalized_kind != "contact":
            regular_candidates = (
                select(
                    Order.id.label("id"),
                    Order.order_date.label("order_date"),
                    literal(False).label("__contact"),
                )
                .select_from(orders_count_from)
                .where(*order_filters)
                .order_by(Order.order_date.desc().nulls_last(), Order.id.desc())
                .limit(candidate_limit)
            )
            candidate_queries.append(regular_candidates)

        if normalized_kind != "regular":
            contact_candidates = (
                select(
                    ContactLensOrder.id.label("id"),
                    ContactLensOrder.order_date.label("order_date"),
                    literal(True).label("__contact"),
                )
                .select_from(contact_count_from)
                .where(*cl_filters)
                .order_by(ContactLensOrder.order_date.desc().nulls_last(), ContactLensOrder.id.desc())
                .limit(candidate_limit)
            )
            candidate_queries.append(contact_candidates)

        candidates = (
            candidate_queries[0].subquery("order_candidates")
            if len(candidate_queries) == 1
            else union_all(*candidate_queries).subquery("order_candidates")
        )
        selected = (
            select(candidates.c.id, candidates.c.order_date, candidates.c["__contact"])
            .order_by(candidates.c.order_date.desc().nulls_last(), candidates.c.id.desc())
            .offset(offset)
            .limit(limit + 1)
            .cte("selected_orders")
        )

        regular_billing_id = (
            select(Billing.id)
            .where(Billing.order_id == Order.id)
            .order_by(Billing.id.desc())
            .limit(1)
            .scalar_subquery()
        )
        regular_billing_total = (
            select(Billing.total_after_discount)
            .where(Billing.order_id == Order.id)
            .order_by(Billing.id.desc())
            .limit(1)
            .scalar_subquery()
        )
        regular_billing_prepayment = (
            select(Billing.prepayment_amount)
            .where(Billing.order_id == Order.id)
            .order_by(Billing.id.desc())
            .limit(1)
            .scalar_subquery()
        )
        regular_billing_currency = (
            select(Billing.currency)
            .where(Billing.order_id == Order.id)
            .order_by(Billing.id.desc())
            .limit(1)
            .scalar_subquery()
        )
        contact_billing_id = (
            select(Billing.id)
            .where(Billing.contact_lens_id == ContactLensOrder.id)
            .order_by(Billing.id.desc())
            .limit(1)
            .scalar_subquery()
        )
        contact_billing_total = (
            select(Billing.total_after_discount)
            .where(Billing.contact_lens_id == ContactLensOrder.id)
            .order_by(Billing.id.desc())
            .limit(1)
            .scalar_subquery()
        )
        contact_billing_prepayment = (
            select(Billing.prepayment_amount)
            .where(Billing.contact_lens_id == ContactLensOrder.id)
            .order_by(Billing.id.desc())
            .limit(1)
            .scalar_subquery()
        )
        contact_billing_currency = (
            select(Billing.currency)
            .where(Billing.contact_lens_id == ContactLensOrder.id)
            .order_by(Billing.id.desc())
            .limit(1)
            .scalar_subquery()
        )

        regular_rows = (
            select(
                Order.id.label("id"),
                order_number_column(Order).label("order_number"),
                Order.client_id.label("client_id"),
                Order.clinic_id.label("clinic_id"),
                Order.order_date.label("order_date"),
                Order.type.label("type"),
                Order.user_id.label("user_id"),
                func.json_extract_path_text(Order.order_data, "details", "order_status").label("order_status"),
                literal(None).label("comb_va"),
                literal(None).label("comb_pd"),
                literal(False).label("__contact"),
                func.coalesce(User.full_name, User.username).label("username"),
                spaced_concat(Client.last_name, Client.first_name).label("clientName"),
                regular_billing_id.label("billing_id"),
                regular_billing_total.label("billing_total_after_discount"),
                regular_billing_prepayment.label("billing_prepayment_amount"),
                regular_billing_currency.label("billing_currency"),
            )
            .select_from(
                selected.join(Order.__table__, selected.c.id == Order.id)
                .outerjoin(User.__table__, Order.user_id == User.id)
                .outerjoin(Client.__table__, Order.client_id == Client.id)
            )
            .where(selected.c["__contact"].is_(False))
        )
        contact_rows = (
            select(
                ContactLensOrder.id.label("id"),
                order_number_column(ContactLensOrder).label("order_number"),
                ContactLensOrder.client_id.label("client_id"),
                ContactLensOrder.clinic_id.label("clinic_id"),
                ContactLensOrder.order_date.label("order_date"),
                ContactLensOrder.type.label("type"),
                ContactLensOrder.user_id.label("user_id"),
                ContactLensOrder.order_status.label("order_status"),
                literal(None).label("comb_va"),
                literal(None).label("comb_pd"),
                literal(True).label("__contact"),
                func.coalesce(User.full_name, User.username).label("username"),
                spaced_concat(Client.last_name, Client.first_name).label("clientName"),
                contact_billing_id.label("billing_id"),
                contact_billing_total.label("billing_total_after_discount"),
                contact_billing_prepayment.label("billing_prepayment_amount"),
                contact_billing_currency.label("billing_currency"),
            )
            .select_from(
                selected.join(ContactLensOrder.__table__, selected.c.id == ContactLensOrder.id)
                .outerjoin(User.__table__, ContactLensOrder.user_id == User.id)
                .outerjoin(Client.__table__, ContactLensOrder.client_id == Client.id)
            )
            .where(selected.c["__contact"].is_(True))
        )
        detailed = union_all(regular_rows, contact_rows).subquery("paged_orders")
        rows = db.execute(
            select(detailed)
            .order_by(detailed.c.order_date.desc().nulls_last(), detailed.c.id.desc())
        ).mappings().all()
        has_more = len(rows) > limit
        return {
            "items": _shared_page_billing(db, [dict(row) for row in rows[:limit]]),
            "total": get_total() if include_total else None,
            "has_more": has_more,
        }

    orders_from = (
        Order.__table__
        .outerjoin(User.__table__, Order.user_id == User.id)
        .outerjoin(Client.__table__, Order.client_id == Client.id)
        .outerjoin(Billing.__table__, Billing.order_id == Order.id)
    )
    orders_select = select(
        Order.id.label('id'),
        order_number_column(Order).label('order_number'),
        Order.client_id.label('client_id'),
        Order.clinic_id.label('clinic_id'),
        Order.order_date.label('order_date'),
        Order.type.label('type'),
        Order.user_id.label('user_id'),
        func.json_extract_path_text(Order.order_data, 'details', 'order_status').label('order_status'),
        literal(None).label('comb_va'),
        literal(None).label('comb_pd'),
        literal(False).label('__contact'),
        func.coalesce(User.full_name, User.username).label('username'),
        spaced_concat(Client.last_name, Client.first_name).label('clientName'),
        Billing.id.label('billing_id'),
        Billing.total_after_discount.label('billing_total_after_discount'),
        Billing.prepayment_amount.label('billing_prepayment_amount'),
        Billing.currency.label('billing_currency'),
    ).select_from(orders_from)
    if order_filters:
        orders_select = orders_select.where(*order_filters)

    cl_from = (
        ContactLensOrder.__table__
        .outerjoin(User.__table__, ContactLensOrder.user_id == User.id)
        .outerjoin(Client.__table__, ContactLensOrder.client_id == Client.id)
        .outerjoin(Billing.__table__, Billing.contact_lens_id == ContactLensOrder.id)
    )
    cl_select = select(
        ContactLensOrder.id.label('id'),
        order_number_column(ContactLensOrder).label('order_number'),
        ContactLensOrder.client_id.label('client_id'),
        ContactLensOrder.clinic_id.label('clinic_id'),
        ContactLensOrder.order_date.label('order_date'),
        ContactLensOrder.type.label('type'),
        ContactLensOrder.user_id.label('user_id'),
        ContactLensOrder.order_status.label('order_status'),
        literal(None).label('comb_va'),
        literal(None).label('comb_pd'),
        literal(True).label('__contact'),
        func.coalesce(User.full_name, User.username).label('username'),
        spaced_concat(Client.last_name, Client.first_name).label('clientName'),
        Billing.id.label('billing_id'),
        Billing.total_after_discount.label('billing_total_after_discount'),
        Billing.prepayment_amount.label('billing_prepayment_amount'),
        Billing.currency.label('billing_currency'),
    ).select_from(cl_from)
    if cl_filters:
        cl_select = cl_select.where(*cl_filters)

    if normalized_kind == "regular":
        merged_subq = orders_select.subquery()
    elif normalized_kind == "contact":
        merged_subq = cl_select.subquery()
    else:
        merged_subq = union_all(orders_select, cl_select).subquery()

    order_columns = {
        "date": merged_subq.c.order_date,
        "order_date": merged_subq.c.order_date,
        "id": merged_subq.c.id,
        "type": merged_subq.c.type,
        "kind": merged_subq.c["__contact"],
        "client": merged_subq.c["clientName"],
        "examiner": merged_subq.c.username,
        "payment_status": merged_subq.c.billing_prepayment_amount,
        "status": merged_subq.c.order_status,
    }
    order_column = order_columns.get(order_key, merged_subq.c.order_date)
    if order_direction == "asc":
        order_by_clause = order_column.asc().nulls_last()
        tie_breaker = merged_subq.c.id.asc()
    else:
        order_by_clause = order_column.desc().nulls_last()
        tie_breaker = merged_subq.c.id.desc()

    stmt = select(merged_subq).order_by(order_by_clause, tie_breaker).offset(offset).limit(limit + 1)
    rows = db.execute(stmt).mappings().all()
    items = [dict(r) for r in rows[:limit]]

    return {
        "items": _shared_page_billing(db, items),
        "total": get_total() if include_total else None,
        "has_more": len(rows) > limit,
    }

_LEADING_INTEGER = re.compile(r"\s*([+-]?\d+)")


def _parse_bag_number(raw) -> Optional[int]:
    """Same result as the client's parseInt(String(raw), 10): the leading integer, or None."""
    if raw is None:
        return None
    match = _LEADING_INTEGER.match(str(raw))
    return int(match.group(1)) if match else None


def _next_bag_number(db: Session, clinic_ids: list[int]) -> int:
    max_bag_number = 0
    for model in (Order, ContactLensOrder):
        bag_number = model.order_data["details"]["bag_number"].as_string()
        rows = db.query(bag_number).filter(model.clinic_id.in_(clinic_ids), bag_number.isnot(None))
        for (raw,) in rows:
            parsed = _parse_bag_number(raw)
            if parsed is not None and parsed > max_bag_number:
                max_bag_number = parsed
    return max_bag_number + 1


def assign_bag_number(db: Session, clinic_id: int, order_data: Any, suggested: bool = False) -> Any:
    """Number a new glasses order whose bag number was not chosen by the user. An empty one was cleared on purpose."""
    data = order_data if isinstance(order_data, dict) else {}
    details = data.get("details") if isinstance(data.get("details"), dict) else {}
    if details.get("bag_number") is not None and not suggested:
        return order_data
    if db.get_bind().dialect.name == "postgresql":
        # The same lock as order numbers (services/order_numbers.py), so a save never holds one while waiting for the other.
        db.execute(text("select pg_advisory_xact_lock(:key)"), {"key": zlib.crc32(f"order-number:{clinic_id}".encode())})
    return {**data, "details": {**details, "bag_number": str(_next_bag_number(db, [clinic_id]))}}


@router.get("/next-bag-number")
def get_next_bag_number(
    clinic_id: Optional[int] = Query(None, description="Filter by clinic ID"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Next bag number across regular and contact lens orders, without loading the orders."""
    return {"next_bag_number": str(_next_bag_number(db, get_record_clinic_ids(db, current_user, clinic_id)))}

@router.post("/", response_model=OrderSchema)
def create_order(
    order: OrderCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    payload = _prepare_model_payload(db, current_user, Order, order.dict(), new_record=True)
    db_order = Order(**payload)
    db.add(db_order)
    ensure_standalone_group(db, db_order, isinstance(db_order, ContactLensOrder))
    db.commit()
    db.refresh(db_order)
    rebuild_order_index(db, db_order)
    db.commit()
    # bump client_updated_date
    try:
        if db_order.client_id:
            client = db.query(Client).filter(Client.id == db_order.client_id).first()
            if client:
                client.client_updated_date = func.now()
                db.commit()
    except Exception:
        pass
    return db_order

@router.get("/{order_id}", response_model=OrderSchema)
def get_order(order_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    return legacy_orders.order_response(db, current_user, get_scoped_order(db, current_user, order_id))

@router.get("/", response_model=List[OrderSchema])
def get_all_orders(
    clinic_id: Optional[int] = Query(None, description="Filter by clinic ID"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    allowed_clinic_ids = get_record_clinic_ids(db, current_user, clinic_id)
    query = db.query(Order).filter(record_filter(db, current_user, Order, clinic_id))
    orders = query.all()
    for order in orders:
        details = ((order.order_data or {}).get("details") or {}) if isinstance(order.order_data, dict) else {}
        setattr(order, "order_status", details.get("order_status"))
    _attach_billing_summaries(db, orders)
    return orders

@router.get("/client/{client_id}", response_model=List[OrderSchema])
def get_orders_by_client(
    client_id: int,
    clinic_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    client_id = get_scoped_client(db, current_user, client_id).id
    orders = (
        db.query(Order)
        .filter(Order.client_id == client_id, record_filter(db, current_user, Order, clinic_id))
        .order_by(Order.order_date.desc().nulls_last(), Order.id.desc())
        .all()
    )
    for order in orders:
        details = ((order.order_data or {}).get("details") or {}) if isinstance(order.order_data, dict) else {}
        setattr(order, "order_status", details.get("order_status"))
    _attach_billing_summaries(db, orders)
    return orders

@router.put("/{order_id}", response_model=OrderSchema)
def update_order(
    order_id: int,
    order: OrderUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    db_order = get_scoped_order(db, current_user, order_id)
    adapted = legacy_orders.update_order(db, current_user, db_order, order.dict(exclude_unset=True))
    if adapted is not None:
        return adapted["order"]
    update_fields = _prepare_update_payload(db, current_user, db_order, Order, order.dict(exclude_unset=True))
    for field, value in update_fields.items():
        setattr(db_order, field, value)
    reconcile_order_allocations(
        db,
        order=db_order,
        current_user=current_user,
        company_id=resolve_company_id(db, current_user),
        selections_present=False,
        selections=None,
        contact=False,
    )
    rebuild_order_index(db, db_order)
    db.commit()
    # bump client_updated_date
    try:
        if db_order.client_id:
            client = db.query(Client).filter(Client.id == db_order.client_id).first()
            if client:
                client.client_updated_date = func.now()
                db.commit()
    except Exception:
        pass
    db.refresh(db_order)
    return db_order

@router.delete("/{order_id}")
def delete_order(order_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    order = get_scoped_order(db, current_user, order_id)
    item = legacy_orders.delete_order(db, current_user, order) or move_to_trash(db, current_user, "order", order_id)
    return {"message": "Order deleted successfully", "trash_item_id": item.id, "expires_at": item.expires_at, "side_effects": "backend"}

# Order unified data endpoints
@router.get("/{order_id}/data")
def get_order_data(order_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    order = get_scoped_order(db, current_user, order_id)
    return order.order_data or {}

@router.post("/{order_id}/data")
async def save_order_data(
    order_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    order = get_scoped_order(db, current_user, order_id)
    try:
        data = await request.json()
        if not isinstance(data, dict):
            raise ValueError("Body must be a JSON object")
    except Exception as e:
        raise HTTPException(status_code=422, detail=f"Invalid JSON: {str(e)}")
    if legacy_orders.update_order(db, current_user, order, {"order_data": data}) is not None:
        return {"success": True}
    order.order_data = data
    reconcile_order_allocations(
        db,
        order=order,
        current_user=current_user,
        company_id=resolve_company_id(db, current_user),
        selections_present=False,
        selections=None,
        contact=False,
    )
    rebuild_order_index(db, order)
    db.commit()
    # bump client_updated_date
    try:
        if order.client_id:
            client = db.query(Client).filter(Client.id == order.client_id).first()
            if client:
                client.client_updated_date = func.now()
                db.commit()
    except Exception:
        pass
    db.refresh(order)
    return {"success": True}

@router.get("/{order_id}/data/component/{component_type}")
def get_order_component_data(
    order_id: int,
    component_type: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    order = get_scoped_order(db, current_user, order_id)
    data = order.order_data or {}
    return data.get(component_type)

@router.post("/{order_id}/data/component/{component_type}")
async def save_order_component_data(
    order_id: int,
    component_type: str,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    order = get_scoped_order(db, current_user, order_id)
    try:
        component_data = await request.json()
        if not isinstance(component_data, dict):
            raise ValueError("Body must be a JSON object")
    except Exception as e:
        raise HTTPException(status_code=422, detail=f"Invalid JSON: {str(e)}")
    data = dict(order.order_data or {})
    data[component_type] = component_data
    if legacy_orders.update_order(db, current_user, order, {"order_data": data}) is not None:
        return {"success": True}
    order.order_data = data
    reconcile_order_allocations(
        db,
        order=order,
        current_user=current_user,
        company_id=resolve_company_id(db, current_user),
        selections_present=False,
        selections=None,
        contact=False,
    )
    rebuild_order_index(db, order)
    db.commit()
    # bump client_updated_date
    try:
        if order.client_id:
            client = db.query(Client).filter(Client.id == order.client_id).first()
            if client:
                client.client_updated_date = func.now()
                db.commit()
    except Exception:
        pass
    db.refresh(order)
    return {"success": True}

def filter_model_data(model, data: Dict[str, Any]) -> Dict[str, Any]:
    """Filter dictionary keys to only include those that are valid columns for the given SQLAlchemy model."""
    columns = {c.name for c in model.__table__.columns}
    return {k: v for k, v in data.items() if k in columns}


def _prepare_model_payload(db: Session, current_user: User, model, data: Dict[str, Any], **scope) -> Dict[str, Any]:
    payload = filter_model_data(model, data)
    if "user_id" in {c.name for c in model.__table__.columns} and "user_id" not in payload:
        payload["user_id"] = None
    for column in model.__table__.columns:
        if column.name not in payload or payload[column.name] in (None, ""):
            continue
        if isinstance(column.type, Date) and not isinstance(payload[column.name], date):
            try:
                payload[column.name] = date.fromisoformat(payload[column.name])
            except (TypeError, ValueError):
                raise HTTPException(status_code=422, detail=f"Invalid date for {column.name}")
    payload = apply_clinic_user_scope(db, current_user, payload, **scope)
    if "supply_in_clinic_id" in payload:
        if payload["supply_in_clinic_id"] == "":
            payload["supply_in_clinic_id"] = None
        elif payload["supply_in_clinic_id"] is not None:
            try:
                payload["supply_in_clinic_id"] = int(payload["supply_in_clinic_id"])
            except (TypeError, ValueError):
                raise HTTPException(status_code=422, detail="Invalid supply_in_clinic_id")
            assert_clinic_belongs_to_company(
                db,
                payload["supply_in_clinic_id"],
                resolve_company_id(db, current_user),
            )
    return payload


def _prepare_update_payload(db: Session, current_user: User, db_obj, model, data: Dict[str, Any]) -> Dict[str, Any]:
    update = filter_model_data(model, data)
    if not update:
        return update
    candidate = {c.name: getattr(db_obj, c.name) for c in model.__table__.columns}
    candidate.update(update)
    scoped_candidate = _prepare_model_payload(db, current_user, model, candidate, current_client_id=db_obj.client_id)
    return {k: scoped_candidate[k] for k in update if k in scoped_candidate}


def _upsert_billing_and_items(
    db: Session,
    current_user: User,
    *,
    billing_data: Any,
    line_items: Any,
    order_id: int | None = None,
    contact_lens_order_id: int | None = None,
):
    if not isinstance(billing_data, dict):
        return None
    filtered_billing_data = filter_model_data(Billing, billing_data)
    filtered_billing_data.pop("order_group_id", None)
    if billing_data.get("id"):
        db_billing = get_scoped_billing(db, current_user, billing_data["id"])
    elif order_id is not None:
        db_billing = billing_for_order(db, order_id)
    else:
        db_billing = billing_for_order(db, contact_lens_order_id, True)

    if db_billing:
        requested_currency = normalize_currency(filtered_billing_data.get("currency"), default=None)
        if requested_currency and requested_currency != db_billing.currency:
            raise HTTPException(
                status_code=409,
                detail="Billing currency is immutable. Create a new billing record for another currency.",
            )
        for key, value in filtered_billing_data.items():
            if key not in {"id", "order_id", "contact_lens_id", "line_items", "currency", "order_group_id"}:
                setattr(db_billing, key, value)
    else:
        create_data = {
            **filtered_billing_data,
            "order_id": order_id,
            "contact_lens_id": contact_lens_order_id,
        }
        create_data.pop("id", None)
        clinic_id = (
            db.query(Order.clinic_id).filter(Order.id == order_id).scalar()
            if order_id is not None
            else db.query(ContactLensOrder.clinic_id)
            .filter(ContactLensOrder.id == contact_lens_order_id)
            .scalar()
        )
        create_data["currency"] = (
            normalize_currency(create_data.get("currency"), default=None)
            or _default_currency_for_clinic(db, clinic_id)
        )
        db_billing = Billing(**create_data)
        db.add(db_billing)
    db.flush()

    if isinstance(line_items, list):
        existing = {
            item.id: item
            for item in db.query(OrderLineItem).filter(OrderLineItem.billings_id == db_billing.id).all()
        }
        sent_ids = set()
        for item in line_items:
            if not isinstance(item, dict):
                continue
            filtered = filter_model_data(OrderLineItem, item)
            for group_field in ("source_entry_id", "source_slot", "manually_edited"):
                filtered.pop(group_field, None)
            item_id = item.get("id")
            if item_id and item_id in existing:
                db_item = existing[item_id]
                for key, value in filtered.items():
                    if key not in {"id", "billings_id", "currency"}:
                        setattr(db_item, key, value)
                sent_ids.add(item_id)
            elif not item_id:
                filtered.pop("id", None)
                filtered["billings_id"] = db_billing.id
                filtered["currency"] = db_billing.currency
                db.add(OrderLineItem(**filtered))
        for existing_id, db_item in existing.items():
            if existing_id not in sent_ids:
                db.delete(db_item)
    db.flush()
    return db_billing

# Combined create/update with billing and line items
@router.post("/upsert-full")
def upsert_order_full(
    payload: Dict[str, Any],
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    order_data = payload.get("order")
    if not isinstance(order_data, dict):
        raise HTTPException(status_code=422, detail="order payload missing or invalid")

    order_id = order_data.get("id")
    if order_id:
        db_order = get_scoped_order(db, current_user, order_id)
        adapted = legacy_orders.update_order(db, current_user, db_order, order_data,
            billing_data=payload.get("billing"), line_items=payload.get("line_items"))
        if adapted is not None:
            return adapted
        for key, value in _prepare_update_payload(db, current_user, db_order, Order, order_data).items():
            if key != "id":
                setattr(db_order, key, value)
    else:
        db_order = Order(**_prepare_model_payload(db, current_user, Order, order_data, new_record=True))
        db.add(db_order)
    db.flush()

    allocations = reconcile_order_allocations(
        db,
        order=db_order,
        current_user=current_user,
        company_id=resolve_company_id(db, current_user),
        selections_present="inventory_selections" in payload,
        selections=payload.get("inventory_selections"),
        contact=False,
    )
    billing_result = _upsert_billing_and_items(
        db,
        current_user,
        billing_data=payload.get("billing"),
        line_items=payload.get("line_items", []),
        order_id=db_order.id,
    )
    rebuild_order_index(db, db_order)
    if db_order.client_id:
        client = db.query(Client).filter(Client.id == db_order.client_id).first()
        if client:
            client.client_updated_date = func.now()
    ensure_standalone_group(db, db_order, isinstance(db_order, ContactLensOrder))
    db.commit()
    db.refresh(db_order)

    response: Dict[str, Any] = {
        "order": db_order,
        "inventory_allocations": [allocation_dict(allocation) for allocation in allocations],
    }
    if billing_result:
        db.refresh(billing_result)
        response["billing"] = billing_result
        response["line_items"] = db.query(OrderLineItem).filter(
            OrderLineItem.billings_id == billing_result.id
        ).all()
    return response
 
# Contact Lens Orders endpoints and unified upsert
cl_router = APIRouter(prefix="/contact-lens-orders", tags=["contact-lens-orders"])

@cl_router.post("/", response_model=ContactLensOrderSchema)
def create_contact_lens_order(
    order: ContactLensOrderCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    payload = _prepare_model_payload(db, current_user, ContactLensOrder, order.dict(), new_record=True)
    db_order = ContactLensOrder(**payload)
    db.add(db_order)
    ensure_standalone_group(db, db_order, isinstance(db_order, ContactLensOrder))
    db.commit()
    db.refresh(db_order)
    rebuild_contact_lens_order_index(db, db_order)
    db.commit()
    try:
        if db_order.client_id:
            client = db.query(Client).filter(Client.id == db_order.client_id).first()
            if client:
                client.client_updated_date = func.now()
                db.commit()
    except Exception:
        pass
    return db_order

@cl_router.get("/{order_id}", response_model=ContactLensOrderSchema)
def get_contact_lens_order(order_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    return legacy_orders.order_response(db, current_user, get_scoped_contact_lens_order(db, current_user, order_id))

@cl_router.get("/", response_model=List[ContactLensOrderSchema])
def get_all_contact_lens_orders(
    clinic_id: Optional[int] = Query(None, description="Filter by clinic ID"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    allowed_clinic_ids = get_record_clinic_ids(db, current_user, clinic_id)
    query = db.query(ContactLensOrder).filter(record_filter(db, current_user, ContactLensOrder, clinic_id))
    orders = query.all()
    _attach_billing_summaries(db, orders, contact=True)
    return orders

@cl_router.get("/client/{client_id}", response_model=List[ContactLensOrderSchema])
def get_contact_lens_orders_by_client(
    client_id: int,
    clinic_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    client_id = get_scoped_client(db, current_user, client_id).id
    orders = (
        db.query(ContactLensOrder)
        .filter(ContactLensOrder.client_id == client_id, record_filter(db, current_user, ContactLensOrder, clinic_id))
        .order_by(ContactLensOrder.order_date.desc().nulls_last(), ContactLensOrder.id.desc())
        .all()
    )
    _attach_billing_summaries(db, orders, contact=True)
    return orders

@cl_router.put("/{order_id}", response_model=ContactLensOrderSchema)
def update_contact_lens_order(
    order_id: int,
    order: ContactLensOrderUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    db_order = get_scoped_contact_lens_order(db, current_user, order_id)
    adapted = legacy_orders.update_order(db, current_user, db_order, order.dict(exclude_unset=True))
    if adapted is not None:
        return adapted["order"]
    update_fields = _prepare_update_payload(db, current_user, db_order, ContactLensOrder, order.dict(exclude_unset=True))
    for field, value in update_fields.items():
        setattr(db_order, field, value)
    reconcile_order_allocations(
        db,
        order=db_order,
        current_user=current_user,
        company_id=resolve_company_id(db, current_user),
        selections_present=False,
        selections=None,
        contact=True,
    )
    rebuild_contact_lens_order_index(db, db_order)
    db.commit()
    try:
        if db_order.client_id:
            client = db.query(Client).filter(Client.id == db_order.client_id).first()
            if client:
                client.client_updated_date = func.now()
                db.commit()
    except Exception:
        pass
    db.refresh(db_order)
    return db_order

@cl_router.delete("/{order_id}")
def delete_contact_lens_order(
    order_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    order = get_scoped_contact_lens_order(db, current_user, order_id)
    item = legacy_orders.delete_order(db, current_user, order) or move_to_trash(db, current_user, "contact_lens_order", order_id)
    return {"message": "Contact lens order deleted successfully", "trash_item_id": item.id, "expires_at": item.expires_at, "side_effects": "backend"}

@cl_router.post("/upsert-full")
def upsert_contact_lens_order_full(
    payload: Dict[str, Any],
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    order_data = payload.get("order")
    if not isinstance(order_data, dict):
        raise HTTPException(status_code=422, detail="order payload missing or invalid")

    order_id = order_data.get("id")
    if order_id:
        db_order = get_scoped_contact_lens_order(db, current_user, order_id)
        adapted = legacy_orders.update_order(db, current_user, db_order, order_data,
            billing_data=payload.get("billing"), line_items=payload.get("line_items"))
        if adapted is not None:
            return adapted
        for key, value in _prepare_update_payload(
            db, current_user, db_order, ContactLensOrder, order_data
        ).items():
            if key != "id":
                setattr(db_order, key, value)
    else:
        db_order = ContactLensOrder(
            **_prepare_model_payload(db, current_user, ContactLensOrder, order_data, new_record=True)
        )
        db.add(db_order)
    db.flush()

    allocations = reconcile_order_allocations(
        db,
        order=db_order,
        current_user=current_user,
        company_id=resolve_company_id(db, current_user),
        selections_present="inventory_selections" in payload,
        selections=payload.get("inventory_selections"),
        contact=True,
    )
    billing_result = _upsert_billing_and_items(
        db,
        current_user,
        billing_data=payload.get("billing"),
        line_items=payload.get("line_items", []),
        contact_lens_order_id=db_order.id,
    )
    rebuild_contact_lens_order_index(db, db_order)
    if db_order.client_id:
        client = db.query(Client).filter(Client.id == db_order.client_id).first()
        if client:
            client.client_updated_date = func.now()
    ensure_standalone_group(db, db_order, isinstance(db_order, ContactLensOrder))
    db.commit()
    db.refresh(db_order)

    response: Dict[str, Any] = {
        "order": db_order,
        "inventory_allocations": [allocation_dict(allocation) for allocation in allocations],
    }
    if billing_result:
        db.refresh(billing_result)
        response["billing"] = billing_result
        response["line_items"] = db.query(OrderLineItem).filter(
            OrderLineItem.billings_id == billing_result.id
        ).all()
    return response
 
