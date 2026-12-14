import os
import sys
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ.setdefault("DATABASE_URL", "sqlite:///:memory:")
os.environ.setdefault("SECRET_KEY", "development-secret-for-tests-only")
os.environ.setdefault("TOKEN_ENCRYPTION_KEY", "development-encryption-key-for-tests")

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import services.appointment_arrival as arrival
from models import Appointment, Base, Client, Clinic, Company, OpticalExam

TODAY = date(2026, 12, 14)


@pytest.fixture()
def db(monkeypatch):
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)()
    company = Company(name="Company", owner_full_name="Owner")
    session.add(company)
    session.flush()
    clinic = Clinic(company_id=company.id, name="Clinic", unique_id="arrival-clinic")
    session.add(clinic)
    session.flush()
    session.add_all([
        Client(id=1, company_id=company.id, clinic_id=clinic.id, first_name="Dana"),
        Client(id=2, company_id=company.id, clinic_id=clinic.id, first_name="Noa"),
    ])
    session.commit()
    session.info["ids"] = (company.id, clinic.id)
    yield session
    session.close()


def at(monkeypatch, hour, minute=0):
    monkeypatch.setattr(arrival, "_now", lambda: datetime(2026, 12, 14, hour, minute, tzinfo=ZoneInfo("Asia/Jerusalem")))


def appointment(db, time="10:00", duration=30, client_id=1, arrived=None, day=TODAY):
    company_id, clinic_id = db.info["ids"]
    row = Appointment(company_id=company_id, clinic_id=clinic_id, client_id=client_id, date=day, time=time, duration=duration, arrived=arrived)
    db.add(row)
    db.commit()
    return row.id


def exam(db, client_id=1, exam_date=TODAY):
    company_id, clinic_id = db.info["ids"]
    db.add(OpticalExam(company_id=company_id, clinic_id=clinic_id, client_id=client_id, exam_date=exam_date, test_name="Exam"))
    db.commit()


def arrived(db, appointment_id):
    db.expire_all()
    return db.get(Appointment, appointment_id).arrived


@pytest.mark.parametrize("hour, minute", [(10, 10), (8, 0), (12, 30), (9, 0)])
def test_an_exam_during_or_within_two_hours_marks_arrived(db, monkeypatch, hour, minute):
    appointment_id = appointment(db, "10:00", 30)
    at(monkeypatch, hour, minute)
    exam(db)
    assert arrived(db, appointment_id) is True


@pytest.mark.parametrize("hour, minute", [(7, 59), (12, 31), (16, 0)])
def test_an_exam_further_away_leaves_it_unknown(db, monkeypatch, hour, minute):
    appointment_id = appointment(db, "10:00", 30)
    at(monkeypatch, hour, minute)
    exam(db)
    assert arrived(db, appointment_id) is None


def test_a_no_set_by_hand_stays(db, monkeypatch):
    appointment_id = appointment(db, arrived=False)
    at(monkeypatch, 10, 5)
    exam(db)
    assert arrived(db, appointment_id) is False


def test_only_that_clients_appointment_today_and_an_exam_dated_today(db, monkeypatch):
    other_client = appointment(db, client_id=2)
    tomorrow = appointment(db, day=date(2026, 12, 15))
    mine = appointment(db)
    at(monkeypatch, 10, 5)
    exam(db, exam_date=date(2026, 12, 1))  # An old exam, such as one imported, says nothing about today.
    assert arrived(db, mine) is None
    exam(db)
    assert (arrived(db, mine), arrived(db, other_client), arrived(db, tomorrow)) == (True, None, None)


def test_the_change_moves_the_calendar_revision(db, monkeypatch):
    appointment(db)
    clinic = db.get(Clinic, db.info["ids"][1])
    before = clinic.google_calendar_revision or 0
    at(monkeypatch, 10, 5)
    exam(db)
    db.expire_all()
    assert (db.get(Clinic, clinic.id).google_calendar_revision or 0) > before
