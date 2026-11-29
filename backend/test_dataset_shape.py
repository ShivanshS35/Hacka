"""Uploaded tables that are not posts: described, channels offered, never turned into invented posts."""
import io
import os
import tempfile
import time
from pathlib import Path

_db_dir = tempfile.TemporaryDirectory()
os.environ.setdefault("PRAHARI_DB_PATH", str(Path(_db_dir.name) / "shape.db"))

from fastapi.testclient import TestClient

import main

service = TestClient(main.app, headers={"Authorization": "Bearer " + os.environ["PRAHARI_API_TOKEN"]})

# Same shape as PS02_demo_data/05_reference/real_reported_channels.csv (invented rows).
REFERENCE_CSV = (
    "name_as_reported,platform,trade_type,details,reported_by,source_url\n"
    'Some Channel,Telegram channel,exam leak,"~18,617 subscribers at time of report",Agency report,https://news.example.com/a\n'
    '@printshop_test (linked site x[.]site),Telegram channel,fake documents,"167,000+ fake documents",Research firm,https://news.example.com/b\n'
    "(unnamed) group,Telegram groups,drugs,City case,Paper,https://news.example.com/c\n"
)


def _upload(name, body, **form):
    return service.post("/api/ingest/file", files={"file": (name, io.BytesIO(body.encode()), "text/csv")}, data=form)


def _feed_size():
    return len(service.get("/api/feed?limit=5000").json())


def test_reference_list_is_described_not_imported_and_channels_are_offered():
    before = _feed_size()
    r = _upload("real_reported_channels.csv", REFERENCE_CSV)
    assert r.status_code == 422
    d = r.json()["detail"]
    assert d["code"] == "NOT_POSTS" and d["looksLike"] == "reference_list"
    assert d["channels"] == ["@printshop_test"]          # @handle in a cell; words like "Telegram" are not channels
    assert d["textColumnChoosable"] is False
    assert "details" in d["columns"] and "not a set of posts" in d["message"]
    assert _feed_size() == before


def test_reference_list_refuses_a_chosen_text_column():
    r = _upload("real_reported_channels.csv", REFERENCE_CSV, text_column="details")
    assert r.status_code == 422 and "cannot be imported as posts" in r.json()["detail"]["message"]


def test_channel_list_is_recognised_with_private_links_counted():
    body = "channel,notes\nhttps://t.me/alpha_list_chan,seen in ad\nt.me/+PrivateInvite123,private\n@beta_list_chan,\n"
    d = _upload("channels.csv", body).json()["detail"]
    assert d["looksLike"] == "channel_list"
    assert d["channels"] == ["@alpha_list_chan", "@beta_list_chan"] and d["privateLinks"] == 1


def test_other_text_column_names_import_directly():
    u = time.time_ns()
    r = _upload("ig_export.csv", f"username,caption_url,content\n@seller_ig,x,chitta available 5g dm {u}\n")
    assert r.status_code == 200, r.text
    assert r.json()["ingested_count"] == 1 and r.json()["records"][0]["rawText"].startswith("chitta available")


def test_officer_can_choose_the_text_column_of_a_plain_table():
    u = time.time_ns()
    body = f"id,remark\n1,desi katta available Alwar pickup {u}\n"
    first = _upload("plain.csv", body)
    assert first.status_code == 422 and first.json()["detail"]["textColumnChoosable"] is True
    r = _upload("plain.csv", body, text_column="remark")
    assert r.status_code == 200 and r.json()["ingested_count"] == 1


def test_json_without_text_is_described():
    r = service.post("/api/ingest/file", files={"file": ("list.json", io.BytesIO(b'[{"handle": "@gamma_json_chan", "note": "x"}]'), "application/json")})
    assert r.status_code == 422 and r.json()["detail"]["channels"] == ["@gamma_json_chan"]


def test_txt_link_list_keeps_the_first_link_and_counts_private_ones():
    body = "https://t.me/first_txt_chan\nhttps://t.me/second_txt_chan\nhttps://t.me/+PrivateInviteAbc\nt.me/c/1234567890/5\n@third_txt_chan\n"
    for name in ("links.txt", "links.csv"):   # a headerless one-column "CSV" is the same list
        d = _upload(name, body).json()["detail"]
        assert d["looksLike"] == "channel_list", name
        assert d["channels"] == ["@first_txt_chan", "@second_txt_chan", "@third_txt_chan"], name
        assert d["privateLinks"] == 2 and "columns:" not in d["message"], name
