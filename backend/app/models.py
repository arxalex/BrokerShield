from datetime import datetime, timezone
from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, JSON, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship
from .database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class FamilyMember(Base):
    __tablename__ = "family_members"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    full_name: Mapped[str] = mapped_column(String(160), nullable=False)
    relationship_label: Mapped[str] = mapped_column("relationship", String(64), default="Family")
    privacy_email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    jurisdiction: Mapped[str] = mapped_column(String(16), default="US-CA")
    city: Mapped[str] = mapped_column(String(120), default="")
    region: Mapped[str] = mapped_column(String(120), default="")
    aliases: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    requests: Mapped[list["RemovalRequest"]] = relationship(
        back_populates="member", cascade="all, delete-orphan"
    )


class DataBroker(Base):
    __tablename__ = "data_brokers"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(180), nullable=False)
    privacy_email: Mapped[str] = mapped_column(String(255), nullable=False)
    opt_out_url: Mapped[str] = mapped_column(Text, nullable=False)
    category: Mapped[str] = mapped_column(String(64), nullable=False)
    registries: Mapped[list] = mapped_column(JSON, default=list)
    supports_email_opt_out: Mapped[bool] = mapped_column(Boolean, default=True)
    typical_difficulty: Mapped[str] = mapped_column(String(16), default="Medium")
    notes: Mapped[str] = mapped_column(Text, default="")


class RemovalRequest(Base):
    __tablename__ = "removal_requests"
    __table_args__ = (UniqueConstraint("member_id", "broker_id", name="uq_member_broker"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    reference_id: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    member_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("family_members.id", ondelete="CASCADE"), nullable=False
    )
    broker_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("data_brokers.id", ondelete="CASCADE"), nullable=False
    )
    status: Mapped[str] = mapped_column(String(32), default="queued")
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_activity_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    deadline_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    follow_up_count: Mapped[int] = mapped_column(Integer, default=0)
    broker_ticket_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    last_excuse_type: Mapped[str | None] = mapped_column(String(64), nullable=True)

    member: Mapped["FamilyMember"] = relationship(back_populates="requests")
    broker: Mapped["DataBroker"] = relationship()
    correspondence: Mapped[list["CorrespondenceLog"]] = relationship(
        back_populates="request",
        cascade="all, delete-orphan",
        order_by="CorrespondenceLog.timestamp.asc()",
    )


class CorrespondenceLog(Base):
    __tablename__ = "correspondence_logs"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    request_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("removal_requests.id", ondelete="CASCADE"), nullable=False
    )
    direction: Mapped[str] = mapped_column(String(16), nullable=False)
    timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    subject: Mapped[str] = mapped_column(Text, nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    excuse_type: Mapped[str | None] = mapped_column(String(64), nullable=True)

    request: Mapped["RemovalRequest"] = relationship(back_populates="correspondence")


class EmailSettingsRecord(Base):
    __tablename__ = "email_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    mode: Mapped[str] = mapped_column(String(32), default="provider")
    provider_key: Mapped[str] = mapped_column(String(32), default="gmail")
    smtp_host: Mapped[str] = mapped_column(String(255), default="smtp.gmail.com")
    smtp_port: Mapped[int] = mapped_column(Integer, default=587)
    smtp_security: Mapped[str] = mapped_column(String(16), default="STARTTLS")
    smtp_username: Mapped[str] = mapped_column(String(255), default="")
    smtp_password_encrypted: Mapped[str | None] = mapped_column(Text, nullable=True)
    imap_host: Mapped[str] = mapped_column(String(255), default="imap.gmail.com")
    imap_port: Mapped[int] = mapped_column(Integer, default=993)
    imap_security: Mapped[str] = mapped_column(String(16), default="SSL_TLS")
    imap_folder: Mapped[str] = mapped_column(String(120), default="INBOX")
    imap_poll_minutes: Mapped[int] = mapped_column(Integer, default=15)
    imap_use_body_peek: Mapped[bool] = mapped_column(Boolean, default=True)
    batch_delay_seconds: Mapped[int] = mapped_column(Integer, default=20)
    daily_send_limit: Mapped[int] = mapped_column(Integer, default=35)
    container_domain: Mapped[str] = mapped_column(String(255), default="")
    container_hostname: Mapped[str] = mapped_column(String(255), default="")
    container_dkim_selector: Mapped[str] = mapped_column(String(32), default="bs2026")
    container_enable_spf_dkim: Mapped[bool] = mapped_column(Boolean, default=True)
    container_enable_imap: Mapped[bool] = mapped_column(Boolean, default=True)
    last_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
