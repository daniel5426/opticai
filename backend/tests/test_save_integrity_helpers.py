"""The shared rules every editor relies on: save only what changed, and create once per request key."""
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from database import Base
from models import Client, Company, RequestKey
from services.field_changes import BaseValues, changed_fields
from services.request_keys import claim_request


class Update(BaseValues):
    name: str | None = None
    phone: str | None = None


def test_old_desktops_still_write_the_whole_record():
    assert changed_fields(SimpleNamespace(name="new", phone="1"), Update(name="old", phone="2")) == {"name": "old", "phone": "2"}


def test_changes_to_other_fields_do_not_conflict():
    stored = SimpleNamespace(name="changed elsewhere", phone="1")
    assert changed_fields(stored, Update(phone="2", base_values={"phone": "1"})) == {"phone": "2"}


def test_the_same_field_changed_twice_names_the_field_and_its_current_value():
    with pytest.raises(HTTPException) as refused:
        changed_fields(SimpleNamespace(name="theirs", phone="1"), Update(name="mine", base_values={"name": "before"}))
    assert refused.value.status_code == 409
    assert refused.value.detail == {"code": "field_conflict", "fields": {"name": "theirs"}}


def test_a_retry_whose_first_attempt_was_stored_is_accepted():
    assert changed_fields(SimpleNamespace(name="mine", phone=None), Update(name="mine", base_values={"name": "before"})) == {"name": "mine"}


def test_blank_and_missing_are_the_same_value():
    assert changed_fields(SimpleNamespace(name="", phone=None), Update(name="x", phone="1", base_values={"name": None, "phone": ""}))


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:", poolclass=StaticPool, connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine, tables=[Company.__table__, RequestKey.__table__])
    session = sessionmaker(bind=engine, autoflush=False)()
    session.add_all([Company(id=1, name="A", owner_full_name="S"), Company(id=2, name="B", owner_full_name="S")])
    session.commit()
    yield session
    session.close()
    engine.dispose()


def create(db, company, key, payload):
    claim = claim_request(db, company, "clients", key, payload)
    if claim.record_id:
        return claim.record_id, False
    claim.record_id = db.query(RequestKey).count() + 100
    db.commit()
    return claim.record_id, True


def test_a_repeated_request_returns_the_first_record(db):
    first, created = create(db, 1, "k", {"name": "a"})
    assert created
    assert create(db, 1, "k", {"name": "a"}) == (first, False)
    assert create(db, 2, "k", {"name": "a"})[1] is True
    assert create(db, 1, "other", {"name": "a"})[1] is True


def test_a_reused_key_with_different_contents_points_to_the_first_record(db):
    first, _ = create(db, 1, "k", {"name": "a"})
    with pytest.raises(HTTPException) as refused:
        create(db, 1, "k", {"name": "b"})
    assert refused.value.detail == {"code": "request_key_reused", "record_id": first}


def test_requests_without_a_key_are_not_remembered(db):
    claim = claim_request(db, 1, "clients", None, {"name": "a"})
    assert claim.record_id is None
    db.commit()
    assert db.query(RequestKey).count() == 0
