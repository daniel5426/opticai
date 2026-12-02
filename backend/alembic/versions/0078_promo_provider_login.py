"""Keep each promo link tied to its original Allpay integration."""

import sqlalchemy as sa
from alembic import op

revision = "0078_promo_provider_login"
down_revision = "0077_sumit_payment_details"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("billing_promos", sa.Column("provider_login", sa.String(100)))


def downgrade():
    op.drop_column("billing_promos", "provider_login")
