"""Clinic-owned payment connections and durable terminal operations."""
from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Index, Integer, JSON, String, Text, UniqueConstraint, func, text

from database import Base


ACTIVE_STATES = ("queued", "sending", "checking")
active_index = text("state IN ('queued', 'sending', 'checking')")


class TerminalConnection(Base):
    __tablename__ = "terminal_connections"
    __table_args__ = (UniqueConstraint("company_id", "provider", "environment", "account_ref"),)

    id = Column(Integer, primary_key=True)
    company_id = Column(Integer, ForeignKey("companies.id"), nullable=False)
    owner_clinic_id = Column(Integer, ForeignKey("clinics.id"), nullable=False)
    provider = Column(String(12), nullable=False)
    environment = Column(String(12), nullable=False)
    account_ref = Column(String(100), nullable=False)
    label = Column(String(200), nullable=False)
    encrypted_credentials = Column(Text, nullable=False)


class TerminalCheckout(Base):
    __tablename__ = "terminal_checkouts"
    __table_args__ = (UniqueConstraint("environment", "device_uid"),)

    clinic_id = Column(Integer, ForeignKey("clinics.id"), primary_key=True)
    environment = Column(String(12), nullable=False)
    payplus_id = Column(Integer, ForeignKey("terminal_connections.id"))
    sumit_id = Column(Integer, ForeignKey("terminal_connections.id"))
    device_uid = Column(String(36))
    device_label = Column(String(100))
    terminal_uid = Column(String(36))
    deposit_document = Column(Integer, nullable=False, default=2)
    final_document = Column(Integer, nullable=False, default=2)
    invoice_description = Column(String(100))
    enabled = Column(Boolean, nullable=False, default=False)


class TerminalOperation(Base):
    __tablename__ = "terminal_operations"
    __table_args__ = (
        UniqueConstraint("company_id", "request_key"),
        UniqueConstraint("payplus_id", "provider_uid"),
        Index("uq_terminal_operation_busy_billing", "billing_id", unique=True,
              postgresql_where=active_index, sqlite_where=active_index),
        Index("uq_terminal_operation_busy_device", "environment", "device_uid", unique=True,
              postgresql_where=active_index, sqlite_where=active_index),
        Index("ix_terminal_operation_work", "state", "work_at"),
        Index("ix_terminal_document_work", "document_state", "document_work_at"),
    )

    id = Column(String(36), primary_key=True)
    request_key = Column(String(36), nullable=False)
    company_id = Column(Integer, ForeignKey("companies.id"), nullable=False)
    clinic_id = Column(Integer, ForeignKey("clinics.id"), nullable=False)
    billing_id = Column(Integer, ForeignKey("billings.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"))
    original_id = Column(String(36), ForeignKey("terminal_operations.id"), index=True)
    payment_id = Column(Integer, ForeignKey("billing_payments.id"), unique=True)
    payplus_id = Column(Integer, ForeignKey("terminal_connections.id"), nullable=False)
    sumit_id = Column(Integer, ForeignKey("terminal_connections.id"), nullable=False)
    environment = Column(String(12), nullable=False)
    device_uid = Column(String(36), nullable=False)
    terminal_uid = Column(String(36), nullable=False)
    amount_minor = Column(Integer, nullable=False)
    reason = Column(String(250))
    state = Column(String(16), nullable=False)
    work_at = Column(DateTime(timezone=True), nullable=False)
    cancel_requested = Column(Boolean, nullable=False, default=False)
    provider_uid = Column(String(100))
    paid_at = Column(DateTime(timezone=True))
    document_type = Column(Integer, nullable=False)
    document_payload = Column(JSON, nullable=False)
    document_state = Column(String(16), nullable=False, default="waiting")
    document_work_at = Column(DateTime(timezone=True))
    document_id = Column(String(40))
    document_number = Column(String(40))
    document_url = Column(Text)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
