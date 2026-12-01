"""Add Prysm merchant receipt jobs and promotions, with no historical backfill."""
from alembic import op
import sqlalchemy as sa

revision = "0075_sumit_receipts"
down_revision = "0074_user_national_id"
branch_labels = None
depends_on = None


def upgrade():
    for table in ("subscription_payment_attempts", "messaging_topups"):
        op.add_column(table, sa.Column("receipt_payer", sa.JSON()))
    op.create_table(
        "billing_promos",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("company_id", sa.Integer(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column("request_key", sa.String(80), nullable=False),
        sa.Column("source", sa.String(16), nullable=False),
        sa.Column("description", sa.String(200), nullable=False),
        sa.Column("amount_minor", sa.Integer(), nullable=False),
        sa.Column("schedule", sa.String(16), nullable=False),
        sa.Column("charge_count", sa.Integer()),
        sa.Column("dashboard_ref", sa.String(100), unique=True),
        sa.Column("test_mode", sa.Boolean(), nullable=False),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("checkout_url", sa.Text()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("company_id", "request_key", name="uq_billing_promo_request"),
    )
    op.create_index("ix_billing_promos_company_id", "billing_promos", ["company_id"])
    op.create_table(
        "billing_receipts",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("company_id", sa.Integer(), sa.ForeignKey("companies.id"), nullable=False),
        sa.Column("source", sa.String(16), nullable=False),
        sa.Column("source_id", sa.String(64), nullable=False),
        sa.Column("order_id", sa.String(100), nullable=False),
        sa.Column("event_key", sa.String(160), nullable=False, unique=True),
        sa.Column("original_id", sa.String(32), sa.ForeignKey("billing_receipts.id")),
        sa.Column("amount_minor", sa.Integer(), nullable=False),
        sa.Column("payer_name", sa.String(320)),
        sa.Column("payer_email", sa.String(320)),
        sa.Column("description", sa.String(200), nullable=False),
        sa.Column("provider_login", sa.String(100)),
        sa.Column("test_mode", sa.Boolean(), nullable=False),
        sa.Column("paid_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("document_date", sa.String(10)),
        sa.Column("state", sa.String(24), nullable=False),
        sa.Column("work_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("document_id", sa.String(64)),
        sa.Column("document_url", sa.Text()),
        sa.Column("error_code", sa.String(64)),
        sa.Column("refund_check_at", sa.DateTime(timezone=True)),
    )
    op.create_index("ix_billing_receipts_company_id", "billing_receipts", ["company_id"])
    op.create_index("ix_billing_receipt_source", "billing_receipts", ["source", "source_id"])
    op.create_index("ix_billing_receipt_work", "billing_receipts", ["state", "work_at"])
    op.create_index("ix_billing_receipt_refund_check", "billing_receipts", ["refund_check_at"])
    if op.get_bind().dialect.name == "postgresql":
        for table in ("billing_promos", "billing_receipts"):
            op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")


def downgrade():
    op.drop_table("billing_receipts")
    op.drop_table("billing_promos")
    for table in ("subscription_payment_attempts", "messaging_topups"):
        op.drop_column(table, "receipt_payer")
