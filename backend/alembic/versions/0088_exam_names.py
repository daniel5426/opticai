"""The names a clinic offers for its exams, next to the ones its exam layouts already give.

Adds an empty lookup_exam_name (the same shape as the other clinic lookups). Names that come from
exam layouts are read from the layouts and never copied here. Exams keep their name themselves, so no
exam is read or written.

Revision ID: 0088_exam_names
Revises: 0087_appointment_exam_types
"""
from alembic import op
import sqlalchemy as sa

revision = "0088_exam_names"
down_revision = "0087_appointment_exam_types"
branch_labels = None
depends_on = None

TABLE = "lookup_exam_name"


def upgrade():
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
    if op.get_bind().dialect.name == "postgresql":
        op.execute(f"ALTER TABLE public.{TABLE} ENABLE ROW LEVEL SECURITY")


def downgrade():
    op.drop_table(TABLE)
