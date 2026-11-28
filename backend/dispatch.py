"""Evidence dispatch: e-mail a dossier PDF to a higher authority (SP / SHO / nodal officer).

* Real sending happens only when PRAHARI_SMTP_HOST is set (STARTTLS on 587 by default, implicit TLS on 465).
* Without it the dispatch is a dry run: nothing leaves the server, and the caller is told so explicitly.
* Optional PRAHARI_DISPATCH_ALLOWED_DOMAINS (comma-separated, e.g. "police.rajasthan.gov.in") restricts recipients,
  so a signed-in account cannot e-mail evidence to arbitrary addresses through the station's mail server.

The PDF is produced in the browser; the server records the SHA-256 of the exact bytes it sent, so the audit log
identifies precisely which file went out.
"""
import base64
import binascii
import hashlib
import os
import re
import smtplib
import ssl
from dataclasses import dataclass
from email.message import EmailMessage
from email.utils import formatdate, make_msgid
from typing import Any, Dict, List, Optional

MAX_PDF_BYTES = 10 * 1024 * 1024
# base64 of 10 MB is about 13.98 million characters; anything longer is rejected before decoding.
MAX_PDF_BASE64_CHARS = (MAX_PDF_BYTES * 4) // 3 + 8
SMTP_TIMEOUT_SECONDS = 20

EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+\-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9\-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9\-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,24}$")


class DispatchError(ValueError):
    """Bad request data (invalid e-mail, PDF or recipient)."""


@dataclass(frozen=True)
class SmtpConfig:
    host: str
    port: int
    user: Optional[str]
    password: Optional[str]
    sender: str


# SMTP settings from the environment, or None when no host is configured (dry-run mode).
def smtp_config() -> Optional[SmtpConfig]:
    host = os.environ.get("PRAHARI_SMTP_HOST", "").strip()
    if not host:
        return None
    user = os.environ.get("PRAHARI_SMTP_USER", "").strip() or None
    sender = os.environ.get("PRAHARI_SMTP_FROM", "").strip() or user or f"prahari@{host}"
    return SmtpConfig(host=host, port=int(os.environ.get("PRAHARI_SMTP_PORT", "587") or 587), user=user,
                      password=os.environ.get("PRAHARI_SMTP_PASS") or None, sender=sender)


# True when the address is a single, plain e-mail address (no display name, no header-injection characters).
def valid_email(address: str) -> bool:
    return bool(address) and not any(c in address for c in "\r\n<>,;\"") and bool(EMAIL_RE.match(address))


# Recipient domains allowed by PRAHARI_DISPATCH_ALLOWED_DOMAINS (empty list = any domain).
def allowed_domains() -> List[str]:
    raw = os.environ.get("PRAHARI_DISPATCH_ALLOWED_DOMAINS", "")
    return [d.strip().lower().lstrip("@") for d in raw.split(",") if d.strip()]


def recipient_allowed(address: str) -> bool:
    domains = allowed_domains()
    if not domains:
        return True
    domain = address.rsplit("@", 1)[-1].lower()
    return any(domain == d or domain.endswith("." + d) for d in domains)


# Decode and sanity-check the attachment; returns the PDF bytes or raises DispatchError.
def decode_pdf(pdf_base64: str) -> bytes:
    text = (pdf_base64 or "").strip()
    if text.startswith("data:"):
        text = text.split(",", 1)[-1]
    if len(text) > MAX_PDF_BASE64_CHARS:
        raise DispatchError("Attachment exceeds the 10 MB limit")
    try:
        data = base64.b64decode(text, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise DispatchError("pdfBase64 is not valid base64") from exc
    if len(data) > MAX_PDF_BYTES:
        raise DispatchError("Attachment exceeds the 10 MB limit")
    if not data.startswith(b"%PDF-"):
        raise DispatchError("Attachment is not a PDF file")
    return data


# Safe attachment name: letters, digits, dot, dash, underscore; always ends in .pdf.
def safe_filename(name: str) -> str:
    base = re.sub(r"[^A-Za-z0-9._-]", "_", (name or "").strip())[:100].strip("._") or "prahari_evidence"
    return base if base.lower().endswith(".pdf") else base + ".pdf"


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


# Plain-text body summarising the case for the recipient.
def build_body(summary: Dict[str, Any], recipient_role: str, remarks: str, actor: str, pdf_sha256: str) -> str:
    ids = summary.get("identifiers") or []
    lines = [
        f"To: {recipient_role}",
        "",
        "PRAHARI // Rajasthan Police cyber OSINT console: evidence dispatch",
        "",
        f"Case ID:        {summary.get('caseId')}",
        f"Post ID:        {summary.get('postId')}",
        f"District:       {summary.get('district')}",
        f"Risk level:     {summary.get('riskLevel')}",
        f"Categories:     {', '.join(summary.get('categories') or []) or 'none'}",
        f"Channel:        {summary.get('channel')} ({summary.get('platform')})",
        f"Captured (UTC): {summary.get('capturedAtUtc')}",
        "",
        "Top identifiers:",
        *([f"  - {i}" for i in ids[:8]] or ["  - none extracted"]),
        "",
        f"Content SHA-256 (rawText): {summary.get('sha256')}",
        f"Attached PDF SHA-256:      {pdf_sha256}",
        f"Evidence chain entry:      {summary.get('chainSequence') or 'not chained'}",
        "",
        f"Sent by: {actor}",
    ]
    if remarks:
        lines += ["", "Remarks:", remarks]
    lines += ["", "The attached report is a technical draft to support certification under Section 63, BSA 2023. "
                  "It is not a signed certificate. Verify the station signature with GET /api/pubkey."]
    return "\n".join(lines)


# Build the e-mail with the PDF attached.
def build_message(cfg: SmtpConfig, recipient: str, subject: str, body: str, pdf: bytes, filename: str) -> EmailMessage:
    msg = EmailMessage()
    msg["From"] = cfg.sender
    msg["To"] = recipient
    msg["Subject"] = subject
    msg["Date"] = formatdate(localtime=False)
    msg["Message-ID"] = make_msgid(domain=cfg.sender.rsplit("@", 1)[-1] if "@" in cfg.sender else None)
    msg.set_content(body)
    msg.add_attachment(pdf, maintype="application", subtype="pdf", filename=filename)
    return msg


# Send over TLS: implicit TLS on port 465, otherwise STARTTLS (required, not optional).
def send(cfg: SmtpConfig, msg: EmailMessage) -> None:
    context = ssl.create_default_context()
    if cfg.port == 465:
        with smtplib.SMTP_SSL(cfg.host, cfg.port, timeout=SMTP_TIMEOUT_SECONDS, context=context) as smtp:
            if cfg.user:
                smtp.login(cfg.user, cfg.password or "")
            smtp.send_message(msg)
        return
    with smtplib.SMTP(cfg.host, cfg.port, timeout=SMTP_TIMEOUT_SECONDS) as smtp:
        smtp.ehlo()
        smtp.starttls(context=context)
        smtp.ehlo()
        if cfg.user:
            smtp.login(cfg.user, cfg.password or "")
        smtp.send_message(msg)
