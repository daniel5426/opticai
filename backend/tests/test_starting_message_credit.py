"""The one-time credit: every current company gets it once, whatever its wallet looks like."""
import importlib.util
import os
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))
os.environ.setdefault("DATABASE_URL", "sqlite:///:memory:")
os.environ.setdefault("SECRET_KEY", "development-secret-for-tests-only")
os.environ.setdefault("TOKEN_ENCRYPTION_KEY", "development-encryption-key-for-tests")

from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, text

import models  # noqa: F401  Registers every table the fixtures reference.
import campaign_models  # noqa: F401
from database import Base

TABLES = ("companies", "subscriptions", "clinics", "messaging_accounts", "messaging_ledger")
DATABASES = ["sqlite:///:memory:"] + [url for url in [os.getenv("TEST_CAMPAIGN_DATABASE_URL")] if url]


def _migration():
    path = BACKEND_DIR / "alembic/versions/0084_starting_message_credit.py"
    spec = importlib.util.spec_from_file_location("starting_credit_migration", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.parametrize("url", DATABASES, ids=lambda url: url.split(":")[0])
def test_every_current_company_gets_the_credit_once(url):
    engine = create_engine(url)
    connection = engine.connect()
    transaction = connection.begin()
    try:
        if connection.dialect.name == "postgresql":
            connection.execute(text("CREATE SCHEMA credit_test"))
            connection.execute(text("SET LOCAL search_path TO credit_test"))
        tables = [Base.metadata.tables[name] for name in TABLES]
        if connection.dialect.name == "postgresql":
            for name in TABLES:
                connection.execute(text(f"CREATE TABLE {name} (LIKE public.{name} INCLUDING DEFAULTS INCLUDING INDEXES)"))
        else:
            Base.metadata.create_all(connection, tables=tables)
        company = Base.metadata.tables["companies"]
        add = lambda id_: connection.execute(company.insert().values(id=id_, name=f"C{id_}", owner_full_name="Owner"))
        for id_ in range(1, 7):
            add(id_)
        subscription = Base.metadata.tables["subscriptions"]
        for id_, status in ((1, "active"), (2, "legacy_active"), (3, "trialing"), (4, "cancelled"), (5, "pending_checkout")):
            connection.execute(subscription.insert().values(id=f"s{id_}", company_id=id_, plan_code="managed", status=status))
        account = Base.metadata.tables["messaging_accounts"]
        connection.execute(account.insert().values(company_id=1, balance=2_500_000, reserved=500_000))

        with Operations.context(MigrationContext.configure(connection)):
            _migration().upgrade()
            connection.execute(text("UPDATE messaging_accounts SET balance = 0 WHERE company_id = 2"))  # Already spent.
            _migration().upgrade()

        balances = dict(connection.execute(text("SELECT company_id, balance FROM messaging_accounts")).all())
        assert balances == {1: 12_500_000, 2: 0, 3: 10_000_000, 6: 10_000_000}
        assert connection.execute(text("SELECT reserved FROM messaging_accounts WHERE company_id = 1")).scalar_one() == 500_000
        rows = connection.execute(text("SELECT company_id, key, kind, amount FROM messaging_ledger ORDER BY company_id")).all()
        assert rows == [(id_, f"starting-credit:{id_}", "adjustment", 10_000_000) for id_ in (1, 2, 3, 6)]
    finally:
        transaction.rollback()
        connection.close()
        engine.dispose()
