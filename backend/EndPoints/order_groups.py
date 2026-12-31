from typing import Annotated
from fastapi import APIRouter, Depends, Header, HTTPException, Query
from sqlalchemy import or_, exists, false, select, literal, union_all, func
from sqlalchemy.orm import Session, aliased
from sqlalchemy.exc import IntegrityError
from database import get_db
from auth import get_current_user
from models import User, OrderGroup, OrderGroupEntry, Order, ContactLensOrder, Billing, Client
from security.scope import record_filter, get_record_clinic_ids, get_scoped_order, get_scoped_contact_lens_order, get_scoped_client, get_writable_client
from services.order_group_service import get_group, group_dict, group_dicts, save_group, group_for_order, ensure_standalone_group, check_revision, group_write, row_dict, order_groups_available
from schemas import BillingPaymentCreate, OrderGroupSave, OrderGroupBillingPatch
from utils.column_filters import lookup_filter, ColumnFilter, build_column_filter_conditions, parse_column_filters
from services.order_numbers import order_number_matches
from utils.client_field_search import ClientFieldSearch, client_field_params, matching_client_ids
from services.products_orders import PRODUCTS_ORDER_TYPE, glasses_order_filter, names_products_order
from utils.table_search import build_all_terms_search_condition, search_blob, spaced_concat

router = APIRouter(prefix="/order-groups", tags=["order-groups"])

# What the list filters by. A products order is an Order of its own type; "regular" means glasses.
LIST_KINDS = {"regular", "contact", "products"}


def _order_kind_filters(kinds):
    """Conditions on Order for the chosen kinds, none when both kinds kept in it are wanted."""
    if {"regular", "products"} <= kinds:
        return []
    return [Order.type == PRODUCTS_ORDER_TYPE if "products" in kinds else glasses_order_filter()]


@router.get("/capabilities")
def capabilities(db: Session = Depends(get_db)):
    available = order_groups_available(db)
    return {"available": available, "workspace_enabled": available, "creation_enabled": available}


@router.get("/resolve/{kind}/{order_id}")
def resolve_group(kind: str, order_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if kind not in {"regular", "contact"}:
        raise HTTPException(422, "Unknown order kind")
    order = (get_scoped_order if kind == "regular" else get_scoped_contact_lens_order)(db, user, order_id)
    group = group_for_order(db, order_id, kind == "contact")
    # Imported records created outside the API can be opened without mutating a GET.
    if not group:
        return {"legacy_order": True, "kind": kind, "order": {column.name: getattr(order, column.name) for column in order.__table__.columns}}
    return group_dict(db, group)



def _option_values(column_filters: dict, key: str) -> list[str]:
    value = column_filters.get(key)
    values = [value] if isinstance(value, str) else value or []
    if not isinstance(values, list) or not all(isinstance(item, str) for item in values):
        raise HTTPException(400, f"Invalid column filters: '{key}' expects a list of options")
    return [item for item in values if item]


def _payment_status_conditions(filters, model, anchor):
    """Conditions on `model` for the balance column: the same three states its cells show.

    An order without a bill, or with nothing to charge, shows no state and matches none of them.
    """
    total, paid = func.coalesce(Billing.total_after_discount, 0), func.coalesce(Billing.prepayment_amount, 0)
    states = {"unpaid": paid <= 0, "partial": (paid > 0) & (paid < total), "paid": (paid > 0) & (paid >= total)}
    # The list shows an order's first bill.
    earlier = aliased(Billing)
    first_bill = ~exists().where(getattr(earlier, anchor.key) == anchor, earlier.id < Billing.id)

    def condition(value):
        if value not in states:
            return None
        return model.id.in_(select(anchor).where(anchor.is_not(None), total > 0, states[value], first_bill))

    return build_column_filter_conditions(filters, {"balance": ColumnFilter(None, "options", option_condition=condition)})


def order_list_candidates(db, user, client_id, clinic_id, q, kind, status, filters=None, client_fields: ClientFieldSearch | None = None):
    """Groups plus ungrouped legacy orders as one union, filtered by the toolbar and the column filters."""
    allowed = get_record_clinic_ids(db, user, clinic_id)
    q = (q or "").strip() or None
    if kind not in (None, "all", *LIST_KINDS):
        raise HTTPException(422, "Unknown order kind")
    # Toolbar selects and column filters narrow the same sets; both must match.
    kinds = {kind} if kind in LIST_KINDS else set(LIST_KINDS)
    statuses = {status} if status and status != "all" else None
    column_filters = parse_column_filters(filters)
    filter_kinds = set(_option_values(column_filters, "kinds"))
    if filter_kinds:
        kinds &= filter_kinds
    filter_statuses = set(_option_values(column_filters, "status"))
    if filter_statuses:
        statuses = filter_statuses if statuses is None else statuses & filter_statuses
    name_filter = lambda key: build_column_filter_conditions(
        filters, {key: ColumnFilter(spaced_concat(Client.last_name, Client.first_name))})
    client_names, payer_names = name_filter("clients"), name_filter("payer")
    named_clients = db.query(Client.id).filter(*client_names) if client_names else None
    named_payers = db.query(Client.id).filter(*payer_names) if payer_names else None
    number = column_filters.get("number") or ""
    if not isinstance(number, str):
        raise HTTPException(400, "Invalid column filters: 'number' expects text")
    number = number.strip()
    query = db.query(OrderGroup).filter(record_filter(db, user, OrderGroup, clinic_id))
    if client_id:
        get_scoped_client(db, user, client_id)
        matches = exists().where(OrderGroupEntry.group_id == OrderGroup.id).where(or_(
            OrderGroupEntry.order_id.in_(db.query(Order.id).filter(Order.client_id == client_id, Order.deleted_at.is_(None))),
            OrderGroupEntry.contact_lens_id.in_(db.query(ContactLensOrder.id).filter(ContactLensOrder.client_id == client_id, ContactLensOrder.deleted_at.is_(None)))))
        query = query.filter(or_(OrderGroup.payer_client_id == client_id, matches))
    if q:
        # Every word must appear somewhere in the client's name, ID or phone, so a full name
        # ("first last") finds the client like a single name does.
        matched_clients = db.query(Client.id).filter(build_all_terms_search_condition(
            q, text_expressions=[search_blob(Client.first_name, Client.last_name, Client.national_id, Client.phone_mobile)]))
        matched_entries = db.query(OrderGroupEntry.group_id).outerjoin(Order, OrderGroupEntry.order_id == Order.id).outerjoin(ContactLensOrder, OrderGroupEntry.contact_lens_id == ContactLensOrder.id).filter(or_(Order.client_id.in_(matched_clients), ContactLensOrder.client_id.in_(matched_clients), Order.type.ilike(f"%{q}%"), *([Order.type == PRODUCTS_ORDER_TYPE] if names_products_order(q) else []), ContactLensOrder.type.ilike(f"%{q}%"),
            # An order number finds its order, including an imported order's number from the old system.
            order_number_matches(Order, q), order_number_matches(ContactLensOrder, q)))
        query = query.filter(or_(OrderGroup.payer_client_id.in_(matched_clients), OrderGroup.id.in_(matched_entries)))
    # The dedicated client fields find a group by any of its clients or its payer.
    field_clients = matching_client_ids(client_fields, db)
    if field_clients is not None:
        # From the few matching clients to their orders by client_id, not across every entry.
        field_entries = union_all(
            select(OrderGroupEntry.group_id).join(Order, OrderGroupEntry.order_id == Order.id).where(Order.client_id.in_(field_clients)),
            select(OrderGroupEntry.group_id).join(ContactLensOrder, OrderGroupEntry.contact_lens_id == ContactLensOrder.id).where(ContactLensOrder.client_id.in_(field_clients)))
        query = query.filter(or_(OrderGroup.payer_client_id.in_(field_clients), OrderGroup.id.in_(field_entries)))
    if named_clients is not None:
        named_entries = db.query(OrderGroupEntry.group_id).outerjoin(Order, OrderGroupEntry.order_id == Order.id).outerjoin(ContactLensOrder, OrderGroupEntry.contact_lens_id == ContactLensOrder.id).filter(or_(Order.client_id.in_(named_clients), ContactLensOrder.client_id.in_(named_clients)))
        query = query.filter(OrderGroup.id.in_(named_entries))
    if named_payers is not None:
        query = query.filter(OrderGroup.payer_client_id.in_(named_payers))
    if number:
        # The whole number: it is looked up in the per-clinic order number index instead of reading every order.
        query = query.filter(OrderGroup.id.in_(union_all(
            select(OrderGroupEntry.group_id).join(Order, OrderGroupEntry.order_id == Order.id).where(Order.clinic_id.in_(allowed), order_number_matches(Order, number)),
            select(OrderGroupEntry.group_id).join(ContactLensOrder, OrderGroupEntry.contact_lens_id == ContactLensOrder.id).where(ContactLensOrder.clinic_id.in_(allowed), order_number_matches(ContactLensOrder, number)))))
    query = query.filter(*_payment_status_conditions(filters, OrderGroup, Billing.order_group_id))
    query = query.filter(*build_column_filter_conditions(filters, {"date": ColumnFilter(OrderGroup.opened_date, "date"), "clinic": lookup_filter(OrderGroup.clinic_id)}))
    if kinds != LIST_KINDS or statuses is not None:
        regular = db.query(OrderGroupEntry.group_id).join(Order, OrderGroupEntry.order_id == Order.id).filter(*_order_kind_filters(kinds))
        contact = db.query(OrderGroupEntry.group_id).join(ContactLensOrder, OrderGroupEntry.contact_lens_id == ContactLensOrder.id)
        if statuses is not None:
            regular = regular.filter(Order.order_data["details"]["order_status"].as_string().in_(statuses))
            contact = contact.filter(ContactLensOrder.order_status.in_(statuses))
        choices = []
        if kinds & {"regular", "products"}: choices.append(OrderGroup.id.in_(regular))
        if "contact" in kinds: choices.append(OrderGroup.id.in_(contact))
        query = query.filter(or_(*choices) if choices else false())
    # Imports and older installations may contain orders without group entries.
    # Include them in the same SQL page; reading history must not write records.
    candidates = [query.with_entities(OrderGroup.id.label("id"), OrderGroup.opened_date.label("opened_date"), literal("group").label("kind")).statement]
    for model, entry_column, order_kind in ((Order, OrderGroupEntry.order_id, "regular"), (ContactLensOrder, OrderGroupEntry.contact_lens_id, "contact")):
        if not kinds & ({"contact"} if order_kind == "contact" else {"regular", "products"}):
            continue
        legacy = select(model.id.label("id"), model.order_date.label("opened_date"), literal(order_kind).label("kind")).where(
            model.clinic_id.in_(allowed), model.deleted_at.is_(None),
            ~exists().where(entry_column == model.id), *(_order_kind_filters(kinds) if model is Order else []))
        if client_id:
            legacy = legacy.where(model.client_id == client_id)
        if q:
            legacy = legacy.where(or_(model.client_id.in_(matched_clients), model.type.ilike(f"%{q}%"), order_number_matches(model, q),
                *([model.type == PRODUCTS_ORDER_TYPE] if model is Order and names_products_order(q) else [])))
        if statuses is not None:
            legacy = legacy.where((model.order_data["details"]["order_status"].as_string() if order_kind == "regular" else model.order_status).in_(statuses))
        # A standalone order's client is both its participant and its payer.
        for named in (named_clients, named_payers, field_clients):
            if named is not None:
                legacy = legacy.where(model.client_id.in_(named))
        if number:
            legacy = legacy.where(order_number_matches(model, number))
        legacy = legacy.where(*_payment_status_conditions(filters, model, Billing.order_id if model is Order else Billing.contact_lens_id))
        legacy = legacy.where(*build_column_filter_conditions(filters, {"date": ColumnFilter(model.order_date, "date"), "clinic": lookup_filter(model.clinic_id)}))
        candidates.append(legacy)
    combined = union_all(*candidates).subquery()
    return combined


def order_list_items(db, page):
    # Load everything the page needs in a few batched queries rather than several per row.
    ids_of = lambda kind: [row.id for row in page if row.kind == kind]
    groups = {group.id: group for group in db.query(OrderGroup).filter(OrderGroup.id.in_(ids_of("group"))).all()} if ids_of("group") else {}
    group_items = dict(zip(groups, group_dicts(db, list(groups.values()))))
    records = {kind: {record.id: record for record in db.query(model).filter(model.id.in_(ids_of(kind))).all()} if ids_of(kind) else {}
               for kind, model in (("regular", Order), ("contact", ContactLensOrder))}
    client_ids = {record.client_id for kind_records in records.values() for record in kind_records.values()}
    clients = {client.id: client for client in db.query(Client).filter(Client.id.in_(client_ids)).all()} if client_ids else {}
    billings = {}
    for kind, anchor in (("regular", Billing.order_id), ("contact", Billing.contact_lens_id)):
        if ids_of(kind):
            for billing in db.query(Billing).filter(anchor.in_(ids_of(kind))).order_by(Billing.id).all():
                billings.setdefault((kind, getattr(billing, anchor.key)), billing)
    items = []
    for row in page:
        if row.kind == "group":
            items.append(group_items[row.id])
            continue
        record = records[row.kind][row.id]
        client = clients.get(record.client_id)
        billing = billings.get((row.kind, row.id))
        items.append({"id": row.id, "clinic_id": record.clinic_id, "payer_client_id": record.client_id,
                      "opened_date": record.order_date, "revision": 1,
                      "legacy_order": {"kind": row.kind, "id": row.id},
                      "entries": [{"kind": row.kind, "position": 0, "order": row_dict(record)}],
                      "clients": [{key: getattr(client, key) for key in ("id", "first_name", "last_name", "clinic_id")}] if client else [],
                      "billing": row_dict(billing) if billing else None, "line_items": []})
    return items


@router.get("")
def list_groups(client_id: int | None = None, clinic_id: int | None = None, limit: int = Query(25, ge=1, le=100), offset: int = Query(0, ge=0), q: str | None = None, kind: str | None = None, status: str | None = None, order: str = "date_desc",
                db: Session = Depends(get_db), user: User = Depends(get_current_user),
                filters: str | None = None,  # JSON column filters: number|date|clients|kinds|status|payer|balance
                client_fields: ClientFieldSearch = Depends(client_field_params)):
    combined = order_list_candidates(db, user, client_id, clinic_id, q, kind, status, filters, client_fields)
    total = db.execute(select(func.count()).select_from(combined)).scalar_one()
    dates = combined.c.opened_date.asc() if order == "date_asc" else combined.c.opened_date.desc()
    page = db.execute(select(combined).order_by(dates.nulls_last(), combined.c.kind, combined.c.id.desc()).offset(offset).limit(limit)).all()
    return {"items": order_list_items(db, page), "total": total}

@router.post("/resolve/{kind}/{order_id}")
def link_imported_order(kind: str, order_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if kind not in {"regular", "contact"}:
        raise HTTPException(422, "Unknown order kind")
    order = (get_scoped_order if kind == "regular" else get_scoped_contact_lens_order)(db, user, order_id)
    group = ensure_standalone_group(db, order, kind == "contact")
    db.commit()
    return group_dict(db, group)


@router.delete("/client/{client_id}")
def delete_group_client(client_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from services.trash_service import move_to_trash
    from services.order_group_service import protect_group
    client = get_writable_client(db, user, client_id)
    group_ids = db.query(OrderGroup.id).outerjoin(OrderGroupEntry).outerjoin(Order, OrderGroupEntry.order_id == Order.id).outerjoin(ContactLensOrder, OrderGroupEntry.contact_lens_id == ContactLensOrder.id).filter(
        or_(Order.client_id == client.id, ContactLensOrder.client_id == client.id, OrderGroup.payer_client_id == client.id)).distinct()
    groups = db.query(OrderGroup).filter(OrderGroup.id.in_(group_ids)).order_by(OrderGroup.id).populate_existing().with_for_update().all()
    with group_write(db):
        for group in groups:
            protect_group(db, group)
            group.revision += 1
        item = move_to_trash(db, user, "client", client.id)
    return {"message": "Client moved to Trash", "trash_item_id": item.id, "expires_at": item.expires_at, "side_effects": "backend"}


@router.post("/restore/{trash_id}")
def restore_group_records(trash_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from services.trash_service import _scoped_item, restore_item
    from models import TrashMember
    item = _scoped_item(db, user, trash_id, lock=True)
    members = db.query(TrashMember).filter(TrashMember.trash_item_id == item.id).all()
    group_ids = set()
    for member in members:
        if member.entity_type == "order_group":
            group_ids.add(member.entity_id)
        elif member.entity_type in {"order", "contact_lens_order"}:
            column = OrderGroupEntry.order_id if member.entity_type == "order" else OrderGroupEntry.contact_lens_id
            group_ids.update(row[0] for row in db.query(OrderGroupEntry.group_id).filter(column == member.entity_id).all())
    with group_write(db):
        for group in db.query(OrderGroup).execution_options(include_deleted=True).filter(OrderGroup.id.in_(group_ids)).with_for_update().all():
            group.revision += 1
        return restore_item(db, user, trash_id)


@router.get("/{group_id}")
def read_group(group_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return group_dict(db, get_group(db, user, group_id))


@router.post("")
def create_group(payload: OrderGroupSave, idempotency_key: str = Header(...), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    payload = payload.model_dump(exclude_unset=True) if isinstance(payload, OrderGroupSave) else payload
    try:
        return save_group(db, user, payload, creation_key=idempotency_key)
    except IntegrityError:
        db.rollback()
        existing = db.query(OrderGroup).filter(OrderGroup.creation_key == idempotency_key).first()
        if existing:
            return group_dict(db, get_group(db, user, existing.id))
        raise
    except Exception:
        db.rollback()
        raise


@router.put("/{group_id}")
def update_group(group_id: int, payload: OrderGroupSave, db: Session = Depends(get_db), user: User = Depends(get_current_user), idempotency_key: Annotated[str | None, Header()] = None):
    payload = payload.model_dump(exclude_unset=True) if isinstance(payload, OrderGroupSave) else payload
    try:
        return save_group(db, user, payload, group_id=group_id, request_key=idempotency_key)
    except Exception:
        db.rollback()
        raise


@router.delete("/{group_id}/entries/{entry_id}")
def remove_entry(group_id: int, entry_id: int, revision: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return save_group(db, user, {"revision": revision, "removed_entry_ids": [entry_id]}, group_id=group_id)


@router.delete("/{group_id}")
def remove_group(group_id: int, revision: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from services.trash_service import move_to_trash
    group = get_group(db, user, group_id, lock=True)
    check_revision(group, revision)
    with group_write(db):
        item = move_to_trash(db, user, "order_group", group.id)
    return {"trash_item_id": item.id}


@router.get("/{group_id}/payments")
def payments(group_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from EndPoints.billing import get_billing_payments
    get_group(db, user, group_id)
    billing = db.query(Billing).filter(Billing.order_group_id == group_id).first()
    return get_billing_payments(billing.id, db, user) if billing else []


@router.post("/{group_id}/payments")
def add_payment(group_id: int, payment: BillingPaymentCreate, revision: int, db: Session = Depends(get_db), user: User = Depends(get_current_user), idempotency_key: Annotated[str | None, Header()] = None):
    from EndPoints.billing import claim_payment, record_payment
    if (user.role_level or 1) < 2:
        raise HTTPException(403, "Editing permission is required")
    group = get_group(db, user, group_id, lock=True)
    billing = db.query(Billing).filter(Billing.order_group_id == group.id).first()
    if not billing:
        check_revision(group, revision)
        raise HTTPException(409, "Save billing before adding a payment")
    claim, stored = claim_payment(db, user, billing.id, payment, idempotency_key)
    if stored:
        return {"payment": stored, "group": group_dict(db, group)}
    check_revision(group, revision)
    with group_write(db):
        group.revision += 1
        result = record_payment(db, billing, payment, claim)
    return {"payment": result, "group": group_dict(db, group)}


@router.delete("/{group_id}/payments/{payment_id}")
def remove_payment(group_id: int, payment_id: int, revision: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from EndPoints.billing import delete_billing_payment
    if (user.role_level or 1) < 2:
        raise HTTPException(403, "Editing permission is required")
    group = get_group(db, user, group_id, lock=True)
    check_revision(group, revision)
    billing = db.query(Billing).filter(Billing.order_group_id == group.id).first()
    if not billing:
        raise HTTPException(404, "Billing not found")
    with group_write(db):
        group.revision += 1
        delete_billing_payment(billing.id, payment_id, db, user)
    return group_dict(db, group)


@router.patch("/{group_id}/billing")
def update_group_billing(group_id: int, payload: OrderGroupBillingPatch, db: Session = Depends(get_db), user: User = Depends(get_current_user), idempotency_key: Annotated[str | None, Header()] = None):
    from services.order_group_service import patch_group_billing
    try:
        return patch_group_billing(db, user, group_id, payload.model_dump(exclude_unset=True), request_key=idempotency_key)
    except Exception:
        db.rollback()
        raise
