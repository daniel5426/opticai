"""Exam names in the lists: renaming, searching, and exams that hold more than one layout."""
from datetime import date
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import EndPoints.exams as exams_endpoint
from database import Base, get_db
from models import (
    Client, Clinic, Company, ExamLayout, ExamLayoutInstance, MigrationSourceLink, OpticalExam, User,
)
from services import table_exports
from services.exam_names import full_exam_name
from services.trash_service import move_to_trash


@pytest.fixture
def setup(monkeypatch):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    event.listen(engine, "connect", lambda connection, _: connection.create_function("to_char", 2, lambda value, _format: value))
    Base.metadata.create_all(engine)
    db = sessionmaker(bind=engine, autoflush=False)()
    company, other = Company(name="A", owner_full_name="A"), Company(name="B", owner_full_name="B")
    db.add_all([company, other]); db.flush()
    clinic, foreign = (Clinic(company_id=owner.id, name=owner.name, unique_id=owner.name) for owner in (company, other))
    db.add_all([clinic, foreign]); db.flush()
    user = User(company_id=company.id, clinic_id=clinic.id, role_level=3, username="user", is_active=True)
    patient = Client(company_id=company.id, clinic_id=clinic.id, first_name="Dana", last_name="Levi")
    db.add_all([user, patient]); db.flush()
    layouts = {name: ExamLayout(company_id=company.id, clinic_id=clinic.id, name=name, layout_data="[]")
               for name in ("Glasses", "Contact lenses", "Low vision")}
    db.add_all(layouts.values()); db.commit()

    def exam(name, *held, type="exam"):
        row = OpticalExam(company_id=company.id, clinic_id=clinic.id, client_id=patient.id, user_id=user.id,
                          exam_date=date(2026, 11, 2), test_name=name, type=type)
        db.add(row); db.flush()
        # Stored out of order: the tab order decides, not the ids.
        for order, layout in reversed(list(enumerate(held))):
            db.add(ExamLayoutInstance(exam_id=row.id, layout_id=layouts[layout].id if layout else None, order=order, exam_data={}))
            db.flush()
        db.commit()
        return row

    app = FastAPI()
    app.include_router(exams_endpoint.router)
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[exams_endpoint.get_current_user] = lambda: user
    monkeypatch.setattr(table_exports, "authorize", lambda *_: [clinic.id])
    with TestClient(app) as api:
        yield SimpleNamespace(db=db, engine=engine, api=api, exam=exam, user=user, clinic=clinic, foreign=foreign,
                              company=company, other=other, patient=patient, layouts=layouts)
    db.close(); engine.dispose()


def listed(setup, **params):
    response = setup.api.get("/exams/enriched", params={"clinic_id": setup.clinic.id, "type": "exam", **params})
    assert response.status_code == 200, response.text
    return {row["test_name"]: row["layout_names"] for row in response.json()["items"]}


def rename(setup, exam, name):
    page = setup.api.get(f"/exams/{exam.id}/page-data").json()
    response = setup.api.patch(f"/exams/{exam.id}/workspace", json={"exam": {"test_name": name}, "save_token": page["save_token"]})
    assert response.status_code == 200, response.text
    return response.json()


def test_rename_is_stored_found_by_search_and_still_of_its_type(setup):
    exam = setup.exam("Glasses", "Glasses")
    setup.exam("Low vision", "Low vision")
    saved = rename(setup, exam, "Before surgery")
    assert saved["exam"]["test_name"] == "Before surgery"
    assert setup.api.get(f"/exams/{exam.id}/page-data").json()["exam"]["test_name"] == "Before surgery"
    assert list(listed(setup, search="surgery")) == ["Before surgery"]
    assert list(listed(setup, search="Levi before")) == ["Before surgery"]
    assert "Before surgery" in setup.api.get("/exams/test-names", params={"type": "exam"}).json()
    for value in ("Before surgery", "Glasses"):
        assert list(listed(setup, test_name=value)) == ["Before surgery"]
        assert list(listed(setup, filters=f'{{"test_name": ["{value}"]}}')) == ["Before surgery"]


def test_added_layouts_are_listed_in_tab_order_and_searchable(setup):
    exam = setup.exam("Glasses", "Glasses", "Low vision", "Contact lenses")
    setup.exam("No layouts")
    setup.exam("Other", "Glasses")
    assert listed(setup) == {
        "Glasses": ["Glasses", "Low vision", "Contact lenses"], "No layouts": [], "Other": ["Glasses"]}
    assert list(listed(setup, search="contact")) == ["Glasses"]
    assert listed(setup, search="missing") == {}
    count = setup.api.get("/exams/enriched", params={"clinic_id": setup.clinic.id, "search": "contact", "count_only": True})
    assert count.json()["total"] == 1
    rows = setup.api.get(f"/exams/client/{setup.patient.id}", params={"type": "exam"}).json()
    assert next(row for row in rows if row["id"] == exam.id)["layout_names"] == ["Glasses", "Low vision", "Contact lenses"]


def test_layouts_of_another_company_never_match_or_show(setup):
    hidden = ExamLayout(company_id=setup.other.id, clinic_id=setup.foreign.id, name="Secret", layout_data="[]")
    exam = setup.exam("Glasses", "Glasses")
    setup.db.add(hidden); setup.db.flush()
    # Written below the ORM, whose ownership check refuses such a row.
    setup.db.execute(ExamLayoutInstance.__table__.insert().values(exam_id=exam.id, layout_id=hidden.id, order=1, exam_data={}))
    setup.db.commit()
    assert listed(setup, search="secret") == {}
    assert listed(setup) == {"Glasses": ["Glasses", None]}


def test_list_reads_layout_names_in_one_query(setup):
    for index in range(12):
        setup.exam(f"Exam {index}", "Glasses", "Low vision")
    statements = []
    event.listen(setup.engine, "before_cursor_execute", lambda _c, _cu, statement, *_: statements.append(statement))
    assert len(listed(setup, include_total=False)) == 12
    assert sum("exam_layout_instances" in statement for statement in statements) == 1


def test_imported_exam_is_found_by_the_name_shown(setup):
    setup.exam("softoptic.visit.fitting", None)
    setup.exam("OptiTech Glasses Exam", None)
    assert list(listed(setup, search="התאמה וביקורת")) == ["softoptic.visit.fitting"]
    assert list(listed(setup, search="משקפיים")) == ["OptiTech Glasses Exam"]


def test_renamed_optitech_exam_keeps_its_source(setup):
    exam = setup.exam("OptiTech vision", None)
    setup.db.add(MigrationSourceLink(
        source_system="optitech", source_table="tblCrdDisDiags", raw_row_ref="1", source_primary_key_parts=[],
        target_model="OpticalExam", target_id=exam.id, clinic_id=setup.clinic.id, company_id=setup.company.id, payload={}))
    setup.db.commit()
    assert rename(setup, exam, "Vision before school")["exam"]["source_test_name"] == "OptiTech vision"
    assert setup.api.get(f"/exams/{exam.id}/page-data").json()["exam"]["source_test_name"] == "OptiTech vision"
    [row] = setup.api.get(f"/exams/client/{setup.patient.id}").json()
    assert (row["test_name"], row["source_test_name"]) == ("Vision before school", "OptiTech vision")


@pytest.mark.parametrize("name, layouts, expected", [
    ("A", [], "A"), ("A", ["A"], "A"), ("Mine", ["A"], "Mine"), ("A", [None], "A"),
    ("A", ["A", "B"], "A + B"), ("A", ["B", "A", "C"], "A + B + C"), ("A", ["A", "A"], "A + A"),
    ("Mine", ["A", "B"], "Mine (A + B)"), ("Imported", [None, "B"], "Imported + B"), ("Imported", [None, None], "Imported"),
    (None, ["A", "B"], "A + B"), ("", [], ""),
])
def test_full_exam_name(name, layouts, expected):
    assert full_exam_name(name, layouts) == expected


def test_export_and_trash_use_the_full_name(setup):
    setup.exam("softoptic.visit.exam", None, "Low vision")
    setup.exam("התאמת עדשות מגע", None, type="contact_fit")
    setup.exam("התאמת עדשות מגע", "Contact lenses")
    exam = setup.exam("Glasses", "Glasses", "Low vision")
    request = table_exports.ExportRequest.model_validate({
        "table": "exams", "columns": ["test_name"], "request_key": "test", "locale": "en", "clinic_id": setup.clinic.id})
    names = {row["test_name"] for row in table_exports.export_rows(setup.db, setup.user, request)}
    assert names == {"Eye exam + Low vision", "Glasses + Low vision", "Fitting and follow-up", "התאמת עדשות מגע"}
    assert move_to_trash(setup.db, setup.user, "exam", exam.id).display_label == "Glasses + Low vision"
