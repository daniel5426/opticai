from services.imported_client_history import clinical_exam_filter
from fastapi import APIRouter, Depends, Header, HTTPException, Query
from fastapi.encoders import jsonable_encoder
from sqlalchemy.orm import Session
from sqlalchemy.dialects.postgresql import insert as pg_insert
from typing import Annotated, List, Optional
from datetime import datetime, timezone
from zoneinfo import ZoneInfo
from database import get_db
from models import AuthSession, Client, Family, Clinic, User, OpticalExam, Appointment, Order, Referral, File, MedicalLog, ContactLensOrder, ExamLayoutInstance, CampaignClientExecution, RecentClientVisit, PrescriptionSearchIndex
from campaign_models import CampaignContactClaim, CampaignDelivery
from pydantic import BaseModel
from schemas import ClientCreate, ClientUpdate, Client as ClientSchema, ClientOrdersContext, ClientDuplicateCheck, ClientMergeRequest, ClientMergeResult
from sqlalchemy import and_, func, or_
from auth import get_current_auth_session, get_current_user
from utils.column_filters import lookup_filter, ColumnFilter, build_column_filter_conditions
from utils.table_search import build_all_terms_search_condition, search_blob
from utils.client_field_search import ClientFieldSearch, client_field_conditions, client_field_params
from utils.storage import upload_base64_image
from security.scope import (
    assert_company_scope,
    assert_clinic_scope,
    get_record_clinic_ids,
    client_scope_conditions,
    client_clinic_condition,
    assert_record_scope,
    normalize_record_clinic,
    get_scoped_client,
    get_writable_client,
    normalize_clinic_id_for_company,
    resolve_company_id,
)
from services.client_duplicates import duplicate_groups, find_duplicates
from services.client_merge import plan_merge, replaced_values, unresolved
from services.field_changes import changed_fields
from services.request_keys import claim_request
from services.trash_service import move_to_trash


CEO_LEVEL = 4

router = APIRouter(prefix="/clients", tags=["clients"])


# Imports store English codes while the app writes Hebrew; match every spelling of a gender.
GENDER_SYNONYMS = {
    "זכר": ("זכר", "male", "m"),
    "נקבה": ("נקבה", "female", "f"),
    "אחר": ("אחר", "other"),
}


def gender_condition(value: str):
    synonyms = GENDER_SYNONYMS.get(value.strip(), (value.strip(),))
    return func.lower(func.trim(Client.gender)).in_([synonym.lower() for synonym in synonyms])


def client_list_query(db, current_user, clinic_id, search, gender, order, filters=None, client_fields: ClientFieldSearch | None = None):
    base = db.query(
        Client.id,
        Client.clinic_id,
        Client.first_name,
        Client.last_name,
        Client.gender,
        Client.national_id,
        Client.phone_mobile,
        Client.email,
        Client.family_id,
        Client.family_role,
    )
    base = base.filter(*client_scope_conditions(db, current_user, clinic_id))
    base = base.filter(Client.merged_into_client_id.is_(None))
    if gender and gender != "all":
        base = base.filter(gender_condition(gender))

    search_condition = build_all_terms_search_condition(
        search,
        text_expressions=[
            search_blob(
                Client.first_name,
                Client.last_name,
                Client.national_id,
                Client.phone_mobile,
                Client.email,
            ),
        ],
        date_columns=[
            Client.date_of_birth,
            Client.file_creation_date,
            Client.membership_end,
            Client.service_end,
        ],
    )
    if search_condition is not None:
        base = base.filter(search_condition)
    base = base.filter(*client_field_conditions(client_fields))
    base = base.filter(*build_column_filter_conditions(filters, {
        "clinic": lookup_filter(Client.clinic_id, id_condition=lambda branch: client_clinic_condition([branch])),
        "id": ColumnFilter(Client.id),
        "first_name": ColumnFilter(Client.first_name),
        "last_name": ColumnFilter(Client.last_name),
        "gender": ColumnFilter(None, "options", option_condition=gender_condition),
        "national_id": ColumnFilter(Client.national_id),
        "phone_mobile": ColumnFilter(Client.phone_mobile),
        "email": ColumnFilter(Client.email),
        "family_role": ColumnFilter(Client.family_role),
    }))


    order_columns = {
        "id": Client.id,
        "first_name": Client.first_name,
        "last_name": Client.last_name,
        "gender": Client.gender,
        "national_id": Client.national_id,
        "phone_mobile": Client.phone_mobile,
        "email": Client.email,
        "family_role": Client.family_role,
    }
    order_key, _, order_direction = (order or "id_desc").rpartition("_")
    order_column = order_columns.get(order_key, Client.id)
    if order_direction == "asc":
        base = base.order_by(order_column.asc().nulls_last(), Client.id.asc())
    else:
        base = base.order_by(order_column.desc().nulls_last(), Client.id.desc())
    return base


@router.get("/paginated")
def get_clients_paginated(
    clinic_id: Optional[int] = Query(None, description="Filter by clinic ID"),
    all_clinics: bool = Query(False, description="Every clinic the user may access, ignoring clinic_id"),
    limit: int = Query(25, ge=1, le=100, description="Max items to return"),
    offset: int = Query(0, ge=0, description="Items to skip"),
    order: Optional[str] = Query("id_desc", description="Sort order: id_desc|id_asc"),
    search: Optional[str] = Query(None, description="Search by name/phone/email"),
    gender: Optional[str] = Query(None, description="Filter by gender"),
    filters: Optional[str] = Query(None, description="JSON column filters: id|first_name|last_name|gender|national_id|phone_mobile|email|family_role"),
    national_id_exact: Optional[str] = Query(None, max_length=100),
    exclude_client_id: Optional[int] = Query(None, gt=0),
    include_total: bool = Query(True, description="Include the exact total count"),
    count_only: bool = Query(False, description="Return only the exact total count"),
    client_fields: ClientFieldSearch = Depends(client_field_params),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    base = client_list_query(db, current_user, None if all_clinics else clinic_id, search, gender, order, filters, client_fields)
    if national_id_exact is not None:
        import re
        normalize = lambda value: re.sub(r"[^0-9]", "", value or "").lstrip("0")
        if db.get_bind().dialect.name == "sqlite":
            db.connection().connection.driver_connection.create_function("prysm_national_id", 1, normalize, deterministic=True)
            normalized = func.prysm_national_id(Client.national_id)
        else:
            normalized = func.ltrim(func.regexp_replace(func.coalesce(Client.national_id, ""), "[^0-9]", "", "g"), "0")
        base = base.filter(normalized == normalize(national_id_exact))
    if exclude_client_id is not None:
        base = base.filter(Client.id != exclude_client_id)
    total = base.order_by(None).count() if include_total or count_only else None
    if count_only:
        return {"items": [], "total": total or 0, "has_more": False}
    rows = base.offset(offset).limit(limit + 1).all()
    effective_company_id = resolve_company_id(db, current_user)
    items = [
        {
            "id": r[0],
            "clinic_id": r[1],
            "company_id": effective_company_id,
            "first_name": r[2],
            "last_name": r[3],
            "gender": r[4],
            "national_id": r[5],
            "phone_mobile": r[6],
            "email": r[7],
            "family_id": r[8],
            "family_role": r[9],
        }
        for r in rows[:limit]
    ]
    return { "items": items, "total": total, "has_more": len(rows) > limit }

@router.get("/last-exam-dates")
def get_clients_last_exam_dates(
    ids: List[int] = Query(..., max_length=100, description="Client ids, e.g. one list page"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Latest exam date per client, for list views; clients outside the user's scope or without exams are omitted."""
    rows = (
        db.query(OpticalExam.client_id, func.max(OpticalExam.exam_date))
        .join(Client, Client.id == OpticalExam.client_id)
        .filter(clinical_exam_filter(), OpticalExam.client_id.in_(ids), OpticalExam.deleted_at.is_(None), *client_scope_conditions(db, current_user))
        .group_by(OpticalExam.client_id)
        .all()
    )
    return {str(client_id): last_exam_date for client_id, last_exam_date in rows if last_exam_date}


def record_offers_answer(client: Client, user: User, accepts: bool) -> None:
    client.send_notifications = accepts
    client.marketing_asked_at = datetime.now(timezone.utc)
    client.marketing_asked_by_user_id = user.id


def new_client(db: Session, current_user: User, payload: dict) -> Client:
    """Add a client inside the caller's transaction."""
    payload["company_id"] = resolve_company_id(db, current_user)
    payload["clinic_id"] = normalize_record_clinic(db, current_user, payload.get("clinic_id"))
    if not payload.get("file_creation_date"):
        # The quick "new client" forms (calendar, appointments, sidebar) send no file date.
        payload["file_creation_date"] = datetime.now(ZoneInfo("Asia/Jerusalem")).date()
    if payload.get("family_id"):
        from security.scope import get_scoped_family
        get_scoped_family(db, current_user, payload["family_id"])
    if payload.get('profile_picture'):
        try:
            payload['profile_picture'] = upload_base64_image(payload['profile_picture'], f"clients/{payload.get('clinic_id') or 'no-clinic'}/{payload.get('id') or 'new'}/profile")
        except Exception:
            pass
    db_client = Client(**payload)
    if db_client.send_notifications: record_offers_answer(db_client, current_user, True)
    db.add(db_client)
    db.flush()
    return db_client


@router.post("/", response_model=ClientSchema)
def create_client(
    client: ClientCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    idempotency_key: Annotated[Optional[str], Header(alias="Idempotency-Key")] = None,
):
    claim = claim_request(db, resolve_company_id(db, current_user), "client", idempotency_key, client)
    if claim.record_id:
        return get_scoped_client(db, current_user, claim.record_id)
    db_client = new_client(db, current_user, client.model_dump())
    claim.record_id = db_client.id
    db.commit()
    db.refresh(db_client)
    return db_client


@router.post("/duplicates")
def check_client_duplicates(
    candidate: ClientDuplicateCheck,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Existing files that may be the same person, across the whole company. A POST keeps personal details out of URLs."""
    return {"items": find_duplicates(db, current_user, candidate, candidate.exclude_client_id)}


@router.get("/duplicate-groups")
def get_client_duplicate_groups(
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return duplicate_groups(db, current_user, limit, offset)

@router.get("/recent")
def get_recent_clients(
    clinic_id: Optional[int] = Query(None),
    limit: int = Query(10, ge=1, le=50),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    session: AuthSession = Depends(get_current_auth_session),
):
    clinic_id = clinic_id if clinic_id is not None else (session.clinic_id or current_user.clinic_id)
    if clinic_id is None:
        return []
    assert_clinic_scope(db, current_user, clinic_id, allow_maintenance=True)
    # Visits are stored per user; every station of a branch shares one list, so keep each client's latest visit.
    latest = (
        db.query(
            RecentClientVisit.id.label("id"),
            func.row_number().over(
                partition_by=RecentClientVisit.client_id,
                order_by=(RecentClientVisit.visited_at.desc(), RecentClientVisit.id.desc()),
            ).label("position"),
        )
        .filter(RecentClientVisit.clinic_id == clinic_id)
        .subquery()
    )
    rows = (
        db.query(RecentClientVisit, Client)
        .join(latest, and_(latest.c.id == RecentClientVisit.id, latest.c.position == 1))
        .join(Client, Client.id == RecentClientVisit.client_id)
        .filter(Client.company_id == resolve_company_id(db, current_user))
        .filter(Client.merged_into_client_id.is_(None))
        .order_by(RecentClientVisit.visited_at.desc(), RecentClientVisit.id.desc())
        .limit(limit)
        .all()
    )
    return [
        {
            "id": visit.id,
            "user_id": visit.user_id,
            "clinic_id": visit.clinic_id,
            "client_id": visit.client_id,
            "visited_at": visit.visited_at,
            "client": client,
        }
        for visit, client in rows
    ]

def _client_snapshot(client: Client) -> dict:
    return jsonable_encoder({
        column.name: getattr(client, column.name)
        for column in Client.__table__.columns
        if column.name != "merge_snapshot"
    })

def _merged_records():
    """Everything that belongs to a client and follows them into the surviving file."""
    from agent.models import FollowupTask, DocumentIndex
    return (OpticalExam, Appointment, Order, ContactLensOrder, Referral, File, MedicalLog, CampaignClientExecution,
            CampaignDelivery, PrescriptionSearchIndex, FollowupTask, DocumentIndex)


@router.get("/merge-preview")
def preview_client_merge(
    canonical_client_id: int,
    duplicate_client_ids: List[int] = Query(..., max_length=20),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """What a merge will move, fill in and ask, without changing anything."""
    canonical = get_writable_client(db, current_user, canonical_client_id)
    duplicates = [get_writable_client(db, current_user, client_id)
                  for client_id in dict.fromkeys(duplicate_client_ids) if client_id != canonical_client_id]
    if not duplicates:
        raise HTTPException(status_code=422, detail="At least one duplicate client is required")
    plan = plan_merge(canonical, duplicates)
    counts = {model.__tablename__: db.query(func.count(model.id)).filter(
        model.client_id.in_([client.id for client in duplicates])).scalar() or 0
        for model in (OpticalExam, Appointment, Order, ContactLensOrder, Referral, File, MedicalLog)}
    family_ids = {client.family_id for client in (canonical, *duplicates) if client.family_id}
    return {
        "canonical_client_id": canonical.id,
        "counts": counts,
        "filled": plan["filled"],
        "conflicts": [{key: item[key] for key in ("field", "both", "options")} for item in plan["conflicts"]],
        "families": {family.id: family.name for family in db.query(Family).filter(Family.id.in_(family_ids))},
    }


@router.post("/merge", response_model=ClientMergeResult)
def merge_clients(
    request: ClientMergeRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    duplicate_ids = list(dict.fromkeys(request.duplicate_client_ids))
    if request.canonical_client_id in duplicate_ids:
        duplicate_ids.remove(request.canonical_client_id)
    if not duplicate_ids:
        raise HTTPException(status_code=422, detail="At least one duplicate client is required")

    all_ids = [request.canonical_client_id, *duplicate_ids]
    clients = (
        db.query(Client)
        .filter(Client.id.in_(all_ids))
        .order_by(Client.id)
        .with_for_update()
        .all()
    )
    by_id = {client.id: client for client in clients}
    if len(by_id) != len(all_ids):
        raise HTTPException(status_code=404, detail="One or more clients were not found")

    canonical = by_id[request.canonical_client_id]
    get_scoped_client(db, current_user, canonical.id)
    if canonical.merged_into_client_id:
        raise HTTPException(status_code=422, detail="Canonical client is already merged")

    company_id = canonical.company_id
    for duplicate_id in duplicate_ids:
        duplicate = by_id[duplicate_id]
        get_scoped_client(db, current_user, duplicate.id)
        if duplicate.company_id != company_id:
            raise HTTPException(status_code=422, detail="Clients must belong to the same company")
        if duplicate.merged_into_client_id:
            raise HTTPException(status_code=422, detail="One or more duplicate clients are already merged")

    duplicates = [by_id[client_id] for client_id in duplicate_ids]
    plan = plan_merge(canonical, duplicates, request.field_choices)
    if request.field_choices is not None and unresolved(plan):
        # A file changed after the preview: ask again instead of choosing for the user.
        raise HTTPException(409, {"code": "merge_choices_required", "fields": unresolved(plan)})

    # This path uses bulk SQL, so preflight protected groups explicitly rather
    # than relying on the ORM legacy-write guard.
    from models import OrderGroup, OrderGroupEntry
    matching_groups = db.query(OrderGroup.id).outerjoin(OrderGroupEntry).outerjoin(Order, OrderGroupEntry.order_id == Order.id).outerjoin(ContactLensOrder, OrderGroupEntry.contact_lens_id == ContactLensOrder.id).filter(
        or_(Order.client_id.in_(all_ids), ContactLensOrder.client_id.in_(all_ids), OrderGroup.payer_client_id.in_(all_ids))).distinct()
    grouped = db.query(OrderGroup).filter(OrderGroup.id.in_(matching_groups)).order_by(OrderGroup.id).with_for_update().all()
    # A merge is a group-aware transaction; preserve every group and clinic.
    from services.order_group_service import group_write
    from agent.models import InsightCache, AgentContext, PreparedChange
    for group in grouped:
        assert_record_scope(db, current_user, group)
    moved = {client_id: {} for client_id in duplicate_ids}
    for group in grouped:
        if group.payer_client_id in duplicate_ids:
            moved[group.payer_client_id].setdefault("order_groups", []).append(group.id)
            group.payer_client_id = canonical.id
        group.revision += 1

    reassigned_counts = {}
    for model in _merged_records():
        if model is not PrescriptionSearchIndex:  # Derived from the records themselves.
            for record_id, client_id in db.query(model.id, model.client_id).execution_options(include_deleted=True).filter(
                    model.client_id.in_(duplicate_ids)).order_by(model.id):
                moved[client_id].setdefault(model.__tablename__, []).append(record_id)
        count = (
            db.query(model)
            .execution_options(include_deleted=True)
            .filter(model.client_id.in_(duplicate_ids))
            .update({"client_id": canonical.id}, synchronize_session=False)
        )
        reassigned_counts[model.__tablename__] = count
    # "Once per client" claims are unique per client, so keep one when several duplicates have it.
    claims = db.query(CampaignContactClaim).filter(CampaignContactClaim.client_id.in_(all_ids)).all()
    kept = {(claim.campaign_id, claim.channel) for claim in claims if claim.client_id == canonical.id}
    for claim in claims:
        if claim.client_id == canonical.id:
            continue
        key, delivery_id = (claim.campaign_id, claim.channel), claim.delivery_id
        db.delete(claim)
        if key not in kept:
            kept.add(key)
            db.add(CampaignContactClaim(campaign_id=key[0], channel=key[1], client_id=canonical.id, delivery_id=delivery_id))

    db.query(RecentClientVisit).filter(RecentClientVisit.client_id.in_(duplicate_ids)).delete(synchronize_session=False)

    # Preserve registration-clinic membership through existing merge aliases.
    for alias_id, client_id in db.query(Client.id, Client.merged_into_client_id).execution_options(include_deleted=True).filter(
            Client.company_id == company_id, Client.merged_into_client_id.in_(duplicate_ids)):
        moved[client_id].setdefault("merged_clients", []).append(alias_id)
    # Enough to take the files apart again by hand: which records came from where, and what the surviving file held.
    replaced = replaced_values(canonical, plan["values"])
    now = datetime.now(timezone.utc)
    for duplicate_id in duplicate_ids:
        duplicate = by_id[duplicate_id]
        duplicate.merged_into_client_id = canonical.id
        duplicate.merged_at = now
        duplicate.merged_by_user_id = current_user.id
        duplicate.merge_snapshot = {**_client_snapshot(duplicate), "merge": {
            "canonical_client_id": canonical.id, "merged_client_ids": duplicate_ids, "moved_records": moved[duplicate_id],
            "replaced_values": replaced, "field_choices": request.field_choices}}
    for field, value in plan["values"].items():
        setattr(canonical, field, value)

    db.query(Client).execution_options(include_deleted=True).filter(Client.company_id == company_id,
        Client.merged_into_client_id.in_(duplicate_ids)).update({"merged_into_client_id": canonical.id}, synchronize_session=False)
    contexts = db.query(AgentContext.id).filter(AgentContext.company_id == company_id, AgentContext.patient_scope.in_(duplicate_ids))
    db.query(PreparedChange).filter(PreparedChange.context_id.in_(contexts), PreparedChange.status == "prepared").update({"status": "expired"}, synchronize_session=False)
    db.query(InsightCache).filter(InsightCache.client_id.in_(all_ids)).delete(synchronize_session=False)
    for part in ("exam", "order", "referral", "contact_lens", "appointment", "file", "medical"):
        setattr(canonical, f"ai_{part}_state", None)
    canonical.client_updated_date = func.now()
    with group_write(db):
        db.flush()
    db.commit()
    return {
        "canonical_client_id": canonical.id,
        "merged_client_ids": duplicate_ids,
        "reassigned_counts": reassigned_counts,
        "updated_fields": sorted(replaced),
    }

@router.get("/{client_id}", response_model=ClientSchema)
def get_client(
    client_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    return get_scoped_client(db, current_user, client_id)

def _has_value(value):
    return value is not None and value != ""

def _to_number_value(value):
    if not _has_value(value):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None

def _collect_addition_add_sources(exam_data):
    sources = {}
    if not isinstance(exam_data, dict):
        return sources

    for key, value in exam_data.items():
        if key != "addition" and not key.startswith("addition-"):
            continue
        if not isinstance(value, dict):
            continue
        for add_type in ("read", "int", "bif", "mul"):
            r_value = _to_number_value(value.get(f"r_{add_type}"))
            l_value = _to_number_value(value.get(f"l_{add_type}"))
            if r_value is None and l_value is None:
                continue
            current = sources.get(add_type, {})
            if r_value is not None:
                current["r_ad"] = r_value
            if l_value is not None:
                current["l_ad"] = l_value
            sources[add_type] = current
    return sources

@router.get("/{client_id}/exam-dates")
def get_client_exam_dates(
    client_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """First and last exam date of a client (glasses and contact-lens exams), computed live."""
    client_id = get_scoped_client(db, current_user, client_id).id
    first_exam_date, last_exam_date = (
        db.query(func.min(OpticalExam.exam_date), func.max(OpticalExam.exam_date))
        .filter(clinical_exam_filter(), OpticalExam.client_id == client_id)
        .one()
    )
    return {"first_exam_date": first_exam_date, "last_exam_date": last_exam_date}


@router.get("/{client_id}/orders-context", response_model=ClientOrdersContext)
def get_client_orders_context(
    client_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    client = get_scoped_client(db, current_user, client_id)
    client_id = client.id

    latest_exam = (
        db.query(OpticalExam)
        .filter(clinical_exam_filter(), OpticalExam.client_id == client_id)
        .order_by(OpticalExam.exam_date.desc().nulls_last(), OpticalExam.id.desc())
        .first()
    )
    from services.products_orders import glasses_order_filter
    latest_regular_order = (
        # An earlier order is a source to copy a prescription from, which a products order has none of.
        db.query(Order.id)
        .filter(Order.client_id == client_id, glasses_order_filter())
        .order_by(Order.order_date.desc().nulls_last(), Order.id.desc())
        .first()
    )
    latest_contact_order = (
        db.query(ContactLensOrder.id)
        .filter(ContactLensOrder.client_id == client_id)
        .order_by(ContactLensOrder.order_date.desc().nulls_last(), ContactLensOrder.id.desc())
        .first()
    )

    latest_exam_add_sources = {}
    if latest_exam:
        instances = (
            db.query(ExamLayoutInstance.exam_data)
            .filter(ExamLayoutInstance.exam_id == latest_exam.id)
            .order_by(ExamLayoutInstance.order.asc().nulls_last(), ExamLayoutInstance.id.asc())
            .all()
        )
        for (exam_data,) in instances:
            instance_sources = _collect_addition_add_sources(exam_data or {})
            for add_type, source in instance_sources.items():
                latest_exam_add_sources[add_type] = {
                    **latest_exam_add_sources.get(add_type, {}),
                    **source,
                }

    return {
        "latest_exam_id": latest_exam.id if latest_exam else None,
        "latest_regular_order_id": latest_regular_order[0] if latest_regular_order else None,
        "latest_contact_order_id": latest_contact_order[0] if latest_contact_order else None,
        "latest_exam_add_sources": latest_exam_add_sources,
    }

@router.get("/", response_model=List[ClientSchema])
def get_all_clients(
    clinic_id: Optional[int] = Query(None, description="Filter by clinic ID"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    allowed_clinic_ids = get_record_clinic_ids(db, current_user, clinic_id)
    query = db.query(Client).filter(*client_scope_conditions(db, current_user, clinic_id)).filter(Client.merged_into_client_id.is_(None))
    return query.all()

@router.post("/{client_id}/recent-visit")
def mark_recent_client_visit(
    client_id: int,
    clinic_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    session: AuthSession = Depends(get_current_auth_session),
):
    client = get_scoped_client(db, current_user, client_id)
    if client.merged_into_client_id:
        raise HTTPException(status_code=422, detail="Cannot mark merged client as recent")

    # Published desktops omit clinic_id, including company admins with no
    # assigned clinic. Retain their original registration-clinic fallback.
    visit_clinic_id = clinic_id if clinic_id is not None else (session.clinic_id or current_user.clinic_id or client.clinic_id)
    visit_clinic_id = normalize_clinic_id_for_company(db, current_user, visit_clinic_id)
    stmt = (
        pg_insert(RecentClientVisit)
        .values(
            user_id=current_user.id,
            clinic_id=visit_clinic_id,
            client_id=client.id,
            visited_at=func.now(),
        )
        .on_conflict_do_update(
            index_elements=["user_id", "clinic_id", "client_id"],
            set_={"visited_at": func.now()},
        )
        .returning(RecentClientVisit.id, RecentClientVisit.visited_at)
    )
    visit = db.execute(stmt).mappings().one()
    db.commit()
    return {"success": True, "visited_at": visit["visited_at"]}


@router.put("/{client_id}", response_model=ClientSchema)
def update_client(
    client_id: int,
    client: ClientUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    db_client = get_writable_client(db, current_user, client_id, lock=True)
    
    update_fields = changed_fields(db_client, client)
    update_fields.pop("company_id", None)
    update_fields.pop("clinic_id", None)
    if update_fields.get("family_id"):
        from security.scope import get_scoped_family
        get_scoped_family(db, current_user, update_fields["family_id"])
    if update_fields.get('profile_picture'):
        try:
            update_fields['profile_picture'] = upload_base64_image(update_fields['profile_picture'], f"clients/{db_client.clinic_id or 'no-clinic'}/{client_id}/profile")
        except Exception:
            pass
    # Only a changed switch is an answer; saving the rest of the form is not.
    offers = update_fields.get("send_notifications")
    if offers is None:
        update_fields.pop("send_notifications", None)
    elif offers != db_client.send_notifications:
        record_offers_answer(db_client, current_user, offers)
    for field, value in update_fields.items():
        setattr(db_client, field, value)
    
    db.commit()
    db.refresh(db_client)
    return db_client

class OffersAnswer(BaseModel):
    accepts: bool

@router.put("/{client_id}/offers-answer", response_model=ClientSchema)
def answer_offers(
    client_id: int,
    answer: OffersAnswer,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """The client's spoken answer to "may we send you offers?", recorded by staff."""
    client = get_writable_client(db, current_user, client_id, lock=True)
    record_offers_answer(client, current_user, answer.accepts)
    db.commit()
    db.refresh(client)
    return client

@router.delete("/{client_id}")
def delete_client(
    client_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    from EndPoints.order_groups import delete_group_client
    from models import TrashItem
    get_writable_client(db, current_user, client_id)
    result = delete_group_client(client_id, db, current_user)
    item = db.get(TrashItem, result["trash_item_id"])
    return {"message": "Client deleted successfully", "trash_item_id": item.id, "expires_at": item.expires_at, "side_effects": "backend"}

@router.get("/{client_id}/family-members", response_model=List[ClientSchema])
def get_family_members(
    client_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    client = get_scoped_client(db, current_user, client_id)
    
    if not client.family_id:
        return []
    
    return db.query(Client).filter(Client.family_id == client.family_id).filter(Client.merged_into_client_id.is_(None)).all()

@router.put("/{client_id}/update-date")
def update_client_updated_date(
    client_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    from sqlalchemy.sql import func
    client = get_writable_client(db, current_user, client_id)
    
    client.client_updated_date = func.now()
    db.commit()
    return {"message": "Client updated date updated successfully"}

@router.put("/{client_id}/ai-states")
def update_client_ai_states(
    client_id: int, 
    ai_states: dict, 
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    client = get_writable_client(db, current_user, client_id)
    
    mapping = {
        "exam": "ai_exam_state",
        "order": "ai_order_state",
        "referral": "ai_referral_state",
        "appointment": "ai_appointment_state",
        "file": "ai_file_state",
        "medical": "ai_medical_state",
    }

    for key, value in ai_states.items():
        field_name = mapping.get(key, key)
        if hasattr(client, field_name):
            setattr(client, field_name, value)
    client.ai_updated_date = func.now()
    
    db.commit()
    return {"message": "AI states updated successfully"}

@router.put("/{client_id}/ai-part-state")
def update_client_ai_part_state(
    client_id: int, 
    part: str, 
    ai_part_state: str, 
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    client = get_writable_client(db, current_user, client_id)
    
    field_name = f"ai_{part}_state"
    if hasattr(client, field_name):
        setattr(client, field_name, ai_part_state)
        client.ai_updated_date = func.now()
        db.commit()
        return {"message": f"AI {part} state updated successfully"}
    else:
        raise HTTPException(status_code=400, detail=f"Invalid part: {part}")

@router.get("/{client_id}/all-data-for-ai")
def get_all_client_data_for_ai(
    client_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    client = get_scoped_client(db, current_user, client_id)
    client_id = client.id

    exams = db.query(OpticalExam).filter(OpticalExam.client_id == client_id).all()
    appointments = db.query(Appointment).filter(Appointment.client_id == client_id).all()
    orders = db.query(Order).filter(Order.client_id == client_id).all()
    referrals = db.query(Referral).filter(Referral.client_id == client_id).all()
    files = db.query(File).filter(File.client_id == client_id).all()
    medical_logs = db.query(MedicalLog).filter(MedicalLog.client_id == client_id).order_by(MedicalLog.id.desc()).all()

    try:
        print(
            f"[AI DEBUG] all-data-for-ai client_id={client_id} "
            f"exams={len(exams)} appointments={len(appointments)} orders={len(orders)} "
            f"referrals={len(referrals)} files={len(files)} medical_logs={len(medical_logs)}"
        )
        if medical_logs:
            print("[AI DEBUG] medical_log_ids:", [ml.id for ml in medical_logs])
    except Exception:
        pass

    return {
        "client": client,
        "family": client.family,
        "exams": exams,
        "appointments": appointments,
        "orders": orders,
        "referrals": referrals,
        "files": files,
        "medical_logs": medical_logs,
    }

@router.get("/stats/company/{company_id}")
def get_company_new_clients_stats(
    company_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    if current_user.role_level < CEO_LEVEL:
        raise HTTPException(status_code=403, detail="Access denied")
    assert_company_scope(current_user, company_id)
    month_expr = func.date_trunc('month', Client.file_creation_date)
    month_str = func.to_char(month_expr, 'YYYY-MM')
    rows = (
        db.query(month_str.label('month'), func.count(Client.id).label('count'))
        .join(Clinic, Clinic.id == Client.clinic_id)
        .filter(Clinic.company_id == company_id)
        .group_by(month_expr)
        .order_by(month_expr)
        .all()
    )
    return [{"month": r.month, "count": int(r.count)} for r in rows]
