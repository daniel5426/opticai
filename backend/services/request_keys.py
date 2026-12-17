"""Recognise a repeated create request, so a double click or a lost reply never creates a second record."""
from hashlib import sha256
import json

from fastapi import HTTPException
from fastapi.encoders import jsonable_encoder
from sqlalchemy.exc import IntegrityError

from models import RequestKey


def claim_request(db, company_id, scope, key, payload) -> RequestKey:
    """Call inside the transaction that creates the record.

    When the returned claim has a `record_id`, an earlier identical request already created it: return that record.
    Otherwise create the record, `db.flush()`, set `claim.record_id`, then commit once.
    Requests without a key (published desktops) are not remembered.
    """
    fingerprint = sha256(json.dumps(jsonable_encoder(payload), sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    claim = RequestKey(company_id=company_id, scope=scope, key=key, fingerprint=fingerprint)
    if not key:
        return claim
    if len(key) > 64:
        raise HTTPException(422, "Invalid Idempotency-Key")
    try:
        with db.begin_nested():
            db.add(claim)
            db.flush()
        return claim
    except IntegrityError:
        existing = db.query(RequestKey).filter_by(company_id=company_id, scope=scope, key=key).first()
    if existing is None:
        raise HTTPException(409, {"code": "request_in_progress"})
    if existing.fingerprint != fingerprint:
        raise HTTPException(409, {"code": "request_key_reused", "record_id": existing.record_id})
    return existing
