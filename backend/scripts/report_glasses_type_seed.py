"""Dry run of migration 0081: print the glasses types each clinic's list would start with.

Read-only: it runs the migration's own `seed_plan` in a transaction that is rolled back, and
writes nothing. Built-in types are summarised; the extra values found in the clinic's orders
are listed with how many orders use each, so they can be reviewed before the migration runs.

    cd backend && python scripts/report_glasses_type_seed.py            # DATABASE_URL
    cd backend && python scripts/report_glasses_type_seed.py --url "$URL"
"""
from __future__ import annotations

import argparse
import importlib.util
import sys
from pathlib import Path

from sqlalchemy import create_engine, text

BACKEND_DIR = Path(__file__).resolve().parents[1]
MIGRATION = BACKEND_DIR / "alembic/versions/0081_glasses_type_lookup.py"


def load_migration():
    spec = importlib.util.spec_from_file_location("glasses_type_lookup_migration", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def report(connection) -> str:
    migration = load_migration()
    plan = migration.seed_plan(connection)
    built_in = list(migration.BUILT_IN_TYPES.values())
    clinic_names = dict(connection.execute(text("SELECT id, name FROM clinics")).all())
    lines = [f"Built-in types for every clinic ({len(plan)} clinics): {', '.join(built_in)}"]
    total_extra = 0
    for clinic_id, names in plan.items():
        extra = names[len(built_in):]
        if not extra:
            continue
        total_extra += len(extra)
        lines.append(f"\nClinic {clinic_id} {clinic_names.get(clinic_id) or ''}: {len(extra)} more from its orders")
        for name in extra:
            lines.append(f"  + {name} ({_order_count(connection, clinic_id, name)} orders)")
    lines.append(f"\nRows to add: {sum(len(names) for names in plan.values())} ({total_extra} from existing orders). Orders changed: 0.")
    return "\n".join(lines)


def _order_count(connection, clinic_id: int, name: str) -> int:
    if connection.dialect.name == "postgresql":
        query = text(
            "SELECT count(*) FROM orders WHERE clinic_id = :clinic AND ("
            "trim(order_data::jsonb -> 'final-prescription' ->> 'add_type') = :name OR ("
            "coalesce(order_data::jsonb -> 'final-prescription' ->> 'add_type', '') = '' AND "
            "order_data::jsonb -> 'legacy_source' ->> 'source_system' = 'optitech' AND "
            "trim(order_data::jsonb -> 'legacy_source' -> 'resolved_lookups' ->> 'glass_role') = :name))"
        )
    else:
        query = text(
            "SELECT count(*) FROM orders WHERE clinic_id = :clinic AND ("
            "trim(json_extract(order_data, '$.\"final-prescription\".add_type')) = :name OR ("
            "coalesce(json_extract(order_data, '$.\"final-prescription\".add_type'), '') = '' AND "
            "json_extract(order_data, '$.legacy_source.source_system') = 'optitech' AND "
            "trim(json_extract(order_data, '$.legacy_source.resolved_lookups.glass_role')) = :name))"
        )
    count = connection.execute(query, {"clinic": clinic_id, "name": name}).scalar()
    return int(count or 0)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", help="Database URL (default: DATABASE_URL from backend config)")
    args = parser.parse_args(argv)
    url = args.url
    if not url:
        sys.path.insert(0, str(BACKEND_DIR))
        from config import settings

        url = settings.DATABASE_URL
    engine = create_engine(url)
    with engine.connect() as connection:
        transaction = connection.begin()
        try:
            if connection.dialect.name == "postgresql":
                connection.execute(text("SET TRANSACTION READ ONLY"))
            print(report(connection))
        finally:
            transaction.rollback()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
