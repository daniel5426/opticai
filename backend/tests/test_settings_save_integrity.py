"""Clinic, company, staff, shift and exam-layout saves keep what other people stored and report what they refuse."""
import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from auth import get_current_user
from database import Base, get_db
from EndPoints import clinics, companies, exam_layouts, settings, users, work_shifts
from models import Clinic, Company, ExamLayout, Settings, User, WorkShift


class App:
    """The API as one staff member sees it, with direct access to what was stored."""

    def __init__(self):
        engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        Base.metadata.create_all(engine)
        self.session = sessionmaker(bind=engine)
        with self.session() as db:
            company = Company(name="Company", owner_full_name="Owner", contact_phone="03-1", default_currency="ILS")
            db.add(company)
            db.flush()
            clinic = Clinic(company_id=company.id, name="Clinic", unique_id="clinic", clinic_city="Haifa", clinic_website="old.example")
            db.add(clinic)
            db.flush()
            owner = User(company_id=company.id, clinic_id=clinic.id, username="owner", full_name="Owner", email="owner@example.test", phone="050-1", role_level=4)
            worker = User(company_id=company.id, clinic_id=clinic.id, username="worker", full_name="Worker", phone="050-2", role_level=2, is_active=False)
            db.add_all([owner, worker])
            db.commit()
            self.company, self.clinic, self.owner, self.worker = company.id, clinic.id, owner.id, worker.id
        app = FastAPI()
        for endpoint in (clinics, companies, exam_layouts, settings, users, work_shifts):
            app.include_router(endpoint.router)

        def override_get_db():
            with self.session() as db:
                yield db

        def override_current_user(db: Session = Depends(override_get_db)):
            return db.get(User, self.owner)

        app.dependency_overrides[get_db] = override_get_db
        app.dependency_overrides[get_current_user] = override_current_user
        self.http = TestClient(app)

    def add(self, row):
        with self.session() as db:
            db.add(row)
            db.commit()
            return row.id

    def stored(self, model, row_id):
        with self.session() as db:
            return db.get(model, row_id)

    def set(self, model, row_id, **values):
        with self.session() as db:
            for field, value in values.items():
                setattr(db.get(model, row_id), field, value)
            db.commit()


@pytest.fixture
def app():
    return App()


def test_saving_a_profile_leaves_clinic_settings_changed_elsewhere_alone(app):  # S1
    settings_id = app.add(Settings(clinic_id=app.clinic, work_start_time="08:00", appointment_duration=30))
    app.set(Settings, settings_id, work_start_time="10:00")
    response = app.http.post("/settings/save-all", json={
        "user_id": app.owner, "user": {"phone": "050-9", "base_values": {"phone": "050-1"}},
    })
    assert response.status_code == 200
    assert app.stored(User, app.owner).phone == "050-9"
    assert app.stored(Settings, settings_id).work_start_time == "10:00"


def test_an_old_settings_form_does_not_undo_a_different_field_changed_elsewhere(app):  # S1
    settings_id = app.add(Settings(clinic_id=app.clinic, work_start_time="08:00", appointment_duration=30))
    app.set(Settings, settings_id, appointment_duration=45)
    app.set(Clinic, app.clinic, clinic_city="Tel Aviv")
    response = app.http.post("/settings/save-all", json={
        "settings_id": settings_id, "settings": {"work_start_time": "09:00", "base_values": {"work_start_time": "08:00"}},
        "clinic_id": app.clinic, "clinic": {"clinic_website": "new.example", "base_values": {"clinic_website": "old.example"}},
    })
    assert response.status_code == 200
    stored = app.stored(Settings, settings_id)
    assert (stored.work_start_time, stored.appointment_duration) == ("09:00", 45)
    assert (app.stored(Clinic, app.clinic).clinic_website, app.stored(Clinic, app.clinic).clinic_city) == ("new.example", "Tel Aviv")


def test_the_same_fields_changed_twice_are_reported_per_section_and_nothing_is_stored(app):  # S1
    settings_id = app.add(Settings(clinic_id=app.clinic, work_start_time="08:00"))
    app.set(Settings, settings_id, work_start_time="10:00")
    app.set(Company, app.company, contact_phone="03-2")
    response = app.http.post("/settings/save-all", json={
        "settings_id": settings_id, "settings": {"work_start_time": "09:00", "base_values": {"work_start_time": "08:00"}},
        "company_id": app.company, "company": {"contact_phone": "03-3", "address": "New", "base_values": {"contact_phone": "03-1", "address": None}},
        "user_id": app.owner, "user": {"phone": "050-9", "base_values": {"phone": "050-1"}},
    })
    assert response.status_code == 409
    assert response.json()["detail"] == {
        "code": "field_conflict", "fields": {"company.contact_phone": "03-2", "settings.work_start_time": "10:00"},
    }
    assert app.stored(User, app.owner).phone == "050-1"
    assert app.stored(Company, app.company).address is None


def test_a_published_desktop_still_saves_whole_sections(app):
    settings_id = app.add(Settings(clinic_id=app.clinic, work_start_time="08:00"))
    response = app.http.post("/settings/save-all", json={
        "clinic_id": app.clinic, "clinic": {"clinic_city": "Eilat", "entry_pin": "1234"},
        "settings_id": settings_id, "settings": {"id": settings_id, "clinic_id": app.clinic, "work_start_time": "07:00", "va_test_distance": 6},
        "user_id": app.owner, "user": {"full_name": "Owner", "email": "", "phone": "", "system_vacation_dates": []},
    })
    assert response.status_code == 200
    body = response.json()
    assert (body["clinic"]["clinic_city"], body["clinic"]["has_entry_pin"], body["settings"]["work_start_time"]) == ("Eilat", True, "07:00")


def test_quick_pick_is_off_until_the_branch_turns_it_on(app):
    settings_id = app.add(Settings(clinic_id=app.clinic))
    assert app.http.get(f"/settings/clinic/{app.clinic}").json()["quick_pick_enabled"] is False
    saved = app.http.post("/settings/save-all", json={"settings_id": settings_id, "settings": {"quick_pick_enabled": True}})
    assert (saved.status_code, saved.json()["settings"]["quick_pick_enabled"]) == (200, True)
    # An older desktop that does not know the setting leaves it as it is.
    app.http.post("/settings/save-all", json={"settings_id": settings_id, "settings": {"work_start_time": "07:00"}})
    assert app.http.get(f"/settings/clinic/{app.clinic}").json()["quick_pick_enabled"] is True


def test_defaults_never_create_a_second_settings_row(app):  # S2
    settings_id = app.add(Settings(clinic_id=app.clinic, work_start_time="10:00"))
    created = app.http.post("/settings/", json={"clinic_id": app.clinic, "work_start_time": "08:00"})
    assert (created.status_code, created.json()["id"], created.json()["work_start_time"]) == (200, settings_id, "10:00")
    saved = app.http.post("/settings/save-all", json={"clinic_id": app.clinic, "settings": {"clinic_id": app.clinic, "work_start_time": "08:00"}})
    assert (saved.status_code, saved.json()["settings"]["id"]) == (200, settings_id)
    with app.session() as db:
        assert db.query(Settings).count() == 1


def test_a_clinic_without_settings_still_gets_its_first_row(app):  # S2
    assert app.http.get(f"/settings/clinic/{app.clinic}").status_code == 404
    assert app.http.post("/settings/", json={"clinic_id": app.clinic, "work_start_time": "08:00"}).status_code == 200
    assert app.http.get(f"/settings/clinic/{app.clinic}").json()["work_start_time"] == "08:00"


@pytest.mark.parametrize(("path", "field", "base"), [
    ("/clinics/{clinic}", "clinic_website", "old.example"),
    ("/companies/{company}", "contact_phone", "03-1"),
    ("/users/{owner}", "email", "owner@example.test"),
])
def test_a_cleared_field_is_stored_as_empty(app, path, field, base):  # S3
    response = app.http.put(path.format(**vars(app)), json={field: None, "base_values": {field: base}})
    assert response.status_code == 200
    assert response.json()[field] is None


@pytest.mark.parametrize(("path", "field"), [
    ("/clinics/{clinic}", "name"), ("/companies/{company}", "owner_full_name"), ("/users/{owner}", "username"),
])
def test_a_required_field_cannot_be_cleared_and_is_named(app, path, field):  # S3
    response = app.http.put(path.format(**vars(app)), json={field: None})
    assert (response.status_code, response.json()["detail"]) == (422, {"code": "field_required", "fields": {field: None}})


def test_a_required_settings_field_cannot_be_cleared_and_is_named(app):  # S3
    settings_id = app.add(Settings(clinic_id=app.clinic))
    response = app.http.post("/settings/save-all", json={
        "settings_id": settings_id, "settings": {"va_test_distance": None, "base_values": {"va_test_distance": 6}}})
    assert (response.status_code, response.json()["detail"]["fields"]) == (422, {"settings.va_test_distance": None})


@pytest.mark.parametrize("path", ["/clinics/{clinic}", "/companies/{company}", "/users/{worker}"])
def test_record_forms_keep_a_field_changed_elsewhere_and_ask_about_the_same_one(app, path):  # S1
    field = {"/clinics/{clinic}": "email", "/companies/{company}": "contact_email", "/users/{worker}": "email"}[path]
    url = path.format(**vars(app))
    assert app.http.put(url, json={field: "theirs@example.test"}).status_code == 200
    refused = app.http.put(url, json={field: "mine@example.test", "base_values": {field: None}})
    assert (refused.status_code, refused.json()["detail"]) == (
        409, {"code": "field_conflict", "fields": {field: "theirs@example.test"}})
    other = "address" if "companies" in path else "clinic_city" if "clinics" in path else "phone"
    before = app.http.put(url, json={}).json()[other]
    saved = app.http.put(url, json={other: "new", "base_values": {other: before}})
    assert (saved.status_code, saved.json()[other], saved.json()[field]) == (200, "new", "theirs@example.test")


def test_editing_an_inactive_employee_does_not_reactivate_them(app):  # S4
    response = app.http.put(f"/users/{app.worker}", json={"full_name": "Renamed", "base_values": {"full_name": "Worker"}})
    assert (response.status_code, response.json()["full_name"], response.json()["is_active"]) == (200, "Renamed", False)


@pytest.mark.parametrize("save_all", [False, True])
def test_an_email_used_by_another_account_is_refused_by_name(app, save_all):
    body = {"email": " OWNER@example.test", "base_values": {"email": None}}
    response = (app.http.post("/settings/save-all", json={"user_id": app.worker, "user": body}) if save_all
                else app.http.put(f"/users/{app.worker}", json=body))
    assert (response.status_code, response.json()["detail"]) == (400, "EMAIL_ALREADY_REGISTERED")


def test_clocking_in_again_continues_the_open_shift(app):  # S5
    clock_in = {"user_id": app.owner, "start_time": "09:00:00", "date": "2026-12-17", "status": "active"}
    first = app.http.post("/work-shifts/", json=clock_in).json()
    repeated = app.http.post("/work-shifts/", json={**clock_in, "start_time": "09:01:30"})
    assert (repeated.status_code, repeated.json()["id"], repeated.json()["start_time"]) == (200, first["id"], "09:00:00")
    assert app.http.get(f"/work-shifts/user/{app.owner}/active").json()["id"] == first["id"]
    app.http.put(f"/work-shifts/{first['id']}", json={"status": "completed", "end_time": "17:00:00"})
    assert app.http.post("/work-shifts/", json={**clock_in, "start_time": "18:00:00"}).json()["id"] != first["id"]


def test_a_manual_completed_shift_is_still_added_while_one_is_open(app):  # S5
    app.add(WorkShift(user_id=app.owner, start_time="09:00", date="2026-12-17", status="active"))
    manual = app.http.post("/work-shifts/", json={"user_id": app.owner, "start_time": "08:00", "end_time": "12:00",
                                                  "duration_minutes": 240, "date": "2026-12-16", "status": "completed"})
    assert (manual.status_code, manual.json()["status"]) == (200, "completed")


def test_an_exam_layout_edited_on_two_computers_asks_instead_of_overwriting(app):  # E11
    layout_id = app.add(ExamLayout(company_id=app.company, name="Full", layout_data="[1]", appointment_duration=30))
    app.set(ExamLayout, layout_id, layout_data="[2]", appointment_duration=45)
    url = f"/exam-layouts/{layout_id}"
    refused = app.http.put(url, json={"layout_data": "[3]", "clinic_id": app.clinic, "base_values": {"layout_data": "[1]"}})
    assert (refused.status_code, refused.json()["detail"]) == (409, {"code": "field_conflict", "fields": {"layout_data": "[2]"}})
    renamed = app.http.put(url, json={"name": "Short", "clinic_id": app.clinic, "base_values": {"name": "Full"}})
    assert renamed.status_code == 200
    stored = app.stored(ExamLayout, layout_id)
    assert (stored.name, stored.layout_data, stored.appointment_duration) == ("Short", "[2]", 45)
    # Published desktops still send the whole layout.
    assert app.http.put(url, json={"name": "Desktop", "layout_data": "[4]", "type": "glass", "clinic_id": app.clinic}).json()["layout_data"] == "[4]"


PNG = "data:image/png;base64,iVBORw0KGgo="


class FakeStorage:
    """The storage service: answers like supabase-py, and can be out of order."""

    def __init__(self, broken=False):
        self.broken, self.uploads, self.signed = broken, [], []
        self.storage = self

    def from_(self, bucket):
        return self

    def upload(self, file, path, file_options):
        if self.broken:
            raise RuntimeError("storage is down")
        self.uploads.append(path)

    def create_signed_url(self, path, expires_in):
        if self.broken:
            raise RuntimeError("storage is down")
        self.signed.append((path, expires_in))
        return {"signedURL": f"https://files.test/storage/v1/object/sign/opticai/{path}?token=new"}


@pytest.fixture
def storage(monkeypatch):
    fake = FakeStorage()
    monkeypatch.setattr("utils.storage.get_supabase_client", lambda: fake)
    return fake


def save_logo(app, settings_id, value, before=None):
    return app.http.post("/settings/save-all", json={
        "settings_id": settings_id, "settings": {"clinic_logo_path": value, "base_values": {"clinic_logo_path": before}},
    })


def test_branch_logo_is_uploaded_printed_and_removed(app, storage):
    settings_id = app.add(Settings(clinic_id=app.clinic))
    response = save_logo(app, settings_id, PNG)
    assert response.status_code == 200
    stored = app.stored(Settings, settings_id).clinic_logo_path
    # A plain address, not the storage client's whole answer, and one that outlives a year.
    assert stored == f"https://files.test/storage/v1/object/sign/opticai/{storage.uploads[0]}?token=new"
    assert storage.uploads[0].startswith(f"clinics/{app.clinic}/logos/")
    assert storage.signed[0][1] > 10 * 365 * 24 * 3600
    assert response.json()["settings"]["clinic_logo_path"] == stored
    assert app.http.get(f"/clinics/record-directory/{app.clinic}").json()["clinic_logo_path"] == stored

    assert save_logo(app, settings_id, None, stored).status_code == 200
    assert not app.stored(Settings, settings_id).clinic_logo_path
    assert app.http.get(f"/clinics/record-directory/{app.clinic}").json()["clinic_logo_path"] is None


def test_a_logo_that_could_not_be_uploaded_is_refused(app, storage):
    storage.broken = True
    settings_id = app.add(Settings(clinic_id=app.clinic, clinic_logo_path="https://old.test/logo.png"))
    response = save_logo(app, settings_id, PNG, "https://old.test/logo.png")
    assert response.status_code == 502
    assert response.json()["detail"] == {"code": "image_upload_failed"}
    assert app.stored(Settings, settings_id).clinic_logo_path == "https://old.test/logo.png"


@pytest.mark.parametrize("stored", [
    "https://files.test/storage/v1/object/sign/opticai/companies/1/a.png?token=expired",
    "{'signedURL': 'https://files.test/storage/v1/object/sign/opticai/companies/1/a.png?token=expired'}",
])
def test_printouts_fall_back_to_the_company_logo_with_a_working_address(app, storage, stored):
    app.set(Company, app.company, logo_path=stored)
    url = f"/clinics/record-directory/{app.clinic}"
    assert app.http.get(url).json()["clinic_logo_path"] == "https://files.test/storage/v1/object/sign/opticai/companies/1/a.png?token=new"
    # Storage being down never stops a printout from loading its clinic.
    storage.broken = True
    assert app.http.get(url).json()["clinic_logo_path"] == stored


@pytest.mark.parametrize("key", ["companies/2/a.png", "clinics/9/files/scan.pdf", "companies/1/../2/a.png", "companies/1/private/a.pdf"])
def test_only_the_own_logo_folders_get_a_new_address(app, storage, key):
    stored = f"https://files.test/storage/v1/object/sign/opticai/{key}?token=made-up"
    app.add(Settings(clinic_id=app.clinic, clinic_logo_path=stored))
    assert app.http.get(f"/clinics/record-directory/{app.clinic}").json()["clinic_logo_path"] == stored
    assert storage.signed == []
