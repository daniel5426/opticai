"""Per-branch Google calendars and entries added in Google.

New Google connections sync only the branches the user assigned a calendar to. Existing
connections keep their behaviour: the new flag defaults to false for every existing user.
Calendar entries gain an optional link to the Google event they were created from, so an
entry added on a phone is imported once and follows later edits. All changes are additive.

Revision ID: 0080_google_calendar_per_branch
Revises: 0079_order_number_indexes
"""
from alembic import op
import sqlalchemy as sa

revision = "0080_google_calendar_per_branch"
down_revision = "0079_order_number_indexes"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("users", sa.Column("google_calendar_per_branch", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("calendar_events", sa.Column("google_user_id", sa.Integer(), nullable=True))
    op.add_column("calendar_events", sa.Column("google_calendar_id", sa.Text(), nullable=True))
    op.add_column("calendar_events", sa.Column("google_event_id", sa.Text(), nullable=True))
    op.create_foreign_key("fk_calendar_events_google_user", "calendar_events", "users", ["google_user_id"], ["id"], ondelete="SET NULL")
    op.create_unique_constraint("uq_calendar_events_google", "calendar_events", ["google_user_id", "google_calendar_id", "google_event_id"])


def downgrade():
    op.drop_constraint("uq_calendar_events_google", "calendar_events", type_="unique")
    op.drop_constraint("fk_calendar_events_google_user", "calendar_events", type_="foreignkey")
    op.drop_column("calendar_events", "google_event_id")
    op.drop_column("calendar_events", "google_calendar_id")
    op.drop_column("calendar_events", "google_user_id")
    op.drop_column("users", "google_calendar_per_branch")
