"""Channel watchlist (tracking, auto-discovery, live scan) and officer keywords (add, retro-hunt, discovery).

Telegram is never contacted: the preview scraper is replaced with a fake. All data is invented.
"""
import json
import os
import tempfile
import time
from pathlib import Path

_db_dir = tempfile.TemporaryDirectory()
os.environ.setdefault("PRAHARI_DB_PATH", str(Path(_db_dir.name) / "watch.db"))

import pytest
from fastapi.testclient import TestClient

import auth
import classifier
import main
import watchlist

service = TestClient(main.app, headers={"Authorization": "Bearer " + os.environ["PRAHARI_API_TOKEN"]})


def _client_for(username):
    token = service.post("/api/auth/login", json={"username": username, "password": auth.DEMO_PASSWORD}).json()["accessToken"]
    return TestClient(main.app, headers={"Authorization": f"Bearer {token}"})


def _import(rows):
    """Import rows like the PS02 dataset (channel, text, forwarded_from) through the real file endpoint."""
    body = json.dumps({"records": rows}).encode()
    r = service.post("/api/ingest/file", files={"file": ("export.json", body, "application/json")}, data={"platform": "TELEGRAM"})
    assert r.status_code == 200, r.text
    return r.json()


def _channel(handle):
    return next((c for c in service.get("/api/watchlist").json()["channels"] if c["handle"] == handle), None)


def _uid():
    return str(time.time_ns())[-7:]


@pytest.fixture(autouse=True)
def clean_keywords():
    yield
    for k in service.get("/api/keywords").json()["keywords"]:
        if k["active"]:
            service.delete(f"/api/keywords/{k['id']}")


# ----------------------------------------------------------------------------------------------- watchlist
def test_dataset_channels_are_tracked_and_mentions_in_flagged_posts_are_discovered():
    u = _uid()
    _import([
        {"channel": f"@seed_{u}", "text": f"Chitta available 5g, Jaipur delivery. Backup channel t.me/backup_{u} and join @mirror_{u}"},
        {"channel": f"@seed_{u}", "text": f"Good morning all, also follow @news_{u} for cricket scores"},
        {"channel": f"@reseller_{u}", "text": "Desi katta available with 10 raund, Alwar pickup", "forwarded_from": f"@origin_{u}"},
    ])
    seed = _channel(f"@seed_{u}")
    assert seed["status"] == "ACTIVE" and seed["source"] == "DATASET" and seed["postsSeen"] == 2 and seed["flaggedSeen"] == 1
    for name, kind in ((f"@backup_{u}", "t.me link"), (f"@mirror_{u}", "handle")):
        c = _channel(name)
        assert c["status"] == "ACTIVE" and c["source"] == "DISCOVERED" and c["depth"] == 1
        assert c["discoveredFrom"] == f"@seed_{u}" and kind in c["reason"]
    # a mention in an ordinary post only makes a candidate for an officer to approve
    assert _channel(f"@news_{u}")["status"] == "CANDIDATE"
    # forwarded-from links the reseller to the original seller
    origin = _channel(f"@origin_{u}")
    assert origin["status"] == "ACTIVE" and origin["discoveredFrom"] == f"@reseller_{u}"
    links = service.get("/api/watchlist").json()["links"]
    assert {"from": f"@seed_{u}", "to": f"@backup_{u}", "kind": "TME_LINK", "posts": 1, "flaggedPosts": 1} in links
    actions = [e for e in service.get("/api/audit?limit=50").json() if e["action"] == "WATCH_DISCOVERED"]
    assert any(e["detail"]["channel"] == f"@backup_{u}" for e in actions)


def test_discovery_stops_at_max_depth():
    u = _uid()
    _import([{"channel": f"@d0_{u}", "text": f"Chitta available 5g dm, see t.me/d1_{u}"}])
    # d1 is now depth 1; give it a flagged post mentioning d2 (depth 2)
    main.process_and_store_post(f"@d1_{u}", f"MDMA available 10g, more at t.me/d2_{u}", source_type="LIVE_TELEGRAM_PREVIEW", platform="TELEGRAM", log=False)
    main.process_and_store_post(f"@d2_{u}", f"Heroin smack available 5g delivery, t.me/d3_{u}", source_type="LIVE_TELEGRAM_PREVIEW", platform="TELEGRAM", log=False)
    assert _channel(f"@d2_{u}")["depth"] == 2 and _channel(f"@d2_{u}")["status"] == "ACTIVE"
    assert _channel(f"@d3_{u}")["status"] == "CANDIDATE"   # beyond MAX_DEPTH: needs an officer


def test_analyst_notes_and_demo_seeds_are_not_tracked():
    u = _uid()
    service.post("/api/scan/text", json={"text": f"chitta available 5g t.me/note_{u}", "channel": f"@typed_{u}"})
    assert _channel(f"@typed_{u}") is None and _channel(f"@note_{u}") is None


def test_manual_add_status_and_rank_rules():
    u = _uid()
    constable = _client_for("constable_ganganagar")
    r = constable.post("/api/watchlist", json={"handle": f"https://t.me/s/Manual_{u}", "reason": "tip-off"})
    assert r.status_code == 200 and r.json()["handle"] == f"@manual_{u}" and r.json()["source"] == "MANUAL"
    assert constable.post("/api/watchlist", json={"handle": f"@manual_{u}"}).status_code == 422   # already tracked
    assert constable.post("/api/watchlist", json={"handle": "not a channel!"}).status_code == 422
    assert constable.post(f"/api/watchlist/manual_{u}/status", json={"status": "PAUSED"}).json()["status"] == "PAUSED"
    assert constable.post(f"/api/watchlist/manual_{u}/status", json={"status": "REMOVED"}).status_code == 403
    assert _client_for("inspector_alwar").post(f"/api/watchlist/manual_{u}/status", json={"status": "REMOVED"}).status_code == 200
    assert _channel(f"@manual_{u}") is None
    assert service.post("/api/watchlist/nobody_here_x/status", json={"status": "ACTIVE"}).status_code == 404


def test_scan_now_ingests_new_posts_dedups_and_marks_dead_names(monkeypatch):
    u = _uid()
    monkeypatch.setattr(watchlist, "SCAN_GAP_SECONDS", 0)
    pages = {
        f"live_{u}": [{"channel": f"@live_{u}", "raw_text": f"Fresh KYC current account for rent, UPI test.mule{u}@oksbi",
                       "timestamp": "2026-11-28T10:00:00+00:00", "views": "1.2K", "source": "LIVE_TELEGRAM_PREVIEW"}],
        f"person_{u}": [],
    }

    async def fake_scrape(handle, limit=15):
        return pages[handle.lstrip("@").lower()]
    monkeypatch.setattr(main, "scrape_public_telegram_channel", fake_scrape)

    service.post("/api/watchlist", json={"handle": f"@live_{u}"})
    first = service.post("/api/watchlist/scan", json={"handle": f"@live_{u}"}).json()
    assert first["results"][0]["new"] == 1
    second = service.post("/api/watchlist/scan", json={"handle": f"@live_{u}"}).json()
    assert second["results"][0]["new"] == 0 and second["results"][0]["duplicates"] == 1
    c = _channel(f"@live_{u}")
    assert c["lastResult"].startswith("0 new, 1 already stored") and c["flaggedSeen"] == 1
    feed = service.get("/api/feed?limit=500").json()
    assert any(p["channel"] == f"@live_{u}" and p["sourceType"] == "LIVE_TELEGRAM_PREVIEW" for p in feed)

    service.post("/api/watchlist", json={"handle": f"@person_{u}"})
    for _ in range(watchlist.EMPTY_READS_BEFORE_UNREACHABLE):
        service.post("/api/watchlist/scan", json={"handle": f"@person_{u}"})
    assert _channel(f"@person_{u}")["status"] == "UNREACHABLE"


# ------------------------------------------------------------------------------------------------ keywords
def test_officer_keyword_flags_new_messages_and_retro_hunts_old_ones():
    u = _uid()
    word = f"zardax{u}"
    old = service.post("/api/scan/text", json={"text": f"new {word} stock landed tonight", "channel": "@kw_chan"}).json()
    assert old["categories"] == []

    assert _client_for("constable_ganganagar").post("/api/keywords", json={"term": word, "category": "DRUGS", "strength": "ALWAYS"}).status_code == 403
    r = _client_for("inspector_alwar").post("/api/keywords", json={"term": word, "category": "DRUGS", "strength": "ALWAYS", "note": "informant tip"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["keyword"]["addedBy"].startswith("INSPECTOR Vikram Singh Rathore")
    assert body["retroHunt"]["matches"] >= 1 and body["retroHunt"]["previouslyUnflagged"] >= 1
    assert any(m["postId"] == old["id"] for m in body["retroHunt"]["sample"])
    # the stored record itself is unchanged (append-only evidence)
    assert service.get(f"/api/dossier/{old['id']}").json()["categories"] == []

    new = service.post("/api/scan/text", json={"text": f"{word} ready again tonight", "channel": "@kw_chan"}).json()
    assert new["categories"] == ["DRUGS"] and word in new["matchedSlang"]

    assert service.post("/api/keywords", json={"term": word.upper(), "category": "DRUGS", "strength": "STRONG"}).status_code == 422
    assert service.post("/api/keywords", json={"term": "x", "category": "DRUGS"}).status_code == 422
    assert service.post("/api/keywords", json={"term": "valid term", "category": "SPORTS"}).status_code == 422
    assert service.post("/api/keywords", json={"term": "valid term", "category": "DRUGS", "strength": "HUGE"}).status_code == 422

    kid = body["keyword"]["id"]
    assert _client_for("constable_ganganagar").delete(f"/api/keywords/{kid}").status_code == 403
    assert service.delete(f"/api/keywords/{kid}").status_code == 200
    again = service.post("/api/scan/text", json={"text": f"{word} ready once more", "channel": "@kw_chan"}).json()
    assert again["categories"] == []
    actions = {e["action"] for e in service.get("/api/audit?limit=60").json()}
    assert {"KEYWORD_ADD", "KEYWORD_REMOVE"} <= actions


def test_strong_keyword_needs_sale_context_like_builtin_slang():
    word = f"neelkanth{_uid()}"
    service.post("/api/keywords", json={"term": word, "category": "DRUGS", "strength": "STRONG"})
    assert classifier.classify_text(f"{word} temple visit")["categories"] == []
    assert classifier.classify_text(f"{word} available 5g dm")["categories"] == ["DRUGS"]


def test_keyword_survives_restart(tmp_path):
    import subprocess, sys, textwrap
    env = {**os.environ, "PRAHARI_DB_PATH": str(tmp_path / "kw.db")}
    script = textwrap.dedent("""
        import os, sys, json
        from fastapi.testclient import TestClient
        import main
        c = TestClient(main.app, headers={"Authorization": "Bearer " + os.environ["PRAHARI_API_TOKEN"]})
        if sys.argv[1] == "add":
            c.post("/api/keywords", json={"term": "phantomleaf", "category": "DRUGS", "strength": "ALWAYS"})
        print(json.dumps(main.classify_text("phantomleaf")["categories"]))
    """)
    run = lambda arg: subprocess.run([sys.executable, "-c", script, arg], cwd=Path(__file__).parent, env=env,
                                     capture_output=True, text=True, check=True).stdout.strip().splitlines()[-1]
    assert run("add") == '["DRUGS"]'
    assert run("check") == '["DRUGS"]'


def test_suggestions_find_new_slang_and_missed_posts():
    u = _uid()
    code = "bluemoon" + "".join(chr(97 + int(d)) for d in u)   # letters only, unique per run
    phone = f"90000{u[-5:]}"
    rows = [{"channel": f"@sg_{u}", "text": f"chitta available 5g, ask for {code} special, call {phone}"},
            {"channel": f"@sg2_{u}", "text": f"MDMA 10g available, {code} quality, delivery Jaipur"},
            {"channel": f"@sg_{u}", "text": f"heroin smack available 5g {code} dm"},
            # not flagged by the rules, but same phone as a flagged post: a "missed" message
            {"channel": f"@other_{u}", "text": f"{code} restock tonight, whatsapp {phone}"}]
    rows += [{"channel": f"@normal_{u}", "text": f"Cricket match tonight at stadium {i}, tickets at counter"} for i in range(6)]
    _import(rows)
    res = service.get("/api/keywords/suggestions?limit=50").json()
    terms = {s["term"]: s for s in res["suggestions"]}
    assert code in terms and terms[code]["suggestedCategory"] in ("DRUGS",) and terms[code]["flaggedPosts"] >= 3
    assert "cricket" not in terms and "chitta" not in terms
    assert any(phone in "".join(m["sharedIdentifiers"]) for m in res["missedPosts"])

    assert service.post("/api/keywords/suggestions/dismiss", json={"term": code}).status_code == 200
    terms_after = {s["term"] for s in service.get("/api/keywords/suggestions?limit=50").json()["suggestions"]}
    assert code not in terms_after
    # approving a suggestion = adding it as a keyword (source SUGGESTION); it then disappears from suggestions
    r = service.post("/api/keywords", json={"term": code, "category": "DRUGS", "strength": "STRONG", "source": "SUGGESTION"})
    assert r.status_code == 200 and r.json()["keyword"]["source"] == "SUGGESTION"


def test_display_name_channels_and_live_reading_rules():
    u = _uid()
    a = "".join(chr(97 + int(d)) for d in u)
    _import([
        {"channel": f"Current Account Rent | High Limit {a}", "text": "Fresh KYC current account kit available for rent, escrow via test.pay@oksbi"},
        {"channel": f"All Services 24x7 {a} 💯", "text": "Current account kit for rent, DM", "forwarded_from": f"Current Account Rent | High Limit {a}"},
        {"channel": f"@feed_{u}", "text": f"Chitta available 5g, backup t.me/hop_{u}"},
    ])
    name_key = f"current account rent high limit {a}"
    src = _channel(name_key)
    assert src and src["hasUsername"] is False and src["url"] is None and src["live"] is False
    assert src["displayName"].startswith("Current Account Rent")
    # the forward's display name resolves to the same tracked channel, not a new one
    links = service.get("/api/watchlist").json()["links"]
    assert {"from": f"all services 24x7 {a}", "to": name_key, "kind": "FORWARDED_FROM", "posts": 1, "flaggedPosts": 1} in links
    # nothing from imported data is read live automatically, discovered handles included
    assert _channel(f"@feed_{u}")["live"] is False and _channel(f"@hop_{u}")["live"] is False
    assert f"feed_{u}" not in watchlist.due_channels(main.DB_PATH, 500)
    assert service.post("/api/watchlist/scan", json={"handle": f"@hop_{u}"}).status_code == 409

    constable = _client_for("constable_ganganagar")
    assert constable.post(f"/api/watchlist/hop_{u}/live", json={"live": True}).status_code == 403
    inspector = _client_for("inspector_alwar")
    assert inspector.post(f"/api/watchlist/{name_key}/live", json={"live": True}).status_code == 422   # no @username
    r = inspector.post(f"/api/watchlist/hop_{u}/live", json={"live": True})
    assert r.status_code == 200 and r.json()["live"] is True
    assert f"hop_{u}" in watchlist.due_channels(main.DB_PATH, 500)
    # manual additions are live straight away
    service.post("/api/watchlist", json={"handle": f"@hand_{u}"})
    assert _channel(f"@hand_{u}")["live"] is True
