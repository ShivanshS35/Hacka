"""GET /api/dossier/{id}/summary: deterministic, cited sentences and the referenced records."""
import hashlib
import os
import re
import tempfile
import time
from pathlib import Path

_db_dir = tempfile.TemporaryDirectory()
os.environ.setdefault("PRAHARI_DB_PATH", str(Path(_db_dir.name) / "summary.db"))

from fastapi.testclient import TestClient

import factual_summary
import main

service = TestClient(main.app, headers={"Authorization": "Bearer " + os.environ["PRAHARI_API_TOKEN"]})


def _scan(text, channel, district="jaipur"):
    return service.post("/api/scan/text", json={"text": f"{text} {time.time_ns()}", "channel": channel, "districtId": district}).json()


def test_summary_cites_every_sentence_and_links_shared_identifiers():
    u = str(time.time_ns())[-6:]
    upi = f"sum{u}@okaxis"
    target = _scan(f"chitta available 5g Jaipur, advance to {upi}", "@sum_a")
    other1 = _scan(f"current account kit for rent, pay {upi}", "@sum_b", "kota")
    other2 = _scan(f"charas maal ready, gpay {upi}", "@sum_c", "alwar")
    _scan("unrelated chitta post call 9000011111", "@sum_d")

    s = service.get(f"/api/dossier/{target['id']}/summary").json()
    assert 4 <= len(s["sentences"]) <= 6
    known = {target["id"], other1["id"], other2["id"]}
    for sent in s["sentences"]:
        cites = re.findall(r"\[([^\]]+)\]$", sent["text"]) or re.findall(r"\[([^\]]+)\]", sent["text"])
        assert cites and set(sent["citations"]) <= known, sent
        assert sent["text"].endswith("]")
    linked = next(x for x in s["sentences"] if "also appears" in x["text"])
    assert upi in linked["text"] and set(linked["citations"]) == {other1["id"], other2["id"]}
    assert s["summarySha256"] == hashlib.sha256(s["summaryText"].encode()).hexdigest()
    assert [r["id"] for r in s["records"]][0] == target["id"]
    assert {r["id"] for r in s["records"]} == known
    assert all(len(r["sha256"]) == 64 and r["text"] for r in s["records"])
    assert s["mode"] == "deterministic"


def test_summary_without_identifiers_still_has_four_sentences():
    post = _scan("plain message with no identifiers at all", "@sum_plain")
    s = service.get(f"/api/dossier/{post['id']}/summary").json()
    assert len(s["sentences"]) >= 4
    assert any("No phone number" in x["text"] for x in s["sentences"])


def test_generic_shared_identifiers_are_not_used_for_linking():
    post = {"id": "p1", "channel": "@a", "entities": {"phones": ["1800 180 1234"], "upis": [], "handles": [], "wallets": [], "bankAccounts": []},
            "sharedIdentifiers": [{"value": "1800 180 1234"}], "sha256": "0" * 64, "rawText": "x"}
    other = {**post, "id": "p2"}
    s = factual_summary.build_summary(post, [post, other])
    assert not any("also appears" in x["text"] for x in s["sentences"])
    assert [r["id"] for r in s["records"]] == ["p1"]


def test_summary_404_and_needs_a_token():
    assert service.get("/api/dossier/post_missing/summary").status_code == 404
    assert TestClient(main.app).get("/api/dossier/post_missing/summary").status_code == 401
