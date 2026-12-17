from zoneinfo import ZoneInfo
from services.appointment_calendar_owner import reconcile as reconcile_calendar_owner
from security.scope import record_filter
from fastapi import APIRouter, Depends, Header, HTTPException, Query
from sqlalchemy.orm import Session
from typing import Annotated, List, Optional
from datetime import date, datetime
from database import get_db
from models import Appointment, Client, User, Clinic
from pydantic import BaseModel
from schemas import AppointmentCreate, AppointmentUpdate, AppointmentStatusUpdate, AppointmentWithClientCreate, Appointment as AppointmentSchema, Client as ClientSchema
from auth import get_current_user
from utils.column_filters import lookup_filter, ColumnFilter, build_column_filter_conditions
from utils.client_field_search import ClientFieldSearch, client_field_conditions, client_field_params
from utils.table_search import build_all_terms_search_condition, search_blob, spaced_concat
from sqlalchemy import func
from security.scope import (
    apply_clinic_user_scope,
    get_record_clinic_ids,
    get_scoped_appointment,
    get_scoped_client,
    get_scoped_user,
    normalize_clinic_id_for_company,
    require_company_admin,
    resolve_company_id,
)
from services.exam_layout_catalog import usable_layout
from services.field_changes import changed_fields, lock_record
from services.request_keys import claim_request
from services.trash_service import move_to_trash


CEO_LEVEL = 4

router = APIRouter(prefix="/appointments", tags=["appointments"])

def new_appointment(db: Session, current_user: User, data: dict) -> Appointment:
    """Add an appointment inside the caller's transaction, or raise when the time is taken."""
    # apply_clinic_user_scope already validates and normalizes the clinic, client,
    # and assigned user. Re-running those checks here adds remote DB round trips.
    payload = apply_clinic_user_scope(db, current_user, data, new_record=True)
    payload.pop("google_calendar_event_id", None)  # Mapping is server-owned.
    if payload.get("exam_layout_id"):
        payload["exam_layout_id"] = usable_layout(
            db, payload["company_id"], payload["clinic_id"], payload["exam_layout_id"],
        ).id
    db_appointment = Appointment(**payload)
    from agent.config import enabled
    if enabled() and db_appointment.date and db_appointment.time:
        from services.appointment_schedule import find_conflict, overlap_error
        conflict = find_conflict(db, db_appointment.clinic_id, db_appointment.user_id, db_appointment.date, db_appointment.time, db_appointment.duration or 30, lock=True)
        if conflict:
            raise overlap_error(db, conflict)
    db.add(db_appointment)
    db.flush()

    # Keep the appointment write and client AI invalidation atomic. This avoids a
    # second commit on the critical save path and prevents stale client AI state.
    client = db.query(Client).filter(Client.id == db_appointment.client_id).first()
    if client:
        client.client_updated_date = func.now()
        client.ai_appointment_state = None

    reconcile_calendar_owner(db, db_appointment, current_user)
    return db_appointment


@router.post("/", response_model=AppointmentSchema)
def create_appointment(
    appointment: AppointmentCreate, 
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    idempotency_key: Annotated[Optional[str], Header(alias="Idempotency-Key")] = None,
):
    try:
        if not appointment.client_id:
            raise HTTPException(status_code=422, detail="client_id is required")
        if idempotency_key:
            claim = claim_request(db, resolve_company_id(db, current_user), "appointment", idempotency_key, appointment)
            if claim.record_id:
                return get_scoped_appointment(db, current_user, claim.record_id)
        db_appointment = new_appointment(db, current_user, appointment.dict())
        if idempotency_key:
            claim.record_id = db_appointment.id
        db.commit()
        db.refresh(db_appointment)
        db_appointment.calendar_sync_owned = True
        return db_appointment
    except HTTPException:
        raise
    except Exception as e:
        db.rollback()
        # The message of a database error quotes the appointment, so only its type is logged.
        print(f"Error creating appointment: {type(e).__name__}")
        raise HTTPException(status_code=422, detail="Error creating appointment")


class AppointmentWithClient(BaseModel):
    client: ClientSchema
    appointment: AppointmentSchema


@router.post("/with-client", response_model=AppointmentWithClient)
def create_appointment_with_client(
    payload: AppointmentWithClientCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    idempotency_key: Annotated[Optional[str], Header(alias="Idempotency-Key")] = None,
):
    """A new client and their first appointment, together or not at all: a refused time leaves no client file behind."""
    from EndPoints.clients import new_client
    try:
        claim = claim_request(db, resolve_company_id(db, current_user), "client_appointment", idempotency_key, payload)
        if claim.record_id:
            appointment = get_scoped_appointment(db, current_user, claim.record_id)
            return {"client": get_scoped_client(db, current_user, appointment.client_id), "appointment": appointment}
        client = new_client(db, current_user, payload.client.model_dump())
        appointment = new_appointment(db, current_user, {**payload.appointment.model_dump(), "client_id": client.id})
        claim.record_id = appointment.id
        db.commit()
    except Exception:
        db.rollback()
        raise
    db.refresh(client)
    db.refresh(appointment)
    appointment.calendar_sync_owned = True
    return {"client": client, "appointment": appointment}

def appointment_list_query(db, current_user, clinic_id, search, exam_name, date_scope, order, filters=None, client_fields: ClientFieldSearch | None = None):
    # Build base query with joins to include client and user names
    base = (
        db.query(
            Appointment,
            spaced_concat(Client.last_name, Client.first_name).label('client_full_name'),
            func.coalesce(User.full_name, User.username).label('examiner_name')
        )
        .outerjoin(Client, Client.id == Appointment.client_id)
        .outerjoin(User, User.id == Appointment.user_id)
    )
    allowed_clinic_ids = get_record_clinic_ids(db, current_user, clinic_id)
    base = base.filter(record_filter(db, current_user, Appointment, clinic_id))
    if exam_name and exam_name != "all":
        base = base.filter(Appointment.exam_name == exam_name)
    today = datetime.now(ZoneInfo("Asia/Jerusalem")).date()
    if date_scope == "today":
        base = base.filter(Appointment.date == today)
    elif date_scope == "upcoming":
        base = base.filter(Appointment.date > today)
    elif date_scope == "past":
        base = base.filter(Appointment.date < today)
    search_condition = build_all_terms_search_condition(
        search,
        text_expressions=[
            search_blob(Appointment.time, Appointment.exam_name, Appointment.note),
            search_blob(Client.first_name, Client.last_name, Client.national_id, Client.phone_mobile, Client.email),
            search_blob(User.full_name, User.username, User.email, User.phone),
        ],
        date_columns=[Appointment.date],
    )
    if search_condition is not None:
        base = base.filter(search_condition)
    base = base.filter(*client_field_conditions(client_fields))
    base = base.filter(*build_column_filter_conditions(filters, {
        "clinic": lookup_filter(Appointment.clinic_id),
        "date": ColumnFilter(Appointment.date, "date"),
        "time": ColumnFilter(Appointment.time),
        "client": ColumnFilter(spaced_concat(Client.last_name, Client.first_name)),
        "exam_name": ColumnFilter(Appointment.exam_name, "options"),
        "examiner": lookup_filter(Appointment.user_id, func.coalesce(User.full_name, User.username)),
        "note": ColumnFilter(Appointment.note),
    }))
    
    order_columns = {
        "date": Appointment.date,
        "time": Appointment.time,
        "id": Appointment.id,
        "client": spaced_concat(Client.last_name, Client.first_name),
        "exam_name": Appointment.exam_name,
        "examiner": func.coalesce(User.full_name, User.username),
        "note": Appointment.note,
    }
    order_key, _, order_direction = (order or "date_desc").rpartition("_")
    order_column = order_columns.get(order_key, Appointment.date)
    if order_direction == "asc":
        base = base.order_by(order_column.asc().nulls_last(), Appointment.id.asc())
    else:
        base = base.order_by(order_column.desc().nulls_last(), Appointment.id.desc())
    return base


@router.get("/paginated")
def get_appointments_paginated(
    clinic_id: Optional[int] = Query(None, description="Filter by clinic ID"),
    limit: int = Query(25, ge=1, le=100, description="Max items to return"),
    offset: int = Query(0, ge=0, description="Items to skip"),
    order: Optional[str] = Query("date_desc", description="Sort order: date_desc|date_asc|id_desc|id_asc"),
    search: Optional[str] = Query(None, description="Search by date/time/exam_name/note or client name"),
    date_scope: Optional[str] = Query(None, description="Filter by date scope: all|today|upcoming|past"),
    exam_name: Optional[str] = Query(None, description="Filter by exact exam name"),
    filters: Optional[str] = Query(None, description="JSON column filters: date|time|client|exam_name|examiner|note"),
    include_total: bool = Query(True, description="Include the exact total count"),
    count_only: bool = Query(False, description="Return only the exact total count"),
    client_fields: ClientFieldSearch = Depends(client_field_params),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    base = appointment_list_query(db, current_user, clinic_id, search, exam_name, date_scope, order, filters, client_fields)
    total = base.count() if include_total or count_only else None
    if count_only:
        return {"items": [], "total": total or 0, "has_more": False}
    rows = base.offset(offset).limit(limit + 1).all()
    # rows are tuples (Appointment, client_full_name, examiner_name)
    items = []
    for row in rows[:limit]:
        appt = row[0]
        setattr(appt, 'client_full_name', row[1])
        setattr(appt, 'examiner_name', row[2])
        items.append(appt)
    return {"items": items, "total": total, "has_more": len(rows) > limit}

@router.get("/{appointment_id}", response_model=AppointmentSchema)
def get_appointment(
    appointment_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    row = (
        db.query(
            Appointment,
            spaced_concat(Client.last_name, Client.first_name).label('client_full_name'),
            func.coalesce(User.full_name, User.username).label('examiner_name')
        )
        .outerjoin(Client, Client.id == Appointment.client_id)
        .outerjoin(User, User.id == Appointment.user_id)
        .filter(Appointment.id == appointment_id)
        .first()
    )
    appointment = row[0] if row else None
    if not appointment:
        raise HTTPException(status_code=404, detail="Appointment not found")
    get_scoped_appointment(db, current_user, appointment_id)
    setattr(appointment, 'client_full_name', row[1])
    setattr(appointment, 'examiner_name', row[2])
    return appointment

@router.get("/", response_model=List[AppointmentSchema])
def get_all_appointments(
    clinic_id: Optional[int] = Query(None, description="Filter by clinic ID"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    base = (
        db.query(
            Appointment,
            spaced_concat(Client.last_name, Client.first_name).label('client_full_name'),
            func.coalesce(User.full_name, User.username).label('examiner_name')
        )
        .outerjoin(Client, Client.id == Appointment.client_id)
        .outerjoin(User, User.id == Appointment.user_id)
    )
    allowed_clinic_ids = get_record_clinic_ids(db, current_user, clinic_id)
    base = base.filter(record_filter(db, current_user, Appointment, clinic_id))
    rows = base.all()
    items = []
    for row in rows:
        appt = row[0]
        setattr(appt, 'client_full_name', row[1])
        setattr(appt, 'examiner_name', row[2])
        items.append(appt)
    return items

@router.get("/client/{client_id}", response_model=List[AppointmentSchema])
def get_appointments_by_client(
    client_id: int,
    clinic_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    client_id = get_scoped_client(db, current_user, client_id).id
    rows = (
        db.query(
            Appointment,
            spaced_concat(Client.last_name, Client.first_name).label('client_full_name'),
            func.coalesce(User.full_name, User.username).label('examiner_name')
        )
        .outerjoin(Client, Client.id == Appointment.client_id)
        .outerjoin(User, User.id == Appointment.user_id)
        .filter(Appointment.client_id == client_id, record_filter(db, current_user, Appointment, clinic_id))
        .order_by(Appointment.date.desc().nulls_last(), Appointment.id.desc())
        .all()
    )
    items = []
    for row in rows:
        appt = row[0]
        setattr(appt, 'client_full_name', row[1])
        setattr(appt, 'examiner_name', row[2])
        items.append(appt)
    return items

@router.get("/user/{user_id}", response_model=List[AppointmentSchema])
def get_appointments_by_user(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    get_scoped_user(db, current_user, user_id)
    rows = (
        db.query(
            Appointment,
            spaced_concat(Client.last_name, Client.first_name).label('client_full_name'),
            func.coalesce(User.full_name, User.username).label('examiner_name')
        )
        .outerjoin(Client, Client.id == Appointment.client_id)
        .outerjoin(User, User.id == Appointment.user_id)
        .filter(Appointment.user_id == user_id, record_filter(db, current_user, Appointment))
        .all()
    )
    items = []
    for row in rows:
        appt = row[0]
        setattr(appt, 'client_full_name', row[1])
        setattr(appt, 'examiner_name', row[2])
        items.append(appt)
    return items

@router.put("/{appointment_id}", response_model=AppointmentSchema)
def update_appointment(
    appointment_id: int,
    appointment: AppointmentUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    db_appointment = lock_record(db, get_scoped_appointment(db, current_user, appointment_id))
    previous_owner_id, previous_event_id = db_appointment.user_id, db_appointment.google_calendar_event_id
    # The column holds a day. Single reads return it as midnight and lists as a plain day.
    midnight = lambda day: f"{str(day)[:10]}T00:00:00" if day else None
    if appointment.base_values and "date" in appointment.base_values:
        appointment.base_values["date"] = midnight(appointment.base_values["date"])
    update_fields = changed_fields(db_appointment, appointment, current={"date": midnight(db_appointment.date)})
    update_fields.pop("google_calendar_event_id", None)
    if update_fields:
        candidate = {
            "client_id": db_appointment.client_id,
            "clinic_id": db_appointment.clinic_id,
            "user_id": db_appointment.user_id,
        }
        candidate.update({k: update_fields[k] for k in candidate.keys() & update_fields.keys()})
        scoped = apply_clinic_user_scope(db, current_user, candidate, current_client_id=db_appointment.client_id)
        for key in ("client_id", "clinic_id", "user_id"):
            if key in update_fields:
                update_fields[key] = scoped[key]
    if update_fields.get("exam_layout_id") and update_fields["exam_layout_id"] != db_appointment.exam_layout_id:
        update_fields["exam_layout_id"] = usable_layout(
            db, db_appointment.company_id, update_fields.get("clinic_id", db_appointment.clinic_id),
            update_fields["exam_layout_id"],
        ).id
    from agent.config import enabled
    if enabled() and set(update_fields) & {'date', 'time', 'duration', 'user_id', 'clinic_id'}:
        from services.appointment_schedule import find_conflict, overlap_error
        candidate = {field: update_fields.get(field, getattr(db_appointment, field)) for field in ('date', 'time', 'duration', 'user_id', 'clinic_id')}
        conflict = candidate['date'] and candidate['time'] and find_conflict(db, candidate['clinic_id'], candidate['user_id'], candidate['date'], candidate['time'], candidate['duration'] or 30, exclude=db_appointment.id, lock=True)
        if conflict:
            raise overlap_error(db, conflict)
    for field, value in update_fields.items():
        setattr(db_appointment, field, value)
    
    reconcile_calendar_owner(db, db_appointment, current_user, previous_owner_id, previous_event_id)
    db.commit()
    # bump client_updated_date and clear ai_appointment_state to avoid stale AI
    try:
        if db_appointment.client_id:
            client = db.query(Client).filter(Client.id == db_appointment.client_id).first()
            if client:
                client.client_updated_date = func.now()
                client.ai_appointment_state = None
                db.commit()
    except Exception:
        pass
    db.refresh(db_appointment)
    db_appointment.calendar_sync_owned = True
    return db_appointment

@router.patch("/{appointment_id}/status", response_model=AppointmentSchema)
def update_appointment_status(
    appointment_id: int,
    status: AppointmentStatusUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Set whether the client confirmed and whether they arrived.

    A light write of its own: it doesn't move the appointment, so it skips the overlap
    check and the Google calendar sync that a full update runs.
    """
    db_appointment = get_scoped_appointment(db, current_user, appointment_id)
    for field, value in status.model_dump(exclude_unset=True).items():
        setattr(db_appointment, field, value)
    db.commit()
    db.refresh(db_appointment)
    return db_appointment

@router.delete("/{appointment_id}")
def delete_appointment(
    appointment_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    get_scoped_appointment(db, current_user, appointment_id)
    item = move_to_trash(db, current_user, "appointment", appointment_id)
    return {"message": "Appointment deleted successfully", "trash_item_id": item.id, "expires_at": item.expires_at, "side_effects": "backend"}

@router.put("/{appointment_id}/google-event-id")
def update_appointment_google_event_id(
    appointment_id: int, 
    google_event_id: Optional[str], 
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    appointment = get_scoped_appointment(db, current_user, appointment_id)
    
    # Old clients may acknowledge a renderer-created event. Preserve the route
    # shape, but never accept a client-selected ID for another owner's calendar.
    db.commit()
    # bump client_updated_date and clear ai_appointment_state to avoid stale AI
    try:
        if appointment.client_id:
            client = db.query(Client).filter(Client.id == appointment.client_id).first()
            if client:
                client.client_updated_date = func.now()
                client.ai_appointment_state = None
                db.commit()
    except Exception:
        pass
    return {"message": "Google event ID updated successfully"} 

@router.get("/stats/company/{company_id}")
def get_company_appointments_stats(
    company_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    require_company_admin(db, current_user, company_id)
    month_expr = func.date_trunc('month', Appointment.date)
    month_str = func.to_char(month_expr, 'YYYY-MM')
    rows = (
        db.query(month_str.label('month'), func.count(Appointment.id).label('count'))
        .join(Clinic, Clinic.id == Appointment.clinic_id)
        .filter(Clinic.company_id == company_id)
        .group_by(month_expr)
        .order_by(month_expr)
        .all()
    )
    return [{"month": r.month, "count": int(r.count)} for r in rows]
