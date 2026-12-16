import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import EndPoints.appointments as appointments_endpoint
import EndPoints.clients as clients_endpoint
import EndPoints.exams as exams_endpoint
import EndPoints.files as files_endpoint
import EndPoints.order_groups as order_groups_endpoint
import EndPoints.referrals as referrals_endpoint
from database import get_db
from models import Appointment, Client, OpticalExam, User
from services.table_exports import ExportRequest, source_query
from utils.client_field_search import (
    ClientFieldSearch,
    israeli_id_check_digit_valid,
    normalize_phone_search,
)
from tests.test_table_search import _seed, _session_factory

ENDPOINTS = (appointments_endpoint, clients_endpoint, exams_endpoint, files_endpoint, order_groups_endpoint, referrals_endpoint)
LISTS = {
    "clients": "/api/v1/clients/paginated",
    "exams": "/api/v1/exams/enriched",
    "appointments": "/api/v1/appointments/paginated",
    "referrals": "/api/v1/referrals/paginated",
    "files": "/api/v1/files/paginated",
    "orders": "/api/v1/order-groups",
}


def _api(SessionLocal, current_user_id):
    app = FastAPI()
    for endpoint in ENDPOINTS:
        app.include_router(endpoint.router, prefix="/api/v1")

    def override_get_db():
        session = SessionLocal()
        try:
            yield session
        finally:
            session.close()

    def override_current_user():
        with SessionLocal() as session:
            return session.query(User).filter(User.id == current_user_id).one()

    app.dependency_overrides[get_db] = override_get_db
    for endpoint in ENDPOINTS:
        app.dependency_overrides[endpoint.get_current_user] = override_current_user
    return TestClient(app)


@pytest.fixture()
def setup():
    SessionLocal = _session_factory()
    with SessionLocal() as db:
        ids = _seed(db)
        john = db.query(Client).filter(Client.first_name == "John").one()
        # Production IDs gained a check digit and leading zeros; older imports have neither.
        db.add_all([
            Client(company_id=john.company_id, clinic_id=ids["clinic_id"], first_name="Dana", last_name="Smithson",
                   national_id="012345674", phone_home="03-555 1234", additional_phone="+972-54-777-8888"),
            Client(company_id=john.company_id, clinic_id=ids["clinic_id"], first_name="Johnny", last_name="Levi",
                   national_id="3456789", phone_work="(04) 999-0000"),
        ])
        db.commit()
        dana = db.query(Client).filter(Client.first_name == "Dana").one()
        levi = db.query(Client).filter(Client.last_name == "Levi").one()
        examiner_id = db.query(User).filter(User.username == "alice").one().id
        db.add_all([
            OpticalExam(client_id=dana.id, clinic_id=ids["clinic_id"], user_id=examiner_id, test_name="Dana exam", type="exam"),
            Appointment(client_id=levi.id, clinic_id=ids["clinic_id"], user_id=examiner_id, exam_name="Levi visit", time="10:00"),
        ])
        db.commit()
    with _api(SessionLocal, ids["current_user_id"]) as api:
        yield SessionLocal, ids, api


def _client_names(api, ids, **fields):
    params = {"clinic_id": ids["clinic_id"], **{f"client_{key}": value for key, value in fields.items()}}
    response = api.get(LISTS["clients"], params=params)
    assert response.status_code == 200, response.text
    return sorted(f"{item['first_name']} {item['last_name']}" for item in response.json()["items"])


def test_name_fields_combine_with_and(setup):
    _, ids, api = setup
    assert _client_names(api, ids, first_name="john") == ["John Smith", "Johnny Levi"]
    assert _client_names(api, ids, last_name="SMITH") == ["Dana Smithson", "John Smith"]
    assert _client_names(api, ids, first_name="john", last_name="smith") == ["John Smith"]
    assert _client_names(api, ids, first_name="dana", last_name="levi") == []
    # Blank fields are ignored rather than matching nothing.
    assert len(_client_names(api, ids, first_name="  ", phone="")) == 4


def test_phone_ignores_separators_prefix_and_checks_every_phone_column(setup):
    _, ids, api = setup
    assert _client_names(api, ids, phone="052-123 4567") == ["John Smith"]
    assert _client_names(api, ids, phone="0521234567") == ["John Smith"]
    assert _client_names(api, ids, phone="035551234") == ["Dana Smithson"]  # phone_home
    assert _client_names(api, ids, phone="054 777 8888") == ["Dana Smithson"]  # additional_phone with +972
    assert _client_names(api, ids, phone="+972 54-777-8888") == ["Dana Smithson"]
    assert _client_names(api, ids, phone="049990000") == ["Johnny Levi"]  # phone_work
    assert _client_names(api, ids, phone="1234") == ["Dana Smithson", "John Smith"]
    assert _client_names(api, ids, phone="abc") == []


def test_id_matches_with_or_without_leading_zeros_and_check_digit(setup):
    _, ids, api = setup
    # Stored 012345674 (with leading zero and check digit 4).
    for typed in ("012345674", "12345674", "0-1234567-4"):
        assert _client_names(api, ids, national_id=typed) == ["Dana Smithson"], typed
    # A partial ID matches every ID containing it (John's is 123456789).
    assert _client_names(api, ids, national_id="01234567") == ["Dana Smithson", "John Smith"]
    # Stored 3456789 without its check digit; typing the full 9-digit ID with the check digit finds it.
    assert israeli_id_check_digit_valid("034567891")
    assert _client_names(api, ids, national_id="034567891") == ["Johnny Levi"]
    assert _client_names(api, ids, national_id="34567891") == ["Johnny Levi"]
    assert _client_names(api, ids, national_id="3456789") == ["John Smith", "Johnny Levi"]  # also inside 123456789
    # A wrong check digit does not widen the match.
    assert _client_names(api, ids, national_id="034567898") == []


def test_fields_combine_with_free_text_search(setup):
    _, ids, api = setup
    response = api.get(LISTS["clients"], params={"clinic_id": ids["clinic_id"], "search": "john@example", "client_last_name": "smith"})
    assert [item["first_name"] for item in response.json()["items"]] == ["John"]


@pytest.mark.parametrize("table", ["exams", "appointments", "referrals", "files", "orders"])
def test_every_client_list_filters_by_client_fields(setup, table):
    _, ids, api = setup
    url, base = LISTS[table], {"clinic_id": ids["clinic_id"]}
    everything = api.get(url, params=base)
    assert everything.status_code == 200, everything.text
    assert everything.json()["total"] >= 1
    match = api.get(url, params={**base, "client_first_name": "John", "client_last_name": "Smith", "client_phone": "052-1234567", "client_national_id": "123456789"})
    assert match.status_code == 200, match.text
    assert match.json()["total"] == 1
    miss = api.get(url, params={**base, "client_first_name": "John", "client_last_name": "Cohen"})
    assert miss.json()["total"] == 0


def test_exports_apply_client_fields(setup):
    SessionLocal, ids, _ = setup
    with SessionLocal() as db:
        user = db.query(User).filter(User.id == ids["current_user_id"]).one()
        request = ExportRequest(table="clients", clinic_id=ids["clinic_id"], columns=["first_name"], request_key="k",
                                client_fields={"phone": "03 5551234"})
        assert [row.first_name for row in source_query(db, user, request).all()] == ["Dana"]
        old_job = ExportRequest(table="clients", clinic_id=ids["clinic_id"], columns=["first_name"], request_key="k")
        assert source_query(db, user, old_job).count() == 4


def test_helpers():
    assert normalize_phone_search("+972-52-123-4567") == "521234567"
    assert normalize_phone_search("00972521234567") == "521234567"
    assert normalize_phone_search("052 1234567") == "521234567"
    assert not ClientFieldSearch("  ", "", None, "")
    assert ClientFieldSearch(phone=" 05 ").phone == "05"
    assert israeli_id_check_digit_valid("123456782")
    assert not israeli_id_check_digit_valid("123456789")
    assert not israeli_id_check_digit_valid("1234567890")
