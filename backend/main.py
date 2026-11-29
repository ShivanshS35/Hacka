import datetime
import json
import re
import uuid
import asyncio
import sqlite3
import csv
import io
import os
import logging
from pathlib import Path
from contextlib import closing
from zoneinfo import ZoneInfo
from typing import List, Dict, Any, Optional
from fastapi import APIRouter, Depends, FastAPI, UploadFile, File, Form, HTTPException, Request, WebSocket, WebSocketDisconnect, Header
import html
from fastapi.responses import HTMLResponse, JSONResponse, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator

import auth
from auth import OfficerProfile, SYSTEM_ACCOUNT, LoginLocked, get_current_officer, officer_for_bearer, require_rank
from classifier import classify_text, detect_direction
import casework
import complaints
import keywords
import telegram_api
import watchlist
import dispatch
import evidence
import images
import factual_summary
import dataset_shape
import fingerprint
from sign import StationSigner

log = logging.getLogger("prahari")
from gemini_classifier import AiBudget, hybrid_classify, self_test as gemini_self_test
from extractor import extract_entities, generate_sha256
from graph_engine import DynamicEntityGraph
from gemini_key import key_from_header, check_key
from analytics import build_alerts, find_coordinated
from telegram_scraper import TelegramPreviewError, scrape_public_telegram_channel

# PRAHARI_DISABLE_DOCS=1 removes /docs, /redoc and /openapi.json (e.g. for a public deployment).
_DOCS_OFF = os.environ.get("PRAHARI_DISABLE_DOCS", "").strip().lower() in ("1", "true", "yes")

app = FastAPI(
    title="PRAHARI OSINT Backend Engine",
    description="Hackathon prototype for cross-channel OSINT data analysis; not an operational agency system. "
                "Log in with POST /api/auth/login, then send 'Authorization: Bearer <accessToken>' (use the Authorize "
                "button). All /api/* routes except /api/health, /api/pubkey and /api/auth/login require it.",
    version="1.0.0",
    docs_url=None if _DOCS_OFF else "/docs",
    redoc_url=None if _DOCS_OFF else "/redoc",
    openapi_url=None if _DOCS_OFF else "/openapi.json",
)

# Every /api/* route is registered on this router, which requires a logged-in officer (or the legacy service token).
# /api/health, /api/pubkey and /api/auth/login stay public on `app`.
protected = APIRouter(dependencies=[Depends(get_current_officer)])

# Ranks allowed to move a case to these statuses (anyone logged in may set the others).
STATUS_MIN_RANK = {"ESCALATED": "INSPECTOR", "CLOSED": "INSPECTOR"}


# Endpoint functions are also called directly by tests; then the Depends() default is not an officer.
def _officer(value: Any) -> OfficerProfile:
    return value if isinstance(value, OfficerProfile) else SYSTEM_ACCOUNT

MAX_DATASET_BYTES = 20 * 1024 * 1024         # /api/ingest/file (PS02 exports need up to 20 MB)
MAX_MULTIPART_OVERHEAD = 64 * 1024           # form fields + multipart boundaries around the file
_UPLOAD_LIMITS = {"/api/ingest/file": MAX_DATASET_BYTES, "/api/ingest/image": images.MAX_IMAGE_BYTES,
                  "/api/watchlist/import-list": 256 * 1024,
                  "/api/complaints/upload": 5 * MAX_DATASET_BYTES}   # several complaint CSVs per request


# Reject oversized uploads from the Content-Length header, before any of the body is read or spooled.
@app.middleware("http")
async def limit_upload_size(request, call_next):
    limit = _UPLOAD_LIMITS.get(request.url.path)
    if limit is not None and request.method == "POST":
        length = request.headers.get("content-length")
        if length is None or not length.isdigit():
            return JSONResponse({"detail": "Content-Length header is required for uploads"}, status_code=411)
        if int(length) > limit + MAX_MULTIPART_OVERHEAD:
            return JSONResponse({"detail": f"Upload exceeds the {limit // (1024 * 1024)} MB limit"}, status_code=413)
    return await call_next(request)


# Explicit list of allowed browser origins; "*" is refused. Added after the size check so CORS wraps its 411/413 too.
def _cors_origins() -> List[str]:
    raw = os.environ.get("PRAHARI_CORS_ORIGINS", "http://localhost:5173")
    origins = [o.strip().rstrip("/") for o in raw.split(",") if o.strip()]
    if "*" in origins:
        raise RuntimeError("PRAHARI_CORS_ORIGINS must list explicit origins; '*' is not allowed")
    return origins or ["http://localhost:5173"]


app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins(),
    # Optional, for Vercel preview URLs: set a regex that matches ONLY your project's previews, e.g.
    # ^https://prahari-osint-[a-z0-9-]+-<your-team>\.vercel\.app$  (a bare *.vercel.app would trust anyone's app).
    allow_origin_regex=os.environ.get("PRAHARI_CORS_REGEX") or None,
    allow_credentials=False,   # auth is a bearer header, not cookies
    allow_methods=["GET", "POST", "HEAD", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "X-Gemini-Key", "X-Admin-Token"],
    expose_headers=["Content-Disposition"],
)

# In-memory intelligence repository
MAX_STORED_POSTS = int(os.environ.get("PRAHARI_MAX_POSTS", "5000"))   # newest posts kept in memory (all are saved to SQLite)
MAX_IMPORT_RECORDS = 3000   # per uploaded file (the PS02 Telegram exports are up to ~240 messages each)
INTERCEPTS_STORE: List[Dict[str, Any]] = []
DEDUP_INDEX: Dict[tuple, str] = {}   # (channel, sha256, sourceTimestamp) -> post id; filled after init_db()
ENTITY_GRAPH = DynamicEntityGraph()
ACTIVE_WEBSOCKETS: List[WebSocket] = []

# Persistent SQLite Database initialization
DB_PATH = Path(os.environ.get("PRAHARI_DB_PATH", Path(__file__).with_name("prahari.db")))

def init_db():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(DB_PATH)) as conn:
        conn.execute("""
        CREATE TABLE IF NOT EXISTS intercepts (
            id TEXT PRIMARY KEY,
            channel TEXT,
            raw_text TEXT,
            categories TEXT,
            confidence REAL,
            district_id TEXT,
            district_name TEXT,
            sha256 TEXT,
            views INTEGER,
            data_json TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
        """)
        conn.commit()
    casework.init_tables(DB_PATH)
    auth.init_tables(DB_PATH)
    keywords.init_tables(DB_PATH)     # loads officer-added keywords into the classifier before anything is classified
    watchlist.init_tables(DB_PATH)
    complaints.init_tables(DB_PATH)
    evidence.init_tables(DB_PATH)

# Station Ed25519 key (loaded from PRAHARI_SIGNING_KEY or the key file; created on first start).
SIGNER = StationSigner()

# Write a new record and its signed evidence-chain link in one transaction; returns the link.
def save_to_db(post: Dict[str, Any]) -> Dict[str, Any]:
    try:
        return evidence.append_record(DB_PATH, SIGNER, post)
    except sqlite3.IntegrityError:
        raise   # duplicate id: the caller retries with a fresh id
    except Exception as e:
        raise RuntimeError(f"Could not persist intercept to {DB_PATH}") from e

# Load the newest records for the in-memory feed. Old-format records are relabelled in memory only;
# the stored rows are never rewritten (intercepts is append-only).
def load_from_db() -> List[Dict[str, Any]]:
    with closing(sqlite3.connect(DB_PATH)) as conn:
        rows = conn.execute("SELECT id, data_json FROM intercepts ORDER BY created_at DESC LIMIT ?", (MAX_STORED_POSTS,)).fetchall()
    posts = []
    for _post_id, raw_json in rows:
        post = json.loads(raw_json)
        previous_evidence = post.get("evidenceDigest") or post.get("section65B") or {}
        if "sourceType" not in post or post.get("verified") or previous_evidence.get("certified"):
            post["sourceType"] = "LEGACY_UNKNOWN"
            post["verified"] = False
            if isinstance(post.get("rawText"), str):
                post["sha256"] = generate_sha256(post["rawText"])
                post["sha256Scope"] = "UTF-8 rawText bytes"
            post["evidenceDigest"] = {
                "note": "Content digest of rawText; not a legal certificate",
                "certified": False,
                "status": "NOT_CERTIFIED",
                "hashAlgorithm": "SHA-256",
                "hashScope": post.get("sha256Scope", "unknown"),
                "packetHash": post.get("sha256", ""),
                "timestampUtc": post.get("capturedAtUtc", "")
            }
            post.pop("section65B", None)
        post.setdefault("platform", "UNKNOWN")
        post.setdefault("direction", "UNKNOWN")
        post.setdefault("sharedIdentifiers", [])
        posts.append(post)
    return posts

# Counts are derived from persisted records and include synthetic demo seeds.
DISTRICT_COUNTS: Dict[str, int] = {}

def load_district_counts() -> Dict[str, int]:
    with closing(sqlite3.connect(DB_PATH)) as conn:
        rows = conn.execute("SELECT district_id, COUNT(*) FROM intercepts GROUP BY district_id").fetchall()
    return {district_id: count for district_id, count in rows}



def _clean_channel(channel: str) -> str:
    """Channel names come from untrusted files; drop control characters and spreadsheet-formula
    characters (=, +, -, @ at the start of a cell, quotes, pipes) so an export cannot smuggle a formula."""
    cleaned = re.sub(r"[^\w@. \-]", "", str(channel)).strip().lstrip("=+-@ ")[:64].strip()
    return f"@{cleaned}" if cleaned else "@unknown"

def _str(value: Any, default: str = "") -> str:
    """Form()/Header() defaults are objects when an endpoint function is called directly (as the tests do)."""
    return value if isinstance(value, str) else default

PLATFORMS = {"TELEGRAM", "WHATSAPP", "INSTAGRAM", "FACEBOOK", "X", "OLX", "QUIKR", "YOUTUBE", "SHARECHAT", "OTHER", "UNKNOWN"}
_PLATFORM_ALIASES = {"TWITTER": "X", "WA": "WHATSAPP", "IG": "INSTAGRAM", "FB": "FACEBOOK", "TG": "TELEGRAM",
                     "YOUTUBECOMMENT": "YOUTUBE", "YT": "YOUTUBE", "YOUTUBECOMMENTS": "YOUTUBE"}

def normalize_platform(value: Any) -> str:
    v = re.sub(r"[^A-Z]", "", str(value or "").upper())
    v = _PLATFORM_ALIASES.get(v, v)
    if not v:
        return "UNKNOWN"
    return v if v in PLATFORMS else "OTHER"

def link_similar_images(post: Dict[str, Any], others: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Connect this post to earlier posts whose image is a near-duplicate (perceptual-hash distance <= 10 of 64)."""
    phash = (post.get("image") or {}).get("phash")
    if not phash:
        return []
    matches = images.find_similar(phash, [o for o in others if o["id"] != post["id"]])
    cat = (post.get("categories") or ["UNCLASSIFIED"])[0]
    for m in matches:
        ENTITY_GRAPH.add_edge(post["id"], m["postId"], f"SIMILAR IMAGE (d={m['distance']})", cat)
    return matches

def process_and_store_post(channel: str, raw_text: str, district_hint: str = "", views: str = "0", source_type: str = "ANALYST_SUBMISSION", source_timestamp: Optional[str] = None, source_reference: Optional[str] = None, classification: Optional[Dict[str, Any]] = None, entities: Optional[Dict[str, Any]] = None, platform: str = "UNKNOWN", image: Optional[Dict[str, Any]] = None, actor: str = "analyst", log: bool = True, meta: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    # `classification` may be precomputed off the event loop (Gemini calls are slow network I/O).
    classification = classification or hybrid_classify(raw_text, None)
    entities = entities or extract_entities(raw_text)

    # The same message imported again (same channel, same exact text, same source timestamp) is not stored twice.
    sha256_hash = generate_sha256(raw_text)
    clean_channel = _clean_channel(channel)
    source_timestamp = str(source_timestamp) if source_timestamp not in (None, "") else None
    dedup_key = (clean_channel, sha256_hash, source_timestamp)
    existing_id = DEDUP_INDEX.get(dedup_key)
    if existing_id:
        existing = casework.stored_post(DB_PATH, existing_id) or {"id": existing_id}
        return {**existing, "duplicate": True}

    aliases = {"bundli": "bundi", "sawaimadhopur": "sawai-madhopur", "sawai madhopur": "sawai-madhopur"}
    normalized_hint = district_hint.strip().lower().replace("_", "-")
    normalized_hint = aliases.get(normalized_hint, normalized_hint)
    district_ids = {"jaipur", "jodhpur", "alwar", "kota", "bikaner", "sri-ganganagar", "sikar", "ajmer", "udaipur", "bharatpur", "barmer", "jaisalmer", "nagaur", "pali", "bhilwara", "chittorgarh", "jhunjhunu", "churu", "hanumangarh", "dholpur", "dausa", "sawai-madhopur", "tonk", "bundi", "baran", "jhalawar", "sirohi", "jalore", "rajsamand", "dungarpur", "banswara", "pratapgarh", "karauli", "deeg", "balotra", "beawar", "didwana-kuchaman", "kotputli-behror", "khairthal-tijara", "phalodi", "salumbar", "unknown"}
    district_id = normalized_hint if normalized_hint in district_ids else entities["district_id"]
    post_id = f"post_{str(uuid.uuid4())[:6]}"
    now = datetime.datetime.now(datetime.timezone.utc)

    view_count = 0
    if isinstance(views, str):
        normalized_views = views.strip().lower().replace(",", "")
        try:
            multiplier = 1_000_000 if normalized_views.endswith("m") else 1_000 if normalized_views.endswith("k") else 1
            view_count = int(float(normalized_views.rstrip("km")) * multiplier)
        except ValueError:
            pass

    # Content digest only: deterministic SHA-256 over the exact captured text (computed above).
    district_name = district_id.replace("-", " ").title()

    post_record = {
        "id": post_id,
        "channel": clean_channel,
        "platform": normalize_platform(platform),
        "direction": (classification.get("direction") or detect_direction(raw_text)) if classification["categories"] else "UNKNOWN",
        "channelSubscribers": "Unknown",
        "timestamp": now.astimezone(datetime.timezone.utc).isoformat(),
        "capturedAt": now.astimezone(ZoneInfo("Asia/Kolkata")).strftime("%I:%M:%S %p IST"),
        "rawText": raw_text,
        "categories": classification["categories"],
        "confidence": classification["confidence"],
        "matchedSlang": classification["matched_slang"],
        "aiAssisted": bool(classification["ai"].get("assisted")),
        "aiReason": classification["ai"].get("reason"),
        "aiModel": classification["ai"].get("model"),
        "aiStatus": classification["ai"].get("status"),
        "entities": {
            "phones": entities["phones"],
            "upis": entities["upis"],
            "handles": entities["handles"],
            "wallets": entities["wallets"],
            "bankAccounts": entities["bank_accounts"],
            "ifscCodes": entities["ifsc_codes"]
        },
        "sharedIdentifiers": entities.get("shared", []),
        "districtId": district_id,
        "districtName": district_name,
        "sha256": sha256_hash,
        "views": view_count,
        # A digest detects changes to the captured text; it does not authenticate
        # the source, establish chain of custody, or certify legal admissibility.
        "sha256Scope": "UTF-8 rawText bytes",
        "sourceType": source_type,
        "sourceTimestamp": source_timestamp,
        "sourceReference": source_reference,
        "capturedAtUtc": now.astimezone(datetime.timezone.utc).isoformat(),
        "verified": False,
        "status": "FLAGGED" if classification["categories"] else "UNCLASSIFIED",
        "evidenceDigest": {
            "note": "Content digest of rawText; not a legal certificate",
            "certified": False,
            "status": "NOT_CERTIFIED",
            "hashAlgorithm": "SHA-256 (FIPS PUB 180-4)",
            "hashScope": "UTF-8 rawText bytes",
            "packetHash": sha256_hash,
            "timestampUtc": now.astimezone(datetime.timezone.utc).isoformat()
        }
    }

    if image:
        post_record["image"] = image
    # Optional source metadata from imports: author inside a group, forwarded-from channel, attached image name, location tag.
    for k, v in (meta or {}).items():
        if v not in (None, ""):
            post_record[k] = v

    # Persist first (record + signed chain link); a failed write must not leave an API-visible record.
    for _attempt in range(5):
        try:
            link = save_to_db(post_record)
            break
        except sqlite3.IntegrityError:
            post_id = post_record["id"] = f"post_{uuid.uuid4().hex[:6]}"   # 6-hex id collided; pick another
    else:
        raise RuntimeError("Could not allocate a unique record id")
    # Attached after hashing, so it is part of API responses but not of the stored, chained record.
    post_record["evidenceChain"] = link
    DEDUP_INDEX[dedup_key] = post_id
    if log:
        casework.log_event(DB_PATH, "INGEST", post_id, actor, {"channel": clean_channel, "sourceType": source_type, "sha256": sha256_hash})

    # Prepend to store
    INTERCEPTS_STORE.insert(0, post_record)
    if len(INTERCEPTS_STORE) > MAX_STORED_POSTS:
        INTERCEPTS_STORE.pop()

    # Update Dynamic Entity Graph
    ENTITY_GRAPH.ingest_intercept(post_record)
    if image:
        post_record["similarImages"] = link_similar_images(post_record, INTERCEPTS_STORE[1:])

    # Update District Threat Counts
    DISTRICT_COUNTS[district_id] = DISTRICT_COUNTS.get(district_id, 0) + 1

    _watch_observe(post_record)
    return post_record


# Track the post's channel and auto-discover channels it mentions; never let this break ingestion.
def _watch_observe(post: Dict[str, Any]) -> None:
    try:
        for change in watchlist.observe_post(DB_PATH, post):
            casework.log_event(DB_PATH, "WATCH_DISCOVERED", post["id"], "auto-discovery",
                               {"channel": f"@{change['handle']}", "status": change["status"],
                                "mentionedBy": f"@{change['from']}", "kind": change["kind"]})
    except Exception as exc:   # discovery is best-effort
        print(f"PRAHARI: watchlist update failed for {post.get('id')}: {type(exc).__name__}", flush=True)

# Initialize SQLite database & Seed Data
init_db()
DEDUP_INDEX.update(casework.load_dedup_index(DB_PATH))
existing_db_posts = load_from_db()
DISTRICT_COUNTS.update(load_district_counts())
if existing_db_posts:
    for p in reversed(existing_db_posts):
        INTERCEPTS_STORE.insert(0, p)
        ENTITY_GRAPH.ingest_intercept(p)
    _earlier: List[Dict[str, Any]] = []
    for p in reversed(existing_db_posts):   # oldest first, so each image links to the ones before it
        if (p.get("image") or {}).get("phash"):
            link_similar_images(p, _earlier)
        _earlier.append(p)
# An empty database stays empty: no synthetic demo posts are inserted.

# First start with this feature on an existing database: build the watchlist from the posts already stored.
if existing_db_posts and not watchlist.list_channels(DB_PATH)["channels"]:
    for p in reversed(existing_db_posts):
        _watch_observe(p)

# -----------------
# API Models
# -----------------
class TextScanRequest(BaseModel):
    text: str = Field(min_length=1, max_length=50_000)
    channel: Optional[str] = Field(default="@manual_ingest", max_length=256)
    districtId: Optional[str] = Field(default="", max_length=64)
    platform: Optional[str] = Field(default="UNKNOWN", max_length=32)
    analyst: Optional[str] = Field(default="analyst", max_length=64)

    @field_validator("text")
    @classmethod
    def _text_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("text must contain at least one non-space character")
        return value

class StatusRequest(BaseModel):
    status: str = Field(max_length=32)
    note: Optional[str] = Field(default="", max_length=500)
    analyst: Optional[str] = Field(default="analyst", max_length=64)


class ChannelScanRequest(BaseModel):
    channel: str = Field(min_length=1, max_length=256)
    limit: int = Field(default=10, ge=1, le=50)

class BatchScanRequest(BaseModel):
    channels: List[str] = Field(min_length=1, max_length=200)
    limit: int = Field(default=10, ge=1, le=50)

# -----------------
# REST Endpoints
# -----------------
# Where the "Launch Web Command Center UI" button goes: PRAHARI_FRONTEND_URL, else the first non-localhost
# CORS origin (the deployed site), else the local Vite dev server.
def _frontend_url() -> str:
    explicit = os.environ.get("PRAHARI_FRONTEND_URL", "").strip()
    if explicit.startswith(("https://", "http://")):
        return explicit.rstrip("/")
    origins = _cors_origins()
    deployed = [o for o in origins if not re.match(r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$", o)]
    return (deployed or origins or ["http://localhost:5173"])[0]


# WebSocket address of this server as the visitor reached it (wss:// behind Render's HTTPS proxy).
def _ws_url(request: Request) -> str:
    proto = (request.headers.get("x-forwarded-proto") or request.url.scheme).split(",")[0].strip()
    host = request.headers.get("host") or request.url.netloc
    return f"{'wss' if proto == 'https' else 'ws'}://{host}/ws/stream"


@app.get("/", response_class=HTMLResponse)
def root_dashboard(request: Request):
    frontend_url = html.escape(_frontend_url(), quote=True)
    ws_url = html.escape(_ws_url(request))
    return f"""
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      <title>PRAHARI OSINT // Backend Engine Status</title>
      <style>
        body {{
          background-color: #070A10;
          color: #F1F5F9;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, monospace;
          margin: 0;
          padding: 40px 20px;
          display: flex;
          justify-content: center;
        }}
        .container {{
          max-width: 680px;
          width: 100%;
          background: #0C101A;
          border: 1px solid rgba(255, 255, 255, 0.08);
          border-radius: 16px;
          padding: 32px;
          box-shadow: 0 20px 50px rgba(0, 0, 0, 0.6), 0 0 30px rgba(34, 211, 238, 0.1);
        }}
        .badge {{
          display: inline-flex;
          align-items: center;
          gap: 6px;
          background: rgba(16, 185, 129, 0.12);
          border: 1px solid rgba(16, 185, 129, 0.3);
          color: #10B981;
          font-size: 11px;
          font-weight: 700;
          padding: 4px 10px;
          border-radius: 9999px;
          letter-spacing: 0.05em;
        }}
        .dot {{
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background: #10B981;
          box-shadow: 0 0 8px #10B981;
        }}
        h1 {{
          font-size: 24px;
          margin: 16px 0 8px 0;
          color: #FFFFFF;
          display: flex;
          align-items: center;
          gap: 10px;
        }}
        p {{
          color: #94A3B8;
          font-size: 14px;
          line-height: 1.6;
          margin: 0 0 24px 0;
        }}
        .metrics {{
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 12px;
          margin-bottom: 24px;
        }}
        .metric-box {{
          background: rgba(255, 255, 255, 0.02);
          border: 1px solid rgba(255, 255, 255, 0.06);
          border-radius: 10px;
          padding: 14px;
          text-align: center;
        }}
        .metric-val {{
          font-size: 20px;
          font-weight: 800;
          color: #22D3EE;
          font-family: monospace;
        }}
        .metric-lbl {{
          font-size: 10px;
          color: #64748B;
          margin-top: 4px;
          letter-spacing: 0.05em;
        }}
        .links {{
          display: flex;
          flex-direction: column;
          gap: 10px;
        }}
        .btn {{
          display: flex;
          align-items: center;
          justify-content: space-between;
          background: rgba(255, 255, 255, 0.03);
          border: 1px solid rgba(255, 255, 255, 0.08);
          border-radius: 8px;
          padding: 12px 16px;
          color: #F1F5F9;
          text-decoration: none;
          font-size: 13px;
          transition: all 0.15s ease;
        }}
        .btn:hover {{
          background: rgba(34, 211, 238, 0.08);
          border-color: rgba(34, 211, 238, 0.4);
          color: #22D3EE;
        }}
        .btn-primary {{
          background: #22D3EE;
          color: #070A10;
          font-weight: 700;
          border-color: #22D3EE;
        }}
        .btn-primary:hover {{
          background: #67E8F9;
          color: #070A10;
        }}
        .footer {{
          margin-top: 24px;
          padding-top: 16px;
          border-top: 1px solid rgba(255, 255, 255, 0.06);
          font-size: 11px;
          color: #475569;
          display: flex;
          justify-content: space-between;
        }}
      </style>
    </head>
    <body>
      <div class="container">
        <div class="badge"><span class="dot"></span> SYSTEM ONLINE</div>
        <h1>PRAHARI // OSINT Engine</h1>
        <p>Hackathon prototype for cross-channel OSINT analysis. Synthetic examples are labeled in each record.</p>

        <div class="metrics">
          <div class="metric-box">
            <div class="metric-val">{len(INTERCEPTS_STORE)}</div>
            <div class="metric-lbl">ACTIVE INTERCEPTS</div>
          </div>
          <div class="metric-box">
            <div class="metric-val">{len(ENTITY_GRAPH.nodes)}</div>
            <div class="metric-lbl">GRAPH ENTITIES</div>
          </div>
          <div class="metric-box">
            <div class="metric-val">SHA-256</div>
            <div class="metric-lbl">SHA-256 DIGEST</div>
          </div>
        </div>

        <div class="links">
          <a class="btn btn-primary" href="{frontend_url}" target="_blank" rel="noopener">
            <span>Launch Web Command Center UI</span>
            <span>&rarr;</span>
          </a>
          <a class="btn" href="/docs" target="_blank">
            <span>Interactive OpenAPI Swagger Docs</span>
            <span style="color:#64748B;">/docs</span>
          </a>
          <a class="btn" href="/api/health">
            <span>System Health JSON Telemetry</span>
            <span style="color:#64748B;">/api/health</span>
          </a>
          <a class="btn" href="/api/feed">
            <span>Live Intercept Feed JSON Stream</span>
            <span style="color:#64748B;">/api/feed · login required</span>
          </a>
          <a class="btn" href="/api/graph">
            <span>Dynamic Entity Graph JSON</span>
            <span style="color:#64748B;">/api/graph · login required</span>
          </a>
        </div>

        <div class="footer">
          <span>RAJASTHAN POLICE · R4C HACKATHON 2026</span>
          <span>WEBSOCKET: {ws_url}</span>
        </div>
      </div>
    </body>
    </html>
    """

@app.head("/")
def root_head():
    return ""

@app.head("/api/health")
def health_head():
    return ""

@app.get("/api/health")
def health_check():
    return {
        "status": "ONLINE",
        "system": "PRAHARI OSINT Engine",
        # whether the Telegram API collector is configured (yes/no only; no credential details)
        "telegramApi": telegram_api.configured(),
        "intercepts_count": len(INTERCEPTS_STORE),
        "entities_count": len(ENTITY_GRAPH.nodes),
        "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat()
    }

class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


# Public: exchange an officer's username and password for a 24-hour access token.
@app.post("/api/auth/login")
def login(req: LoginRequest):
    try:
        officer = auth.authenticate(req.username, req.password)
    except LoginLocked:
        raise HTTPException(status_code=429, detail="Too many failed attempts for this account; try again in 15 minutes")
    if officer is None:
        casework.log_event(DB_PATH, "LOGIN_FAILED", None, "unauthenticated", {"username": req.username.strip().lower()[:64]})
        raise HTTPException(status_code=401, detail="Invalid username or password", headers={"WWW-Authenticate": "Bearer"})
    casework.log_event(DB_PATH, "LOGIN", None, officer.actor(), {"officer": officer.audit_meta()})
    return {"accessToken": auth.issue_token(officer), "tokenType": "bearer", "expiresIn": auth.TOKEN_TTL_SECONDS,
            "officer": officer.public()}


# The officer behind the current token.
@protected.get("/api/auth/me")
def whoami(officer: OfficerProfile = Depends(get_current_officer)):
    return officer.public()


# Public: the station's Ed25519 public key, so anyone can check signatures without trusting this server later.
@app.get("/api/pubkey")
def public_key():
    return {**SIGNER.public_info(), "allKeys": evidence.known_keys(DB_PATH),
            "note": "Record this key off the server. A signature proves this server produced the entry; it does not "
                    "identify the officer or prove the time of capture."}

# Walk the evidence chain from the first record and report the first broken link, if any.
@protected.get("/api/chain/verify")
def chain_verify():
    return evidence.verify_chain(DB_PATH)

# Latest chain hash; write it down outside the server (daily) so a rebuilt chain would be noticed.
@protected.get("/api/chain/head")
def chain_head():
    return evidence.chain_head(DB_PATH)

@protected.get("/api/feed")
def get_intercept_feed(limit: int = 50, category: Optional[str] = None, flagged: bool = False):
    limit = max(1, min(limit, 500))
    results = INTERCEPTS_STORE
    if flagged:   # only posts the classifier flagged (the dashboard feed hides the rest anyway)
        results = [p for p in results if p.get("categories")]
    if category and category != "ALL":
        results = [p for p in results if category in p["categories"]]
    statuses = casework.all_statuses(DB_PATH)
    links = evidence.links_by_record(DB_PATH)
    return [_decorate(p, statuses, links) for p in results[:limit]]

@protected.post("/api/scan/text")
async def scan_raw_text(req: TextScanRequest, x_gemini_key: Optional[str] = Header(default=None),
                        officer: OfficerProfile = Depends(get_current_officer)):
    officer = _officer(officer)
    classification = await asyncio.to_thread(hybrid_classify, req.text, key_from_header(x_gemini_key))
    record = process_and_store_post(
        channel=req.channel or "@manual_ingest",
        raw_text=req.text,
        district_hint=req.districtId or "",
        classification=classification,
        entities=await asyncio.to_thread(extract_entities, req.text),
        platform=req.platform or "UNKNOWN",
        actor=officer.actor(),
    )
    if not record.get("duplicate"):
        await broadcast_new_intercept(record)
    return _decorate(record)

# Classify and store posts read from a public Telegram preview; returns (new records, duplicates skipped).
async def _ingest_scraped(scraped_posts: List[Dict[str, Any]], gkey: Optional[str], actor: str = "analyst"):
    processed_records, duplicates = [], 0
    for item in scraped_posts:
        rec = process_and_store_post(
            channel=item["channel"],
            raw_text=item["raw_text"],
            views=item.get("views", "500"),
            source_type=item.get("source", "LIVE_TELEGRAM_PREVIEW"),
            source_timestamp=item.get("timestamp"),
            classification=await asyncio.to_thread(hybrid_classify, item["raw_text"], gkey),
            entities=await asyncio.to_thread(extract_entities, item["raw_text"]),
            platform="TELEGRAM",
            actor=actor,
        )
        if rec.get("duplicate"):
            duplicates += 1
            continue
        processed_records.append(rec)
        await broadcast_new_intercept(rec)
    return processed_records, duplicates


@protected.post("/api/scan/channel")
async def scan_telegram_channel(req: ChannelScanRequest, x_gemini_key: Optional[str] = Header(default=None)):
    gkey = key_from_header(x_gemini_key)
    try:
        scraped_posts = await scrape_public_telegram_channel(req.channel, limit=max(1, min(req.limit or 8, 50)))
    except TelegramPreviewError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    processed_records, duplicates = await _ingest_scraped(scraped_posts, gkey)

    return {
        "channel": req.channel,
        "scraped_count": len(processed_records),
        "duplicates_skipped": duplicates,
        "intercepts": processed_records
    }

def _first_str(row: Dict[str, Any], keys) -> Optional[str]:
    for k in keys:
        v = row.get(k)
        if isinstance(v, (str, int, float)) and str(v).strip():
            return str(v).strip()
    return None

def _flatten_text(value: Any) -> Optional[str]:
    """Telegram exports store formatted text as a list of strings and {"type", "text"} entities."""
    if isinstance(value, str):
        return value
    if isinstance(value, list):
        parts = [p if isinstance(p, str) else p.get("text", "") if isinstance(p, dict) and isinstance(p.get("text"), str) else "" for p in value]
        return "".join(parts)
    return None

@protected.post("/api/ingest/file")
async def ingest_dataset_file(file: UploadFile = File(...), platform: str = Form(""), analyst: str = Form("analyst"),
                              text_column: str = Form(""), x_gemini_key: Optional[str] = Header(default=None),
                              officer: OfficerProfile = Depends(get_current_officer)):
    gkey = key_from_header(x_gemini_key)
    platform = _str(platform)
    analyst = _officer(officer).actor()   # the client-supplied `analyst` form field is ignored
    # Read in chunks and stop as soon as the limit is passed (the middleware already checked Content-Length).
    chunks, size = [], 0
    while chunk := await file.read(64 * 1024):
        size += len(chunk)
        if size > MAX_DATASET_BYTES:
            raise HTTPException(status_code=413, detail=f"File exceeds the {MAX_DATASET_BYTES // (1024 * 1024)} MB limit")
        chunks.append(chunk)
    content = b"".join(chunks)
    try:
        raw_str = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise HTTPException(status_code=400, detail="File must be UTF-8 encoded")
    new_records = []
    duplicates = 0
    export_name = None
    filename = (file.filename or "").lower()
    if filename.endswith(".json") or raw_str.lstrip().startswith(("[", "{")):
        try:
            data = json.loads(raw_str)
        except json.JSONDecodeError as exc:
            raise HTTPException(status_code=400, detail=f"Invalid JSON: {exc.msg}") from exc
        export_name = None
        if isinstance(data, dict):
            # Accept a bare record, {"records": [...]}, or a Telegram Desktop export ({"name", "messages": [...]}).
            if isinstance(data.get("name"), str):
                export_name = data["name"]
            wrapped = next((data[k] for k in ("records", "messages", "posts", "items", "data", "results") if isinstance(data.get(k), list)), None)
            data = wrapped if wrapped is not None else [data]
        if not isinstance(data, list):
            raise HTTPException(status_code=400, detail="JSON must be an object or array of records")
        rows = data
        has_text = any(isinstance(r, dict) and any(isinstance(r.get(k), (str, list)) and _flatten_text(r.get(k))
                                                    for k in r if str(k).strip().lower() in dataset_shape.TEXT_ALIASES)
                       for r in rows[:2000])
        has_media = any(isinstance(r, dict) and any(str(k).lower() in ("photo", "image_file", "image", "file") for k in r) for r in rows[:2000])
        dict_rows = [r for r in rows if isinstance(r, dict)]
        text_col = _str(text_column).strip().lower() or None
        if not has_text and not has_media and not text_col:
            cols = list(dict.fromkeys(str(k) for r in dict_rows[:200] for k in r))
            raise HTTPException(status_code=422, detail=dataset_shape.describe(dict_rows, cols, file.filename or "file"))
    else:
        # A .txt of links, or a one-column "CSV" whose header is itself a link, is a channel list.
        first_line = raw_str.lstrip().split("\n", 1)[0].strip()
        if filename.endswith(".txt") or dataset_shape.header_is_channel([first_line]):
            channel_list = dataset_shape.describe_channel_text(raw_str, file.filename or "file")
            if channel_list:
                raise HTTPException(status_code=422, detail=channel_list)
        try:
            dialect = csv.Sniffer().sniff(raw_str[:8192], delimiters=",\t;")
        except csv.Error:
            dialect = csv.excel
        reader = csv.DictReader(io.StringIO(raw_str), dialect=dialect)
        if not reader.fieldnames:
            raise HTTPException(status_code=400, detail="CSV header row is required")
        rows = list(reader)
        text_col = dataset_shape.find_text_column(reader.fieldnames, _str(text_column) or None)
        if text_col is None:
            raise HTTPException(status_code=422, detail=dataset_shape.describe(rows, list(reader.fieldnames), file.filename or "file"))
        if _str(text_column):
            # an officer-chosen text column is allowed only for a plain table, never for a list of reports
            shape = dataset_shape.describe(rows, list(reader.fieldnames), file.filename or "file")
            if not shape["textColumnChoosable"]:
                raise HTTPException(status_code=422, detail={**shape, "message": shape["message"] + " Its rows describe reports, so they cannot be imported as posts."})

    if len(rows) > MAX_IMPORT_RECORDS:
        raise HTTPException(status_code=413, detail=f"Import exceeds the {MAX_IMPORT_RECORDS} record limit")
    image_only = 0
    ai_budget = AiBudget()   # a bulk import asks the AI about at most a few unsure rows, never one call per row

    for item in rows:
        if not isinstance(item, dict):
            continue
        normalized = {str(k).strip().lower(): v for k, v in item.items() if k is not None}
        if normalized.get("type") == "service":      # Telegram "channel created" etc.
            continue
        keys = ((text_col,) if text_col else ()) + dataset_shape.TEXT_ALIASES
        text = next((t for t in (_flatten_text(normalized.get(k)) for k in keys) if t and t.strip()), None)
        image_ref = _first_str(normalized, ("photo", "image_file", "image", "file"))
        if not text:
            if image_ref:
                image_only += 1    # picture without caption: needs OCR (Import Intel > Screenshot / Image)
            continue
        author = _first_str(normalized, ("from", "author", "username", "account", "page", "user"))
        # Telegram exports: the export name is the channel; a CSV row names its own account/page.
        channel = normalized.get("channel") or export_name or author or "uploaded_dataset"
        row_platform = normalized.get("platform") or platform or ("TELEGRAM" if export_name else "")
        location = _first_str(normalized, ("location_tag", "location", "city", "district"))
        district_hint = extract_entities(location)["district_id"] if location else ""
        meta = {
            "author": author if author and author != channel else None,
            "forwardedFrom": _first_str(normalized, ("forwarded_from",)),
            "imageRef": image_ref,
            "locationTag": location,
            "sourceMessageId": str(normalized["id"]) if normalized.get("id") not in (None, "") else None,
        }
        source_ts = _first_str(normalized, ("timestamp", "date", "posted_at", "posted_at_ist", "created_at", "time"))
        rec = process_and_store_post(channel=str(channel), raw_text=text.strip(), district_hint=district_hint if district_hint != "unknown" else "", views=str(normalized.get("views") or normalized.get("likes") or "0"), source_type="UPLOADED_DATASET", source_timestamp=source_ts, source_reference=str(normalized.get("source") or file.filename or "uploaded file"), classification=await asyncio.to_thread(hybrid_classify, text.strip(), gkey, ai_budget), entities=await asyncio.to_thread(extract_entities, text.strip()), platform=str(row_platform), actor=analyst, log=False, meta=meta)
        if rec.get("duplicate"):
            duplicates += 1
            continue
        new_records.append(rec)
        await broadcast_new_intercept(rec)

    if not new_records and not duplicates:
        raise HTTPException(status_code=422, detail="No rows with a non-empty text, message, or rawText field were found" + (f" ({image_only} picture-only posts need the Screenshot / Image tab)" if image_only else ""))

    # One audit entry per import (not per row) keeps a 500-row import fast.
    await asyncio.to_thread(casework.log_event, DB_PATH, "INGEST_BATCH", None, analyst, {
        "filename": file.filename, "ingested": len(new_records), "duplicatesSkipped": duplicates, "imageOnlySkipped": image_only,
        "firstId": new_records[0]["id"] if new_records else None, "lastId": new_records[-1]["id"] if new_records else None})

    return {
        "filename": file.filename,
        "ingested_count": len(new_records),
        "duplicates_skipped": duplicates,
        "image_only_skipped": image_only,
        "ai": ai_budget.report() if gkey else None,
        "records": new_records
    }

@protected.get("/api/graph")
def get_entity_graph():
    return ENTITY_GRAPH.to_dict()

@protected.post("/api/gemini/check")
async def gemini_check(x_gemini_key: Optional[str] = Header(default=None)):
    """Verify a user-supplied key. The key is used for this call only and is never stored or logged."""
    key = key_from_header(x_gemini_key)
    result = await asyncio.to_thread(check_key, key)
    if result.get("valid"):
        # One real classification call: proves the whole Gemini path, not just the key.
        result["generation"] = await asyncio.to_thread(gemini_self_test, key)
    return result


@protected.get("/api/alerts")
def get_alerts(limit: int = 50, risk: Optional[str] = None, status: Optional[str] = None):
    return _alerts_with_status(risk, status)[: max(1, min(limit, 200))]


@protected.get("/api/coordinated")
def get_coordinated_ads(threshold: float = 0.65):
    return find_coordinated(INTERCEPTS_STORE, max(0.3, min(threshold, 0.95)))


@protected.get("/api/districts")
def get_district_telemetry():
    return [
        {
            "id": dist_id,
            "flaggedCount": count,
            "threatLevel": "CRITICAL" if count > 30 else "HIGH" if count > 20 else "ELEVATED" if count >= 10 else "MODERATE",
            "countScope": "stored records; includes synthetic demo seeds"
        }
        for dist_id, count in DISTRICT_COUNTS.items()
    ]

@protected.get("/api/dossier/{post_id}")
def get_dossier(post_id: str):
    for post in INTERCEPTS_STORE:
        if post["id"] == post_id:
            rec = _decorate(post)
            return _attach_complaints([rec], {post_id: post}, rescore=False)[0]
    raise HTTPException(status_code=404, detail=f"Dossier not found: {post_id}")


@protected.post("/api/dossier/{post_id}/verify")
def verify_dossier_hash(post_id: str, analyst: str = "analyst", officer: OfficerProfile = Depends(get_current_officer)):
    """Re-hash the text as stored in the database right now and compare it with the digest recorded at capture.
    The audit entry names the logged-in officer; the `analyst` query parameter is accepted but ignored."""
    officer = _officer(officer)
    result = casework.verify_hash(DB_PATH, post_id, officer.actor(), officer.audit_meta())
    if result is None:
        raise HTTPException(status_code=404, detail=f"Dossier not found: {post_id}")
    # Also check the record's evidence-chain link and its Ed25519 signature.
    result["evidenceChain"] = evidence.verify_record(DB_PATH, post_id)
    return result


class DispatchRequest(BaseModel):
    recipientEmail: str = Field(min_length=3, max_length=254)
    recipientRole: str = Field(min_length=1, max_length=80)
    remarks: Optional[str] = Field(default="", max_length=1000)
    pdfBase64: str = Field(min_length=8, max_length=dispatch.MAX_PDF_BASE64_CHARS + 64)
    filename: str = Field(default="prahari_evidence.pdf", max_length=120)
    # Optional officer-edited subject and body; the server's own are used when these are empty.
    subject: Optional[str] = Field(default=None, max_length=200)
    body: Optional[str] = Field(default=None, max_length=20000)

    @field_validator("subject")
    @classmethod
    def _one_line_subject(cls, value: Optional[str]) -> Optional[str]:
        # a newline in a header could inject extra headers; collapse it to one line
        return re.sub(r"[\r\n]+", " ", value).strip() if value else value

    @field_validator("recipientEmail")
    @classmethod
    def _email(cls, value: str) -> str:
        value = value.strip()
        if not dispatch.valid_email(value):
            raise ValueError("recipientEmail is not a valid e-mail address")
        return value

    @field_validator("recipientRole")
    @classmethod
    def _role(cls, value: str) -> str:
        value = re.sub(r"[\r\n]+", " ", value).strip()
        if not value:
            raise ValueError("recipientRole must not be blank")
        return value


# Case summary used in the e-mail body (risk level comes from the alert builder when the post is in memory).
def _dispatch_summary(post: Dict[str, Any]) -> Dict[str, Any]:
    alert = next((a for a in build_alerts([post]) if a["postId"] == post["id"]), None)
    ents = post.get("entities") or {}
    identifiers = [f"UPI {u}" for u in ents.get("upis", [])] + [f"Phone {p}" for p in ents.get("phones", [])] + \
                  [f"Wallet {w}" for w in ents.get("wallets", [])] + [f"Bank a/c {b}" for b in ents.get("bankAccounts", [])] + \
                  [f"IFSC {c}" for c in ents.get("ifscCodes", []) or []] + [f"Handle {h}" for h in ents.get("handles", [])]
    link = evidence.links_by_record(DB_PATH).get(post["id"]) or {}
    return {"caseId": alert["alertId"] if alert else post["id"], "postId": post["id"],
            "district": post.get("districtName") or post.get("districtId"), "riskLevel": alert["riskLevel"] if alert else "N/A",
            "categories": post.get("categories") or [], "channel": post.get("channel"), "platform": post.get("platform"),
            "capturedAtUtc": post.get("capturedAtUtc") or post.get("timestamp"), "identifiers": identifiers,
            "sha256": post.get("sha256"), "chainSequence": link.get("sequence")}


# Cited factual summary for the report: deterministic sentences over the stored records, each ending in [message ids].
@protected.get("/api/dossier/{post_id}/summary")
def dossier_summary(post_id: str):
    post = next((p for p in INTERCEPTS_STORE if p["id"] == post_id), None) or casework.stored_post(DB_PATH, post_id)
    if post is None:
        raise HTTPException(status_code=404, detail=f"Dossier not found: {post_id}")
    return factual_summary.build_summary(post, INTERCEPTS_STORE)


# Six-axis fingerprint of an identifier over every stored post (the browser holds only the newest few hundred).
@protected.get("/api/entity/{value}/fingerprint")
def entity_fingerprint(value: str):
    if not value.strip() or len(value) > 200:
        raise HTTPException(status_code=422, detail="Identifier must be 1-200 characters")
    return fingerprint.compute(value, INTERCEPTS_STORE)


# E-mail the dossier PDF to a higher authority. Sends over SMTP when PRAHARI_SMTP_HOST is set; otherwise records a
# simulated dispatch (dry run). Every attempt is written to the hash-chained audit log as DISPATCH_EVIDENCE.
@protected.post("/api/dossier/{post_id}/dispatch")
async def dispatch_dossier(post_id: str, req: DispatchRequest, officer: OfficerProfile = Depends(get_current_officer)):
    officer = _officer(officer)
    require_rank(officer, "INSPECTOR", "Dispatching evidence to an authority")
    post = next((p for p in INTERCEPTS_STORE if p["id"] == post_id), None) or casework.stored_post(DB_PATH, post_id)
    if post is None:
        raise HTTPException(status_code=404, detail=f"Dossier not found: {post_id}")
    if not dispatch.recipient_allowed(req.recipientEmail):
        raise HTTPException(status_code=403, detail="Recipient domain is not on PRAHARI_DISPATCH_ALLOWED_DOMAINS")
    try:
        pdf = dispatch.decode_pdf(req.pdfBase64)
    except dispatch.DispatchError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    pdf_sha256 = dispatch.sha256_hex(pdf)
    filename = dispatch.safe_filename(req.filename)
    remarks = (req.remarks or "").strip()
    summary = _dispatch_summary(post)
    dispatched_at = datetime.datetime.now(datetime.timezone.utc).isoformat()
    cfg = dispatch.smtp_config()
    detail = {"recipientEmail": req.recipientEmail, "recipientRole": req.recipientRole, "pdfSha256": pdf_sha256,
              "pdfBytes": len(pdf), "filename": filename, "caseId": summary["caseId"], "remarks": remarks[:200],
              "mode": "smtp" if cfg else "dry_run", "officer": officer.audit_meta(),
              "subject": (req.subject or "")[:120], "customBody": bool(req.body and req.body.strip())}

    if cfg is None:
        detail["status"] = "SIMULATED_DISPATCH"
        await asyncio.to_thread(casework.log_dispatch, DB_PATH, post_id, officer.actor(), detail)
        return {"status": "SIMULATED_DISPATCH", "mode": "dry_run", "recipientEmail": req.recipientEmail,
                "recipientRole": req.recipientRole, "pdfSha256": pdf_sha256, "pdfBytes": len(pdf),
                "dispatchedAt": dispatched_at, "caseId": summary["caseId"],
                "message": "SMTP not configured; logged as simulated authority dispatch."}

    subject = req.subject or f"[PRAHARI] Evidence {summary['caseId']} | {summary['district']} | Risk {summary['riskLevel']}"
    if req.body and req.body.strip():
        # officer-written body; the server still states who sent it and which file is attached
        body = (f"{req.body.rstrip()}\n\n--\nSent through PRAHARI by {officer.actor()}.\n"
                f"Attached: {filename} (SHA-256 {pdf_sha256})\n")
    else:
        body = dispatch.build_body(summary, req.recipientRole, remarks, officer.actor(), pdf_sha256)
    msg = dispatch.build_message(cfg, req.recipientEmail, subject, body, pdf, filename)
    try:
        await asyncio.to_thread(dispatch.send, cfg, msg)
    except Exception as exc:   # SMTP, TLS or network failure: record it, never leak server details
        detail["status"] = "FAILED"
        detail["error"] = type(exc).__name__
        await asyncio.to_thread(casework.log_dispatch, DB_PATH, post_id, officer.actor(), detail)
        raise HTTPException(status_code=502, detail="The mail server did not accept the message; nothing was sent") from exc
    detail["status"] = "SENT"
    await asyncio.to_thread(casework.log_dispatch, DB_PATH, post_id, officer.actor(), detail)
    return {"status": "SENT", "mode": "smtp", "recipientEmail": req.recipientEmail, "recipientRole": req.recipientRole,
            "pdfSha256": pdf_sha256, "pdfBytes": len(pdf), "dispatchedAt": dispatched_at, "caseId": summary["caseId"],
            "message": f"Sent via SMTP to {req.recipientEmail}."}


# -----------------
# Channel watchlist (live tracking + auto-discovery)
# -----------------
# Read one watched channel and ingest its new posts (used by the scanner and "Scan now"): through the official
# Telegram API when it is configured (profile + full message metadata), else through the public t.me/s preview.
async def _scan_watched_channel(handle: str) -> Dict[str, Any]:
    if telegram_api.configured():
        return await _scan_with_telegram_api(handle)
    try:
        scraped = await scrape_public_telegram_channel(handle, limit=20)
    except TelegramPreviewError as exc:
        return {"new": 0, "duplicates": 0, "read": 0, "error": str(exc)[:120]}
    new, dups = await _ingest_scraped(scraped, None, actor="watchlist-scanner")
    return {"new": len(new), "duplicates": dups, "read": len(scraped)}


# Telegram API read: messages newer than the last one stored (newest PRAHARI_TG_MAX_MESSAGES on the first read),
# each stored with its t.me link, views, forwards, replies, author, forward origin and media type; then the profile.
async def _scan_with_telegram_api(handle: str) -> Dict[str, Any]:
    try:
        out = await telegram_api.COLLECTOR.fetch(handle, min_id=watchlist.last_message_id(DB_PATH, handle))
    except telegram_api.CollectorError as exc:
        return {"new": 0, "duplicates": 0, "read": 0, "error": str(exc)[:160]}
    profile, new, dups = out["profile"], [], 0
    for m in out["messages"]:
        rec = process_and_store_post(
            channel=f"@{profile.get('username') or handle}",
            raw_text=m["text"],
            views=str(m.get("views") or 0),
            source_type="TELEGRAM_API",
            source_timestamp=m["date"],
            source_reference=m["url"],
            classification=await asyncio.to_thread(hybrid_classify, m["text"], None),
            entities=await asyncio.to_thread(extract_entities, m["text"]),
            platform="TELEGRAM",
            actor="telegram-api-collector",
            log=False,
            meta={"author": m.get("author"), "forwardedFrom": m.get("forwardedFrom"),
                  "channelSubscribers": str(profile["subscribers"]) if profile.get("subscribers") else None,
                  "telegram": {"messageId": m["messageId"], "url": m["url"], "views": m.get("views"),
                               "forwards": m.get("forwards"), "replies": m.get("replies"), "editedAt": m.get("editedAt"),
                               "mediaType": m.get("mediaType"), "links": m.get("links"), "mentions": m.get("mentions"),
                               "channelTitle": profile.get("title"), "channelId": profile.get("id")}},
        )
        if rec.get("duplicate"):
            dups += 1
        else:
            new.append(rec)
            await broadcast_new_intercept(rec)
    newest = max((m["messageId"] for m in out["messages"]), default=0)
    for change in watchlist.save_profile(DB_PATH, handle, profile, newest):
        casework.log_event(DB_PATH, "WATCH_DISCOVERED", None, "auto-discovery",
                           {"channel": f"@{change['handle']}", "status": change["status"],
                            "mentionedBy": f"@{change['from']}", "kind": change["kind"]})
    # a channel with only photos still "exists": count it as read so it is not marked unreachable
    read = len(out["messages"]) or (1 if out.get("skippedMediaOnly") or profile else 0)
    return {"new": len(new), "duplicates": dups, "read": read, "mediaOnlySkipped": out.get("skippedMediaOnly", 0)}


# The background scanner also reports each channel it finishes on the live stream.
async def _scan_watched_channel_reporting(handle: str) -> Dict[str, Any]:
    await broadcast_channel_status(handle, "scanning", source="watchlist")
    out = await _scan_watched_channel(handle)
    await broadcast_channel_status(handle, _status_of(out), out, source="watchlist")
    return out


SCANNER = watchlist.Scanner(DB_PATH, _scan_watched_channel_reporting)


# -----------------
# Batch scan: up to 50 public channels at once, streamed live
# -----------------
BATCH_MAX_CHANNELS = 50
BATCH_CONCURRENCY = 4
BATCH_STAGGER_SECONDS = 0.4
_BATCH: Dict[str, Any] = {"task": None, "id": None}


def _status_of(out: Dict[str, Any]) -> str:
    if out.get("error"):
        return "error"
    return "active" if out.get("read", 0) else "empty"


# Read one channel for a batch: Telegram API when configured, else the public t.me/s preview (newest `limit` posts).
async def _read_channel_for_batch(handle: str, limit: int) -> Dict[str, Any]:
    if telegram_api.configured():
        return await _scan_with_telegram_api(handle)
    try:
        scraped = await scrape_public_telegram_channel(handle, limit=limit)
    except TelegramPreviewError as exc:
        return {"new": 0, "duplicates": 0, "read": 0, "error": str(exc)[:120]}
    new, dups = await _ingest_scraped(scraped, None, actor="batch-scan")
    return {"new": len(new), "duplicates": dups, "read": len(scraped)}


# Read every handle, at most BATCH_CONCURRENCY at a time with staggered starts. Each new post is broadcast as it
# is stored (by the ingest helpers); each channel's result is broadcast when it finishes, then a BATCH_DONE summary.
async def _run_batch_scan(batch_id: str, handles: List[str], limit: int, actor: str) -> Dict[str, Any]:
    sem = asyncio.Semaphore(BATCH_CONCURRENCY)

    async def one(i: int, handle: str) -> Dict[str, Any]:
        await asyncio.sleep(i * BATCH_STAGGER_SECONDS)
        async with sem:
            await broadcast_channel_status(handle, "scanning", batch_id=batch_id)
            try:
                out = await _read_channel_for_batch(handle, limit)
            except Exception as exc:   # one bad channel must not stop the batch
                log.exception("batch scan failed for @%s", handle)
                out = {"new": 0, "duplicates": 0, "read": 0, "error": type(exc).__name__}
            watchlist.record_scan(DB_PATH, handle, *watchlist.scan_result_text(out))   # no-op if not watched
            await broadcast_channel_status(handle, _status_of(out), out, batch_id=batch_id)
            return {"channel": f"@{handle}", "status": _status_of(out), **out}

    try:
        results = await asyncio.gather(*(one(i, h) for i, h in enumerate(handles)))
        summary = {"batchId": batch_id, "channels": len(handles), "newPosts": sum(r.get("new", 0) for r in results),
                   "failed": [r["channel"] for r in results if r["status"] != "active"]}
        casework.log_event(DB_PATH, "BATCH_SCAN_DONE", None, actor, summary)
        await broadcast_event({"type": "BATCH_DONE", **summary})
        return summary
    finally:
        _BATCH["task"] = None


# Start the batch worker for `handles` unless one is already running; returns the batch id or None.
def _start_batch(handles: List[str], limit: int, actor: str) -> Optional[str]:
    if _BATCH["task"] is not None or not handles:
        return None
    batch_id = f"batch_{uuid.uuid4().hex[:10]}"
    _BATCH["id"] = batch_id
    _BATCH["task"] = asyncio.get_event_loop().create_task(_run_batch_scan(batch_id, handles, limit, actor))
    return batch_id


# Read newly tracked channels at once (4 at a time) through the batch worker, or with the scanner if a batch is busy.
def _read_new_channels(handles: List[str], actor: str) -> Dict[str, Any]:
    batch_id = _start_batch(handles, 20, actor)
    if batch_id:
        return {"readingStarted": True, "batchId": batch_id}
    started = bool(handles) and not SCANNER.lock.locked()
    if started:
        asyncio.get_event_loop().create_task(SCANNER.run_cycle(handles))
    return {"readingStarted": started, "batchId": None}


# Scan up to 50 public channels in the background (t.me links, @names or bare names). Returns at once;
# posts stream to the dashboard over /ws/stream as each channel is read. Private invites and numeric IDs are skipped.
@protected.post("/api/scan/batch")
async def scan_channel_batch(req: BatchScanRequest, officer: OfficerProfile = Depends(get_current_officer)):
    officer = _officer(officer)
    parsed = watchlist.parse_channel_list("\n".join(c.replace("\n", " ") for c in req.channels))
    private = [s["value"] for s in parsed["skipped"] if "private" in s["reason"] or "numeric" in s["reason"]]
    invalid = [s["value"] for s in parsed["skipped"] if s["value"] not in private]
    handles = parsed["channels"]
    if not handles:
        raise HTTPException(status_code=422, detail="No public channel links or @usernames found")
    if len(handles) > BATCH_MAX_CHANNELS:
        raise HTTPException(status_code=422, detail=f"{len(handles)} channels given; the limit is {BATCH_MAX_CHANNELS} per batch")
    batch_id = _start_batch(handles, req.limit, officer.actor())
    if batch_id is None:
        raise HTTPException(status_code=409, detail="A batch scan is already running; wait for it to finish")
    casework.log_event(DB_PATH, "BATCH_SCAN_START", None, officer.actor(),
                       {"batchId": batch_id, "channels": [f"@{h}" for h in handles], "limit": req.limit,
                        "skippedPrivate": len(private), "officer": officer.audit_meta()})
    return {"batchId": batch_id, "accepted": len(handles), "channels": [f"@{h}" for h in handles],
            "skippedPrivate": private, "skippedInvalid": invalid, "status": "SCANNING",
            "collector": "telegram_api" if telegram_api.configured() else "public_preview"}


# Start the periodic live scan when the server starts (PRAHARI_WATCH_ENABLED=0 or interval 0 turns it off).
@app.on_event("startup")
async def _start_watch_scanner() -> None:
    SCANNER.start()


class WatchAddRequest(BaseModel):
    handle: str = Field(min_length=2, max_length=200)
    reason: Optional[str] = Field(default="", max_length=300)


class WatchStatusRequest(BaseModel):
    status: str = Field(max_length=16)


class WatchScanRequest(BaseModel):
    handle: Optional[str] = Field(default=None, max_length=200)


class WatchLiveRequest(BaseModel):
    live: bool


# Tracked channels, how each was found (mention trail), and the scanner's last run.
@protected.get("/api/watchlist")
def get_watchlist():
    collector = "telegram_api" if telegram_api.configured() else "public_preview"
    return {**watchlist.list_channels(DB_PATH), "scanner": {**SCANNER.status(), "collector": collector}}


# Upload a .txt list of channels (one t.me link or @name per line; INSPECTOR+). They are tracked and read live,
# and a background read of the new ones starts at once. Private invite links are skipped (reading = joining).
@protected.post("/api/watchlist/import-list")
async def import_channel_list(file: UploadFile = File(...), reason: str = Form(""),
                              officer: OfficerProfile = Depends(get_current_officer)):
    officer = _officer(officer)
    require_rank(officer, "INSPECTOR", "Importing a channel list")
    raw = await file.read(256 * 1024 + 1)
    if len(raw) > 256 * 1024:
        raise HTTPException(status_code=413, detail="Channel list exceeds 256 KB")
    try:
        parsed = watchlist.parse_channel_list(raw.decode("utf-8-sig"))
    except UnicodeDecodeError:
        raise HTTPException(status_code=400, detail="The list must be a UTF-8 text file")
    except ValueError as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc
    if not parsed["channels"]:
        raise HTTPException(status_code=422, detail="No public channel links or @usernames found in the file")
    note = _str(reason).strip() or f"from list {file.filename or 'upload'}"
    result = watchlist.add_channels_bulk(DB_PATH, parsed["channels"], officer.actor(), note)
    casework.log_event(DB_PATH, "WATCH_IMPORT_LIST", None, officer.actor(),
                       {"filename": file.filename, "channels": len(parsed["channels"]), "added": len(result["added"]),
                        "skipped": len(parsed["skipped"]), "officer": officer.audit_meta()})
    to_read = [h.lstrip("@") for h in result["added"] + result["reactivated"]]
    return {**result, "skipped": parsed["skipped"], **_read_new_channels(to_read, officer.actor()),
            "collector": "telegram_api" if telegram_api.configured() else "public_preview"}


# Add a public channel to live tracking by hand.
@protected.post("/api/watchlist")
def add_watch_channel(req: WatchAddRequest, officer: OfficerProfile = Depends(get_current_officer)):
    officer = _officer(officer)
    try:
        row = watchlist.add_channel(DB_PATH, req.handle, officer.actor(), req.reason or "")
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    casework.log_event(DB_PATH, "WATCH_ADD", None, officer.actor(), {"channel": row["handle"], "officer": officer.audit_meta()})
    return row


class ApproveCandidatesRequest(BaseModel):
    handles: Optional[List[str]] = Field(default=None, max_length=500)


# Track every channel waiting for review at once (INSPECTOR+), then start reading them in the background.
@protected.post("/api/watchlist/approve-candidates")
async def approve_watch_candidates(req: ApproveCandidatesRequest, officer: OfficerProfile = Depends(get_current_officer)):
    officer = _officer(officer)
    require_rank(officer, "INSPECTOR", "Tracking all channels waiting for review")
    result = watchlist.approve_candidates(DB_PATH, req.handles)
    casework.log_event(DB_PATH, "WATCH_APPROVE_ALL", None, officer.actor(),
                       {"approved": len(result["approved"]), "stillToReview": result["stillToReview"],
                        "officer": officer.audit_meta()})
    to_read = [k for k in result.pop("keys") if watchlist.clean_handle(k)]
    return {**result, **_read_new_channels(to_read, officer.actor())}


# Approve a candidate (ACTIVE), pause, or remove a channel. Removing needs INSPECTOR+.
@protected.post("/api/watchlist/{handle}/status")
def set_watch_status(handle: str, req: WatchStatusRequest, officer: OfficerProfile = Depends(get_current_officer)):
    officer = _officer(officer)
    if req.status.upper() == "REMOVED":
        require_rank(officer, "INSPECTOR", "Removing a channel from tracking")
    try:
        row = watchlist.set_status(DB_PATH, handle, req.status)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if row is None:
        raise HTTPException(status_code=404, detail=f"Channel not on the watchlist: {handle}")
    casework.log_event(DB_PATH, "WATCH_STATUS", None, officer.actor(),
                       {"channel": row["handle"], "status": row["status"], "officer": officer.audit_meta()})
    return row


# Switch live reading on/off for a channel (INSPECTOR+): it makes the server fetch that channel's public Telegram page.
@protected.post("/api/watchlist/{handle}/live")
def set_watch_live(handle: str, req: WatchLiveRequest, officer: OfficerProfile = Depends(get_current_officer)):
    officer = _officer(officer)
    require_rank(officer, "INSPECTOR", "Changing live reading for a channel")
    try:
        row = watchlist.set_live(DB_PATH, handle, req.live)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if row is None:
        raise HTTPException(status_code=404, detail=f"Channel not on the watchlist: {handle}")
    casework.log_event(DB_PATH, "WATCH_LIVE", None, officer.actor(),
                       {"channel": row["handle"], "live": row["live"], "officer": officer.audit_meta()})
    return row


# Read one channel now (waits for the result), or start a background read of all due channels.
@protected.post("/api/watchlist/scan")
async def scan_watchlist_now(req: WatchScanRequest, officer: OfficerProfile = Depends(get_current_officer)):
    officer = _officer(officer)
    if SCANNER.lock.locked():
        raise HTTPException(status_code=409, detail="A scan is already running; try again in a minute")
    if req.handle:
        handle = watchlist.clean_handle(req.handle)
        if not handle:
            raise HTTPException(status_code=422, detail="Invalid channel name")
        if not watchlist.is_live(DB_PATH, handle):
            raise HTTPException(status_code=409, detail=f"@{handle} is not set for live reading; switch live reading on first")
        casework.log_event(DB_PATH, "WATCH_SCAN", None, officer.actor(), {"channel": f"@{handle}"})
        return await SCANNER.run_cycle([handle])
    casework.log_event(DB_PATH, "WATCH_SCAN", None, officer.actor(), {"channel": "all due"})
    asyncio.get_event_loop().create_task(SCANNER.run_cycle())
    return {"started": True, "message": "Scanning the channels that are due; refresh the watchlist in a minute."}


# -----------------
# Officer keywords + new-slang discovery
# -----------------
class KeywordRequest(BaseModel):
    term: str = Field(min_length=2, max_length=60)
    category: str = Field(max_length=16)
    strength: str = Field(default="STRONG", max_length=8)
    note: Optional[str] = Field(default="", max_length=300)
    source: Optional[str] = Field(default="OFFICER", max_length=16)


class DismissRequest(BaseModel):
    term: str = Field(min_length=1, max_length=60)


# Active and removed officer keywords, plus the allowed categories and strengths.
@protected.get("/api/keywords")
def get_keywords():
    return {"keywords": keywords.list_keywords(DB_PATH), "categories": list(keywords.CATEGORIES),
            "strengths": {"ALWAYS": "flag any message containing it",
                          "STRONG": "flag when the post reads like a sale or matches another term",
                          "WEAK": "count only alongside sale context"}}


# Add a keyword (INSPECTOR+). Applies to new messages at once; also reports earlier messages it would have caught.
@protected.post("/api/keywords")
def add_keyword(req: KeywordRequest, officer: OfficerProfile = Depends(get_current_officer)):
    officer = _officer(officer)
    require_rank(officer, "INSPECTOR", "Adding a keyword")
    source = "SUGGESTION" if (req.source or "").upper() == "SUGGESTION" else "OFFICER"
    try:
        row = keywords.add_keyword(DB_PATH, req.term, req.category, req.strength, officer.actor(), req.note or "", source)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    casework.log_event(DB_PATH, "KEYWORD_ADD", None, officer.actor(),
                       {"term": row["term"], "category": row["category"], "strength": row["strength"],
                        "source": row["source"], "officer": officer.audit_meta()})
    return {"keyword": row, "retroHunt": keywords.retro_hunt(INTERCEPTS_STORE, row["term"])}


# Deactivate a keyword (INSPECTOR+); it stays listed as removed.
@protected.delete("/api/keywords/{keyword_id}")
def remove_keyword(keyword_id: int, officer: OfficerProfile = Depends(get_current_officer)):
    officer = _officer(officer)
    require_rank(officer, "INSPECTOR", "Removing a keyword")
    row = keywords.remove_keyword(DB_PATH, keyword_id, officer.actor())
    if row is None:
        raise HTTPException(status_code=404, detail="No active keyword with that id")
    casework.log_event(DB_PATH, "KEYWORD_REMOVE", None, officer.actor(),
                       {"term": row["term"], "category": row["category"], "officer": officer.audit_meta()})
    return row


# Candidate new slang and "missed" posts, computed from the stored posts. Nothing is added automatically.
@protected.get("/api/keywords/suggestions")
def keyword_suggestions(limit: int = 25):
    flagged_channels = {c["handle"].lstrip("@") for c in watchlist.list_channels(DB_PATH)["channels"] if c["flaggedSeen"]}
    channels_with_at = {f"@{c}" for c in flagged_channels}
    return keywords.suggest(DB_PATH, list(INTERCEPTS_STORE), channels_with_at, max(1, min(limit, 50)))


# Hide a suggested term from future suggestions.
@protected.post("/api/keywords/suggestions/dismiss")
def dismiss_keyword_suggestion(req: DismissRequest, officer: OfficerProfile = Depends(get_current_officer)):
    officer = _officer(officer)
    try:
        term = keywords.dismiss_suggestion(DB_PATH, req.term, officer.actor())
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    casework.log_event(DB_PATH, "KEYWORD_DISMISS", None, officer.actor(), {"term": term, "officer": officer.audit_meta()})
    return {"dismissed": term}


# -----------------
# Analyst workflow, audit log, export
# -----------------
# Add the analyst status and the evidence-chain link (when the record has one) to a record for the API.
def _decorate(post: Dict[str, Any], statuses: Optional[Dict[str, Dict[str, Any]]] = None,
              links: Optional[Dict[str, Dict[str, Any]]] = None) -> Dict[str, Any]:
    statuses = statuses if statuses is not None else casework.all_statuses(DB_PATH)
    default = {"analystStatus": "NEW", "analystNote": "", "statusActor": None, "statusUpdatedAt": None}
    out = {**post, **statuses.get(post["id"], default)}
    if "evidenceChain" not in out:
        link = (links if links is not None else evidence.links_by_record(DB_PATH)).get(post["id"])
        if link:
            out["evidenceChain"] = link
    return out


def _complaint_keys(post: Dict[str, Any]) -> List[str]:
    keys = [k for _, k in complaints.keys_for_entities(post.get("entities") or {})]
    for name in (post.get("channel"), post.get("author")):
        if isinstance(name, str) and name.startswith("@") and " " not in name:
            keys.append(complaints.handle_key(name))
    return keys


def _attach_complaints(items: List[Dict[str, Any]], posts_by_id: Dict[str, Dict[str, Any]], rescore: bool) -> List[Dict[str, Any]]:
    """Cross-check each item's identifiers against loaded cybercrime complaints (if any were uploaded)."""
    if not items or complaints.count(DB_PATH) == 0:
        return items
    keys_by_item = {i: _complaint_keys(posts_by_id.get(it.get("postId") or it.get("id"), it)) for i, it in enumerate(items)}
    found = complaints.lookup(DB_PATH, [k for ks in keys_by_item.values() for k in ks])
    for i, it in enumerate(items):
        acks: Dict[str, Dict[str, Any]] = {}
        matched_keys = []
        for k in keys_by_item[i]:
            if k in found:
                matched_keys.append(k)
                for m in found[k]:
                    acks.setdefault(m["ackNo"], {**m, "matchedOn": k})
        if not acks:
            continue
        it["complaintCount"] = len(acks)
        it["complaintMatches"] = list(acks.values())[:5]
        it["complaintMatchedOn"] = matched_keys
        if rescore:
            it["riskScore"] = it.get("riskScore", 0) + 2
            it["riskReasons"] = [*it.get("riskReasons", []), f"identifier found in {len(acks)} cybercrime complaint{'s' if len(acks) > 1 else ''}"]
            it["riskLevel"] = "HIGH" if it["riskScore"] >= 5 else "MEDIUM" if it["riskScore"] >= 3 else "LOW"
    if rescore:
        order = {"HIGH": 0, "MEDIUM": 1, "LOW": 2}
        items.sort(key=lambda a: (order[a["riskLevel"]], -a["riskScore"]))
    return items


def _alerts_with_status(risk: Optional[str] = None, status: Optional[str] = None) -> List[Dict[str, Any]]:
    statuses = casework.all_statuses(DB_PATH)
    alerts = [_decorate_alert(a, statuses) for a in build_alerts(INTERCEPTS_STORE)]
    alerts = _attach_complaints(alerts, {p["id"]: p for p in INTERCEPTS_STORE}, rescore=True)
    if risk:
        alerts = [a for a in alerts if a["riskLevel"] == risk.upper()]
    if status:
        alerts = [a for a in alerts if a["analystStatus"] == status.upper()]
    return alerts


def _decorate_alert(alert: Dict[str, Any], statuses: Dict[str, Dict[str, Any]]) -> Dict[str, Any]:
    default = {"analystStatus": "NEW", "analystNote": "", "statusActor": None, "statusUpdatedAt": None}
    return {**alert, **statuses.get(alert["postId"], default)}


def _check_admin(token: Optional[str]) -> None:
    """Complaint data is real and sensitive. If PRAHARI_ADMIN_TOKEN is set on the server, uploads and deletes need it."""
    expected = os.environ.get("PRAHARI_ADMIN_TOKEN", "")
    if expected and (token or "") != expected:
        raise HTTPException(status_code=403, detail="Admin token required to load or clear complaint data")


@protected.post("/api/complaints/upload")
async def upload_complaints(files: List[UploadFile] = File(...), analyst: str = Form("analyst"),
                            x_admin_token: Optional[str] = Header(default=None),
                            officer: OfficerProfile = Depends(get_current_officer)):
    officer = _officer(officer)
    require_rank(officer, "INSPECTOR", "Loading NCRP complaint data")
    _check_admin(_str(x_admin_token) or None)
    analyst = officer.actor()
    totals = {"files": 0, "rows": 0, "identifiersAdded": 0}
    errors = []
    for f in files:
        content = await f.read()
        if len(content) > 20 * 1024 * 1024:
            errors.append(f"{f.filename}: larger than 20 MB")
            continue
        try:
            res = await asyncio.to_thread(complaints.load_csv, DB_PATH, content.decode("utf-8-sig"))
        except (UnicodeDecodeError, ValueError) as exc:
            errors.append(f"{f.filename}: {exc}")
            continue
        totals["files"] += 1
        totals["rows"] += res["rows"]
        totals["identifiersAdded"] += res["identifiersAdded"]
    if not totals["files"]:
        raise HTTPException(status_code=400, detail="; ".join(errors) or "No complaint files")
    # Audit: counts only, never content.
    await asyncio.to_thread(casework.log_event, DB_PATH, "COMPLAINTS_LOADED", None, analyst, {**totals, "errors": len(errors)})
    return {**totals, "errors": errors, "summary": complaints.summary(DB_PATH)}


@protected.get("/api/complaints/summary")
def complaints_summary():
    s = complaints.summary(DB_PATH)
    if s["complaints"]:
        matched = _attach_complaints([dict(p) for p in INTERCEPTS_STORE], {p["id"]: p for p in INTERCEPTS_STORE}, rescore=False)
        s["postsMatched"] = sum(1 for p in matched if p.get("complaintCount"))
        s["postsChecked"] = len(matched)
    return s


@protected.delete("/api/complaints")
def clear_complaints(analyst: str = "analyst", x_admin_token: Optional[str] = Header(default=None),
                     officer: OfficerProfile = Depends(get_current_officer)):
    officer = _officer(officer)
    require_rank(officer, "INSPECTOR", "Deleting NCRP complaint data")
    _check_admin(_str(x_admin_token) or None)
    complaints.clear(DB_PATH)
    casework.log_event(DB_PATH, "COMPLAINTS_CLEARED", None, officer.actor(), {"officer": officer.audit_meta()})
    return {"cleared": True}


@protected.post("/api/posts/{post_id}/status")
def set_post_status(post_id: str, req: StatusRequest, officer: OfficerProfile = Depends(get_current_officer)):
    """Change a case status. The actor is the logged-in officer (req.analyst is ignored);
    ESCALATED and CLOSED need INSPECTOR rank or above."""
    officer = _officer(officer)
    if not any(p["id"] == post_id for p in INTERCEPTS_STORE) and casework.stored_post(DB_PATH, post_id) is None:
        raise HTTPException(status_code=404, detail=f"Post not found: {post_id}")
    minimum = STATUS_MIN_RANK.get((req.status or "").strip().upper())
    if minimum:
        require_rank(officer, minimum, f"Marking a case {req.status.strip().upper()}")
    try:
        return casework.set_status(DB_PATH, post_id, req.status, req.note or "", officer.actor(), officer.audit_meta())
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@protected.get("/api/posts/{post_id}/history")
def post_history(post_id: str):
    return casework.audit_entries(DB_PATH, post_id=post_id, limit=200)


@protected.get("/api/audit")
def audit_log(limit: int = 100):
    return casework.audit_entries(DB_PATH, limit=limit)


@protected.get("/api/audit/verify")
def audit_verify():
    return casework.verify_chain(DB_PATH)


_EXPORT_FIELDS = ["alertId", "postId", "capturedAtUtc", "platform", "channel", "sourceType", "categories", "direction",
                  "confidence", "riskLevel", "riskScore", "riskReasons", "districtId", "phones", "upis", "handles",
                  "wallets", "bankAccounts", "analystStatus", "analystNote", "sha256", "text"]


def _csv_safe(value: Any) -> str:
    """Untrusted text must not become a spreadsheet formula when the export is opened in Excel."""
    text = "" if value is None else str(value)
    return "'" + text if text[:1] in ("=", "+", "-", "@", "\t", "\r") else text


def _export_row(a: Dict[str, Any]) -> Dict[str, Any]:
    ents = a.get("entities") or {}
    return {
        "alertId": a["alertId"], "postId": a["postId"], "capturedAtUtc": a["evidence"].get("capturedAtUtc"),
        "platform": a.get("platform"), "channel": a.get("channel"), "sourceType": a["evidence"].get("sourceType"),
        "categories": a.get("categories"), "direction": a.get("direction"), "confidence": a.get("confidence"),
        "riskLevel": a["riskLevel"], "riskScore": a["riskScore"], "riskReasons": a["riskReasons"],
        "districtId": a.get("districtId"), "phones": ents.get("phones", []), "upis": ents.get("upis", []),
        "handles": ents.get("handles", []), "wallets": ents.get("wallets", []), "bankAccounts": ents.get("bankAccounts", []),
        "analystStatus": a["analystStatus"], "analystNote": a.get("analystNote", ""),
        "sha256": a["evidence"].get("sha256"), "text": a["evidence"].get("text"),
    }


@protected.get("/api/export")
def export_alerts(format: str = "csv", risk: Optional[str] = None, status: Optional[str] = None, analyst: str = "analyst",
                  officer: OfficerProfile = Depends(get_current_officer)):
    officer = _officer(officer)
    rows = [_export_row(a) for a in _alerts_with_status(risk, status)]
    casework.log_event(DB_PATH, "EXPORT", None, officer.actor(),
                       {"format": format, "risk": risk, "status": status, "rows": len(rows), "officer": officer.audit_meta()})
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    if format.lower() == "json":
        body = json.dumps({"exportedAtUtc": stamp, "note": "Prototype export; SHA-256 values are content digests, not legal certificates", "alerts": rows}, ensure_ascii=False, indent=2)
        return Response(body, media_type="application/json", headers={"Content-Disposition": f'attachment; filename="prahari_alerts_{stamp}.json"'})
    if format.lower() != "csv":
        raise HTTPException(status_code=422, detail="format must be csv or json")
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(_EXPORT_FIELDS)
    for r in rows:
        writer.writerow([_csv_safe("; ".join(r[f]) if isinstance(r[f], list) else r[f]) for f in _EXPORT_FIELDS])
    return Response("\ufeff" + buf.getvalue(), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="prahari_alerts_{stamp}.csv"'})


# -----------------
# Image intake (OCR + perceptual hash)
# -----------------
@protected.post("/api/ingest/image")
async def ingest_image(file: UploadFile = File(...), channel: str = Form("@image_upload"), platform: str = Form("UNKNOWN"),
                       districtId: str = Form(""), ocrText: str = Form(""), analyst: str = Form("analyst"),
                       sourceTimestamp: str = Form(""), x_gemini_key: Optional[str] = Header(default=None),
                       officer: OfficerProfile = Depends(get_current_officer)):
    channel, platform, districtId = _str(channel, "@image_upload"), _str(platform, "UNKNOWN"), _str(districtId)
    sourceTimestamp = _str(sourceTimestamp) or None
    ocrText, analyst = _str(ocrText), _officer(officer).actor()
    data = await file.read(images.MAX_IMAGE_BYTES + 1)
    try:
        meta, _img = await asyncio.to_thread(images.analyse_image, data)
    except images.ImageError as exc:
        raise HTTPException(status_code=413 if "8 MB" in str(exc) else 400, detail=str(exc)) from exc
    text = await asyncio.to_thread(images.server_ocr, data)
    ocr_source = "server_tesseract"
    if not text.strip():
        text = (ocrText or "").strip()[:50_000]
        ocr_source = "browser_ocr" if text else "none"
    text = images.clean_ocr_text(text)
    if not text:
        # Keep the image (its hash can still link it to other posts), with a text unique to this file.
        text = f"[no readable text in image sha256:{meta['sha256'][:16]}]"
    meta["ocrSource"] = ocr_source
    meta["note"] = "The image file itself is not stored; only its SHA-256, perceptual hash and the extracted text are kept"
    gkey = key_from_header(x_gemini_key)
    rec = process_and_store_post(
        channel=channel, raw_text=text, district_hint=districtId, source_type="UPLOADED_IMAGE",
        source_reference=file.filename or "uploaded image", source_timestamp=sourceTimestamp,
        classification=await asyncio.to_thread(hybrid_classify, text, gkey),
        entities=await asyncio.to_thread(extract_entities, text),
        platform=platform, image=meta, actor=analyst)
    if not rec.get("duplicate"):
        await broadcast_new_intercept(rec)
    return _decorate(rec)


@protected.get("/api/image-matches")
def image_matches(max_distance: int = 10):
    """Groups of posts whose images are near-identical (perceptual-hash distance), nearest pairs first."""
    max_distance = max(0, min(max_distance, 20))
    posts = [p for p in INTERCEPTS_STORE if (p.get("image") or {}).get("phash")]
    parent = {p["id"]: p["id"] for p in posts}
    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x
    best: Dict[str, int] = {}
    for i, a in enumerate(posts):
        for b in posts[i + 1:]:
            d = images.hamming(a["image"]["phash"], b["image"]["phash"])
            if d <= max_distance:
                parent[find(a["id"])] = find(b["id"])
                best[a["id"]] = min(best.get(a["id"], 64), d)
                best[b["id"]] = min(best.get(b["id"], 64), d)
    groups: Dict[str, List[Dict[str, Any]]] = {}
    for p in posts:
        groups.setdefault(find(p["id"]), []).append(p)
    out = []
    for members in groups.values():
        if len(members) < 2:
            continue
        chans = sorted({m["channel"] for m in members})
        out.append({"size": len(members), "channels": chans, "crossChannel": len(chans) > 1,
                    "postIds": [m["id"] for m in members], "closest": min(best.get(m["id"], 64) for m in members)})
    out.sort(key=lambda g: (-g["crossChannel"], -g["size"]))
    return out

# -----------------
# WebSocket Real-time Stream
# -----------------
WS_AUTH_TIMEOUT_SECONDS = 10

# Browsers cannot set an Authorization header on a WebSocket, so the first message must be
# {"type": "auth", "token": "<officer JWT or PRAHARI_API_TOKEN>"}. Anything else closes the socket with 1008.
@app.websocket("/ws/stream")
async def websocket_stream(websocket: WebSocket):
    await websocket.accept()
    try:
        first = await asyncio.wait_for(websocket.receive_text(), timeout=WS_AUTH_TIMEOUT_SECONDS)
        msg = json.loads(first)
        token = msg.get("token") if isinstance(msg, dict) and msg.get("type") == "auth" else None
    except (asyncio.TimeoutError, ValueError, WebSocketDisconnect):
        token = None
    if officer_for_bearer(token if isinstance(token, str) else None) is None:
        try:
            await websocket.close(code=1008, reason="Missing or invalid access token")
        except RuntimeError:
            pass   # client already went away
        return
    await websocket.send_text(json.dumps({"type": "AUTH_OK"}))
    ACTIVE_WEBSOCKETS.append(websocket)
    try:
        while True:
            # Keepalive ping/pong
            data = await websocket.receive_text()
            if data == "ping":
                await websocket.send_text("pong")
    except WebSocketDisconnect:
        if websocket in ACTIVE_WEBSOCKETS:
            ACTIVE_WEBSOCKETS.remove(websocket)

async def broadcast_new_intercept(record: Dict[str, Any]):
    await broadcast_event({"type": "NEW_INTERCEPT", "data": record})


# Progress of one channel read: status is "scanning", then "active" (posts read), "empty" or "error".
async def broadcast_channel_status(handle: str, status: str, out: Optional[Dict[str, Any]] = None,
                                   batch_id: Optional[str] = None, source: str = "batch"):
    out = out or {}
    await broadcast_event({"type": "CHANNEL_STATUS", "channel": f"@{handle.lstrip('@')}", "status": status,
                           "batchId": batch_id, "source": source, "new": out.get("new", 0),
                           "duplicates": out.get("duplicates", 0), "read": out.get("read", 0),
                           "error": out.get("error")})


async def broadcast_event(message: Dict[str, Any]):
    dead_sockets = []
    payload = json.dumps(message)
    for ws in list(ACTIVE_WEBSOCKETS):
        try:
            await ws.send_text(payload)
        except Exception:
            dead_sockets.append(ws)
    for ws in dead_sockets:
        if ws in ACTIVE_WEBSOCKETS:
            ACTIVE_WEBSOCKETS.remove(ws)

# Register the token-protected /api/* routes (must come after they are all defined above).
app.include_router(protected)

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
