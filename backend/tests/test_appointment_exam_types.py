import importlib.util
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
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, inspect, text

from models import Appointment, LookupAppointmentExamType, LookupExamName, OpticalExam, User
from tests.test_scope_hardening import _client, _seed, _session_factory

# The two lists that show the layouts' names beside the clinic's own: appointment types and exam names.
LISTS = {"appointment-exam-types": LookupAppointmentExamType, "exam-names": LookupExamName}
LAYOUTS = "/api/v1/exam-layouts"


@pytest.fixture(params=LISTS)
def clinic(request):
    SessionLocal = _session_factory()
    ids = _seed(SessionLocal)
    with _client(SessionLocal, ids["clinic_user"]) as client:
        yield Clinic(client, ids, SessionLocal, request.param)


class Clinic:
    def __init__(self, client, ids, sessions, lookup):
        self.client, self.ids, self.sessions, self.id = client, ids, sessions, ids["clinic_a"]
        self.url, self.model = f"/api/v1/lookups/{lookup}", LISTS[lookup]

    def types(self):
        """Name -> whether it comes from a layout, in the order listed."""
        rows = self.client.get(f"{self.url}?clinic_id={self.id}").json()
        assert all((row["id"] < 0) == (row["layout_id"] is not None) for row in rows)
        return {row["name"]: row["layout_id"] is not None for row in rows}

    def type_id(self, name):
        return next(row["id"] for row in self.client.get(f"{self.url}?clinic_id={self.id}").json() if row["name"] == name)

    def add(self, name):
        return self.client.post(self.url, json={"clinic_id": self.id, "name": name})

    def rename(self, type_id, name):
        return self.client.put(f"{self.url}/{type_id}?clinic_id={self.id}", json={"name": name})

    def delete(self, type_id):
        return self.client.delete(f"{self.url}/{type_id}?clinic_id={self.id}")

    def layout(self, name, **fields):
        response = self.client.post(f"{LAYOUTS}/", json={"clinic_id": self.id, "name": name, "layout_data": "[]", "is_active": True, **fields})
        assert response.status_code == 200, response.text
        return response.json()["id"]


def test_a_clinic_adds_renames_and_deletes_its_own_types(clinic):
    with clinic.sessions() as db:
        db.add(clinic.model(clinic_id=clinic.ids["clinic_a2"], name="סניף אחר"))
        db.commit()
    made = clinic.add(" בדיקת ילדים ").json()
    assert made["name"] == "בדיקת ילדים"
    assert clinic.add("בדיקת ילדים").status_code == 400
    assert clinic.rename(made["id"], "ילדים").status_code == 200
    assert clinic.types() == {"ילדים": False}
    assert clinic.delete(made["id"]).status_code == 200
    assert clinic.types() == {}


def test_the_list_follows_the_layouts_as_they_are_added_renamed_turned_off_and_deleted(clinic):
    layout = clinic.layout("עדשות מגע")
    assert clinic.types() == {"עדשות מגע": True}
    clinic.client.put(f"{LAYOUTS}/{layout}", json={"name": "עדשות רכות"})
    assert clinic.types() == {"עדשות רכות": True}
    clinic.client.put(f"{LAYOUTS}/{layout}/activation", json={"clinic_id": clinic.id, "is_active": False})
    # An exam name stays, unlocked, until staff delete it. An appointment type starts a layout, so it goes with it.
    keeps = clinic.model is LookupExamName
    assert clinic.types() == ({"עדשות רכות": False} if keeps else {})
    if keeps:
        assert clinic.delete(clinic.type_id("עדשות רכות")).status_code == 200
        assert clinic.types() == {}
    clinic.client.put(f"{LAYOUTS}/{layout}/activation", json={"clinic_id": clinic.id, "is_active": True})
    assert clinic.types() == {"עדשות רכות": True}
    assert clinic.client.delete(f"{LAYOUTS}/{layout}").status_code == 200
    assert clinic.types() == {}
    with clinic.sessions() as db:
        assert db.query(clinic.model).count() == 0  # Never copied.


def test_turning_layouts_off_keeps_each_exam_name_once_and_only_in_that_clinic():
    SessionLocal = _session_factory()
    ids = _seed(SessionLocal)
    with _client(SessionLocal, ids["clinic_user"]) as client:
        names = Clinic(client, ids, SessionLocal, "exam-names")

        def turn(layout, active):
            response = client.put(f"{LAYOUTS}/{layout}/activation", json={"clinic_id": names.id, "is_active": active})
            assert response.status_code == 200, response.text

        group = names.layout("קבוצה", is_group=True)
        names.layout("משקפיים", parent_layout_id=group)
        first, second = names.layout("עדשות"), names.layout(" עדשות ")
        turn(first, False)
        assert names.types() == {"משקפיים": True, "עדשות": True}  # The other layout still gives it.
        turn(second, False)
        turn(group, False)
        turn(group, False)
        assert names.types() == {"משקפיים": False, "עדשות": False}
        turn(group, True)
        assert names.types() == {"משקפיים": True, "עדשות": False}
        turn(group, False)
        assert names.types() == {"משקפיים": False, "עדשות": False}
        # Editing a layout that stays on leaves no old name behind; turning it off while editing keeps its name.
        edited = names.layout("ישן")
        client.put(f"{LAYOUTS}/{edited}", json={"clinic_id": names.id, "name": "חדש", "is_active": True})
        assert "ישן" not in names.types() and names.types()["חדש"] is True
        client.put(f"{LAYOUTS}/{edited}", json={"clinic_id": names.id, "is_active": False})
        assert names.types()["חדש"] is False
    with SessionLocal() as db:
        assert {row.clinic_id for row in db.query(LookupExamName)} == {names.id}


def test_a_group_is_not_a_type_but_the_layouts_in_it_are(clinic):
    group = clinic.layout("קבוצה", is_group=True)
    clinic.layout("משקפיים", parent_layout_id=group)
    assert clinic.types() == {"משקפיים": True}


def test_layout_types_cannot_be_changed_or_duplicated_through_the_list(clinic):
    clinic.layout("Full exam")
    layout_type = clinic.type_id("Full exam")
    own = clinic.add("ביקורת").json()["id"]
    assert clinic.delete(layout_type).status_code == 400
    assert clinic.rename(layout_type, "אחר").status_code == 400
    assert clinic.add(" full EXAM ").status_code == 400
    assert clinic.rename(own, "Full exam").status_code == 400
    assert clinic.types() == {"Full exam": True, "ביקורת": False}


def test_a_layout_and_an_own_type_of_the_same_name_are_one_locked_entry(clinic):
    own = clinic.add("ביקורת").json()["id"]
    layout = clinic.layout("ביקורת")
    assert clinic.types() == {"ביקורת": True}
    assert clinic.delete(own).status_code == 400
    assert clinic.rename(own, "אחר").status_code == 400
    clinic.client.delete(f"{LAYOUTS}/{layout}")
    assert clinic.types() == {"ביקורת": False}
    assert clinic.delete(own).status_code == 200


def test_appointments_keep_their_type_when_its_layout_or_own_type_is_deleted(clinic):
    layout = clinic.layout("עדשות")
    own = clinic.add("ילדים").json()["id"]
    made = [
        clinic.client.post("/api/v1/appointments/", json={"client_id": clinic.ids["client_a"], "clinic_id": clinic.id, "date": "2026-12-22", "time": time, **fields})
        for time, fields in (("09:00", {"exam_name": "עדשות", "exam_layout_id": layout}), ("10:00", {"exam_name": "ילדים", "exam_layout_id": None}))
    ]
    assert [response.status_code for response in made] == [200, 200]
    assert clinic.delete(own).status_code == 200
    assert clinic.client.delete(f"{LAYOUTS}/{layout}").status_code == 200
    with clinic.sessions() as db:
        assert [row.exam_name for row in db.query(Appointment).order_by(Appointment.time)] == ["עדשות", "ילדים"]


def test_other_companies_and_read_only_users_cannot_change_the_list(clinic):
    other = clinic.ids["clinic_b"]
    assert clinic.client.post(clinic.url, json={"clinic_id": other, "name": "x"}).status_code in (403, 404)
    assert clinic.client.get(f"{clinic.url}?clinic_id={other}").status_code in (403, 404)
    with clinic.sessions() as db:
        db.get(User, clinic.ids["clinic_user"]).role_level = 1
        db.commit()
    assert clinic.add("ילדים").status_code == 403


def test_the_two_lists_are_separate_and_never_change_an_exam():
    SessionLocal = _session_factory()
    ids = _seed(SessionLocal)
    with SessionLocal() as db:
        exam = OpticalExam(client_id=ids["client_a"], clinic_id=ids["clinic_a"], company_id=ids["company_a"], test_name="ילדים", type="exam")
        db.add(exam)
        db.commit()
        exam_id = exam.id
    with _client(SessionLocal, ids["clinic_user"]) as client:
        names, types = (Clinic(client, ids, SessionLocal, lookup) for lookup in ("exam-names", "appointment-exam-types"))
        made = names.add("ילדים").json()["id"]
        assert types.types() == {}
        assert names.rename(made, "נוער").status_code == 200
        assert names.delete(made).status_code == 200
    with SessionLocal() as db:
        assert db.get(OpticalExam, exam_id).test_name == "ילדים"


@pytest.mark.parametrize("revision, model", [("0087_appointment_exam_types", LookupAppointmentExamType), ("0088_exam_names", LookupExamName)])
def test_migration_matches_the_model_and_downgrades_cleanly(tmp_path, revision, model):
    spec = importlib.util.spec_from_file_location(revision, BACKEND_DIR / f"alembic/versions/{revision}.py")
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    engine = create_engine(f"sqlite:///{tmp_path / 'migration.sqlite'}")
    table = model.__table__
    with engine.begin() as connection:
        connection.execute(text("CREATE TABLE clinics (id INTEGER PRIMARY KEY)"))
        with Operations.context(MigrationContext.configure(connection)):
            migration.upgrade()
            found = inspect(connection)
            assert {column["name"] for column in found.get_columns(table.name)} == {column.name for column in table.columns}
            assert {index["name"] for index in found.get_indexes(table.name)} == {index.name for index in table.indexes}
            migration.downgrade()
            assert table.name not in inspect(connection).get_table_names()
