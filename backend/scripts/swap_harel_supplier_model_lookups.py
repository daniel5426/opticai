"""Swap Optica Harel's supplier and model lookup lists for a selected product category.

From backend/: .venv/bin/python -m scripts.swap_harel_supplier_model_lookups --category frames
Keep the JSON preview as a record of the original lists. Repeat the same command
with --apply PREVIEW_PLAN to write the reviewed change in one transaction.
"""

import argparse
import hashlib
import json
import os
from pathlib import Path

from dotenv import dotenv_values
from sqlalchemy import create_engine, delete, insert, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import ArgumentError

from models import (
    Clinic,
    LookupContactLensModel,
    LookupContactLensSupplier,
    LookupFrameModel,
    LookupFrameSupplier,
    LookupLensModel,
    LookupSupplier,
)

CLINIC_ID = 11
COMPANY_ID = 6
PROJECT = "ncmcwspdjtyetwfijahj"
LOOKUP_PAIRS = {
    "contact-lenses": (LookupContactLensSupplier.__table__, LookupContactLensModel.__table__),
    "glasses-lenses": (LookupSupplier.__table__, LookupLensModel.__table__),
    "frames": (LookupFrameSupplier.__table__, LookupFrameModel.__table__),
}


def production_url(value):
    if not value:
        raise SystemExit("Set PRODUCTION_DATABASE_URL in the environment or backend/.env.")
    try:
        url = make_url(value)
    except (ArgumentError, ValueError):
        raise SystemExit("Invalid PRODUCTION_DATABASE_URL.") from None
    expected_users = {
        f"db.{PROJECT}.supabase.co": "postgres",
        "aws-0-eu-central-1.pooler.supabase.com": f"postgres.{PROJECT}",
    }
    if (
        url.drivername not in {"postgresql", "postgresql+psycopg2"}
        or url.database != "postgres"
        or url.host not in expected_users
        or url.username != expected_users[url.host]
        or url.query.keys() - {"sslmode", "sslrootcert"}
    ):
        raise SystemExit("PRODUCTION_DATABASE_URL must point to the verified Optica Harel production database.")
    return url


def swap_lookups(conn, category, *, apply_plan=None):
    applying = apply_plan is not None
    clinic = select(Clinic.name).where(Clinic.id == CLINIC_ID, Clinic.company_id == COMPANY_ID)
    # The clinic row lock blocks new lookup inserts through their clinic foreign key.
    clinic_name = conn.scalar(clinic.with_for_update() if applying else clinic)
    if clinic_name is None:
        raise SystemExit("Optica Harel's production clinic was not found.")

    categories = LOOKUP_PAIRS if category == "all" else (category,)
    changes = {}
    writes = []
    snapshot = {}
    for key in categories:
        tables = LOOKUP_PAIRS[key]
        rows = []
        for table in tables:
            query = select(table.c.id, table.c.name).where(table.c.clinic_id == CLINIC_ID).order_by(table.c.id)
            current = dict(conn.execute(query.with_for_update() if applying else query).tuples().all())
            snapshot[table.name] = current
            rows.append(set(current.values()))

        changes[key] = {}
        for label, table, before, after in zip(("supplier", "model"), tables, rows, reversed(rows), strict=True):
            changes[key][label] = {"before": sorted(before), "after": sorted(after)}
            writes.append((table, sorted(before - after), sorted(after - before)))

    plan = [PROJECT, COMPANY_ID, CLINIC_ID, category, snapshot]
    token = hashlib.sha256(json.dumps(plan, sort_keys=True).encode()).hexdigest()
    if applying:
        if apply_plan != token:
            raise SystemExit("The lookup lists differ from the reviewed preview. Run a fresh preview.")
        for table, removed, added in writes:
            if removed:
                conn.execute(delete(table).where(table.c.clinic_id == CLINIC_ID, table.c.name.in_(removed)))
            if added:
                conn.execute(insert(table), [{"clinic_id": CLINIC_ID, "name": name} for name in added])

    return {
        "company_id": COMPANY_ID,
        "clinic_id": CLINIC_ID,
        "clinic_name": clinic_name,
        "category": category,
        "lookups": changes,
        "plan": token,
        "applied": applying,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--category", choices=[*LOOKUP_PAIRS, "all"], required=True)
    parser.add_argument("--apply", metavar="PREVIEW_PLAN", help="Apply the exact plan from a read-only preview.")
    args = parser.parse_args()

    env = dotenv_values(Path(__file__).resolve().parents[1] / ".env")
    url = production_url(os.environ.get("PRODUCTION_DATABASE_URL") or env.get("PRODUCTION_DATABASE_URL"))
    isolation = "REPEATABLE READ" if args.apply is None else "READ COMMITTED"
    engine = create_engine(url, isolation_level=isolation, hide_parameters=True, connect_args={"connect_timeout": 10})
    with engine.begin() as conn:
        if args.apply is None:
            conn.execute(text("SET TRANSACTION READ ONLY"))
        conn.execute(text("SET LOCAL lock_timeout = '3s'"))
        conn.execute(text("SET LOCAL statement_timeout = '30s'"))
        report = swap_lookups(conn, args.category, apply_plan=args.apply)
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
