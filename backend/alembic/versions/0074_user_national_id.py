"""Add the employee ID number, printed on attendance reports.

A nullable column; existing users simply have none until it is filled in.

Revision ID: 0074_user_national_id
Revises: 0073_terminal_checkout
"""
from alembic import op
import sqlalchemy as sa

revision = "0074_user_national_id"
down_revision = "0073_terminal_checkout"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("users", sa.Column("national_id", sa.String(), nullable=True))


def downgrade():
    op.drop_column("users", "national_id")
