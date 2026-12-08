"""Reconcile Harel's product lookup lists with its original OpticSoft export.

Pass the lookup CSVs from the completed Harel job and the earlier swap preview.
Save the JSON preview before using its token to apply the repair.
"""

import argparse
import hashlib
import json
import os
from pathlib import Path

from dotenv import dotenv_values
from sqlalchemy import create_engine, delete, insert, select, text

from migration.pipeline.common import read_csv
from migration.pipeline.steps import PRODUCT_LOOKUP_FILES, lookup_names_from_rows
from models import (
    Clinic,
    LookupColor,
    LookupContactLensColor,
    LookupContactLensSupplier,
    LookupFrameColor,
    LookupFrameSupplier,
    LookupManufacturer,
    MigrationSourceLink,
    SoftOpticMigrationJob,
)
from scripts.swap_harel_supplier_model_lookups import CLINIC_ID, COMPANY_ID, LOOKUP_PAIRS, PROJECT, production_url

JOB_ID = "8c12c88fc2314cec848303fa9d31d7ec"
SWAP_PLAN = "1ff6288e3c94bf04dec9b9e7bb41a08dab7d1e3e7d310380b4cc0a5a039aee34"


def load_source(csv_dir, manifest):
    row_counts = {f"{table['table']}.csv": table["data_lines"] for table in manifest["tables"]}
    desired = {}
    for model, filename in PRODUCT_LOOKUP_FILES.items():
        rows = read_csv(csv_dir, filename)
        names = lookup_names_from_rows(rows)
        if not names or len(rows) != row_counts.get(filename):
            raise SystemExit(f"{filename} does not match the completed Harel export manifest.")
        desired[model.__table__.name] = set(names)
    return desired


def swap_additions(path):
    preview = json.loads(path.read_text(encoding="utf-8"))
    if (preview["clinic_id"], preview["company_id"], preview["category"], preview["plan"]) != (
        CLINIC_ID, COMPANY_ID, "all", SWAP_PLAN,
    ):
        raise SystemExit("The supplied preview is not the reviewed Harel lookup swap.")
    additions = {}
    for category, tables in LOOKUP_PAIRS.items():
        for field, table in zip(("supplier", "model"), tables, strict=True):
            names = preview["lookups"][category][field]
            additions[table.name] = set(names["after"]) - set(names["before"])
    return additions


def reconcile(conn, csv_dir, old_swap_additions, *, apply_plan=None):
    applying = apply_plan is not None
    clinic_query = select(Clinic.name).where(Clinic.id == CLINIC_ID, Clinic.company_id == COMPANY_ID)
    # A clinic row lock blocks concurrent lookup inserts through their clinic foreign key.
    clinic_name = conn.scalar(clinic_query.with_for_update() if applying else clinic_query)
    if clinic_name is None:
        raise SystemExit("The verified Harel clinic was not found.")
    manifest = conn.scalar(select(SoftOpticMigrationJob.export_summary["manifest"]).where(
        SoftOpticMigrationJob.id == JOB_ID,
        SoftOpticMigrationJob.clinic_id == CLINIC_ID,
        SoftOpticMigrationJob.company_id == COMPANY_ID,
        SoftOpticMigrationJob.source_system == "softoptic",
        SoftOpticMigrationJob.status == "completed",
    ))
    if not manifest:
        raise SystemExit("The completed Harel import and export manifest were not found.")
    desired = load_source(csv_dir, manifest)

    source_links = MigrationSourceLink.__table__
    job_scope = (
        source_links.c.clinic_id == CLINIC_ID,
        source_links.c.company_id == COMPANY_ID,
        source_links.c.source_system == "softoptic",
        source_links.c.migration_job_id == JOB_ID,
    )
    tracked = set(conn.execute(select(source_links.c.target_model, source_links.c.target_id).where(
        *job_scope, source_links.c.target_model.in_(model.__name__ for model in PRODUCT_LOOKUP_FILES),
    )).tuples().all())
    snapshot = {}
    for model in PRODUCT_LOOKUP_FILES:
        table = model.__table__
        query = select(table.c.id, table.c.name, table.c.created_at).where(
            table.c.clinic_id == CLINIC_ID,
        ).order_by(table.c.id)
        rows = conn.execute(query.with_for_update() if applying else query)
        snapshot[table.name] = {row.name: (row.id, row.created_at) for row in rows}

    lens_colors = snapshot[LookupColor.__tablename__]
    confirmed_wrong = dict(old_swap_additions)
    # Revision 0069 copied the original shared colors with their creation timestamps.
    for model in (LookupFrameColor, LookupContactLensColor):
        confirmed_wrong[model.__tablename__] = {
            name for name, (_, created_at) in snapshot[model.__tablename__].items()
            if name in lens_colors and lens_colors[name][1] == created_at
        }
    for model, other_lists in (
        (LookupColor, (LookupContactLensColor,)),
        (LookupManufacturer, (LookupFrameSupplier, LookupContactLensSupplier)),
    ):
        legacy_names = set().union(*(desired[other.__tablename__] for other in other_lists))
        confirmed_wrong[model.__tablename__] = {
            name for name, (row_id, _) in snapshot[model.__tablename__].items()
            if (model.__name__, row_id) in tracked and name in legacy_names
        }

    changes = {}
    for table, expected in desired.items():
        before = snapshot[table].keys()
        remove = (before - expected) & confirmed_wrong[table]
        changes[table] = {
            "before": sorted(before),
            "after": sorted((before - remove) | expected),
            "remove": sorted(remove),
            "add": sorted(expected - before),
            "retained_extra": sorted(before - remove - expected),
        }

    plan = [PROJECT, COMPANY_ID, CLINIC_ID, JOB_ID, snapshot, changes]
    token = hashlib.sha256(json.dumps(plan, sort_keys=True, default=str).encode()).hexdigest()
    if applying:
        if token != apply_plan:
            raise SystemExit("The repair differs from the reviewed preview. Run a fresh preview.")
        for model, filename in PRODUCT_LOOKUP_FILES.items():
            table = model.__table__
            change = changes[table.name]
            removed = [snapshot[table.name][name][0] for name in change["remove"]]
            if removed:
                conn.execute(delete(table).where(table.c.clinic_id == CLINIC_ID, table.c.id.in_(removed)))
                conn.execute(delete(source_links).where(
                    *job_scope, source_links.c.target_model == model.__name__, source_links.c.target_id.in_(removed),
                ))
            if change["add"]:
                inserted = conn.execute(
                    insert(table).returning(table.c.id),
                    [{"clinic_id": CLINIC_ID, "name": name} for name in change["add"]],
                ).scalars().all()
                conn.execute(insert(source_links), [{
                    "source_system": "softoptic",
                    "source_table": model.__name__,
                    "raw_row_ref": f"{JOB_ID}:{model.__name__}:{row_id}",
                    "source_primary_key_parts": [["id", str(row_id)]],
                    "target_model": model.__name__,
                    "target_id": row_id,
                    "clinic_id": CLINIC_ID,
                    "company_id": COMPANY_ID,
                    "migration_job_id": JOB_ID,
                    "payload": {"job_id": JOB_ID, "lookup_csv": filename},
                } for row_id in inserted])
    return {
        "clinic_id": CLINIC_ID,
        "clinic_name": clinic_name,
        "company_id": COMPANY_ID,
        "migration_job_id": JOB_ID,
        "applied": applying,
        "plan": token,
        "lookups": changes,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv-dir", type=Path, required=True)
    parser.add_argument("--swap-preview", type=Path, required=True)
    parser.add_argument("--apply", metavar="PREVIEW_PLAN")
    args = parser.parse_args()
    prior_swap = swap_additions(args.swap_preview)
    env = dotenv_values(Path(__file__).resolve().parents[1] / ".env")
    url = production_url(os.environ.get("PRODUCTION_DATABASE_URL") or env.get("PRODUCTION_DATABASE_URL"))
    isolation = "READ COMMITTED" if args.apply is not None else "REPEATABLE READ"
    engine = create_engine(url, isolation_level=isolation, hide_parameters=True, connect_args={"connect_timeout": 10})
    with engine.begin() as conn:
        if args.apply is None:
            conn.execute(text("SET TRANSACTION READ ONLY"))
        conn.execute(text("SET LOCAL lock_timeout = '3s'"))
        conn.execute(text("SET LOCAL statement_timeout = '60s'"))
        report = reconcile(conn, args.csv_dir, prior_swap, apply_plan=args.apply)
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
