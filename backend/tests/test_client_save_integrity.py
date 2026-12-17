"""What staff save on a client is stored on the right file, once, without losing anybody else's change."""
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import event

import agent.config
from auth import get_current_auth_session, get_current_user
from database import get_db
from EndPoints import appointments, clients, exams, families, files, medical_logs, order_groups, referrals
from models import Appointment, Client, Family, File, MedicalLog, OpticalExam, Referral
from tests.test_company_client_records import scope  # noqa: F401
from services.file_storage_service import get_file_storage_service


@pytest.fixture()
def s(scope, monkeypatch):
    monkeypatch.setattr(agent.config, "enabled", lambda: True)
    # sqlite3 opens no transaction before a savepoint, so without this a rollback would keep the request key.
    engine = scope.db.get_bind()
    with engine.connect() as connection:
        connection.connection.driver_connection.isolation_level = None
    event.listen(engine, "begin", lambda connection: connection.exec_driver_sql("BEGIN"))
    app = FastAPI()
    for module in (clients, families, appointments, referrals, medical_logs, files, exams, order_groups):
        app.include_router(module.router)
    storage = SimpleNamespace(uploads=[], upload=lambda *args: storage.uploads.append(args), remove=lambda *args: None)
    app.dependency_overrides.update({
        get_db: lambda: scope.db, get_current_user: lambda: scope.user,
        get_current_auth_session: lambda: scope.session, get_file_storage_service: lambda: storage})
    scope.storage = storage
    with TestClient(app) as http:
        scope.http = http
        yield scope


def make(s, **fields):
    response = s.http.post("/clients/", json={"clinic_id": s.b.id, "first_name": "Dana", "last_name": "Levi", **fields})
    assert response.status_code == 200, response.text
    return response.json()


def merge(s, keep, *others, **extra):
    return s.http.post("/clients/merge", json={
        "canonical_client_id": keep["id"], "duplicate_client_ids": [other["id"] for other in others], **extra})


def key(value):
    return {"Idempotency-Key": value}


# C1, C4: only what changed is written.

def test_client_edits_by_two_people_are_both_kept(s):
    client = make(s)
    opened = s.http.get(f"/clients/{client['id']}").json()
    assert s.http.put(f"/clients/{client['id']}", json={"national_id": "123456782"}).status_code == 200
    s.http.put(f"/clients/{client['id']}/offers-answer", json={"accepts": True})
    saved = s.http.put(f"/clients/{client['id']}", json={
        "phone_mobile": "0541234567", "base_values": {"phone_mobile": opened["phone_mobile"]}})
    assert saved.status_code == 200, saved.text
    assert (saved.json()["national_id"], saved.json()["phone_mobile"], saved.json()["send_notifications"]) == (
        "123456782", "0541234567", True)


def test_same_client_field_changed_twice_is_a_conflict(s):
    client = make(s, date_of_birth="1980-01-01")
    s.http.put(f"/clients/{client['id']}", json={"date_of_birth": "1981-01-01"})
    refused = s.http.put(f"/clients/{client['id']}", json={
        "date_of_birth": "1982-01-01", "base_values": {"date_of_birth": "1980-01-01"}})
    assert refused.status_code == 409
    assert refused.json()["detail"] == {"code": "field_conflict", "fields": {"date_of_birth": "1981-01-01"}}
    assert s.http.get(f"/clients/{client['id']}").json()["date_of_birth"] == "1981-01-01"


def test_published_desktops_still_save_the_whole_client(s):
    client = make(s)
    saved = s.http.put(f"/clients/{client['id']}", json={**client, "address_city": "Haifa"})
    assert saved.status_code == 200 and saved.json()["address_city"] == "Haifa"


def booked(s, **fields):
    response = s.http.post("/appointments/", json={
        "client_id": s.client.id, "clinic_id": s.b.id, "date": "2026-12-20", "time": "10:00", "duration": 30, **fields})
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.parametrize("opened_date", ["2026-12-20", "2026-12-20T00:00:00"])
def test_appointment_note_does_not_move_it_back(s, opened_date):
    appointment = booked(s)
    moved = s.http.put(f"/appointments/{appointment['id']}", json={
        "date": "2026-12-21", "time": "12:00", "base_values": {"date": opened_date, "time": "10:00"}})
    assert moved.status_code == 200, moved.text
    noted = s.http.put(f"/appointments/{appointment['id']}", json={"note": "Bring glasses", "base_values": {"note": None}})
    assert noted.status_code == 200, noted.text
    assert (noted.json()["date"][:10], noted.json()["time"], noted.json()["note"]) == ("2026-12-21", "12:00", "Bring glasses")
    refused = s.http.put(f"/appointments/{appointment['id']}", json={"date": "2026-12-22", "base_values": {"date": opened_date}})
    assert refused.status_code == 409 and refused.json()["detail"]["fields"] == {"date": "2026-12-21T00:00:00"}


def test_medical_log_conflict_and_merge(s):
    log = s.http.post("/medical-logs/", json={"client_id": s.client.id, "clinic_id": s.b.id, "log": "first", "log_date": "2026-12-01"}).json()
    s.http.put(f"/medical-logs/{log['id']}", json={"log": "second", "base_values": {"log": "first"}})
    dated = s.http.put(f"/medical-logs/{log['id']}", json={"log_date": "2026-12-02", "base_values": {"log_date": "2026-12-01"}})
    assert (dated.json()["log"], dated.json()["log_date"]) == ("second", "2026-12-02")
    refused = s.http.put(f"/medical-logs/{log['id']}", json={"log": "third", "base_values": {"log": "first"}})
    assert refused.json()["detail"] == {"code": "field_conflict", "fields": {"log": "second"}}


def test_referral_cards_are_saved_measurement_by_measurement(s):
    data = {"clinical-findings": {"r_iop": "12", "l_iop": "13"}, "compact-prescription": {"r_sph": 1.5}, "legacy": {"kept": 1}}
    referral = s.http.post("/referrals/", json={"client_id": s.client.id, "clinic_id": s.b.id, "referral_notes": "",
                                                "date": "2026-12-01", "referral_data": data}).json()
    url = f"/referrals/{referral['id']}"
    first = s.http.put(url, json={"referral_data": {"clinical-findings": {"r_iop": "15"}},
                                  "base_values": {"referral_data.clinical-findings.r_iop": "12"}})
    assert first.status_code == 200, first.text
    second = s.http.put(url, json={"recipient": "Dr. Cohen", "referral_data": {"clinical-findings": {"l_iop": None}, "compact-prescription-title": "Reading"},
                                   "base_values": {"recipient": None, "referral_data.clinical-findings.l_iop": "13", "referral_data.compact-prescription-title": None}})
    assert second.status_code == 200, second.text
    assert second.json()["recipient"] == "Dr. Cohen"
    assert second.json()["referral_data"] == {"clinical-findings": {"r_iop": "15", "l_iop": None}, "compact-prescription": {"r_sph": 1.5},
                                              "legacy": {"kept": 1}, "compact-prescription-title": "Reading"}
    refused = s.http.put(url, json={"referral_data": {"clinical-findings": {"r_iop": "20"}},
                                    "base_values": {"referral_data.clinical-findings.r_iop": "12"}})
    assert refused.status_code == 409
    assert refused.json()["detail"]["fields"] == {"referral_data.clinical-findings.r_iop": "15"}
    # Published desktops replace the whole value.
    assert s.http.put(url, json={"referral_data": {"a": {"b": 1}}}).json()["referral_data"] == {"a": {"b": 1}}


def test_family_and_file_details_use_changed_fields(s):
    s.http.put(f"/families/{s.family.id}", json={"name": "Cohen", "base_values": {"name": "Family"}})
    saved = s.http.put(f"/families/{s.family.id}", json={"notes": "Pays together", "base_values": {"notes": None}})
    assert (saved.json()["name"], saved.json()["notes"]) == ("Cohen", "Pays together")
    uploaded = upload(s).json()
    assert s.http.patch(f"/files/{uploaded['id']}", json={"notes": "new", "base_values": {"notes": "other"}}).status_code == 409


# C2: a merged client can be read through its old number, never written.

def test_writes_to_a_merged_client_are_refused_and_name_the_surviving_file(s):
    kept, old = make(s, first_name="Kept"), make(s, national_id="1")
    log = s.http.post("/medical-logs/", json={"client_id": old["id"], "clinic_id": s.b.id, "log": "before"}).json()
    assert merge(s, kept, old).status_code == 200
    s.http.put(f"/clients/{kept['id']}", json={"health_fund": "Maccabi"})
    expected = {"code": "client_merged", "client_id": kept["id"]}
    attached = {"client_id": old["id"], "clinic_id": s.b.id}
    for method, url, body in (
        ("put", f"/clients/{old['id']}", {**old, "health_fund": "Clalit"}),
        ("put", f"/clients/{old['id']}/offers-answer", {"accepts": True}),
        ("post", "/appointments/", {**attached, "date": "2026-12-20", "time": "10:00"}),
        ("post", "/referrals/", {**attached, "referral_notes": "", "date": "2026-12-01"}),
        ("post", "/medical-logs/", {**attached, "log": "after"}),
        ("post", "/exams/", {**attached, "exam_date": "2026-12-01", "test_name": "x"}),
        ("post", f"/families/{s.family.id}/add-client?client_id={old['id']}&role=x", None),
        ("delete", f"/clients/{old['id']}", None),
        ("delete", f"/order-groups/client/{old['id']}", None),
    ):
        response = s.http.request(method, url, json=body)
        assert (response.status_code, response.json().get("detail")) == (409, expected), url
    assert upload(s, client_id=old["id"]).json()["detail"] == expected and not s.storage.uploads
    # Reads follow the merge, and a record the merge moved can still be edited from a page opened before it.
    assert s.http.get(f"/clients/{old['id']}").json()["health_fund"] == "Maccabi"
    edited = s.http.put(f"/medical-logs/{log['id']}", json={"client_id": old["id"], "log": "edited"})
    assert (edited.status_code, edited.json()["client_id"]) == (200, kept["id"])


def test_an_exam_or_order_typed_during_the_merge_goes_to_the_file_that_stayed(s):
    """The page was open on the old file. Refusing would mean typing the whole exam again."""
    kept, old = make(s, first_name="Kept"), make(s)
    earlier = s.http.post("/exams/", json={"client_id": old["id"], "clinic_id": s.b.id, "exam_date": "2026-12-01", "test_name": "x"}).json()
    assert merge(s, kept, old).status_code == 200
    exam = {"exam": {"client_id": old["id"], "clinic_id": s.b.id, "exam_date": "2026-12-01", "test_name": "x"}, "instances": [], "removed_instance_ids": []}
    first, again = (s.http.post("/exams/workspace", json=exam, headers=key("exam")) for _ in range(2))
    assert first.status_code == again.status_code == 200, first.text
    assert first.json()["exam"]["client_id"] == kept["id"] and first.json()["exam"]["id"] == again.json()["exam"]["id"]
    order = s.http.post("/order-groups", headers=key("order"), json={
        "clinic_id": s.b.id, "payer_client_id": old["id"],
        "entries": [{"client_key": "0", "kind": "regular", "order": {"client_id": old["id"], "type": "x", "order_date": "2026-12-01"}}]})
    assert order.status_code == 200, order.text
    assert (order.json()["payer_client_id"], order.json()["entries"][0]["order"]["client_id"]) == (kept["id"], kept["id"])
    # A published desktop sends the whole exam again, with the number the file had when its page was opened.
    edited = s.http.put(f"/exams/{earlier['id']}", json={"client_id": old["id"], "test_name": "y"})
    assert (edited.status_code, edited.json()["client_id"], edited.json()["test_name"]) == (200, kept["id"], "y")


def test_records_left_on_a_merged_file_can_still_be_edited(s):
    """Older merges, and a record stored in the same moment as a merge, left records on the closed file."""
    kept, old = make(s, first_name="Kept"), make(s)
    visit = booked(s, client_id=old["id"])
    exam = s.http.post("/exams/workspace", headers=key("left"), json={"exam": {"client_id": old["id"], "clinic_id": s.b.id, "exam_date": "2026-12-01", "test_name": "x"},
                       "instances": [], "removed_instance_ids": []}).json()
    s.db.get(Client, old["id"]).merged_into_client_id = kept["id"]
    s.db.commit()
    changed = s.http.put(f"/appointments/{visit['id']}", json={"note": "late"})
    assert (changed.status_code, changed.json()["note"]) == (200, "late"), changed.text
    saved = s.http.patch(f"/exams/{exam['exam']['id']}/workspace", json={"exam": {"test_name": "typed"}, "instances": [], "removed_instance_ids": [], "save_token": exam["save_token"]})
    assert (saved.status_code, saved.json()["exam"]["test_name"]) == (200, "typed"), saved.text


# C3, C8: one request creates one record.

def new_client_request(s, time="10:00", **client):
    return {"client": {"clinic_id": s.b.id, "first_name": "Noa", "last_name": "Bar", **client},
            "appointment": {"clinic_id": s.b.id, "date": "2026-12-20", "time": time, "duration": 30}}


def test_refused_time_leaves_no_client_file(s):
    booked(s)
    before = s.db.query(Client).count()
    for _ in range(2):
        refused = s.http.post("/appointments/with-client", json=new_client_request(s), headers=key("visit"))
        assert refused.status_code == 409 and refused.json()["detail"]["code"] == "agent.slotUnavailable"
    assert s.db.query(Client).count() == before
    for _ in range(2):  # The second request is a retry after a lost answer.
        saved = s.http.post("/appointments/with-client", json=new_client_request(s, "11:00"), headers=key("visit"))
        assert saved.status_code == 200, saved.text
    assert s.db.query(Client).count() == before + 1
    assert saved.json()["appointment"]["client_id"] == saved.json()["client"]["id"]
    assert s.db.query(Appointment).filter_by(client_id=saved.json()["client"]["id"]).count() == 1
    edited = s.http.post("/appointments/with-client", json=new_client_request(s, "12:00"), headers=key("visit"))
    assert edited.json()["detail"] == {"code": "request_key_reused", "record_id": saved.json()["appointment"]["id"]}


def upload(s, client_id=None, headers=None, content=b"%PDF"):
    return s.http.post("/files/", data={"client_id": str(client_id or s.client.id), "clinic_id": str(s.b.id)},
                       files={"upload": ("scan.pdf", content, "application/pdf")}, headers=headers)


def test_repeated_creates_return_the_first_record(s):
    attached = {"client_id": s.client.id, "clinic_id": s.b.id}
    for model, url, body in (
        (Client, "/clients/", {"clinic_id": s.b.id, "first_name": "Once"}),
        (Family, "/families/", {"clinic_id": s.b.id, "company_id": s.a.company_id, "name": "Once"}),
        (Appointment, "/appointments/", {**attached, "date": "2026-12-20", "time": "09:00"}),
        (Referral, "/referrals/", {**attached, "referral_notes": "", "date": "2026-12-01"}),
        (MedicalLog, "/medical-logs/", {**attached, "log": "once"}),
    ):
        before = s.db.query(model).count()
        first, again = (s.http.post(url, json=body, headers=key("same")) for _ in range(2))
        assert first.status_code == again.status_code == 200, (url, again.text)
        assert first.json()["id"] == again.json()["id"] and s.db.query(model).count() == before + 1
    first, again = (upload(s, headers=key("same")) for _ in range(2))
    assert first.json()["id"] == again.json()["id"] and len(s.storage.uploads) == 1
    assert upload(s, headers=key("same"), content=b"%PDF2").json()["detail"]["code"] == "request_key_reused"


# C5: one duplicate check for every "new client" form.

@pytest.mark.parametrize("candidate, reasons", [
    ({"first_name": " dana ", "last_name": "LEVI  cohen"}, ["name"]),
    ({"first_name": "Levi Cohen", "last_name": "Dana"}, ["name"]),
    ({"phone_mobile": "+972 54-123-4567"}, ["phone"]),
    ({"phone_home": "0541234567"}, ["phone"]),
    ({"national_id": "012345-6782"}, ["national_id"]),
    ({"email": "DANA@example.com"}, ["email"]),
    ({"national_id": "123456782", "phone_mobile": "054 1234567"}, ["national_id", "phone"]),
    ({"first_name": "Dana", "phone_mobile": "0", "national_id": "0"}, None),
])
def test_duplicate_check_ignores_spelling_and_branch(s, candidate, reasons):
    make(s, clinic_id=s.a.id, last_name="Levi Cohen", phone_work="054-1234567", national_id="123456782", email="dana@example.com")
    make(s, first_name="Dan", phone_mobile="0", national_id="0")
    matches = s.http.post("/clients/duplicates", json=candidate).json()["items"]
    assert [match["matched_on"] for match in matches] == ([reasons] if reasons else [])


def test_duplicate_check_stays_in_the_company_and_skips_merged_and_own_file(s):
    s.db.add(Client(company_id=s.c.company_id, clinic_id=s.c.id, first_name="Dana", last_name="Levi"))
    s.db.commit()
    kept, old = make(s), make(s)
    merge(s, kept, old)
    found = s.http.post("/clients/duplicates", json={"first_name": "Dana", "last_name": "Levi"}).json()["items"]
    assert [match["id"] for match in found] == [kept["id"]]
    assert s.http.post("/clients/duplicates", json={"first_name": "Dana", "last_name": "Levi", "exclude_client_id": kept["id"]}).json()["items"] == []


def test_likely_duplicate_files_are_listed_strongest_first(s):
    named = [make(s, first_name="Ron", last_name="Katz") for _ in range(2)]
    same = [make(s, first_name="Tal", last_name="Gold", phone_mobile=phone) for phone in ("0521112222", "+972521112222")]
    for name in ("Parent", "Child"):
        make(s, first_name=name, phone_mobile="0509998888", family_id=s.family.id)
    groups = s.http.get("/clients/duplicate-groups").json()
    assert [([client["id"] for client in group["clients"]], group["matched_on"]) for group in groups["items"]] == [
        ([client["id"] for client in same], ["name", "phone"]), ([client["id"] for client in named], ["name"])]
    assert groups["total"] == 2


# C6: a merge shows what it does and loses nothing.

def test_merge_preview_then_merge_fills_empty_fields_and_applies_choices(s):
    kept = make(s, phone_mobile="0541111111", notes="Diabetic", address_city="Haifa", date_of_birth="1980-01-01")
    other = make(s, phone_mobile="0542222222", phone_home="04-8888888", notes="Allergy", national_id="123456782",
                 address_city="Tel Aviv", address_street="Dizengoff", date_of_birth="1980-01-01", family_id=s.family.id)
    exam = OpticalExam(client_id=other["id"], clinic_id=s.b.id, company_id=s.a.company_id)
    s.db.add(exam); s.db.commit()
    appointment = booked(s, client_id=other["id"])
    preview = s.http.get("/clients/merge-preview", params={"canonical_client_id": kept["id"], "duplicate_client_ids": [other["id"]]})
    assert preview.status_code == 200, preview.text
    preview = preview.json()
    assert (preview["counts"]["optical_exams"], preview["counts"]["appointments"], preview["counts"]["files"]) == (1, 1, 0)
    assert {item["field"] for item in preview["filled"]} == {"phone_home", "national_id", "family"}
    assert {item["field"]: item["both"] for item in preview["conflicts"]} == {"phone_mobile": True, "notes": True, "address": False}
    assert s.http.get(f"/clients/{kept['id']}").json()["national_id"] is None

    incomplete = merge(s, kept, other, field_choices={"phone_mobile": kept["id"]})
    assert incomplete.status_code == 409 and incomplete.json()["detail"]["code"] == "merge_choices_required"
    assert set(incomplete.json()["detail"]["fields"]) == {"notes", "address"}

    done = merge(s, kept, other, field_choices={"phone_mobile": "both", "notes": "both", "address": other["id"]})
    assert done.status_code == 200, done.text
    result = s.http.get(f"/clients/{kept['id']}").json()
    assert (result["phone_mobile"], result["phone_home"], result["additional_phone"]) == ("0541111111", "04-8888888", "0542222222")
    assert result["notes"] == "Diabetic\nAllergy"
    assert (result["address_city"], result["address_street"], result["national_id"], result["family_id"]) == (
        "Tel Aviv", "Dizengoff", "123456782", s.family.id)
    snapshot = s.db.get(Client, other["id"]).merge_snapshot
    assert snapshot["phone_mobile"] == "0542222222"
    assert snapshot["merge"]["moved_records"] == {"optical_exams": [exam.id], "appointments": [appointment["id"]]}
    assert snapshot["merge"]["replaced_values"]["address_city"] == {"before": "Haifa", "after": "Tel Aviv"}


def test_published_desktop_merge_keeps_other_phone_and_notes(s):
    kept = make(s, phone_mobile="0541111111", phone_home="031111111", phone_work="032222222", additional_phone="033333333")
    other = make(s, phone_mobile="0542222222", notes="Allergy")
    assert merge(s, kept, other).status_code == 200
    result = s.http.get(f"/clients/{kept['id']}").json()
    assert result["phone_mobile"] == "0541111111" and "0542222222" in result["notes"] and "Allergy" in result["notes"]


@pytest.mark.parametrize("kept, other, expected, asked", [
    (None, True, True, False),      # Only one file holds an answer.
    (False, None, False, False),
    (True, False, False, True),     # Two different answers: ask, and stay cautious until somebody chooses.
    (False, True, False, True),
    (None, "imported", False, True),  # A switch that was on without a recorded answer is not a yes.
])
def test_merge_never_upgrades_consent_silently(s, kept, other, expected, asked):
    files = []
    for value, age in ((kept, 2), (other, 1)):
        client = s.db.get(Client, make(s)["id"])
        client.send_notifications = bool(value)
        if isinstance(value, bool):
            client.marketing_asked_at = datetime.now(timezone.utc) - timedelta(days=age)
        files.append({"id": client.id})
    s.db.commit()
    preview = s.http.get("/clients/merge-preview", params={"canonical_client_id": files[0]["id"], "duplicate_client_ids": [files[1]["id"]]}).json()
    assert [item["field"] for item in preview["conflicts"]] == (["send_notifications"] if asked else [])
    merge(s, *files)
    assert s.db.get(Client, files[0]["id"]).send_notifications is expected


def test_chosen_consent_is_kept_with_its_date(s):
    files = [s.db.get(Client, make(s)["id"]) for _ in range(2)]
    for client, answer in zip(files, (False, True)):
        client.send_notifications, client.marketing_asked_at = answer, datetime(2026, 1 + answer, 1)
    s.db.commit()
    kept, other = ({"id": client.id} for client in files)
    assert merge(s, kept, other, field_choices={"send_notifications": other["id"]}).status_code == 200
    s.db.refresh(files[0])
    assert files[0].send_notifications is True and files[0].marketing_asked_at.month == 2


# C11: an empty field is empty; a wrong one is named.

def test_empty_discount_and_dates_do_not_refuse_the_form(s):
    client = make(s, discount_percent=10, date_of_birth="1980-01-01")
    saved = s.http.put(f"/clients/{client['id']}", json={"discount_percent": "", "date_of_birth": "", "address_city": "Haifa"})
    assert saved.status_code == 200, saved.text
    assert (saved.json()["discount_percent"], saved.json()["date_of_birth"], saved.json()["address_city"]) == (None, None, "Haifa")
    refused = s.http.put(f"/clients/{client['id']}", json={"discount_percent": "12.5"})
    assert refused.status_code == 422 and refused.json()["detail"][0]["loc"] == ["body", "discount_percent"]
