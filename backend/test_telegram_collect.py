"""Channel-list import, the Telegram API (Telethon) collector, and the watchlist schema upgrade.

Telegram is never contacted: Telethon's client and the web-preview scraper are replaced with fakes.
"""
import asyncio
import datetime
import io
import os
import sqlite3
import tempfile
import time
from pathlib import Path

_db_dir = tempfile.TemporaryDirectory()
os.environ.setdefault("PRAHARI_DB_PATH", str(Path(_db_dir.name) / "collect.db"))

import pytest
from fastapi.testclient import TestClient

import auth
import main
import telegram_api
import watchlist

service = TestClient(main.app, headers={"Authorization": "Bearer " + os.environ["PRAHARI_API_TOKEN"]})


def _client_for(username):
    token = service.post("/api/auth/login", json={"username": username, "password": auth.DEMO_PASSWORD}).json()["accessToken"]
    return TestClient(main.app, headers={"Authorization": f"Bearer {token}"})


def _uid():
    return "".join(chr(97 + int(d)) for d in str(time.time_ns())[-7:])


def _channel(handle):
    return next((c for c in service.get("/api/watchlist").json()["channels"] if c["handle"] == handle), None)


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    async def fake_scrape(handle, limit=15):
        return []
    monkeypatch.setattr(main, "scrape_public_telegram_channel", fake_scrape)
    monkeypatch.setattr(watchlist, "SCAN_GAP_SECONDS", 0)


# ------------------------------------------------------------------------------------------ list parsing
def test_parse_channel_list_accepts_links_names_and_skips_invites():
    text = """# seed list from the organisers
https://t.me/Alpha_Channel
t.me/s/beta_channel
@gamma_channel
telegram.me/delta_channel   # trailing comment
epsilon_channel, zeta_channel
https://t.me/+AbCdEfGhIjK
https://t.me/joinchat/XyZ123
https://t.me/alpha_channel
not a channel !!!
"""
    out = watchlist.parse_channel_list(text)
    assert out["channels"] == ["alpha_channel", "beta_channel", "gamma_channel", "delta_channel", "epsilon_channel", "zeta_channel"]
    reasons = {s["line"]: s["reason"] for s in out["skipped"]}
    assert "invite" in reasons[7] and "invite" in reasons[8] and "not a public channel" in reasons[10]
    with pytest.raises(ValueError):
        watchlist.parse_channel_list("@a_channel\n" * (watchlist.MAX_LIST_LINES + 1))


def test_import_list_endpoint_tracks_channels_and_starts_reading(monkeypatch):
    u = _uid()
    started = []
    real_cycle = main.SCANNER.run_cycle

    async def spy(handles=None, limit=watchlist.SCAN_BATCH):
        started.append(list(handles or []))
        return await real_cycle(handles, limit)
    monkeypatch.setattr(main.SCANNER, "run_cycle", spy)

    body = f"https://t.me/list_a_{u}\n@list_b_{u}\nt.me/+privateinvite\n".encode()
    files = {"file": ("channels.txt", body, "text/plain")}
    assert _client_for("constable_ganganagar").post("/api/watchlist/import-list", files=files).status_code == 403
    r = _client_for("inspector_alwar").post("/api/watchlist/import-list", files=files)
    assert r.status_code == 200, r.text
    res = r.json()
    assert res["added"] == [f"@list_a_{u}", f"@list_b_{u}"] and len(res["skipped"]) == 1
    assert res["readingStarted"] is True and res["collector"] == "public_preview"
    assert started and set(started[0]) == {f"list_a_{u}", f"list_b_{u}"}
    c = _channel(f"@list_a_{u}")
    assert c["source"] == "MANUAL" and c["live"] is True and c["reason"] == "from list channels.txt"
    again = service.post("/api/watchlist/import-list", files={"file": ("channels.txt", body, "text/plain")}).json()
    assert again["added"] == [] and set(again["alreadyTracked"]) == {f"@list_a_{u}", f"@list_b_{u}"}
    assert service.post("/api/watchlist/import-list", files={"file": ("x.txt", b"nothing useful here !!", "text/plain")}).status_code == 422
    assert any(e["action"] == "WATCH_IMPORT_LIST" for e in service.get("/api/audit?limit=30").json())


# -------------------------------------------------------------------------------- Telegram API path
def _fake_fetch_factory(u, calls):
    async def fake_fetch(handle, min_id=0, limit=200):
        calls.append((handle, min_id))
        msgs = [] if min_id >= 12 else [
            {"messageId": 11, "url": f"https://t.me/api_{u}/11", "date": "2026-11-28T09:00:00+00:00", "editedAt": None,
             "text": f"Fresh KYC current account kit for rent, UPI kit.{u}@oksbi, backup t.me/apibackup_{u}",
             "views": 4210, "forwards": 37, "replies": 5, "author": "Admin Raj", "forwardedFrom": None,
             "mediaType": "photo", "links": [f"https://t.me/apibackup_{u}"], "mentions": []},
            {"messageId": 12, "url": f"https://t.me/api_{u}/12", "date": "2026-11-28T10:00:00+00:00", "editedAt": None,
             "text": "Good morning everyone, service resumes at 10", "views": 1000, "forwards": 0, "replies": 0,
             "author": None, "forwardedFrom": f"@origin_{u}", "mediaType": None, "links": [], "mentions": []},
        ]
        return {"profile": {"id": 777, "username": f"api_{u}", "title": f"API Test Channel {u}",
                            "about": f"Bulk kits. Backup: t.me/about_{u} DM for rates", "subscribers": 15400,
                            "createdAt": "2025-01-02T00:00:00+00:00", "type": "channel", "verified": False,
                            "scam": False, "fake": False, "linkedChatId": None},
                "messages": msgs, "skippedMediaOnly": 3}
    return fake_fetch


def test_telegram_api_read_stores_metadata_profile_and_follows_links(monkeypatch):
    u = _uid()
    calls = []
    monkeypatch.setattr(telegram_api, "configured", lambda: True)
    monkeypatch.setattr(telegram_api.COLLECTOR, "fetch", _fake_fetch_factory(u, calls))
    service.post("/api/watchlist", json={"handle": f"@api_{u}"})
    assert service.get("/api/watchlist").json()["scanner"]["collector"] == "telegram_api"

    first = service.post("/api/watchlist/scan", json={"handle": f"@api_{u}"}).json()["results"][0]
    assert first["new"] == 2 and calls[-1] == (f"api_{u}", 0)
    feed = [p for p in service.get("/api/feed?limit=500").json() if p["channel"] == f"@api_{u}"]
    flagged = next(p for p in feed if p["categories"])
    assert flagged["sourceType"] == "TELEGRAM_API" and flagged["sourceReference"] == f"https://t.me/api_{u}/11"
    assert flagged["sourceTimestamp"].startswith("2026-11-28T09:00:00")
    t = flagged["telegram"]
    assert t["views"] == 4210 and t["forwards"] == 37 and t["replies"] == 5 and t["mediaType"] == "photo"
    assert flagged["author"] == "Admin Raj" and flagged["channelSubscribers"] == "15400"
    assert f"kit.{u}@oksbi" in flagged["entities"]["upis"]

    c = _channel(f"@api_{u}")
    assert c["title"] == f"API Test Channel {u}" and c["subscribers"] == 15400 and c["about"].startswith("Bulk kits")
    assert c["lastMessageId"] == 12 and c["profile"]["type"] == "channel"
    # t.me link in a flagged post -> followed automatically; forward origin of an unflagged post -> review
    assert _channel(f"@apibackup_{u}")["status"] == "ACTIVE" and _channel(f"@apibackup_{u}")["live"] is True
    assert _channel(f"@origin_{u}")["status"] == "CANDIDATE"
    # link in the description of a channel with flagged posts -> followed
    about = _channel(f"@about_{u}")
    assert about["status"] == "ACTIVE" and "description" in about["reason"]

    second = service.post("/api/watchlist/scan", json={"handle": f"@api_{u}"}).json()["results"][0]
    assert calls[-1] == (f"api_{u}", 12) and second["new"] == 0   # incremental: only messages after #12


def test_telegram_api_errors_are_reported_not_raised(monkeypatch):
    u = _uid()
    monkeypatch.setattr(telegram_api, "configured", lambda: True)

    async def broken(handle, min_id=0, limit=200):
        raise telegram_api.CollectorError(f"@{handle} is a person's account, not a channel or group")
    monkeypatch.setattr(telegram_api.COLLECTOR, "fetch", broken)
    service.post("/api/watchlist", json={"handle": f"@person_{u}"})
    res = service.post("/api/watchlist/scan", json={"handle": f"@person_{u}"}).json()["results"][0]
    assert "person's account" in res["error"]
    assert "person's account" in _channel(f"@person_{u}")["lastResult"]


def test_collector_maps_telethon_objects(monkeypatch):
    """Drive TelethonCollector.fetch with a fake Telethon client built from real Telethon types."""
    from telethon.tl.types import (Channel, ChatPhotoEmpty, MessageEntityMention, MessageEntityTextUrl,
                                   MessageEntityUrl, MessageFwdHeader, PeerChannel)

    chan = Channel(id=4242, title="Fake Kit Store", photo=ChatPhotoEmpty(), date=datetime.datetime(2025, 1, 1, tzinfo=datetime.timezone.utc),
                   username="fake_kit_store", access_hash=1, broadcast=True, verified=False, scam=True)
    origin = Channel(id=99, title="Origin Shop", photo=ChatPhotoEmpty(), date=chan.date, username="origin_shop", access_hash=2)
    text = "Kits ready t.me/x_backup and @x_mirror"

    class Msg:
        def __init__(self, mid, message, **kw):
            self.id, self.message, self.date = mid, message, datetime.datetime(2026, 11, 28, 9, mid, tzinfo=datetime.timezone.utc)
            self.views, self.forwards, self.edit_date, self.post_author = 50 + mid, mid, None, None
            self.replies = type("R", (), {"replies": 2})()
            self.entities = kw.get("entities")
            self.fwd_from = kw.get("fwd_from")
            self.photo = kw.get("photo")
            self.media = kw.get("media")
            self.video = self.voice = self.sticker = self.document = self.web_preview = None
            self.sender_id, self.from_id = None, None

    msgs = [
        Msg(2, text, entities=[MessageEntityUrl(offset=11, length=13), MessageEntityMention(offset=29, length=9),
                               MessageEntityTextUrl(offset=0, length=4, url="https://t.me/x_hidden")],
            photo=object(), media=object()),
        Msg(3, "forwarded ad", fwd_from=MessageFwdHeader(date=chan.date, from_id=PeerChannel(99))),
        Msg(4, "", media=object()),   # photo without caption: skipped but counted
    ]

    class FakeClient:
        def is_connected(self):
            return True

        async def get_entity(self, x):
            return origin if isinstance(x, PeerChannel) else chan

        async def __call__(self, req):
            full = type("F", (), {"about": "Backup: t.me/x_about", "participants_count": 900, "linked_chat_id": None})()
            return type("Res", (), {"full_chat": full})()

        async def iter_messages(self, entity, limit=None, min_id=0):
            for m in reversed(msgs):
                if m.id > min_id:
                    yield m

    col = telegram_api.TelethonCollector()
    col._client = FakeClient()
    out = asyncio.run(col.fetch("fake_kit_store"))
    p = out["profile"]
    assert p["title"] == "Fake Kit Store" and p["subscribers"] == 900 and p["about"] == "Backup: t.me/x_about"
    assert p["scam"] is True and p["type"] == "channel" and p["createdAt"].startswith("2025-01-01")
    assert out["skippedMediaOnly"] == 1 and [m["messageId"] for m in out["messages"]] == [2, 3]
    m2, m3 = out["messages"]
    assert m2["url"] == "https://t.me/fake_kit_store/2" and m2["views"] == 52 and m2["replies"] == 2
    assert m2["mediaType"] == "photo" and "t.me/x_backup" in m2["links"] and "https://t.me/x_hidden" in m2["links"]
    assert m2["mentions"] == ["@x_mirror"]
    assert m3["forwardedFrom"] == "@origin_shop"


# --------------------------------------------------------------------------------------- schema upgrade
def test_existing_watchlist_table_gets_new_columns(tmp_path):
    db = tmp_path / "old.db"
    with sqlite3.connect(db) as conn:   # the table exactly as the previous release created it
        conn.execute("""CREATE TABLE watch_channels (handle TEXT PRIMARY KEY, status TEXT NOT NULL, source TEXT NOT NULL,
            depth INTEGER NOT NULL DEFAULT 0, discovered_from TEXT, discovered_post_id TEXT, reason TEXT, added_by TEXT,
            added_at TEXT NOT NULL, last_scanned_at TEXT, last_result TEXT, empty_reads INTEGER NOT NULL DEFAULT 0,
            posts_seen INTEGER NOT NULL DEFAULT 0, flagged_seen INTEGER NOT NULL DEFAULT 0,
            live INTEGER NOT NULL DEFAULT 0, display TEXT)""")
        conn.execute("INSERT INTO watch_channels (handle, status, source, added_at) VALUES ('old_one', 'ACTIVE', 'MANUAL', 'x')")
    watchlist.init_tables(db)
    watchlist.init_tables(db)   # idempotent
    with sqlite3.connect(db) as conn:
        cols = {r[1] for r in conn.execute("PRAGMA table_info(watch_channels)")}
    assert {"last_message_id", "title", "about", "subscribers", "profile_json", "profile_at"} <= cols
    assert watchlist.last_message_id(db, "old_one") == 0


def test_track_all_candidates_and_numeric_ids(monkeypatch):
    u = _uid()
    # three candidates: mentions in unflagged posts from a live channel
    for i in range(3):
        main.process_and_store_post(f"@cand_src_{u}", f"Good morning, also see t.me/cand{i}_{u} for news {u}{i}",
                                    source_type="LIVE_TELEGRAM_PREVIEW", platform="TELEGRAM", log=False)
    assert _channel(f"@cand0_{u}")["status"] == "CANDIDATE"
    read = []

    async def spy(handles=None, limit=watchlist.SCAN_BATCH):
        read.append(list(handles or []))
        return {}
    monkeypatch.setattr(main.SCANNER, "run_cycle", spy)

    assert _client_for("constable_ganganagar").post("/api/watchlist/approve-candidates", json={}).status_code == 403
    one = service.post("/api/watchlist/approve-candidates", json={"handles": [f"@cand0_{u}"]}).json()
    assert one["approved"] == [f"@cand0_{u}"] and _channel(f"@cand1_{u}")["status"] == "CANDIDATE"
    monkeypatch.setattr(watchlist, "MAX_CHANNELS", 10_000)
    res = _client_for("inspector_alwar").post("/api/watchlist/approve-candidates", json={}).json()
    assert {f"@cand1_{u}", f"@cand2_{u}"} <= set(res["approved"]) and res["stillToReview"] == 0
    assert res["readingStarted"] is True and f"cand1_{u}" in read[-1]
    c = _channel(f"@cand2_{u}")
    assert c["status"] == "ACTIVE" and c["live"] is True

    # the cap is respected
    for i in range(3):
        main.process_and_store_post(f"@cap_src_{u}", f"hello see t.me/cap{i}_{u} {u}{i}", source_type="LIVE_TELEGRAM_PREVIEW",
                                    platform="TELEGRAM", log=False)
    tracked = sum(1 for ch in service.get("/api/watchlist").json()["channels"] if ch["status"] in ("ACTIVE", "PAUSED", "UNREACHABLE"))
    monkeypatch.setattr(watchlist, "MAX_CHANNELS", tracked + 1)
    capped = service.post("/api/watchlist/approve-candidates", json={}).json()
    assert len(capped["approved"]) == 1 and capped["limitReached"] is True

    parsed = watchlist.parse_channel_list("https://t.me/-1004460715242\nt.me/c/1003612816395/12\n-1003774194563\n@fine_name")
    assert parsed["channels"] == ["fine_name"]
    assert all("numeric channel ID" in s["reason"] for s in parsed["skipped"]) and len(parsed["skipped"]) == 3
