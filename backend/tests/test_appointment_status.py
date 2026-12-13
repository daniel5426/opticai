import os
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ.setdefault("DATABASE_URL", "sqlite:///:memory:")
os.environ.setdefault("SECRET_KEY", "development-secret-for-tests-only")
os.environ.setdefault("TOKEN_ENCRYPTION_KEY", "development-encryption-key-for-tests")

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import EndPoints.appointments as appointments_endpoint
from models import Appointment, Base, Client, Clinic, Company, User
from schemas import AppointmentStatusUpdate


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)()
    company = Company(name="Company", owner_full_name="Owner")
    other_company = Company(name="Other", owner_full_name="Other")
    session.add_all([company, other_company])
    session.flush()
    clinic = Clinic(company_id=company.id, name="Clinic", unique_id="status-clinic")
    session.add(clinic)
    session.flush()
    client = Client(company_id=company.id, clinic_id=clinic.id, first_name="Dana")
    session.add(client)
    session.flush()
    session.add(Appointment(id=1, company_id=company.id, clinic_id=clinic.id, client_id=client.id, time="09:00"))
    session.add(User(id=1, username="ceo", role_level=4, company_id=company.id, clinic_id=clinic.id))
    session.add(User(id=2, username="outsider", role_level=4, company_id=other_company.id))
    session.commit()
    yield session
    session.close()


def _set(db, user_id, **fields):
    user = db.get(User, user_id)
    return appointments_endpoint.update_appointment_status(1, AppointmentStatusUpdate(**fields), db=db, current_user=user)


def test_new_appointment_status_is_unknown(db):
    appointment = db.get(Appointment, 1)
    assert appointment.confirmed is None
    assert appointment.arrived is None


def test_status_fields_save_independently(db):
    result = _set(db, 1, confirmed=True)
    assert (result.confirmed, result.arrived) == (True, None)

    result = _set(db, 1, arrived=False)
    assert (result.confirmed, result.arrived) == (True, False)

    db.expire_all()
    stored = db.get(Appointment, 1)
    assert (stored.confirmed, stored.arrived) == (True, False)


def test_status_can_go_back_to_unknown(db):
    _set(db, 1, confirmed=True, arrived=True)
    result = _set(db, 1, confirmed=None)
    assert (result.confirmed, result.arrived) == (None, True)


def test_status_respects_company_scope(db):
    with pytest.raises(HTTPException) as error:
        _set(db, 2, confirmed=True)
    assert error.value.status_code in (403, 404)
    db.expire_all()
    assert db.get(Appointment, 1).confirmed is None


def test_new_appointment_keeps_the_status_chosen_in_its_form(db, monkeypatch):
    from schemas import AppointmentCreate

    monkeypatch.setattr(appointments_endpoint, "reconcile_calendar_owner", lambda *_args, **_kwargs: None)
    appointment = db.get(Appointment, 1)
    created = appointments_endpoint.create_appointment(
        AppointmentCreate(client_id=appointment.client_id, clinic_id=appointment.clinic_id, time="10:00", confirmed=True),
        db=db,
        current_user=db.get(User, 1),
    )
    db.expire_all()
    stored = db.get(Appointment, created.id)
    assert (stored.confirmed, stored.arrived) == (True, None)
