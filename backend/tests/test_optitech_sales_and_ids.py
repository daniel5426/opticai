from __future__ import annotations

from pathlib import Path
import sys
from types import SimpleNamespace

sys.path.append(str(Path(__file__).resolve().parents[1]))

from backend.migration.optitech.src import phase3, records, sales
from models import Billing, BillingPayment, Order, OrderGroupEntry, OrderLineItem
from tests.test_optitech_phase3 import _build_session, _create_company_and_clinic, _create_user, _minimal_lookup_catalog

WORKS = [
    {"WorkId": "1", "WorkDate": "03/29/23 00:00:00", "PerId": "33", "FModel": "as070", "Canceled": "0"},
    {"WorkId": "2", "WorkDate": "01/14/26 00:00:00", "PerId": "33", "FModel": "s2526", "Canceled": "0"},
    {"WorkId": "3", "WorkDate": "01/14/26 00:00:00", "PerId": "33", "FModel": "zz99", "Canceled": "0"},
]
BUYS = [
    {"BuyId": "10", "BuyDate": "03/29/23 00:00:00", "PerId": "33", "PayedFor": "50.0000", "Comment": "ref 1", "Canceled": "0"},
    {"BuyId": "11", "BuyDate": "01/14/26 00:00:00", "PerId": "33", "PayedFor": "180.0000", "Comment": "", "Canceled": "0"},
    {"BuyId": "12", "BuyDate": "04/09/26 00:00:00", "PerId": "33", "PayedFor": "195.0000", "Comment": "repair", "Canceled": "0"},
    {"BuyId": "13", "BuyDate": "03/29/23 00:00:00", "PerId": "33", "PayedFor": "99.0000", "Comment": "", "Canceled": "1"},
]
ITEMS = [
    {"CatId": "1", "BuyId": "10", "CatNum": "Lens 1.50", "Quantity": "1", "Price": "300.0000", "Discount": "0.0000"},
    {"CatId": "2", "BuyId": "10", "CatNum": "Frame as070", "Quantity": "1", "Price": "390.0000", "Discount": "0.0000"},
    {"CatId": "3", "BuyId": "10", "CatNum": "Insurance discount", "Quantity": "1", "Price": "-690.0000", "Discount": "0.0000"},
    {"CatId": "4", "BuyId": "10", "CatNum": "Insurance", "Quantity": "1", "Price": "50.0000", "Discount": "0.0000"},
    {"CatId": "5", "BuyId": "11", "CatNum": "Frame SS2526-C4", "Quantity": "1", "Price": "390.0000", "Discount": "210.0000"},
    {"CatId": "6", "BuyId": "12", "CatNum": "Frame SS2526", "Quantity": "1", "Price": "390.0000", "Discount": "0.0000"},
]


def test_sales_attach_to_the_same_day_work_and_frame_breaks_ties():
    by_work, stats, skipped = sales.build_sales_by_work(BUYS, ITEMS, WORKS)

    assert set(by_work) == {1, 2}  # buy 11 picks work 2 by its frame model; work 3 gets nothing
    first = by_work[1]
    assert [line["line_total"] for line in first.lines] == [300.0, 390.0, -690.0, 50.0]
    assert first.lines[2] == {"description": "Insurance discount", "price": None, "quantity": 1.0, "discount": 690.0, "line_total": -690.0}
    assert first.payments == [(50.0, records.parse_access_date("03/29/23 00:00:00"))]
    assert first.notes == ["ref 1"]
    assert by_work[2].lines[0]["line_total"] == 180.0
    assert stats["canceled"] == 1 and stats["skipped_no_work"] == 1
    assert skipped[0]["source_buy_id"] == 12


def test_import_sales_billing_adds_billing_once_and_keeps_existing_billing(monkeypatch):
    db = _build_session()
    company, clinic = _create_company_and_clinic(db)
    user = _create_user(db, company.id, clinic.id)
    seeds = [records.normalize_order_row({"WorkId": w["WorkId"], "WorkDate": w["WorkDate"], "PerId": "33", "UserId": "224",
                                          "WorkTypeId": "0", "CheckDate": w["WorkDate"]}) for w in WORKS]
    phase3.upsert_orders(db, seeds=seeds, clinic=clinic, client_map={33: 8001}, user_map={224: user.id},
                         catalog=_minimal_lookup_catalog(), glasses_matches={}, contact_lens_matches={},
                         unmapped_report={}, migration_job_id="job")
    db.commit()
    tables = {"tblCrdBuys": BUYS, "tblCrdBuysCatNums": ITEMS, "tblCrdBuysWorks": WORKS}
    monkeypatch.setattr(sales, "iter_exported_rows", lambda name: iter(tables[name]))

    summary, skipped = sales.import_sales_billing(db, clinic_id=clinic.id)
    db.commit()

    assert summary["billings_created"] == 2 and len(skipped) == 1
    billing = db.query(Billing).filter(Billing.prepayment_amount == 50).one()
    entry = db.query(OrderGroupEntry).filter(OrderGroupEntry.group_id == billing.order_group_id).one()
    assert entry.order_id == billing.order_id and db.get(Order, billing.order_id).order_date.isoformat() == "2023-03-29"
    assert billing.total_after_discount == 50  # 300 + 390 - 690 + 50, paid in full
    assert db.query(OrderLineItem).filter(OrderLineItem.billings_id == billing.id).count() == 4
    assert db.query(BillingPayment).filter(BillingPayment.billing_id == billing.id).one().amount == 50

    again, _ = sales.import_sales_billing(db, clinic_id=clinic.id)
    assert again["billings_created"] == 0 and again["already_billed"] == 2
    assert db.query(Billing).count() == 2


def test_imported_id_gets_its_check_digit():
    assert records.complete_israeli_id("03967106") == "039671060"
    assert records.complete_israeli_id("30245771") == "302457718"
    assert records.complete_israeli_id("13144") == "000131441"
    assert records.complete_israeli_id("039671060") == "039671060"
    assert records.complete_israeli_id("AB123") == "AB123"
    assert records.complete_israeli_id(None) is None
    assert records.normalize_client_row({"PerId": "1", "TzId": "03967106"}).national_id == "039671060"


def test_storage_head_400_means_missing(monkeypatch):
    from services import file_storage_service as module
    monkeypatch.setattr(module.config, "settings", SimpleNamespace(SUPABASE_URL="https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY="k"))
    for status, expected in ((400, False), (404, False), (200, True)):
        monkeypatch.setattr(module.requests, "head", lambda *a, _s=status, **k: SimpleNamespace(status_code=_s))
        assert module.FileStorageService.__new__(module.FileStorageService).exists("bucket", "missing/key") is expected


def test_imported_user_with_an_existing_users_name_is_linked_not_duplicated():
    from backend.migration.optitech.src import phase2
    from models import User
    db = _build_session()
    company, clinic = _create_company_and_clinic(db)
    staff = User(company_id=company.id, clinic_id=clinic.id, username="sarah", full_name="שרה  סנדלר", role_level=2, is_active=True)
    db.add(staff)
    db.flush()
    seeds = [records.normalize_user_row({"UserId": "215", "FirstName": "שרה", "LastName": "סנדלר", "LevelId": "2"}),
             records.normalize_user_row({"UserId": "5", "FirstName": "אורית", "LastName": "עוזרי", "LevelId": "5"})]

    for _ in range(2):  # a resumed import links again and still leaves the staff user alone
        _, _, mapping = phase2.upsert_users(db, user_seeds=seeds, clinic_id=clinic.id, company_id=company.id,
                                            unmapped_report={}, source_fingerprint="abc", migration_job_id="job")
        db.flush()

    by_source = {row["source_user_id"]: row["target_user_id"] for row in mapping}
    assert by_source[215] == staff.id
    assert staff.username == "sarah" and staff.is_active
    imported = db.get(User, by_source[5])
    assert imported.full_name == "אורית עוזרי" and imported.is_active is False
    assert db.query(User).count() == 2  # the staff user and one new inactive user
