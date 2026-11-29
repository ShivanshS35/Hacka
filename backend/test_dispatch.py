"""Evidence dispatch to a higher authority: dry run, validation, rank check and (mocked) SMTP sending.

No real e-mail is sent: SMTP is either unset (dry run) or replaced with a fake. All data is invented.
"""
import base64
import email
import os
import sqlite3
import tempfile
import time
from pathlib import Path
from unittest import mock

_db_dir = tempfile.TemporaryDirectory()
os.environ.setdefault("PRAHARI_DB_PATH", str(Path(_db_dir.name) / "dispatch.db"))

import pytest
from fastapi.testclient import TestClient

import auth
import dispatch
import main

service = TestClient(main.app, headers={"Authorization": "Bearer " + os.environ["PRAHARI_API_TOKEN"]})
FAKE_PDF = b"%PDF-1.4\n% PRAHARI test report\n1 0 obj << /Type /Catalog >> endobj\ntrailer << >>\n%%EOF\n"
SMTP_VARS = ("PRAHARI_SMTP_HOST", "PRAHARI_SMTP_PORT", "PRAHARI_SMTP_USER", "PRAHARI_SMTP_PASS", "PRAHARI_SMTP_FROM",
             "PRAHARI_DISPATCH_ALLOWED_DOMAINS")


@pytest.fixture(autouse=True)
def no_smtp_env(monkeypatch):
    for var in SMTP_VARS:
        monkeypatch.delenv(var, raising=False)


def _post():
    text = f"dispatch test: KYC verified current account for rent, UPI test.mule@oksbi, call 9000000071 {time.time_ns()}"
    return service.post("/api/scan/text", json={"text": text, "channel": "@dispatch_chan", "districtId": "alwar"}).json()


def _payload(**over):
    body = {"recipientEmail": "sp.cybercell@example.gov.in", "recipientRole": "SP Cyber Crime HQ",
            "remarks": "Urgent: mule account network", "pdfBase64": base64.b64encode(FAKE_PDF).decode(),
            "filename": "PRAHARI_Section63_test.pdf"}
    body.update(over)
    return body


def _client_for(username):
    token = service.post("/api/auth/login", json={"username": username, "password": auth.DEMO_PASSWORD}).json()["accessToken"]
    return TestClient(main.app, headers={"Authorization": f"Bearer {token}"})


def _dispatch_rows(post_id):
    return [e for e in service.get(f"/api/posts/{post_id}/history").json() if e["action"] == "DISPATCH_EVIDENCE"]


# ------------------------------------------------------------------------------------------- 1. dry run
def test_dry_run_dispatch_returns_200_hashes_pdf_and_audits():
    post = _post()
    r = service.post(f"/api/dossier/{post['id']}/dispatch", json=_payload())
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["status"] == "SIMULATED_DISPATCH" and body["mode"] == "dry_run"
    assert body["recipientEmail"] == "sp.cybercell@example.gov.in"
    assert body["pdfSha256"] == dispatch.sha256_hex(FAKE_PDF) and body["pdfBytes"] == len(FAKE_PDF)
    assert body["message"] == "SMTP not configured; logged as simulated authority dispatch."
    assert body["dispatchedAt"] and body["caseId"].startswith("ALRT-")

    rows = _dispatch_rows(post["id"])
    assert len(rows) == 1
    d = rows[0]["detail"]
    assert d["recipientEmail"] == "sp.cybercell@example.gov.in" and d["recipientRole"] == "SP Cyber Crime HQ"
    assert d["pdfSha256"] == body["pdfSha256"] and d["status"] == "SIMULATED_DISPATCH" and d["mode"] == "dry_run"
    assert d["officer"]["username"] == "system"
    assert service.get("/api/audit/verify").json()["ok"] is True


def test_data_url_prefix_is_accepted():
    post = _post()
    r = service.post(f"/api/dossier/{post['id']}/dispatch",
                     json=_payload(pdfBase64="data:application/pdf;base64," + base64.b64encode(FAKE_PDF).decode()))
    assert r.status_code == 200 and r.json()["pdfSha256"] == dispatch.sha256_hex(FAKE_PDF)


# --------------------------------------------------------------------------------------- 2. validation
@pytest.mark.parametrize("bad", ["not-an-email", "a@b", "x@example.gov.in\r\nBcc: evil@example.com",
                                 "Boss <sp@example.gov.in>", "a@example.gov.in, b@example.gov.in", ""])
def test_invalid_email_is_rejected_with_422(bad):
    post = _post()
    assert service.post(f"/api/dossier/{post['id']}/dispatch", json=_payload(recipientEmail=bad)).status_code == 422


def test_bad_or_oversized_attachments_are_rejected():
    pid = _post()["id"]
    url = f"/api/dossier/{pid}/dispatch"
    assert service.post(url, json=_payload(pdfBase64="!!!not base64!!!")).status_code == 400
    not_pdf = base64.b64encode(b"just some text, not a pdf").decode()
    assert service.post(url, json=_payload(pdfBase64=not_pdf)).status_code == 400
    oversized = base64.b64encode(b"%PDF-" + b"0" * (dispatch.MAX_PDF_BYTES + 10)).decode()
    assert service.post(url, json=_payload(pdfBase64=oversized)).status_code in (400, 422)
    assert dispatch.decode_pdf(base64.b64encode(FAKE_PDF).decode()) == FAKE_PDF
    with pytest.raises(dispatch.DispatchError):
        dispatch.decode_pdf(base64.b64encode(b"%PDF-" + b"0" * dispatch.MAX_PDF_BYTES).decode())
    assert not _dispatch_rows(pid)   # nothing logged for rejected requests


def test_unknown_post_and_rank_and_allowlist():
    assert service.post("/api/dossier/nope/dispatch", json=_payload()).status_code == 404
    pid = _post()["id"]
    r = _client_for("constable_ganganagar").post(f"/api/dossier/{pid}/dispatch", json=_payload())
    assert r.status_code == 403 and "INSPECTOR" in r.json()["detail"]
    assert _client_for("inspector_alwar").post(f"/api/dossier/{pid}/dispatch", json=_payload()).status_code == 200
    with mock.patch.dict(os.environ, {"PRAHARI_DISPATCH_ALLOWED_DOMAINS": "police.rajasthan.gov.in"}):
        assert service.post(f"/api/dossier/{pid}/dispatch", json=_payload()).status_code == 403
        ok = service.post(f"/api/dossier/{pid}/dispatch", json=_payload(recipientEmail="sho.cyber@police.rajasthan.gov.in"))
        assert ok.status_code == 200


def test_filename_is_sanitised():
    assert dispatch.safe_filename("../../etc/passwd") == "etc_passwd.pdf"
    assert dispatch.safe_filename("Report 1.PDF") == "Report_1.PDF"
    assert dispatch.safe_filename("") == "prahari_evidence.pdf"


# --------------------------------------------------------------------------------------- 3. mocked SMTP
class FakeSMTP:
    instances = []

    def __init__(self, host, port, timeout=None, **kw):
        self.host, self.port, self.timeout = host, port, timeout
        self.calls, self.sent = [], []
        FakeSMTP.instances.append(self)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def ehlo(self):
        self.calls.append("ehlo")

    def starttls(self, context=None):
        self.calls.append("starttls")

    def login(self, user, password):
        self.calls.append(("login", user, password))

    def send_message(self, msg):
        self.sent.append(msg)


def test_smtp_dispatch_builds_message_with_pdf_attachment(monkeypatch):
    FakeSMTP.instances.clear()
    monkeypatch.setenv("PRAHARI_SMTP_HOST", "smtp.test.invalid")
    monkeypatch.setenv("PRAHARI_SMTP_USER", "prahari-bot@test.invalid")
    monkeypatch.setenv("PRAHARI_SMTP_PASS", "test-smtp-password")
    monkeypatch.setenv("PRAHARI_SMTP_FROM", "prahari@test.invalid")
    monkeypatch.setattr(dispatch.smtplib, "SMTP", FakeSMTP)
    post = _post()

    r = _client_for("inspector_alwar").post(f"/api/dossier/{post['id']}/dispatch", json=_payload())
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "SENT" and r.json()["mode"] == "smtp"

    smtp = FakeSMTP.instances[-1]
    assert (smtp.host, smtp.port) == ("smtp.test.invalid", 587)
    assert smtp.calls[:2] == ["ehlo", "starttls"]                       # TLS before credentials
    assert ("login", "prahari-bot@test.invalid", "test-smtp-password") in smtp.calls
    msg = email.message_from_bytes(smtp.sent[0].as_bytes())
    assert msg["To"] == "sp.cybercell@example.gov.in" and msg["From"] == "prahari@test.invalid"
    assert msg["Subject"].startswith("[PRAHARI] Evidence ALRT-") and "Alwar" in msg["Subject"]
    parts = list(msg.walk())
    text = next(p for p in parts if p.get_content_type() == "text/plain").get_payload(decode=True).decode()
    for expected in (post["id"], "Alwar", "UPI test.mule@oksbi", post["sha256"], dispatch.sha256_hex(FAKE_PDF),
                     "Urgent: mule account network", "INSPECTOR Vikram Singh Rathore [RJ-CY-4412]", "Section 63"):
        assert expected in text, expected
    attachment = next(p for p in parts if p.get_content_type() == "application/pdf")
    assert attachment.get_filename() == "PRAHARI_Section63_test.pdf"
    assert attachment.get_payload(decode=True) == FAKE_PDF

    row = _dispatch_rows(post["id"])[0]["detail"]
    assert row["status"] == "SENT" and row["mode"] == "smtp" and row["officer"]["badge"] == "RJ-CY-4412"


def test_smtp_failure_returns_502_and_is_audited(monkeypatch):
    class Broken(FakeSMTP):
        def send_message(self, msg):
            raise OSError("connection reset")

    monkeypatch.setenv("PRAHARI_SMTP_HOST", "smtp.test.invalid")
    monkeypatch.setattr(dispatch.smtplib, "SMTP", Broken)
    post = _post()
    r = service.post(f"/api/dossier/{post['id']}/dispatch", json=_payload())
    assert r.status_code == 502 and "connection reset" not in r.text
    row = _dispatch_rows(post["id"])[0]["detail"]
    assert row["status"] == "FAILED" and row["error"] == "OSError"
    assert service.get("/api/audit/verify").json()["ok"] is True


def test_port_465_uses_implicit_tls(monkeypatch):
    used = {}

    class FakeSSL(FakeSMTP):
        def __init__(self, host, port, timeout=None, context=None):
            super().__init__(host, port, timeout)
            used["ssl"] = context is not None

    monkeypatch.setenv("PRAHARI_SMTP_HOST", "smtp.test.invalid")
    monkeypatch.setenv("PRAHARI_SMTP_PORT", "465")
    monkeypatch.setattr(dispatch.smtplib, "SMTP_SSL", FakeSSL)
    post = _post()
    assert service.post(f"/api/dossier/{post['id']}/dispatch", json=_payload()).json()["status"] == "SENT"
    assert used["ssl"] is True and "starttls" not in FakeSMTP.instances[-1].calls


# ------------------------------------------------------------------- officer-edited subject and body
def test_edited_subject_and_body_are_sent_with_sender_and_pdf_hash(monkeypatch):
    FakeSMTP.instances.clear()
    monkeypatch.setenv("PRAHARI_SMTP_HOST", "smtp.test.invalid")
    monkeypatch.setattr(dispatch.smtplib, "SMTP", FakeSMTP)
    post = _post()
    r = _client_for("inspector_alwar").post(f"/api/dossier/{post['id']}/dispatch", json=_payload(
        subject="Sir, Evidence Report\r\nBcc: attacker@evil.test", body="Sir,\n\nThis is the evidence.\n\nRegards"))
    assert r.status_code == 200, r.text
    msg = email.message_from_bytes(FakeSMTP.instances[-1].sent[0].as_bytes())
    assert msg["Bcc"] is None                                   # newline in the subject cannot add a header
    assert msg["Subject"] == "Sir, Evidence Report Bcc: attacker@evil.test"
    text = next(p for p in msg.walk() if p.get_content_type() == "text/plain").get_payload(decode=True).decode()
    assert text.startswith("Sir,\n\nThis is the evidence.")
    assert "INSPECTOR Vikram Singh Rathore" in text and dispatch.sha256_hex(FAKE_PDF) in text
    row = _dispatch_rows(post["id"])[0]["detail"]
    assert row["customBody"] is True and row["subject"].startswith("Sir, Evidence Report")
