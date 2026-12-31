"""index the records that point at an exam layout, so deleting a layout does not read them all

Deleting a layout clears it from the exams and appointments that used it. Neither column was indexed,
so Postgres read both tables from end to end for every deleted layout: about 3.7 seconds each on
production (exam_layout_instances holds 485 MB), one after another in a bulk delete. Only a few hundred
of the 246k instances name a layout, so partial indexes stay tiny.

Revision ID: 0089_exam_layout_usage_indexes
Revises: 0088_exam_names
"""
from alembic import op

revision = "0089_exam_layout_usage_indexes"
down_revision = "0088_exam_names"
branch_labels = None
depends_on = None

INDEXES = {
    "ix_exam_layout_instances_layout_id": ("exam_layout_instances", "layout_id"),
    "ix_appointments_exam_layout_id": ("appointments", "exam_layout_id"),
}


def upgrade():
    with op.get_context().autocommit_block():
        op.execute("SET statement_timeout TO 0")
        for name, (table, column) in INDEXES.items():
            op.execute(
                f"CREATE INDEX CONCURRENTLY IF NOT EXISTS {name} ON {table} ({column}) WHERE {column} IS NOT NULL"
            )


def downgrade():
    with op.get_context().autocommit_block():
        for name in INDEXES:
            op.execute(f"DROP INDEX CONCURRENTLY IF EXISTS {name}")
