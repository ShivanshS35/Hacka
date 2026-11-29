"""GET /api/entity/{value}/fingerprint counts every stored post, not just the newest ones."""
import os
import tempfile
import time
from pathlib import Path

_db_dir = tempfile.TemporaryDirectory()
os.environ.setdefault("PRAHARI_DB_PATH", str(Path(_db_dir.name) / "fp.db"))

from fastapi.testclient import TestClient

import fingerprint
import main

service = TestClient(main.app, headers={"Authorization": "Bearer " + os.environ["PRAHARI_API_TOKEN"]})


def test_fingerprint_counts_all_posts_sharing_an_identifier():
    u = str(time.time_ns())[-6:]
    upi = f"fp{u}@okaxis"
    service.post("/api/scan/text", json={"text": f"chitta available 5g Jaipur pay {upi} {u}a", "channel": "@fp_a", "districtId": "jaipur"})
    service.post("/api/scan/text", json={"text": f"current account kit rent pay {upi} bank 123456789012 {u}b", "channel": "@fp_b", "districtId": "kota"})
    r = service.get(f"/api/entity/{upi}/fingerprint").json()
    assert r["raw"]["mentions"] == 2 and r["raw"]["districts"] == 2
    assert r["raw"]["financialLinks"] == 1                      # the bank account, not the UPI itself
    assert 0 <= r["normalised"]["mentions"] <= 100 and r["postsSearched"] >= 2


def test_unknown_identifier_is_all_zero_without_division_errors():
    r = fingerprint.compute("nobody@nowhere", [])
    assert r["raw"]["mentions"] == 0 and r["normalised"]["avgConfidence"] == 0 and r["dominantCategory"] is None
    assert r["allAxesEqual"] is True


def test_phone_formats_match():
    post = {"id": "p", "channel": "@c", "entities": {"phones": ["+91 98765-43210"]}, "categories": ["DRUGS"], "confidence": 0.9}
    assert fingerprint.compute("9876543210", [post])["raw"]["mentions"] == 1


def test_needs_a_token():
    assert TestClient(main.app).get("/api/entity/x/fingerprint").status_code == 401
