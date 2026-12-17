"""Order and invoice saves: nothing typed comes back, nothing is recorded twice, and a refusal names the line."""
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import event

from auth import get_current_user
from database import get_db
from models import Billing, BillingPayment, OrderGroup, OrderGroupEntry, OrderLineItem, RequestKey
from services.order_group_service import group_dict, group_write
from tests.test_order_groups import context, payload  # noqa: F401 - shared fixture


@pytest.fixture
def api(context):
    from EndPoints.billing import router as billing_router
    from EndPoints.order_groups import router as group_router
    from EndPoints.orders import router as order_router
    db, user, _clinic, _clients = context
    # SQLite's driver otherwise commits at each savepoint, so a refused request would not roll back as on Postgres.
    db.commit()
    db.connection().connection.dbapi_connection.isolation_level = None
    db.rollback()
    event.listen(db.get_bind(), "begin", lambda connection: connection.exec_driver_sql("BEGIN"))
    app = FastAPI()
    for router in (group_router, billing_router, order_router):
        app.include_router(router)
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_current_user] = lambda: user
    with TestClient(app) as client:
        yield client


def create(api, body, key="create-1"):
    return api.post("/order-groups", json=body, headers={"Idempotency-Key": key})


def save_lines(api, group, lines, **extra):
    return api.put(f"/order-groups/{group['id']}", json={
        "revision": group["revision"], "billing": {}, "line_items": lines, **extra})


# B1: cleared amounts

@pytest.mark.parametrize("cleared, total", [({"discount": 0}, 100), ({"price": 0}, -20), ({"quantity": 0}, -20)])
def test_a_cleared_line_amount_stays_cleared(api, context, cleared, total):
    _db, _user, clinic, clients = context
    body = payload(clinic, clients)
    body["billing"] = {}
    body["line_items"][0].update(discount=20)
    first = create(api, body).json()
    line = {**first["line_items"][0], **cleared}
    saved = save_lines(api, first, [line]).json()
    assert saved["line_items"][0][next(iter(cleared))] == 0
    assert saved["line_items"][0]["line_total"] == total


def test_a_cleared_line_percent_stays_cleared(api, context):
    _db, _user, clinic, clients = context
    body = payload(clinic, clients)
    body["billing"] = {}
    body["line_items"][0].update(discount_percent=10)
    first = create(api, body).json()
    assert first["line_items"][0]["line_total"] == 90
    saved = save_lines(api, first, [{**first["line_items"][0], "discount_percent": None, "discount": 0}]).json()
    assert saved["line_items"][0]["line_total"] == 100


# B2: negative amounts

def test_a_negative_price_becomes_a_discount_line(api, context):
    _db, _user, clinic, clients = context
    body = payload(clinic, clients)
    body["billing"] = {}
    first = create(api, body).json()
    saved = save_lines(api, first, [*first["line_items"], {"description": "Voucher", "price": -15, "quantity": 2, "discount_percent": 10}])
    assert saved.status_code == 200, saved.text
    line = next(item for item in saved.json()["line_items"] if item["description"] == "Voucher")
    assert (line["price"], line["discount"], line["discount_percent"], line["line_total"]) == (0, 30, None, -30)
    assert saved.json()["billing"]["total_after_discount"] == 70


def test_a_negative_price_typed_over_a_percentage_line_is_money_off(api, context):
    """Published desktops recalculate the percentage first, so they send a negative discount too."""
    _db, _user, clinic, clients = context
    body = payload(clinic, clients)
    body["billing"] = {}
    body["line_items"][0].update(discount_percent=10)
    first = create(api, body).json()
    line = save_lines(api, first, [{**first["line_items"][0], "price": -50, "discount": -5}]).json()["line_items"][0]
    assert (line["price"], line["discount"], line["line_total"]) == (0, 50, -50)


def imported_negative_line(db, group, **amounts):
    with group_write(db):
        line = db.get(OrderLineItem, group["line_items"][0]["id"])
        line.discount_percent = None
        for field, value in {"price": -25, "quantity": 1, "discount": 0, "line_total": -25, **amounts}.items():
            setattr(line, field, value)
        db.commit()
    return group_dict(db, db.get(OrderGroup, group["id"]))


@pytest.mark.parametrize("stored", [{}, {"price": 25, "quantity": -1}, {"price": 0, "discount": -25, "line_total": 25}])
@pytest.mark.parametrize("patch", [False, True])
def test_negative_amounts_stored_by_an_import_are_kept_as_they_are(api, context, stored, patch):
    db, _user, clinic, clients = context
    group = imported_negative_line(db, create(api, payload(clinic, clients)).json(), **stored)
    before = group["line_items"][0]
    lines = [{key: value for key, value in {**before, "description": "Renamed"}.items() if key != "billings_id"}]
    saved = api.patch(f"/order-groups/{group['id']}/billing", json={"revision": group["revision"], "line_items": lines}) if patch else save_lines(api, group, lines)
    assert saved.status_code == 200, saved.text
    line = saved.json()["line_items"][0]
    assert line["description"] == "Renamed"
    assert [line[field] for field in ("price", "quantity", "discount", "line_total")] == [before[field] for field in ("price", "quantity", "discount", "line_total")]
    assert saved.json()["billing"]["total_after_discount"] == group["billing"]["total_after_discount"]


@pytest.mark.parametrize("field", ["quantity", "discount"])
@pytest.mark.parametrize("patch", [False, True])
def test_a_refused_line_is_named(api, context, field, patch):
    _db, _user, clinic, clients = context
    group = create(api, payload(clinic, clients)).json()
    lines = [*group["line_items"], {"description": "Coating", "price": 10, "quantity": 1, field: -1}]
    saved = api.patch(f"/order-groups/{group['id']}/billing", json={"revision": group["revision"], "line_items": lines}) if patch else save_lines(api, group, lines)
    assert saved.status_code == 422
    assert saved.json()["detail"] == {"code": "billing.line_amount_negative", "line": 2, "description": "Coating", "fields": {field: -1}}


# B3: creation keys

def test_a_repeated_creation_returns_the_same_group_with_its_draft_keys(api, context):
    db, _user, clinic, clients = context
    body = payload(clinic, clients)
    first, again = create(api, body), create(api, body)
    assert again.status_code == 200
    assert again.json()["id"] == first.json()["id"]
    assert again.json()["client_keys"] == first.json()["client_keys"]
    assert again.json()["entries"] == first.json()["entries"]
    assert db.query(OrderGroup).count() == 1


def test_a_creation_key_reused_with_other_content_points_at_the_stored_group(api, context):
    db, _user, clinic, clients = context
    body = payload(clinic, clients)
    first = create(api, body).json()
    body["billing"]["notes"] = "typed after the reply was lost"
    refused = create(api, body)
    assert refused.status_code == 409
    detail = refused.json()["detail"]
    assert detail["code"] == "request_key_reused"
    assert (detail["record_id"], detail["revision"]) == (first["id"], first["revision"])
    assert db.query(OrderGroup).count() == 1


def test_a_group_created_before_request_keys_is_still_returned(api, context):
    db, _user, clinic, clients = context
    body = payload(clinic, clients)
    first = create(api, body).json()
    db.query(RequestKey).delete()
    db.commit()
    again = create(api, body)
    assert (again.status_code, again.json()["id"]) == (200, first["id"])


def test_a_refused_creation_can_be_corrected_with_the_same_key(api, context):
    _db, _user, clinic, clients = context
    body = payload(clinic, clients)
    body["line_items"][0]["quantity"] = -1
    assert create(api, body).status_code == 422
    body["line_items"][0]["quantity"] = 1
    assert create(api, body).status_code == 200


# E8 for orders: a lost reply to an update

def test_a_repeated_update_is_recognised_instead_of_conflicting(api, context):
    db, _user, clinic, clients = context
    group = create(api, payload(clinic, clients)).json()
    entries = [{"id": entry["id"], "kind": entry["kind"], "order": entry["order"]} for entry in group["entries"]]
    body = {"revision": group["revision"], "entries": [*entries, {"client_key": "extra", "kind": "regular", "order": {"client_id": clients[0].id, "type": "Reading"}}]}
    send = lambda sent: api.put(f"/order-groups/{group['id']}", json=sent, headers={"Idempotency-Key": "update-1"})
    first, again = send(body), send(body)
    assert first.status_code == again.status_code == 200, again.text
    assert again.json()["revision"] == first.json()["revision"] == group["revision"] + 1
    assert again.json()["client_keys"] == first.json()["client_keys"]
    assert db.query(OrderGroupEntry).count() == 3
    changed = send({**body, "payer_client_id": clients[1].id})
    assert changed.status_code == 409
    assert changed.json()["detail"]["code"] == "request_key_reused"


def test_a_repeated_billing_save_is_recognised_instead_of_conflicting(api, context):
    _db, _user, clinic, clients = context
    group = create(api, payload(clinic, clients)).json()
    body = {"revision": group["revision"], "line_items": [*group["line_items"], {"description": "Cloth", "price": 5, "quantity": 1}]}
    send = lambda sent, key="bill-1": api.patch(f"/order-groups/{group['id']}/billing", json=sent, headers={"Idempotency-Key": key} if key else {})
    first, again = send(body), send(body)
    assert first.status_code == again.status_code == 200, again.text
    assert again.json()["revision"] == first.json()["revision"] == group["revision"] + 1
    assert len(again.json()["line_items"]) == len(group["line_items"]) + 1
    assert send({**body, "line_items": []}).json()["detail"]["code"] == "request_key_reused"
    assert send(body, None).json()["detail"]["code"] == "order_group_conflict"


def test_an_update_without_a_key_still_conflicts(api, context):
    _db, _user, clinic, clients = context
    group = create(api, payload(clinic, clients)).json()
    body = {"revision": group["revision"], "payer_client_id": clients[1].id}
    assert api.put(f"/order-groups/{group['id']}", json=body).status_code == 200
    stale = api.put(f"/order-groups/{group['id']}", json=body)
    assert stale.json()["detail"]["code"] == "order_group_conflict"


# B8: payments

PAYMENT = {"amount": 20, "paid_at": "2026-10-18", "kind": "payment"}


def test_a_repeated_group_payment_is_recorded_once(api, context):
    db, _user, clinic, clients = context
    group = create(api, payload(clinic, clients)).json()
    pay = lambda body, key: api.post(f"/order-groups/{group['id']}/payments?revision={group['revision']}", json=body, headers={"Idempotency-Key": key} if key else {})
    first, again = pay(PAYMENT, "pay-1"), pay(PAYMENT, "pay-1")
    assert again.status_code == 200, again.text
    assert again.json()["payment"]["id"] == first.json()["payment"]["id"]
    assert again.json()["group"]["revision"] == first.json()["group"]["revision"]
    assert db.query(BillingPayment).count() == 1
    assert db.get(Billing, group["billing"]["id"]).prepayment_amount == 20
    assert pay({**PAYMENT, "amount": 30}, "pay-1").json()["detail"]["code"] == "request_key_reused"
    assert pay(PAYMENT, None).json()["detail"]["code"] == "order_group_conflict"


@pytest.mark.parametrize("protected", [False, True])
def test_a_repeated_invoice_payment_is_recorded_once(api, context, protected):
    db, _user, clinic, clients = context
    body = payload(clinic, clients)
    if not protected:
        body["entries"] = body["entries"][:1]
    group = create(api, body).json()
    assert group["legacy_write_protected"] is protected
    pay = lambda key: api.post(f"/billing/{group['billing']['id']}/payments", json=PAYMENT, headers={"Idempotency-Key": key} if key else {})
    revision = lambda: (db.expire_all(), db.get(OrderGroup, group["id"]).revision)[1]
    first, paid_revision = pay("pay-1"), revision()
    again = pay("pay-1")
    assert first.status_code == again.status_code == 200, again.text
    assert again.json()["id"] == first.json()["id"]
    assert db.query(BillingPayment).count() == 1
    assert revision() == paid_revision > group["revision"]
    # Published desktops send no key, so each of their requests is its own payment.
    assert pay(None).status_code == pay(None).status_code == 200
    assert db.query(BillingPayment).count() == 3


def test_a_payment_removed_since_is_not_reported_as_recorded(api, context):
    db, _user, clinic, clients = context
    group = create(api, payload(clinic, clients)).json()
    url = f"/billing/{group['billing']['id']}/payments"
    paid = api.post(url, json=PAYMENT, headers={"Idempotency-Key": "pay-1"}).json()
    assert api.delete(f"{url}/{paid['id']}").status_code == 200
    again = api.post(url, json=PAYMENT, headers={"Idempotency-Key": "pay-1"})
    assert (again.status_code, again.json()["detail"]["code"]) == (409, "payment_removed")
    assert db.query(BillingPayment).count() == 0


# B9: bag numbers

def glasses(client, **details):
    return {"client_key": "0", "kind": "regular", "order": {"client_id": client.id, "type": "Distance", "order_data": {"details": details}}}


def bag_numbers(group):
    return [(entry["order"].get("order_data") or {}).get("details", {}).get("bag_number") for entry in group["entries"]]


def test_the_server_gives_each_new_order_its_own_bag_number(api, context):
    _db, _user, clinic, clients = context
    body = {"clinic_id": clinic.id, "payer_client_id": clients[0].id}
    assert bag_numbers(create(api, {**body, "entries": [glasses(clients[0], bag_number="41")]}, "a").json()) == ["41"]
    two = {**body, "entries": [glasses(clients[0], order_status="ready"), {**glasses(clients[1]), "client_key": "1"}]}
    saved = create(api, two, "b").json()
    assert bag_numbers(saved) == ["42", "43"]
    assert saved["entries"][0]["order"]["order_data"]["details"]["order_status"] == "ready"
    assert bag_numbers(create(api, two, "b").json()) == ["42", "43"]


def test_a_bag_number_the_user_chose_or_cleared_is_kept(api, context):
    _db, _user, clinic, clients = context
    body = {"clinic_id": clinic.id, "payer_client_id": clients[0].id}
    assert bag_numbers(create(api, {**body, "entries": [glasses(clients[0], bag_number="")]}, "a").json()) == [""]
    contact = {"client_key": "0", "kind": "contact", "order": {"client_id": clients[0].id, "type": "Contact"}}
    assert bag_numbers(create(api, {**body, "entries": [contact]}, "b").json()) == [None]


def test_an_untouched_suggestion_never_repeats_a_number_already_used(api, context):
    _db, _user, clinic, clients = context
    body = {"clinic_id": clinic.id, "payer_client_id": clients[0].id}
    suggested = lambda key: {**glasses(clients[0], bag_number="42"), "client_key": key, "bag_number_suggested": True}
    create(api, {**body, "entries": [glasses(clients[0], bag_number="42")]}, "a")
    assert bag_numbers(create(api, {**body, "entries": [suggested("0"), suggested("1")]}, "b").json()) == ["43", "44"]


def test_the_number_shown_and_the_number_given_agree(api, context):
    _db, _user, clinic, clients = context
    body = {"clinic_id": clinic.id, "payer_client_id": clients[0].id, "entries": [glasses(clients[0])]}
    shown = api.get(f"/orders/next-bag-number?clinic_id={clinic.id}").json()["next_bag_number"]
    assert bag_numbers(create(api, body).json()) == [shown]


def test_an_existing_order_is_not_renumbered(api, context):
    _db, _user, clinic, clients = context
    body = {"clinic_id": clinic.id, "payer_client_id": clients[0].id, "entries": [glasses(clients[0], bag_number="")]}
    group = create(api, body).json()
    entry = group["entries"][0]
    saved = api.put(f"/order-groups/{group['id']}", json={"revision": group["revision"], "entries": [{"id": entry["id"], "kind": "regular", "order": {**entry["order"], "order_data": {"details": {}}}}]})
    assert bag_numbers(saved.json()) == [None]


def test_numbering_takes_the_clinic_lock_before_reading_the_last_number():
    from EndPoints.orders import assign_bag_number
    steps = []

    class Session:
        def get_bind(self):
            return type("Bind", (), {"dialect": type("Dialect", (), {"name": "postgresql"})})

        def execute(self, statement, params):
            steps.append(("lock", str(statement), params["key"]))

        def query(self, *_):
            steps.append(("read",))
            return self

        def filter(self, *_):
            return []

    assert assign_bag_number(Session(), 7, {"details": {}}) == {"details": {"bag_number": "1"}}
    assert steps[0][0] == "lock" and "pg_advisory_xact_lock" in steps[0][1]
    assert ("read",) in steps[1:]
