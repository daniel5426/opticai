"""Order updates, appointment reminders, ready-made campaigns and the offers question.

Additive, apart from relaxing campaign_id/run_id on campaign_deliveries. Deploy before the API
code: the previous API keeps writing campaign deliveries with the new column defaults. It cannot
process a delivery without a campaign, so keep SERVICE_MESSAGES_ENABLED off until every API
instance runs the new code.
"""
from alembic import op
import sqlalchemy as sa

revision = "0083_service_messages"
down_revision = "0082_merge_appointment_glasses"
branch_labels = None
depends_on = None


def _replace_foreign_key(table, column, target, ondelete):
    """Rebuild one foreign key under its existing name with a delete rule."""
    bind = op.get_bind()
    if bind.dialect.name == "sqlite":
        return
    for key in sa.inspect(bind).get_foreign_keys(table):
        if key["constrained_columns"] == [column]:
            op.drop_constraint(key["name"], table, type_="foreignkey")
            op.create_foreign_key(key["name"], table, target, [column], ["id"], ondelete=ondelete)


def upgrade():
    if op.get_bind().dialect.name == "postgresql":
        op.execute("SET LOCAL lock_timeout = '10s'")

    op.add_column("clients", sa.Column("marketing_asked_at", sa.DateTime(timezone=True)))
    op.add_column("clients", sa.Column("marketing_asked_by_user_id", sa.Integer(),
        sa.ForeignKey("users.id", ondelete="SET NULL", name="fk_clients_marketing_asked_by")))

    with op.batch_alter_table("campaign_details") as batch:
        batch.add_column(sa.Column("template_key", sa.String(40)))
        batch.add_column(sa.Column("repeat_days", sa.Integer()))

    with op.batch_alter_table("messaging_clinics") as batch:
        batch.add_column(sa.Column("language", sa.String(2), nullable=False, server_default="he"))
        batch.add_column(sa.Column("templates_version", sa.Integer(), nullable=False, server_default="0"))
        batch.add_column(sa.Column("reminder_enabled", sa.Boolean(), nullable=False, server_default=sa.false()))
        batch.add_column(sa.Column("reminder_channel", sa.String(12), nullable=False, server_default="sms_or_email"))
        batch.add_column(sa.Column("reminder_days", sa.Integer(), nullable=False, server_default="1"))
        batch.add_column(sa.Column("reminder_time", sa.String(5), nullable=False, server_default="10:00"))
        batch.add_column(sa.Column("reminder_text", sa.Text()))
        batch.add_column(sa.Column("reminder_actor_id", sa.Integer(),
            sa.ForeignKey("users.id", ondelete="SET NULL", name="fk_messaging_clinics_reminder_actor")))
        batch.add_column(sa.Column("reminder_error", sa.String(80)))
        batch.add_column(sa.Column("order_ready_text", sa.Text()))

    with op.batch_alter_table("campaign_deliveries") as batch:
        batch.alter_column("run_id", existing_type=sa.String(32), nullable=True)
        batch.alter_column("campaign_id", existing_type=sa.Integer(), nullable=True)
        batch.add_column(sa.Column("purpose", sa.String(16), nullable=False, server_default="campaign"))
        batch.add_column(sa.Column("service_key", sa.String(180)))
        batch.add_column(sa.Column("order_id", sa.Integer(),
            sa.ForeignKey("orders.id", ondelete="SET NULL", name="fk_campaign_deliveries_order")))
        batch.add_column(sa.Column("contact_lens_order_id", sa.Integer(),
            sa.ForeignKey("contact_lens_orders.id", ondelete="SET NULL", name="fk_campaign_deliveries_lens_order")))
        batch.add_column(sa.Column("appointment_id", sa.Integer(),
            sa.ForeignKey("appointments.id", ondelete="SET NULL", name="fk_campaign_deliveries_appointment")))
        batch.add_column(sa.Column("actor_id", sa.Integer(),
            sa.ForeignKey("users.id", ondelete="SET NULL", name="fk_campaign_deliveries_actor")))
    op.create_index("uq_campaign_deliveries_service_key", "campaign_deliveries", ["service_key"], unique=True)
    for column in ("client_id", "order_id", "contact_lens_order_id", "appointment_id"):
        op.create_index("ix_campaign_deliveries_" + column, "campaign_deliveries", [column])

    # Emptying the trash deletes clients; their message records must not block it.
    _replace_foreign_key("campaign_deliveries", "client_id", "clients", "SET NULL")
    _replace_foreign_key("campaign_contact_claims", "client_id", "clients", "CASCADE")


def downgrade():
    if op.get_bind().execute(sa.text(
            "SELECT 1 FROM campaign_deliveries WHERE campaign_id IS NULL OR run_id IS NULL LIMIT 1")).first():
        raise RuntimeError("Order updates or reminders exist; they cannot be represented before 0083")
    _replace_foreign_key("campaign_contact_claims", "client_id", "clients", None)
    _replace_foreign_key("campaign_deliveries", "client_id", "clients", None)
    for column in ("client_id", "order_id", "contact_lens_order_id", "appointment_id"):
        op.drop_index("ix_campaign_deliveries_" + column, table_name="campaign_deliveries")
    op.drop_index("uq_campaign_deliveries_service_key", table_name="campaign_deliveries")
    with op.batch_alter_table("campaign_deliveries") as batch:
        for column in ("actor_id", "appointment_id", "contact_lens_order_id", "order_id", "service_key", "purpose"):
            batch.drop_column(column)
        batch.alter_column("campaign_id", existing_type=sa.Integer(), nullable=False)
        batch.alter_column("run_id", existing_type=sa.String(32), nullable=False)
    with op.batch_alter_table("messaging_clinics") as batch:
        for column in ("order_ready_text", "reminder_error", "reminder_actor_id", "reminder_text", "reminder_time",
                "reminder_days", "reminder_channel", "reminder_enabled", "templates_version", "language"):
            batch.drop_column(column)
    with op.batch_alter_table("campaign_details") as batch:
        batch.drop_column("repeat_days")
        batch.drop_column("template_key")
    op.drop_column("clients", "marketing_asked_by_user_id")
    op.drop_column("clients", "marketing_asked_at")
