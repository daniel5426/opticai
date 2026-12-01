"""Enable row-level security on the backend-owned trash and discount tables."""

from alembic import op


revision = "0076_trash_discount_rls"
down_revision = "0075_sumit_receipts"
branch_labels = None
depends_on = None

TABLES = (
    "trash_items",
    "trash_members",
    "trash_audit_events",
    "trash_jobs",
    "discount_definitions",
)


def upgrade():
    if op.get_bind().dialect.name != "postgresql":
        return

    # The API and workers use the database owner role and authorize access in the backend.
    for table in TABLES:
        op.execute(f"ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY")


def downgrade():
    # Keep the tables protected when rolling back the application.
    pass
