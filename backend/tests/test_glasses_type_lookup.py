import importlib.util
import json
import os
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ.setdefault("DATABASE_URL", "sqlite:///:memory:")
os.environ.setdefault("SECRET_KEY", "development-secret-for-tests-only")
os.environ.setdefault("TOKEN_ENCRYPTION_KEY", "development-encryption-key-for-tests")

from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import sessionmaker

BUILT_IN = ["רחוק", "קרוב", "ביניים", "מולטיפוקל", "ביפוקל", "משרדיות", "My Slow"]


def _migration():
    path = BACKEND_DIR / "alembic/versions/0081_glasses_type_lookup.py"
    spec = importlib.util.spec_from_file_location("glasses_type_lookup_migration", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _optitech(role, add_type=None):
    prescription = {"r_sph": -1}
    if add_type is not None:
        prescription["add_type"] = add_type
    return {
        "final-prescription": prescription,
        "legacy_source": {"source_system": "optitech", "resolved_lookups": {"glass_role": role}},
    }


def _database(tmp_path):
    engine = create_engine("sqlite:///" + str(tmp_path / "migration.sqlite"))
    with engine.begin() as connection:
        connection.execute(text("CREATE TABLE clinics (id INTEGER PRIMARY KEY, name VARCHAR)"))
        connection.execute(text("CREATE TABLE orders (id INTEGER PRIMARY KEY, clinic_id INTEGER, order_data JSON)"))
        connection.execute(text("INSERT INTO clinics VALUES (1, 'Native'), (2, 'OptiTech'), (3, 'Empty')"))
        orders = [
            (1, {"final-prescription": {"add_type": "far"}}),
            (1, {"final-prescription": {"add_type": "MUL"}}),
            (1, {"final-prescription": {"add_type": " ראיה "}}),  # A typed value outside the built-in list.
            (1, {"final-prescription": {}}),
            (2, _optitech("מרחק", "far")),
            (2, _optitech("מרחק")),  # Mapped at read time: no extra entry.
            (2, _optitech("מייסייט")),
            (2, _optitech("מייסייט")),
            (2, _optitech("אופטימי")),
            (2, _optitech("[ללא]")),
            (2, _optitech(None)),
            (2, _optitech("קריאה+מחשב", "office")),  # The chosen type wins over the role.
            (2, {"final-prescription": {"add_type": "far"}, "legacy_source": {"source_system": "softoptic", "resolved_lookups": {"glass_role": "זר"}}}),
        ]
        for clinic_id, data in orders:
            connection.execute(text("INSERT INTO orders (clinic_id, order_data) VALUES (:c, :d)"), {"c": clinic_id, "d": json.dumps(data, ensure_ascii=False)})
    return engine


def test_seed_plan_starts_every_clinic_with_the_built_in_types_and_the_values_its_orders_use(tmp_path):
    engine = _database(tmp_path)
    with engine.connect() as connection:
        plan = _migration().seed_plan(connection)
    assert plan == {
        1: BUILT_IN + ["ראיה"],
        2: BUILT_IN + ["אופטימי", "מייסייט"],
        3: BUILT_IN,
    }


def test_migration_adds_the_list_without_touching_orders_and_downgrades_cleanly(tmp_path):
    engine = _database(tmp_path)
    with engine.begin() as connection:
        orders_before = connection.execute(text("SELECT id, clinic_id, order_data FROM orders ORDER BY id")).all()
        with Operations.context(MigrationContext.configure(connection)):
            _migration().upgrade()
            rows = connection.execute(text("SELECT clinic_id, name FROM lookup_glasses_type ORDER BY id")).all()
            assert [name for clinic, name in rows if clinic == 2] == BUILT_IN + ["אופטימי", "מייסייט"]
            assert len(rows) == 3 * len(BUILT_IN) + 3
            assert connection.execute(text("SELECT id, clinic_id, order_data FROM orders ORDER BY id")).all() == orders_before

            _migration().downgrade()
            assert "lookup_glasses_type" not in inspect(connection).get_table_names()
            assert connection.execute(text("SELECT id, clinic_id, order_data FROM orders ORDER BY id")).all() == orders_before


def test_dry_run_report_lists_the_extra_values_and_writes_nothing(tmp_path):
    engine = _database(tmp_path)
    spec = importlib.util.spec_from_file_location("report_glasses_type_seed", BACKEND_DIR / "scripts/report_glasses_type_seed.py")
    script = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(script)
    with engine.connect() as connection:
        output = script.report(connection)
    assert "+ מייסייט (2 orders)" in output
    assert "+ אופטימי (1 orders)" in output
    assert "+ ראיה (1 orders)" in output
    assert "Orders changed: 0." in output
    with engine.connect() as connection:
        assert "lookup_glasses_type" not in inspect(connection).get_table_names()


def test_the_table_matches_the_model():
    from database import Base
    import models  # noqa: F401

    table = Base.metadata.tables["lookup_glasses_type"]
    assert [column.name for column in table.columns] == ["id", "name", "created_at", "clinic_id"]
    assert {index.name for index in table.indexes} == {
        "ix_lookup_glasses_type_id",
        "ix_lookup_glasses_type_clinic_id",
        "ix_lookup_glasses_type_clinic_name",
        "ix_lookup_glasses_type_clinic_id_id",
    }


def test_new_clinics_get_the_built_in_types_but_startup_never_brings_back_a_deleted_one():
    from database import Base
    from models import Clinic, Company, LookupGlassesType
    from services.lookup_defaults import seed_default_lookup_values_for_all_clinics, seed_default_lookup_values_for_clinic

    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    db = sessionmaker(bind=engine)()
    company = Company(name="Co", owner_full_name="Owner")
    db.add(company)
    db.flush()
    clinic = Clinic(company_id=company.id, name="New", unique_id="new-clinic")
    db.add(clinic)
    db.flush()

    seed_default_lookup_values_for_clinic(db, clinic.id)
    db.commit()
    names = lambda: sorted(row.name for row in db.query(LookupGlassesType).filter_by(clinic_id=clinic.id))
    assert names() == sorted(BUILT_IN)

    db.query(LookupGlassesType).filter_by(clinic_id=clinic.id, name="My Slow").delete()
    db.commit()
    seed_default_lookup_values_for_all_clinics(db)
    db.commit()
    assert "My Slow" not in names()


def test_addition_glasses_types_cannot_be_deleted_or_renamed_but_others_can():
    from tests.test_scope_hardening import _client, _seed, _session_factory

    SessionLocal = _session_factory()
    ids = _seed(SessionLocal)
    clinic = ids["clinic_a"]
    with _client(SessionLocal, ids["clinic_user"]) as client:
        made = {name: client.post("/api/v1/lookups/glasses-types", json={"clinic_id": clinic, "name": name}).json()["id"] for name in ("קרוב", "מולטיפוקל", "רחוק", "מייסייט")}
        url = lambda name: f"/api/v1/lookups/glasses-types/{made[name]}?clinic_id={clinic}"

        assert client.delete(url("קרוב")).status_code == 400
        assert client.put(url("מולטיפוקל"), json={"name": "פרוגרסיב"}).status_code == 400
        assert client.put(url("מולטיפוקל"), json={"name": " מולטיפוקל "}).status_code == 200  # Saving it unchanged is fine.
        assert client.put(url("רחוק"), json={"name": "מרחק"}).status_code == 200
        assert client.delete(url("מייסייט")).status_code == 200
        # The same names in another list are not protected.
        color = client.post("/api/v1/lookups/colors", json={"clinic_id": clinic, "name": "קרוב"}).json()["id"]
        assert client.delete(f"/api/v1/lookups/colors/{color}?clinic_id={clinic}").status_code == 200

        names = sorted(item["name"] for item in client.get(f"/api/v1/lookups/glasses-types?clinic_id={clinic}").json())
    assert names == sorted(["קרוב", "מולטיפוקל", "מרחק"])
