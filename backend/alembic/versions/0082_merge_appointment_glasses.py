"""Join the appointment status and glasses type migration branches."""

revision = "0082_merge_appointment_glasses"
down_revision = ("0081_appointment_status", "0081_glasses_type_lookup")
branch_labels = None
depends_on = None


def upgrade():
    pass


def downgrade():
    pass
