from datetime import date

from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

import EndPoints.search as search_endpoint
from database import Base
from models import Client, Clinic, Company, User


def test_client_preview_is_paginated_and_clinic_scoped(monkeypatch):
    engine = create_engine("sqlite://")

    @event.listens_for(engine, "connect")
    def connect(connection, _record):
        connection.create_function("concat", -1, lambda *values: "".join(str(value) for value in values if value is not None))

    Base.metadata.create_all(engine)
    with sessionmaker(bind=engine)() as db:
        company = Company(name="Test", owner_full_name="Test")
        db.add(company)
        db.flush()
        clinic = Clinic(company_id=company.id, name="Allowed", unique_id="allowed")
        other = Clinic(company_id=company.id, name="Other", unique_id="other")
        db.add_all([clinic, other])
        db.flush()
        client = Client(company_id=company.id, clinic_id=clinic.id, first_name="Dana", last_name="Cohen", national_id="001234567", phone_mobile="0501234567", email="dana@example.test", date_of_birth=date(1990, 4, 23), address_street="Herzl", address_number="12", address_city="Haifa", health_fund="Maccabi", hidden_note="Do not return")
        sparse = Client(company_id=company.id, clinic_id=clinic.id, first_name="Dana")
        foreign = Client(company_id=company.id, clinic_id=other.id, first_name="Dana", email="private@example.test")
        db.add_all([client, sparse, foreign])
        db.flush()
        merged = Client(company_id=company.id, clinic_id=clinic.id, first_name="Dana", merged_into_client_id=client.id)
        db.add(merged)
        db.commit()
        monkeypatch.setattr(search_endpoint, "get_record_clinic_ids", lambda *_args: [clinic.id])
        response = search_endpoint.unified_search(q="Dana", clinic_id=clinic.id, limit=1, offset=1, db=db, current_user=User())
        assert response["total"] == 2
        assert len(response["items"]) == 1
        item = response["items"][0]
        assert item["id"] == client.id
        assert item["title"] == "Cohen Dana"
        assert item["subtitle"] == "001234567"
        assert item["description"] == "Haifa Herzl"
        assert item["client_details"]["email"] == "dana@example.test"
        assert item["client_details"]["date_of_birth"] == date(1990, 4, 23)
        assert item["client_details"]["address_number"] == "12"
        assert item["client_details"]["phone_home"] is None
        assert "hidden_note" not in item["client_details"]
        assert "notes" not in item["client_details"]

        first_page = search_endpoint.unified_search(q="Dana", clinic_id=clinic.id, limit=1, offset=0, db=db, current_user=User())
        assert first_page["items"][0]["id"] == sparse.id
        assert first_page["items"][0]["client_details"]["email"] is None

        monkeypatch.setattr(search_endpoint, "get_record_clinic_ids", lambda *_args: [])
        assert search_endpoint.unified_search(q="Dana", clinic_id=clinic.id, limit=1, offset=0, db=db, current_user=User()) == {"items": [], "total": 0}


def test_an_order_number_finds_its_order(monkeypatch):
    from sqlalchemy import insert
    from models import ContactLensOrder, Order

    engine = create_engine("sqlite://")

    @event.listens_for(engine, "connect")
    def connect(connection, _record):
        connection.create_function("concat", -1, lambda *values: "".join(str(value) for value in values if value is not None))

    Base.metadata.create_all(engine)
    with sessionmaker(bind=engine)() as db:
        company = Company(name="Test", owner_full_name="Test")
        db.add(company)
        db.flush()
        clinic = Clinic(company_id=company.id, name="Allowed", unique_id="allowed")
        db.add(clinic)
        db.flush()
        client = Client(company_id=company.id, clinic_id=clinic.id, first_name="Dana")
        db.add(client)
        db.commit()
        common = dict(company_id=company.id, clinic_id=clinic.id, client_id=client.id, order_date=date(2025, 1, 2))
        db.execute(insert(Order).values(id=5, order_data={"legacy_source": {"legacy_order_id": 45752}}, **common))
        db.execute(insert(ContactLensOrder).values(id=6, order_data={"details": {"order_number": "45753"}}, **common))
        db.commit()
        monkeypatch.setattr(search_endpoint, "get_record_clinic_ids", lambda *_args: [clinic.id])
        search = lambda q: [(item["type"], item["id"], item["client_id"]) for item in search_endpoint.unified_search(
            q=q, clinic_id=clinic.id, limit=10, offset=0, db=db, current_user=User())["items"]]
        assert search("45752") == [("order", 5, client.id)]
        assert search("45753") == [("contact-order", 6, client.id)]
        assert [row[0] for row in search("Dana")] == ["client"]  # text searches find no orders
