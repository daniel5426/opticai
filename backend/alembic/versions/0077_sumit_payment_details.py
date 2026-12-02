"""Keep verified payment details for SUMIT receipts."""

import sqlalchemy as sa
from alembic import op

revision = "0077_sumit_payment_details"
down_revision = "0076_trash_discount_rls"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("billing_receipts", sa.Column("payment_details", sa.JSON()))


def downgrade():
    op.drop_column("billing_receipts", "payment_details")
