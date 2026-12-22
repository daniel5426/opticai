"""Saving company, clinic, settings and staff rows, shared by their own endpoints and by `/settings/save-all`."""
import logging

from fastapi import HTTPException
from sqlalchemy import func

from models import Clinic, Settings, User
from services.field_changes import changed_fields
from utils.storage import YEAR, upload_base64_image

logger = logging.getLogger(__name__)

# A logo that could not be uploaded is refused, so the user knows it was not saved.
LOGOS = {"logo_path", "clinic_logo_path"}

# Accepted from the forms but never stored or returned under these names, so there is no stored value to compare.
WRITE_ONLY = {"password": None, "entry_pin": None, "remove_entry_pin": None}


def store_logo(value, path):
    """Upload a logo and return its address. Printed for years, so the address must not expire like other images'."""
    try:
        return upload_base64_image(value, path, expires_in=20 * YEAR)
    except Exception:
        logger.exception("Logo upload failed")
        raise HTTPException(502, {"code": "image_upload_failed"})


def store_image(payload, field, path):
    """Replace an uploaded image with its address. Call before locking: storage may answer slowly."""
    if getattr(payload, field):
        if field in LOGOS:
            setattr(payload, field, store_logo(getattr(payload, field), path))
            return
        try:
            setattr(payload, field, upload_base64_image(getattr(payload, field), path))
        except Exception:
            pass


def workspace_changes(db, record, payload) -> dict:
    """Lock `record` until commit and return the fields to write.

    Every other table refers to these rows, so the lock must not stop inserts that only point at them.
    """
    db.refresh(record, with_for_update={"key_share": True})
    changes = changed_fields(record, payload, current=WRITE_ONLY)
    columns = record.__table__.columns
    missing = {field: None for field, value in changes.items()
               if value is None and field in columns and not columns[field].nullable}
    if missing:
        raise HTTPException(422, {"code": "field_required", "fields": missing})
    return changes


def assert_email_free(db, user_id, email):
    normalized = (email or "").strip().lower()
    if normalized and db.query(User.id).filter(func.lower(func.trim(User.email)) == normalized, User.id != user_id).first():
        raise HTTPException(400, "EMAIL_ALREADY_REGISTERED")


def clinic_settings(db, clinic_id, *, lock=False):
    """The clinic's settings row. With `lock`, nobody else can create one before this transaction ends."""
    if lock:
        db.query(Clinic.id).filter(Clinic.id == clinic_id).with_for_update(key_share=True).one()
    return db.query(Settings).filter(Settings.clinic_id == clinic_id).order_by(Settings.id).first()
