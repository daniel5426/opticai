"""One-time message credit of 10 ILS (about 3 USD) for the companies that exist today.

Each grant is recorded in messaging_ledger under its own key, so running this again adds nothing.
Companies that cancelled or never finished signing up, and companies created later, get none.
"""
from alembic import op

revision = "0084_starting_message_credit"
down_revision = "0083_service_messages"
branch_labels = None
depends_on = None

AMOUNT = 10_000_000  # Micro-ILS.
PENDING = """SELECT c.id FROM companies c
    WHERE NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.company_id = c.id
                      AND s.status IN ('cancelled', 'pending_checkout'))
      AND NOT EXISTS (SELECT 1 FROM messaging_ledger l WHERE l.key = 'starting-credit:' || c.id)"""


def upgrade():
    new_id = "lower(hex(randomblob(16)))"
    if op.get_bind().dialect.name == "postgresql":
        op.execute("SET LOCAL lock_timeout = '10s'")
        # The API locks the company before it creates or changes a wallet; take the same lock.
        op.execute(f"SELECT id FROM companies WHERE id IN ({PENDING}) ORDER BY id FOR UPDATE")
        new_id = "replace(gen_random_uuid()::text, '-', '')"
    op.execute(f"""INSERT INTO messaging_accounts (company_id, balance, reserved, allowance, used, held, low_balance,
            email_sending_enabled, sms_sending_enabled)
        SELECT p.id, 0, 0, 0, 0, 0, 20000000, true, true FROM ({PENDING}) p
        WHERE NOT EXISTS (SELECT 1 FROM messaging_accounts a WHERE a.company_id = p.id)""")
    op.execute(f"UPDATE messaging_accounts SET balance = balance + {AMOUNT} WHERE company_id IN ({PENDING})")
    # 'adjustment' is a kind that installed app versions already know how to name.
    op.execute(f"""INSERT INTO messaging_ledger (id, company_id, key, kind, amount, reference, created_at)
        SELECT {new_id}, p.id, 'starting-credit:' || p.id, 'adjustment', {AMOUNT}, 'starting_credit', CURRENT_TIMESTAMP
        FROM ({PENDING}) p""")


def downgrade():
    """Money already granted may be spent, and the ledger is an audit record; leave both."""
