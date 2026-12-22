"""A clinic's own appointment types, next to the ones its exam layouts already give.

Adds an empty lookup_appointment_exam_type (the same shape as the other clinic lookups). Types that
come from exam layouts are read from the layouts and never copied here. Appointments keep their type's
name themselves, so no appointment is read or written.

Revision ID: 0087_appointment_exam_types
Revises: 0086_settings_quick_pick
"""
from alembic import op
import sqlalchemy as sa

revision = "0087_appointment_exam_types"
down_revision = "0086_settings_quick_pick"
branch_labels = None
depends_on = None

TABLE = "lookup_appointment_exam_type"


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
