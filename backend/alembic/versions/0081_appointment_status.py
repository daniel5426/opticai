"""Appointment status: whether the client confirmed and whether they arrived.

Both columns are nullable and have no default: null means not recorded yet, so every
existing appointment starts as unknown. Additive only.

Revision ID: 0081_appointment_status
Revises: 0080_google_calendar_per_branch
"""
from alembic import op
import sqlalchemy as sa

revision = "0081_appointment_status"
down_revision = "0080_google_calendar_per_branch"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("appointments", sa.Column("confirmed", sa.Boolean(), nullable=True))
    op.add_column("appointments", sa.Column("arrived", sa.Boolean(), nullable=True))


def downgrade():
    op.drop_column("appointments", "arrived")
    op.drop_column("appointments", "confirmed")
