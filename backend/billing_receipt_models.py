"""Prysm's merchant receipt outbox and owner-managed Allpay promotions."""
from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import JSON, Boolean, Column, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint

from database import Base


def now():
    return datetime.now(timezone.utc)


def uid():
    return uuid4().hex


class BillingPromo(Base):
    __tablename__ = "billing_promos"

    id = Column(String(32), primary_key=True, default=uid)
    company_id = Column(Integer, ForeignKey("companies.id"), nullable=False, index=True)
    request_key = Column(String(80), nullable=False)
    source = Column(String(16), nullable=False)
    description = Column(String(200), nullable=False)
    amount_minor = Column(Integer, nullable=False)
    schedule = Column(String(16), nullable=False)
    charge_count = Column(Integer)
    dashboard_ref = Column(String(100), unique=True)
    provider_login = Column(String(100))
    test_mode = Column(Boolean, nullable=False)
    status = Column(String(24), nullable=False)
    checkout_url = Column(Text)
    created_at = Column(DateTime(timezone=True), nullable=False, default=now)

    __table_args__ = (UniqueConstraint("company_id", "request_key", name="uq_billing_promo_request"),)


class BillingReceipt(Base):
    __tablename__ = "billing_receipts"

    id = Column(String(32), primary_key=True, default=uid)
    company_id = Column(Integer, ForeignKey("companies.id"), nullable=False, index=True)
    source = Column(String(16), nullable=False)
    source_id = Column(String(64), nullable=False)
    order_id = Column(String(100), nullable=False)
    event_key = Column(String(160), nullable=False, unique=True)
    original_id = Column(String(32), ForeignKey("billing_receipts.id"))
    amount_minor = Column(Integer, nullable=False)
    payer_name = Column(String(320))
    payer_email = Column(String(320))
    payment_details = Column(JSON)
    description = Column(String(200), nullable=False)
    provider_login = Column(String(100))
    test_mode = Column(Boolean, nullable=False)
    paid_at = Column(DateTime(timezone=True), nullable=False)
    document_date = Column(String(10))
    state = Column(String(24), nullable=False)
    work_at = Column(DateTime(timezone=True), nullable=False, default=now)
    attempts = Column(Integer, nullable=False, default=0)
    document_id = Column(String(64))
    document_url = Column(Text)
    error_code = Column(String(64))
    refund_check_at = Column(DateTime(timezone=True))

    __table_args__ = (
        Index("ix_billing_receipt_source", "source", "source_id"),
        Index("ix_billing_receipt_work", "state", "work_at"),
        Index("ix_billing_receipt_refund_check", "refund_check_at"),
    )
