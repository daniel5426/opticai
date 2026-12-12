"""An editable list for the order card's glasses type.

Adds lookup_glasses_type (the same shape as the other clinic lookups) and fills it for each
existing clinic with the built-in types plus every other value that clinic's orders already use:
a typed value in the final prescription's add_type, or an imported OptiTech lens role that has no
built-in type (e.g. מייסייט). Purely additive: orders are only read, never written.

Orders keep storing the chosen value itself (a built-in code such as "far", or the text), so
renaming or deleting a list entry never changes an existing order.

`seed_plan(connection)` is read-only and is what `scripts/report_glasses_type_seed.py` prints
as a dry run before the migration is applied.

Revision ID: 0081_glasses_type_lookup
Revises: 0080_google_calendar_per_branch
"""
from alembic import op
import sqlalchemy as sa

revision = "0081_glasses_type_lookup"
down_revision = "0080_google_calendar_per_branch"
branch_labels = None
depends_on = None

TABLE = "lookup_glasses_type"

# Frozen copies of src/lib/addition-add-sources.ts and src/lib/optitech-order-glasses-type.ts.
BUILT_IN_TYPES = {
    "far": "רחוק",
    "read": "קרוב",
    "int": "ביניים",
    "mul": "מולטיפוקל",
    "bif": "ביפוקל",
    "office": "משרדיות",
    "my_slow": "My Slow",
}
OPTITECH_ROLE_TYPES = {"מרחק", "קריאה", "מחשב", "מולטיפוקל", "ביפוקל", "משרדיות", "מיסלאו"}
EMPTY_OPTITECH_ROLES = {"", "[ללא]"}


def _order_values_query(dialect: str):
    if dialect == "postgresql":
        add_type = "o.order_data::jsonb -> 'final-prescription' ->> 'add_type'"
        source = "o.order_data::jsonb -> 'legacy_source' ->> 'source_system'"
        role = "o.order_data::jsonb -> 'legacy_source' -> 'resolved_lookups' ->> 'glass_role'"
    else:
        add_type = "json_extract(o.order_data, '$.\"final-prescription\".add_type')"
        source = "json_extract(o.order_data, '$.legacy_source.source_system')"
        role = "json_extract(o.order_data, '$.legacy_source.resolved_lookups.glass_role')"
    return sa.text(
        f"SELECT DISTINCT o.clinic_id, {add_type} AS add_type, {source} AS source, {role} AS role "
        "FROM orders o WHERE o.clinic_id IS NOT NULL AND o.order_data IS NOT NULL"
    )


def seed_plan(connection) -> dict[int, list[str]]:
    """Each clinic's starting glasses types, in order: built-in types, then values its orders use. Read-only."""
    clinic_ids = [row[0] for row in connection.execute(sa.text("SELECT id FROM clinics ORDER BY id"))]
    extras: dict[int, set[str]] = {clinic_id: set() for clinic_id in clinic_ids}
    for clinic_id, add_type, source, role in connection.execute(_order_values_query(connection.dialect.name)):
        if clinic_id not in extras:
            continue
        typed = str(add_type).strip() if add_type is not None else ""
        if typed and typed.lower() not in BUILT_IN_TYPES:
            extras[clinic_id].add(typed)
        # The order card shows an OptiTech lens role with no built-in type as written.
        role_name = str(role).strip() if role is not None else ""
        if source == "optitech" and not typed and role_name not in EMPTY_OPTITECH_ROLES and role_name not in OPTITECH_ROLE_TYPES:
            extras[clinic_id].add(role_name)
    built_in = list(BUILT_IN_TYPES.values())
    return {
        clinic_id: built_in + sorted(value for value in extras[clinic_id] if value not in built_in)
        for clinic_id in clinic_ids
    }


def upgrade():
    bind = op.get_bind()
    # The same shape, constraint and index names as models.ClinicScopedLookupMixin.
    op.create_table(
        TABLE,
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=True),
        sa.Column("clinic_id", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["clinic_id"], ["clinics.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("clinic_id", "name", name=f"uq_{TABLE}_clinic_name"),
    )
    op.create_index(f"ix_{TABLE}_id", TABLE, ["id"])
    op.create_index(f"ix_{TABLE}_clinic_id", TABLE, ["clinic_id"])
    op.create_index(f"ix_{TABLE}_clinic_name", TABLE, ["clinic_id", "name"])
    op.create_index(f"ix_{TABLE}_clinic_id_id", TABLE, ["clinic_id", "id"])
    if bind.dialect.name == "postgresql":
        op.execute(f"ALTER TABLE public.{TABLE} ENABLE ROW LEVEL SECURITY")

    rows = [{"clinic_id": clinic_id, "name": name} for clinic_id, names in seed_plan(bind).items() for name in names]
    if rows:
        bind.execute(sa.text(f"INSERT INTO {TABLE} (clinic_id, name) VALUES (:clinic_id, :name)"), rows)


def downgrade():
    op.drop_table(TABLE)
