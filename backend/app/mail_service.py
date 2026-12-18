"""
SMTP / IMAP transport layer for BrokerShield Home Lab.
Supports:
  1. External Email Provider (Gmail, Fastmail, Proton Bridge, Outlook, Zoho, Custom)
  2. Existing Host / LAN Mail Server (via host.docker.internal or LAN IP)
  3. Bundled Container Mail Server (docker-mailserver at mailserver:587 / mailserver:993)

Uses IMAP BODY.PEEK[] (matching gary23w/f-ck_data_brokers) so incoming broker replies
are inspected without prematurely marking unread mailbox messages as seen.
"""

from email.message import EmailMessage
from email.parser import BytesParser
from email.policy import default as email_policy
import imaplib
import os
import re
import smtplib
import ssl
from cryptography.fernet import Fernet

BLOCKED_HOSTS = {
    "169.254.169.254",
    "169.254.170.2",
    "metadata.google.internal",
    "metadata",
    "fd00:ec2::254",
}


def _get_fernet() -> Fernet:
    key = os.environ.get("FERNET_KEY", "").strip()
    if not key:
        raise RuntimeError("FERNET_KEY environment variable must be configured to encrypt SMTP credentials.")
    return Fernet(key.encode("utf-8"))


def encrypt_secret(plaintext: str) -> str:
    return _get_fernet().encrypt(plaintext.encode("utf-8")).decode("utf-8")


def decrypt_secret(ciphertext: str | None) -> str:
    if not ciphertext:
        return ""
    return _get_fernet().decrypt(ciphertext.encode("utf-8")).decode("utf-8")


def assert_safe_host(host: str) -> str:
    normalized = host.strip().lower()
    if not normalized or normalized in BLOCKED_HOSTS or normalized.startswith("169.254."):
        raise ValueError("Invalid or restricted mail server host.")
    if not re.fullmatch(r"[a-z0-9.-]+", normalized):
        raise ValueError("Mail server hostname contains invalid characters.")
    return normalized


def resolve_endpoints(settings) -> tuple[str, int, str, int]:
    if settings.mode == "container_mailserver":
        return "mailserver", 587, "mailserver", 993
    return (
        assert_safe_host(settings.smtp_host),
        int(settings.smtp_port),
        assert_safe_host(settings.imap_host),
        int(settings.imap_port),
    )


def verify_smtp_connection(settings, override_password: str | None = None) -> None:
    smtp_host, smtp_port, _, _ = resolve_endpoints(settings)
    password = override_password.strip() if override_password and override_password.strip() else decrypt_secret(settings.smtp_password_encrypted)
    if settings.mode == "provider" and (not settings.smtp_username or not password):
        raise ValueError("Configure SMTP username and password before testing.")

    context = ssl.create_default_context()
    if settings.smtp_security == "SSL_TLS":
        with smtplib.SMTP_SSL(smtp_host, smtp_port, timeout=15, context=context) as server:
            if settings.smtp_username and password:
                server.login(settings.smtp_username, password)
            server.noop()
    else:
        with smtplib.SMTP(smtp_host, smtp_port, timeout=15) as server:
            server.ehlo()
            if settings.smtp_security == "STARTTLS":
                server.starttls(context=context)
                server.ehlo()
            if settings.smtp_username and password:
                server.login(settings.smtp_username, password)
            server.noop()


def send_broker_email(settings, from_addr: str, to_addr: str, subject: str, body: str) -> None:
    smtp_host, smtp_port, _, _ = resolve_endpoints(settings)
    password = decrypt_secret(settings.smtp_password_encrypted)
    if settings.mode == "provider" and (not settings.smtp_username or not password):
        raise ValueError("Configure SMTP username and password in Email settings before sending.")

    msg = EmailMessage()
    msg["From"] = from_addr
    msg["To"] = to_addr
    msg["Subject"] = subject
    msg["X-BrokerShield-Automation"] = "statutory-privacy-request"
    msg.set_content(body)

    context = ssl.create_default_context()
    if settings.smtp_security == "SSL_TLS":
        with smtplib.SMTP_SSL(smtp_host, smtp_port, timeout=20, context=context) as server:
            if settings.smtp_username and password:
                server.login(settings.smtp_username, password)
            server.send_message(msg)
    else:
        with smtplib.SMTP(smtp_host, smtp_port, timeout=20) as server:
            server.ehlo()
            if settings.smtp_security == "STARTTLS":
                server.starttls(context=context)
                server.ehlo()
            if settings.smtp_username and password:
                server.login(settings.smtp_username, password)
            server.send_message(msg)


def poll_imap_replies(settings, limit: int = 50) -> list[dict]:
    """Reads recent replies matching BS-YYYY-XXXXXX reference IDs using BODY.PEEK[]."""
    _, _, imap_host, imap_port = resolve_endpoints(settings)
    password = decrypt_secret(settings.smtp_password_encrypted)
    if not settings.smtp_username or not password:
        return []

    context = ssl.create_default_context()
    if settings.imap_security == "SSL_TLS":
        conn = imaplib.IMAP4_SSL(imap_host, imap_port, ssl_context=context)
    else:
        conn = imaplib.IMAP4(imap_host, imap_port)
        if settings.imap_security == "STARTTLS":
            conn.starttls(ssl_context=context)

    replies: list[dict] = []
    try:
        conn.login(settings.smtp_username, password)
        conn.select(settings.imap_folder or "INBOX", readonly=True)
        status, data = conn.search(None, 'SUBJECT', '"BS-"')
        if status != "OK" or not data or not data[0]:
            return []

        msg_ids = data[0].split()[-limit:]
        fetch_cmd = "(BODY.PEEK[])" if settings.imap_use_body_peek else "(RFC822)"
        for msg_id in msg_ids:
            typ, msg_data = conn.fetch(msg_id, fetch_cmd)
            if typ != "OK" or not msg_data or not isinstance(msg_data[0], tuple):
                continue
            parsed = BytesParser(policy=email_policy).parsebytes(msg_data[0][1])
            subject = str(parsed.get("Subject", ""))
            ref_match = re.search(r"(BS-\d{4}-[A-Z0-9]{6})", subject)
            if not ref_match:
                continue
            body_part = parsed.get_body(preferencelist=("plain", "html"))
            body_text = body_part.get_content() if body_part else ""
            replies.append(
                {
                    "reference_id": ref_match.group(1),
                    "from": str(parsed.get("From", "")),
                    "subject": subject,
                    "body": body_text[:8000],
                }
            )
    finally:
        try:
            conn.logout()
        except Exception:
            pass
    return replies
