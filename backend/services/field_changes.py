"""Save the fields a user changed without overwriting a newer value somebody else stored."""
from typing import Any, Dict, Optional

from fastapi import HTTPException
from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel


class BaseValues(BaseModel):
    """Mixed into update schemas. Published desktops omit it and keep writing the whole record."""
    base_values: Optional[Dict[str, Any]] = None


def _plain(value):
    value = jsonable_encoder(value)
    return None if value == "" else value


def changed_fields(record, payload, *, current=None) -> dict:
    """The fields to write to `record`, which the caller has locked.

    `base_values` holds what each changed field contained when editing began. A field that has since changed to something
    else is a conflict. `current` overrides stored values whose API representation differs from the column.
    """
    data = payload.model_dump(exclude_unset=True)
    base = data.pop("base_values", None)
    if base is None:
        return data
    conflicts = {}
    for field, value in data.items():
        if field not in base:
            continue
        stored = _plain(current[field] if current and field in current else getattr(record, field))
        if stored != _plain(base[field]) and stored != _plain(value):
            conflicts[field] = stored
    if conflicts:
        raise HTTPException(409, {"code": "field_conflict", "fields": conflicts})
    return data


def lock_record(db, record):
    """Re-read `record` under a row lock so the comparison and the write see the same values."""
    db.refresh(record, with_for_update=True)
    return record
