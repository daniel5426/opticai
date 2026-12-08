"""index order numbers per clinic, for finding an order by its number and numbering new ones

An order goes by its clinic number (order_data.details.order_number) or, when imported, its
old system's number (order_data.legacy_source.legacy_order_id). Searching by number and
picking a new order's number both read that value from every order's JSON in the clinic
(about 2.7 s for a clinic of 45k imported orders). These partial expression indexes hold the
numeric numbers per clinic, so a lookup or a clinic's highest number is an index probe.

The expression must stay identical to services.order_numbers.number_value / is_number, or
Postgres will not use the index. Built CONCURRENTLY: no lock blocks reads or writes.

Revision ID: 0079_order_number_indexes
Revises: 0078_promo_provider_login
Create Date: 2026-12-08
"""

from typing import Sequence, Union

from alembic import op


revision: str = "0079_order_number_indexes"
down_revision: Union[str, None] = "0078_promo_provider_login"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


KEY = "COALESCE((order_data -> 'details') ->> 'order_number', (order_data -> 'legacy_source') ->> 'legacy_order_id')"
NUMERIC = f"({KEY} ~ '^[0-9]{{1,18}}$')"
INDEXES = (
    ("ix_orders_clinic_order_number", "orders"),
    ("ix_contact_lens_orders_clinic_order_number", "contact_lens_orders"),
)


def upgrade() -> None:
    with op.get_context().autocommit_block():
        op.execute("SET statement_timeout TO 0")
        for name, table in INDEXES:
            op.execute(
                f"CREATE INDEX CONCURRENTLY IF NOT EXISTS {name} ON {table} "
                f"(clinic_id, (CASE WHEN {NUMERIC} THEN CAST({KEY} AS BIGINT) END)) WHERE {NUMERIC}"
            )
        op.execute(f"ANALYZE {', '.join(table for _, table in INDEXES)}")


def downgrade() -> None:
    with op.get_context().autocommit_block():
        for name, _ in reversed(INDEXES):
            op.execute(f"DROP INDEX CONCURRENTLY IF EXISTS {name}")
