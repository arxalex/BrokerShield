"""FastAPI entrypoint for BrokerShield Home Lab."""

from contextlib import asynccontextmanager
from datetime import datetime, timezone
import os
import uuid
from apscheduler.schedulers.background import BackgroundScheduler
from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.orm import Session

from .broker_engine import (
    DEFAULT_BROKERS,
    build_chase_letter,
    build_deletion_letter,
    classify_broker_reply,
    compute_deadline,
    generate_reference_id,
)
from .database import Base, SessionLocal, engine, get_db
from .mail_service import encrypt_secret, poll_imap_replies, send_broker_email, verify_smtp_connection
from .models import (
    CorrespondenceLog,
    DataBroker,
    EmailSettingsRecord,
    FamilyMember,
    RemovalRequest,
)


def seed_initial_catalog() -> None:
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        if db.query(DataBroker).count() == 0:
            for bid, name, email, url, cat, regs, diff in DEFAULT_BROKERS:
                db.add(
                    DataBroker(
                        id=bid,
                        name=name,
                        privacy_email=email,
                        opt_out_url=url,
                        category=cat,
                        registries=regs,
                        typical_difficulty=diff,
                    )
                )
        if db.get(EmailSettingsRecord, 1) is None:
            db.add(EmailSettingsRecord(id=1, mode=os.environ.get("DEFAULT_MAIL_MODE", "provider")))
        db.commit()
    finally:
        db.close()


def scheduled_imap_sync() -> None:
    db = SessionLocal()
    try:
        settings = db.get(EmailSettingsRecord, 1)
        if not settings or not settings.smtp_username or not settings.smtp_password_encrypted:
            return
        incoming = poll_imap_replies(settings)
        for item in incoming:
            req = db.query(RemovalRequest).filter_by(reference_id=item["reference_id"]).first()
            if not req:
                continue
            analysis = classify_broker_reply(item["body"], req.member, req.broker, req.reference_id)
            req.status = analysis["recommendedStatus"]
            req.last_excuse_type = analysis["excuseType"]
            req.broker_ticket_id = analysis["extractedTicketId"] or req.broker_ticket_id
            req.last_activity_at = datetime.now(timezone.utc)
            db.add(
                CorrespondenceLog(
                    id=f"msg-{uuid.uuid4().hex[:10]}",
                    request_id=req.id,
                    direction="inbound",
                    subject=item["subject"],
                    body=item["body"],
                    excuse_type=analysis["excuseType"],
                )
            )
        db.commit()
    finally:
        db.close()


scheduler = BackgroundScheduler()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    seed_initial_catalog()
    scheduler.add_job(scheduled_imap_sync, "interval", minutes=15, id="imap_poller", replace_existing=True)
    scheduler.start()
    yield
    scheduler.shutdown(wait=False)


app = FastAPI(title="BrokerShield Home Lab API", version="1.0.0", lifespan=lifespan)

allowed_origins = [o.strip() for o in os.environ.get("CORS_ORIGINS", "http://localhost:8080").split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Content-Type", "Authorization"],
)


class MemberCreate(BaseModel):
    fullName: str = Field(min_length=2, max_length=160)
    relationship: str = Field(default="Family", max_length=64)
    privacyEmail: EmailStr
    jurisdiction: str = Field(default="US-CA", pattern=r"^(US-CA|EU|UK|US-TX|US-OR|US-VA|CA|BR)$")
    city: str = Field(default="", max_length=120)
    region: str = Field(default="", max_length=120)
    aliases: list[str] = Field(default_factory=list)


class ReplyClassifyPayload(BaseModel):
    requestId: str
    replyText: str = Field(min_length=5, max_length=12000)
    applyUpdate: bool = False


class EmailSettingsUpdate(BaseModel):
    mode: str = Field(pattern=r"^(provider|host_server|container_mailserver)$")
    providerKey: str = "gmail"
    smtpHost: str = Field(min_length=1, max_length=255)
    smtpPort: int = Field(ge=1, le=65535)
    smtpSecurity: str = Field(pattern=r"^(STARTTLS|SSL_TLS|NONE)$")
    smtpUsername: str = ""
    smtpPassword: str | None = None
    imapHost: str = Field(min_length=1, max_length=255)
    imapPort: int = Field(ge=1, le=65535)
    imapSecurity: str = Field(pattern=r"^(SSL_TLS|STARTTLS|NONE)$")
    imapFolder: str = "INBOX"
    imapPollMinutes: int = Field(ge=5, le=1440)
    imapUseBodyPeek: bool = True
    batchDelaySeconds: int = Field(ge=2, le=600)
    dailySendLimit: int = Field(ge=1, le=500)
    containerDomain: str = ""
    containerHostname: str = ""
    containerDkimSelector: str = "bs2026"
    containerEnableSpfDkim: bool = True
    containerEnableImap: bool = True


class QueueBrokersPayload(BaseModel):
    memberId: str
    brokerIds: list[str] = Field(min_length=1)


class RebuttalPayload(BaseModel):
    subject: str = ""
    body: str = Field(min_length=10, max_length=12000)


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/members")
def list_members(db: Session = Depends(get_db)):
    rows = db.query(FamilyMember).order_by(FamilyMember.created_at.asc()).all()
    return [
        {
            "id": m.id,
            "fullName": m.full_name,
            "relationship": m.relationship_label,
            "privacyEmail": m.privacy_email,
            "jurisdiction": m.jurisdiction,
            "city": m.city,
            "region": m.region,
            "aliases": m.aliases,
            "createdAt": m.created_at.isoformat(),
        }
        for m in rows
    ]


@app.post("/api/members", status_code=201)
def create_member(payload: MemberCreate, db: Session = Depends(get_db)):
    if db.query(FamilyMember).filter_by(privacy_email=str(payload.privacyEmail)).first():
        raise HTTPException(status_code=409, detail="Privacy email is already assigned to another family member.")
    member = FamilyMember(
        id=f"mem-{uuid.uuid4().hex[:8]}",
        full_name=payload.fullName.strip(),
        relationship_label=payload.relationship.strip() or "Family",
        privacy_email=str(payload.privacyEmail).lower(),
        jurisdiction=payload.jurisdiction,
        city=payload.city.strip(),
        region=payload.region.strip(),
        aliases=[a.strip() for a in payload.aliases if a.strip()],
    )
    db.add(member)
    db.commit()
    db.refresh(member)
    return {"id": member.id, "fullName": member.full_name, "privacyEmail": member.privacy_email}


@app.delete("/api/members/{member_id}", status_code=204)
def delete_member(member_id: str, db: Session = Depends(get_db)):
    member = db.get(FamilyMember, member_id)
    if not member:
        raise HTTPException(status_code=404, detail="Family member not found.")
    db.delete(member)
    db.commit()


@app.get("/api/brokers")
def list_brokers(db: Session = Depends(get_db)):
    rows = db.query(DataBroker).order_by(DataBroker.name.asc()).all()
    return [
        {
            "id": b.id,
            "name": b.name,
            "privacyEmail": b.privacy_email,
            "optOutUrl": b.opt_out_url,
            "category": b.category,
            "registries": b.registries,
            "supportsEmailOptOut": b.supports_email_opt_out,
            "typicalDifficulty": b.typical_difficulty,
            "notes": b.notes,
        }
        for b in rows
    ]


@app.get("/api/requests")
def list_requests(memberId: str | None = None, db: Session = Depends(get_db)):
    query = db.query(RemovalRequest)
    if memberId:
        query = query.filter_by(member_id=memberId)
    rows = query.order_by(RemovalRequest.last_activity_at.desc()).all()
    return [
        {
            "id": r.id,
            "referenceId": r.reference_id,
            "memberId": r.member_id,
            "brokerId": r.broker_id,
            "status": r.status,
            "sentAt": r.sent_at.isoformat() if r.sent_at else None,
            "lastActivityAt": r.last_activity_at.isoformat(),
            "deadlineAt": r.deadline_at.isoformat() if r.deadline_at else None,
            "followUpCount": r.follow_up_count,
            "brokerTicketId": r.broker_ticket_id,
            "lastExcuseType": r.last_excuse_type,
            "correspondence": [
                {
                    "id": c.id,
                    "direction": c.direction,
                    "timestamp": c.timestamp.isoformat(),
                    "subject": c.subject,
                    "body": c.body,
                    "excuseType": c.excuse_type,
                }
                for c in r.correspondence
            ],
        }
        for r in rows
    ]


@app.post("/api/requests/queue", status_code=201)
def queue_brokers(payload: QueueBrokersPayload, db: Session = Depends(get_db)):
    member = db.get(FamilyMember, payload.memberId)
    if not member:
        raise HTTPException(status_code=404, detail="Family member not found.")
    added = 0
    for broker_id in payload.brokerIds:
        broker = db.get(DataBroker, broker_id)
        if not broker:
            continue
        existing = db.query(RemovalRequest).filter_by(member_id=member.id, broker_id=broker.id).first()
        if existing:
            continue
        db.add(
            RemovalRequest(
                id=f"req-{uuid.uuid4().hex[:8]}",
                reference_id=generate_reference_id(),
                member_id=member.id,
                broker_id=broker.id,
                status="queued",
            )
        )
        added += 1
    db.commit()
    return {"addedCount": added}


@app.post("/api/requests/{request_id}/send")
def dispatch_request(request_id: str, db: Session = Depends(get_db)):
    req = db.get(RemovalRequest, request_id)
    if not req:
        raise HTTPException(status_code=404, detail="Request not found.")
    settings = db.get(EmailSettingsRecord, 1)
    if not settings:
        raise HTTPException(status_code=400, detail="Configure Email settings before sending.")
    subject, body = build_deletion_letter(req.member, req.broker, req.reference_id)
    try:
        send_broker_email(settings, req.member.privacy_email, req.broker.privacy_email, subject, body)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"SMTP delivery failed: {exc}") from exc
    now = datetime.now(timezone.utc)
    req.status = "sent"
    req.sent_at = now
    req.last_activity_at = now
    req.deadline_at = compute_deadline(now, req.member.jurisdiction)
    db.add(
        CorrespondenceLog(
            id=f"msg-{uuid.uuid4().hex[:10]}",
            request_id=req.id,
            direction="outbound",
            subject=subject,
            body=body,
        )
    )
    db.commit()
    return {"id": req.id, "status": req.status, "referenceId": req.reference_id}


@app.post("/api/requests/{request_id}/rebuttal")
def send_rebuttal(request_id: str, payload: RebuttalPayload, db: Session = Depends(get_db)):
    req = db.get(RemovalRequest, request_id)
    if not req:
        raise HTTPException(status_code=404, detail="Request not found.")
    settings = db.get(EmailSettingsRecord, 1)
    if not settings:
        raise HTTPException(status_code=400, detail="Configure Email settings before sending.")
    subject = payload.subject.strip() or f"Re: Formal Data Deletion Request [{req.reference_id}]"
    try:
        send_broker_email(settings, req.member.privacy_email, req.broker.privacy_email, subject, payload.body.strip())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"SMTP delivery failed: {exc}") from exc
    now = datetime.now(timezone.utc)
    req.status = "rebuttal_sent"
    req.last_activity_at = now
    req.follow_up_count += 1
    db.add(
        CorrespondenceLog(
            id=f"msg-{uuid.uuid4().hex[:10]}",
            request_id=req.id,
            direction="outbound",
            subject=subject,
            body=payload.body.strip(),
        )
    )
    db.commit()
    return {"id": req.id, "status": req.status}


@app.post("/api/requests/{request_id}/mark-removed")
def mark_removed(request_id: str, db: Session = Depends(get_db)):
    req = db.get(RemovalRequest, request_id)
    if not req:
        raise HTTPException(status_code=404, detail="Request not found.")
    req.status = "confirmed_removed"
    req.last_excuse_type = "compliance_confirmed"
    req.last_activity_at = datetime.now(timezone.utc)
    db.commit()
    return {"id": req.id, "status": req.status}


@app.post("/api/requests/chase")
def chase_quiet_brokers(memberId: str | None = None, db: Session = Depends(get_db)):
    query = db.query(RemovalRequest).filter(RemovalRequest.status.in_(["sent", "acknowledged", "overdue"]))
    if memberId:
        query = query.filter_by(member_id=memberId)
    settings = db.get(EmailSettingsRecord, 1)
    if not settings:
        raise HTTPException(status_code=400, detail="Configure Email settings before sending.")
    now = datetime.now(timezone.utc)
    chased = 0
    for req in query.all():
        days_quiet = (now - req.last_activity_at).days
        is_overdue = bool(req.deadline_at and now > req.deadline_at)
        if not is_overdue and days_quiet < 14:
            continue
        subject, body = build_chase_letter(req.member, req.broker, req, final_notice=is_overdue)
        try:
            send_broker_email(settings, req.member.privacy_email, req.broker.privacy_email, subject, body)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"SMTP delivery failed: {exc}") from exc
        req.follow_up_count += 1
        req.status = "final_notice" if is_overdue else "sent"
        req.last_activity_at = now
        db.add(
            CorrespondenceLog(
                id=f"msg-{uuid.uuid4().hex[:10]}",
                request_id=req.id,
                direction="outbound",
                subject=subject,
                body=body,
            )
        )
        chased += 1
    db.commit()
    return {"chasedCount": chased}


@app.post("/api/replies/classify")
def classify_reply(payload: ReplyClassifyPayload, db: Session = Depends(get_db)):
    req = db.get(RemovalRequest, payload.requestId)
    if not req:
        raise HTTPException(status_code=404, detail="Request not found.")
    result = classify_broker_reply(payload.replyText, req.member, req.broker, req.reference_id)
    if payload.applyUpdate:
        req.status = result["recommendedStatus"]
        req.last_excuse_type = result["excuseType"]
        req.broker_ticket_id = result["extractedTicketId"] or req.broker_ticket_id
        req.last_activity_at = datetime.now(timezone.utc)
        db.add(
            CorrespondenceLog(
                id=f"msg-{uuid.uuid4().hex[:10]}",
                request_id=req.id,
                direction="inbound",
                subject=f"Reply from {req.broker.name} [{req.reference_id}]",
                body=payload.replyText,
                excuse_type=result["excuseType"],
            )
        )
        db.commit()
    return result


@app.get("/api/email-settings")
def get_email_settings(db: Session = Depends(get_db)):
    s = db.get(EmailSettingsRecord, 1)
    if not s:
        s = EmailSettingsRecord(id=1)
        db.add(s)
        db.commit()
        db.refresh(s)
    return {
        "mode": s.mode,
        "providerKey": s.provider_key,
        "smtpHost": s.smtp_host,
        "smtpPort": s.smtp_port,
        "smtpSecurity": s.smtp_security,
        "smtpUsername": s.smtp_username,
        "hasPassword": bool(s.smtp_password_encrypted),
        "imapHost": s.imap_host,
        "imapPort": s.imap_port,
        "imapSecurity": s.imap_security,
        "imapFolder": s.imap_folder,
        "imapPollMinutes": s.imap_poll_minutes,
        "imapUseBodyPeek": s.imap_use_body_peek,
        "batchDelaySeconds": s.batch_delay_seconds,
        "dailySendLimit": s.daily_send_limit,
        "containerDomain": s.container_domain,
        "containerHostname": s.container_hostname,
        "containerDkimSelector": s.container_dkim_selector,
        "containerEnableSpfDkim": s.container_enable_spf_dkim,
        "containerEnableImap": s.container_enable_imap,
        "lastVerifiedAt": s.last_verified_at.isoformat() if s.last_verified_at else None,
    }


@app.put("/api/email-settings")
def update_email_settings(payload: EmailSettingsUpdate, db: Session = Depends(get_db)):
    s = db.get(EmailSettingsRecord, 1) or EmailSettingsRecord(id=1)
    s.mode = payload.mode
    s.provider_key = payload.providerKey
    s.smtp_host = payload.smtpHost
    s.smtp_port = payload.smtpPort
    s.smtp_security = payload.smtpSecurity
    s.smtp_username = payload.smtpUsername
    if payload.smtpPassword:
        s.smtp_password_encrypted = encrypt_secret(payload.smtpPassword)
    s.imap_host = payload.imapHost
    s.imap_port = payload.imapPort
    s.imap_security = payload.imapSecurity
    s.imap_folder = payload.imapFolder
    s.imap_poll_minutes = payload.imapPollMinutes
    s.imap_use_body_peek = payload.imapUseBodyPeek
    s.batch_delay_seconds = payload.batchDelaySeconds
    s.daily_send_limit = payload.dailySendLimit
    s.container_domain = payload.containerDomain
    s.container_hostname = payload.containerHostname
    s.container_dkim_selector = payload.containerDkimSelector
    s.container_enable_spf_dkim = payload.containerEnableSpfDkim
    s.container_enable_imap = payload.containerEnableImap
    db.add(s)
    db.commit()
    return get_email_settings(db)


@app.post("/api/email-settings/test")
def test_email_settings(payload: EmailSettingsUpdate, db: Session = Depends(get_db)):
    existing = db.get(EmailSettingsRecord, 1)
    temp = EmailSettingsRecord(
        id=1,
        mode=payload.mode,
        provider_key=payload.providerKey,
        smtp_host=payload.smtpHost,
        smtp_port=payload.smtpPort,
        smtp_security=payload.smtpSecurity,
        smtp_username=payload.smtpUsername,
        smtp_password_encrypted=existing.smtp_password_encrypted if existing else None,
        imap_host=payload.imapHost,
        imap_port=payload.imapPort,
        imap_security=payload.imapSecurity,
    )
    try:
        verify_smtp_connection(temp, payload.smtpPassword)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"SMTP connection failed: {exc}") from exc
    now = datetime.now(timezone.utc)
    if existing:
        existing.last_verified_at = now
        db.commit()
    return {"ok": True, "verifiedAt": now.isoformat(), "summary": "SMTP connection verified."}
