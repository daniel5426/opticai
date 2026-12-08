import pytest
from sqlalchemy import create_engine, insert, select

from models import Clinic, Company
from scripts.swap_harel_supplier_model_lookups import LOOKUP_PAIRS, PROJECT, production_url, swap_lookups


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    with engine.begin() as conn:
        Company.__table__.create(conn)
        Clinic.__table__.create(conn)
        conn.execute(insert(Company), [
            {"id": company_id, "name": "Fixture", "owner_full_name": "Fixture"} for company_id in (6, 7)
        ])
        conn.execute(insert(Clinic), [
            {"id": 11, "company_id": 6, "name": "Optica Harel", "unique_id": "harel"},
            {"id": 12, "company_id": 6, "name": "Other clinic", "unique_id": "other"},
        ])
        for category, tables in LOOKUP_PAIRS.items():
            for label, table in zip(("supplier", "model"), tables, strict=True):
                table.create(conn)
                conn.execute(insert(table), [
                    {"id": 1, "clinic_id": 11, "name": f"{category} {label}"},
                    {"id": 2, "clinic_id": 11, "name": "Both lists"},
                    {"id": 3, "clinic_id": 12, "name": f"Other clinic {label}"},
                ])
    try:
        yield engine
    finally:
        engine.dispose()


def read_pair(conn, category):
    return [
        conn.execute(select(table.c.id, table.c.clinic_id, table.c.name).order_by(table.c.id)).all()
        for table in LOOKUP_PAIRS[category]
    ]


def test_preview_apply_and_replay_are_scoped(db):
    with db.begin() as conn:
        before = {category: read_pair(conn, category) for category in LOOKUP_PAIRS}
        preview = swap_lookups(conn, "frames")
        assert preview["applied"] is False
        assert preview["lookups"]["frames"]["supplier"] == {
            "before": ["Both lists", "frames supplier"],
            "after": ["Both lists", "frames model"],
        }
        assert read_pair(conn, "frames") == before["frames"]

    with db.begin() as conn:
        assert swap_lookups(conn, "frames", apply_plan=preview["plan"])["applied"] is True

    with db.begin() as conn:
        with pytest.raises(SystemExit, match="differ from the reviewed preview"):
            swap_lookups(conn, "frames", apply_plan=preview["plan"])
        for rows, new_name in zip(read_pair(conn, "frames"), ("frames model", "frames supplier"), strict=True):
            assert rows[0] == (2, 11, "Both lists")
            assert rows[1][1] == 12
            assert rows[2][1:] == (11, new_name)
        assert read_pair(conn, "contact-lenses") == before["contact-lenses"]
        assert read_pair(conn, "glasses-lenses") == before["glasses-lenses"]


def test_all_choices_and_stale_preview(db):
    with db.begin() as conn:
        plan = swap_lookups(conn, "all")["plan"]
        conn.execute(insert(LOOKUP_PAIRS["contact-lenses"][1]), {"clinic_id": 11, "name": "New model"})

    with db.begin() as conn:
        with pytest.raises(SystemExit, match="differ from the reviewed preview"):
            swap_lookups(conn, "all", apply_plan=plan)
        current = swap_lookups(conn, "all")
        assert set(current["lookups"]) == set(LOOKUP_PAIRS)
        assert "New model" in current["lookups"]["contact-lenses"]["supplier"]["after"]
        swap_lookups(conn, "all", apply_plan=current["plan"])
        result = swap_lookups(conn, "all")
        for category, pair in current["lookups"].items():
            for label, names in pair.items():
                assert result["lookups"][category][label]["before"] == names["after"]


def test_only_accepts_expected_production_database():
    production = f"postgresql://postgres.{PROJECT}:fixture@aws-0-eu-central-1.pooler.supabase.com:5432/postgres"
    assert production_url(f"{production}?sslmode=require").username == f"postgres.{PROJECT}"
    for unverified in (production.replace(PROJECT, "staging-project"), f"{production}?host=localhost"):
        with pytest.raises(SystemExit, match="verified Optica Harel production database"):
            production_url(unverified)
