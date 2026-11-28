"""POST /api/scan/batch: link normalisation, private-link skipping, limits, and live streaming over /ws/stream.

Telegram is never contacted: the public-preview scraper is replaced with a fake.
"""
import asyncio
import os
import tempfile
import time
from pathlib import Path

_db_dir = tempfile.TemporaryDirectory()
os.environ.setdefault("PRAHARI_DB_PATH", str(Path(_db_dir.name) / "batch.db"))

import pytest
from fastapi.testclient import TestClient

import main
import telegram_api

TOKEN = os.environ["PRAHARI_API_TOKEN"]
AUTH = {"Authorization": "Bearer " + TOKEN}


@pytest.fixture(autouse=True)
def fake_preview(monkeypatch):
    calls = []

    async def fake_scrape(handle, limit=15):
        calls.append((handle, limit))
        await asyncio.sleep(0.01)
        if handle == "broken_chan":
            raise main.TelegramPreviewError("HTTP 404")
        stamp = time.time_ns()
        return [{"channel": f"@{handle}", "raw_text": f"chitta available 5g dm fast delivery {handle} {stamp}",
                 "timestamp": None, "views": "10", "source": "LIVE_TELEGRAM_PREVIEW"}]

    monkeypatch.setattr(main, "scrape_public_telegram_channel", fake_scrape)
    monkeypatch.setattr(telegram_api, "configured", lambda: False)
    monkeypatch.setattr(main, "BATCH_STAGGER_SECONDS", 0)
    main._BATCH["task"] = None
    return calls


def _stream_until_done(client, body):
    """Open the live stream, start a batch, and collect every message until BATCH_DONE."""
    with client.websocket_connect("/ws/stream") as ws:
        ws.send_json({"type": "auth", "token": TOKEN})
        assert ws.receive_json()["type"] == "AUTH_OK"
        res = client.post("/api/scan/batch", json=body)
        assert res.status_code == 200, res.text
        messages = []
        while True:
            m = ws.receive_json()
            messages.append(m)
            if m["type"] == "BATCH_DONE":
                return res.json(), messages


def test_batch_normalises_dedupes_and_skips_private_links(fake_preview):
    u = str(time.time_ns())[-6:]
    body = {"channels": [f"https://t.me/alpha_{u}", f"t.me/alpha_{u}", f"@beta_{u}", f"gamma_{u}",
                         "https://t.me/+AbCdEfGhIjK", "t.me/joinchat/AbCdEf", "https://t.me/c/1234567890/5",
                         "not a channel at all"], "limit": 7}
    with TestClient(main.app, headers=AUTH) as client:
        start, messages = _stream_until_done(client, body)

    assert start["status"] == "SCANNING"
    assert start["accepted"] == 3
    assert start["channels"] == [f"@alpha_{u}", f"@beta_{u}", f"@gamma_{u}"]
    assert len(start["skippedPrivate"]) == 3
    assert start["skippedInvalid"] == ["not a channel at all"]
    assert sorted(h for h, _ in fake_preview) == sorted([f"alpha_{u}", f"beta_{u}", f"gamma_{u}"])
    assert all(limit == 7 for _, limit in fake_preview)

    intercepts = [m for m in messages if m["type"] == "NEW_INTERCEPT"]
    statuses = [m for m in messages if m["type"] == "CHANNEL_STATUS"]
    assert len(intercepts) == 3
    assert {m["channel"] for m in statuses if m["status"] == "active"} == set(start["channels"])
    assert all(m["batchId"] == start["batchId"] for m in statuses)
    done = messages[-1]
    assert done["newPosts"] == 3 and done["failed"] == []


def test_failed_channel_is_reported_and_does_not_stop_the_batch():
    u = str(time.time_ns())[-6:]
    with TestClient(main.app, headers=AUTH) as client:
        _, messages = _stream_until_done(client, {"channels": ["@broken_chan", f"@ok_chan_{u}"]})
    status = {m["channel"]: m for m in messages if m["type"] == "CHANNEL_STATUS" and m["status"] != "scanning"}
    assert status["@broken_chan"]["status"] == "error"
    assert status[f"@ok_chan_{u}"]["status"] == "active"
    assert messages[-1]["failed"] == ["@broken_chan"]


def test_rescanning_the_same_channel_does_not_duplicate_posts(monkeypatch):
    async def same_post(handle, limit=15):
        return [{"channel": f"@{handle}", "raw_text": "fixed text chitta available 5g dm", "timestamp": None,
                 "views": "1", "source": "LIVE_TELEGRAM_PREVIEW"}]
    monkeypatch.setattr(main, "scrape_public_telegram_channel", same_post)
    with TestClient(main.app, headers=AUTH) as client:
        _stream_until_done(client, {"channels": ["@repeat_chan"]})
        _, again = _stream_until_done(client, {"channels": ["@repeat_chan"]})
    assert not [m for m in again if m["type"] == "NEW_INTERCEPT"]
    assert again[-1]["newPosts"] == 0


def test_limits_and_empty_input():
    client = TestClient(main.app, headers=AUTH)
    too_many = {"channels": [f"@chan_number_{i}" for i in range(51)]}
    r = client.post("/api/scan/batch", json=too_many)
    assert r.status_code == 422 and "limit is 50" in r.json()["detail"]
    assert client.post("/api/scan/batch", json={"channels": ["t.me/+private"]}).status_code == 422
    assert client.post("/api/scan/batch", json={"channels": ["@ok_chan"], "limit": 99}).status_code == 422


def test_a_second_batch_is_refused_while_one_runs():
    main._BATCH["task"] = object()   # pretend one is running
    try:
        r = TestClient(main.app, headers=AUTH).post("/api/scan/batch", json={"channels": ["@ok_chan"]})
        assert r.status_code == 409
    finally:
        main._BATCH["task"] = None


def test_batch_scan_needs_a_token():
    r = TestClient(main.app).post("/api/scan/batch", json={"channels": ["@ok_chan"]})
    assert r.status_code == 401
