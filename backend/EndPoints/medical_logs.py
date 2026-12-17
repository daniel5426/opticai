from security.scope import record_filter
from fastapi import APIRouter, Depends, Header, HTTPException, Query
from sqlalchemy.orm import Session
from typing import Annotated, List, Optional
from database import get_db
from models import MedicalLog, Client, User, Clinic
from sqlalchemy import func
from schemas import MedicalLogCreate, MedicalLogUpdate, MedicalLog as MedicalLogSchema
from auth import get_current_user
from security.scope import (
    apply_clinic_user_scope,
    get_record_clinic_ids,
    get_scoped_client,
    get_scoped_medical_log,
    resolve_company_id,
)
from services.field_changes import changed_fields, lock_record
from services.request_keys import claim_request
from services.trash_service import move_to_trash

router = APIRouter(prefix="/medical-logs", tags=["medical-logs"])

@router.post("/", response_model=MedicalLogSchema)
def create_medical_log(
    medical_log: MedicalLogCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    idempotency_key: Annotated[Optional[str], Header(alias="Idempotency-Key")] = None,
):
    claim = claim_request(db, resolve_company_id(db, current_user), "medical_log", idempotency_key, medical_log)
    if claim.record_id:
        return get_scoped_medical_log(db, current_user, claim.record_id)
    payload = apply_clinic_user_scope(db, current_user, medical_log.dict(), new_record=True)
    db_medical_log = MedicalLog(**payload)
    db.add(db_medical_log)
    db.flush()
    claim.record_id = db_medical_log.id
    db.commit()
    db.refresh(db_medical_log)
    # bump client_updated_date and clear ai_medical_state to avoid stale AI
    try:
        if db_medical_log.client_id:
            client = db.query(Client).filter(Client.id == db_medical_log.client_id).first()
            if client:
                client.client_updated_date = func.now()
                client.ai_medical_state = None
                db.commit()
    except Exception:
        pass
    return db_medical_log

@router.get("/{medical_log_id}", response_model=MedicalLogSchema)
def get_medical_log(
    medical_log_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return get_scoped_medical_log(db, current_user, medical_log_id)

@router.get("/", response_model=List[MedicalLogSchema])
def get_all_medical_logs(
    clinic_id: Optional[int] = Query(None, description="Filter by clinic ID"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    allowed_clinic_ids = get_record_clinic_ids(db, current_user, clinic_id)
    query = db.query(MedicalLog).filter(record_filter(db, current_user, MedicalLog, clinic_id))
    return query.all()

@router.get("/client/{client_id}", response_model=List[MedicalLogSchema])
def get_medical_logs_by_client(
    client_id: int,
    clinic_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    client_id = get_scoped_client(db, current_user, client_id).id
    medical_logs = (
        db.query(MedicalLog)
        .filter(MedicalLog.client_id == client_id, record_filter(db, current_user, MedicalLog, clinic_id))
        .order_by(MedicalLog.log_date.desc().nulls_last(), MedicalLog.id.desc())
        .all()
    )
    return medical_logs

@router.put("/{medical_log_id}", response_model=MedicalLogSchema)
def update_medical_log(
    medical_log_id: int,
    medical_log: MedicalLogUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    db_medical_log = lock_record(db, get_scoped_medical_log(db, current_user, medical_log_id))
    update_fields = changed_fields(db_medical_log, medical_log)
    if update_fields:
        candidate = {
            "client_id": db_medical_log.client_id,
            "clinic_id": db_medical_log.clinic_id,
            "user_id": db_medical_log.user_id,
        }
        candidate.update({k: update_fields[k] for k in candidate.keys() & update_fields.keys()})
        scoped = apply_clinic_user_scope(db, current_user, candidate, current_client_id=db_medical_log.client_id)
        for key in ("client_id", "clinic_id", "user_id"):
            if key in update_fields:
                update_fields[key] = scoped[key]
    for field, value in update_fields.items():
        setattr(db_medical_log, field, value)
    
    db.commit()
    # bump client_updated_date and clear ai_medical_state to avoid stale AI
    try:
        if db_medical_log.client_id:
            client = db.query(Client).filter(Client.id == db_medical_log.client_id).first()
            if client:
                client.client_updated_date = func.now()
                client.ai_medical_state = None
                db.commit()
    except Exception:
        pass
    db.refresh(db_medical_log)
    return db_medical_log

@router.delete("/{medical_log_id}")
def delete_medical_log(
    medical_log_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    get_scoped_medical_log(db, current_user, medical_log_id)
    item = move_to_trash(db, current_user, "medical_log", medical_log_id)
    return {"message": "Medical log deleted successfully", "trash_item_id": item.id, "expires_at": item.expires_at, "side_effects": "backend"}
