"""Let a branch choose the wheel and the searchable lists; ordinary lists stay the default."""
from alembic import op
import sqlalchemy as sa

revision = "0086_settings_quick_pick"
down_revision = "0085_request_keys"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("settings", sa.Column("quick_pick_enabled", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade():
    op.drop_column("settings", "quick_pick_enabled")
