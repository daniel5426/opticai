"""Remember create requests by key, so a retry returns the first record instead of a duplicate."""
from alembic import op
import sqlalchemy as sa

revision = "0085_request_keys"
down_revision = "0084_starting_message_credit"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "request_keys",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("company_id", sa.Integer(), sa.ForeignKey("companies.id", ondelete="CASCADE"), nullable=False),
        sa.Column("scope", sa.String(40), nullable=False),
        sa.Column("key", sa.String(64), nullable=False),
        sa.Column("fingerprint", sa.String(64), nullable=False),
        sa.Column("record_id", sa.Integer()),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("company_id", "scope", "key", name="uq_request_keys_company_scope_key"),
    )
    if op.get_bind().dialect.name == "postgresql":
        op.execute("ALTER TABLE request_keys ENABLE ROW LEVEL SECURITY")


def downgrade():
    op.drop_table("request_keys")
