"""Channel watchlist, cross-channel discovery and the live scanner.

* Every Telegram channel that arrives through a dataset import or a live scan is tracked (source DATASET / LIVE).
  Officers can add channels by hand (MANUAL). Channels known only by display name (Telegram exports often have no
  @username) are tracked by a normalised name; they can be analysed but not read live.
* Live reading is OFF for channels that come from imported data (their names may be synthetic and could collide with
  real channels; the PS02 scope forbids engaging with channels). It is ON for channels an officer adds by hand or that
  were found by a live read, and an INSPECTOR can switch it on for any @username channel.
* Discovery: when a tracked channel posts a FLAGGED message that mentions another channel (t.me link, @handle, or a
  "forwarded from" origin), that channel is added automatically (source DISCOVERED), with the trail kept in
  channel_mentions. Mentions in unflagged posts make the channel a CANDIDATE that an officer can approve.
  Limits: discovered channels are at most MAX_DEPTH hops from a seed, and the list is capped at MAX_CHANNELS.
* The scanner re-reads each ACTIVE channel's public Telegram preview (t.me/s/<name>) every few minutes and sends new
  posts through the normal pipeline (dedup, classification, evidence chain). A name with no public preview (often a
  person's account rather than a channel) is marked UNREACHABLE after repeated empty reads.
"""
import asyncio
import datetime
import logging
import os
import re
import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Any, Awaitable, Callable, Dict, List, Optional, Tuple

log = logging.getLogger("prahari.watchlist")

STATUSES = ("ACTIVE", "CANDIDATE", "PAUSED", "REMOVED", "UNREACHABLE")
MAX_DEPTH = int(os.environ.get("PRAHARI_WATCH_MAX_DEPTH", "2"))
MAX_CHANNELS = int(os.environ.get("PRAHARI_WATCH_MAX_CHANNELS", "200"))
SCAN_INTERVAL_MIN = float(os.environ.get("PRAHARI_WATCH_INTERVAL_MINUTES", "15"))
SCAN_BATCH = int(os.environ.get("PRAHARI_WATCH_BATCH", "40"))           # channels per cycle
SCAN_GAP_SECONDS = float(os.environ.get("PRAHARI_WATCH_GAP_SECONDS", "3"))  # pause between channels (be polite)
EMPTY_READS_BEFORE_UNREACHABLE = 2

_HANDLE = re.compile(r"^[a-z][a-z0-9_]{3,31}$")
_TME = re.compile(r"(?:https?://)?(?:www\.)?(?:t|telegram)\.me/(?:s/)?([A-Za-z][A-Za-z0-9_]{3,31})(?![A-Za-z0-9_])", re.I)
_RESERVED = {"joinchat", "addstickers", "share", "proxy", "socks", "iv", "login", "setlanguage", "contact", "s"}
_KIND_LABEL = {"TME_LINK": "t.me link", "HANDLE": "@handle mention", "FORWARDED_FROM": "forwarded from",
               "ABOUT_LINK": "link in channel description"}
_INVITE = re.compile(r"(?:t|telegram)\.me/(?:\+|joinchat/)([A-Za-z0-9_\-]+)", re.I)
MAX_LIST_LINES = 500
# Source types whose channel is a real Telegram channel worth tracking (not analyst notes or demo seeds).
_TRACKED_SOURCES = {"UPLOADED_DATASET": "DATASET", "LIVE_TELEGRAM_PREVIEW": "LIVE", "TELEGRAM_API": "LIVE"}
# Columns added after the first release; created on existing databases at start-up.
_LATER_COLUMNS = {"last_message_id": "INTEGER NOT NULL DEFAULT 0", "title": "TEXT", "about": "TEXT",
                  "subscribers": "INTEGER", "profile_json": "TEXT", "profile_at": "TEXT"}


def _now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def _connect(db_path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(db_path, timeout=30)
    conn.row_factory = sqlite3.Row
    return conn


_NON_WORD = re.compile(r"[^0-9a-z\u0900-\u097f]+")


# Key for a channel: its @username when it has one, else a normalised display name ("current account rent high limit").
def channel_key(value: Optional[str]) -> Optional[str]:
    handle = clean_handle(value)
    if handle and not re.search(r"\s", (value or "").strip().lstrip("@")):
        return handle
    name = _NON_WORD.sub(" ", (value or "").lower().lstrip("@")).strip()
    name = re.sub(r"\s+", " ", name)
    return name[:80] if len(name) >= 3 else None


def _is_handle(key: str) -> bool:
    return bool(_HANDLE.match(key)) and key not in _RESERVED


# "@Some_Channel", "t.me/some_channel", "https://t.me/s/some_channel" -> "some_channel"; None if not a valid name.
def clean_handle(value: Optional[str]) -> Optional[str]:
    if not value:
        return None
    v = value.strip()
    m = _TME.search(v)
    v = (m.group(1) if m else v).lstrip("@").split("/")[0].split("?")[0].lower()
    return v if _HANDLE.match(v) and v not in _RESERVED else None


# Create the watchlist tables.
def init_tables(db_path: Path) -> None:
    with closing(_connect(db_path)) as conn:
        conn.executescript("""
        CREATE TABLE IF NOT EXISTS watch_channels (
            handle TEXT PRIMARY KEY,
            status TEXT NOT NULL,
            source TEXT NOT NULL,
            depth INTEGER NOT NULL DEFAULT 0,
            discovered_from TEXT,
            discovered_post_id TEXT,
            reason TEXT,
            added_by TEXT,
            added_at TEXT NOT NULL,
            last_scanned_at TEXT,
            last_result TEXT,
            empty_reads INTEGER NOT NULL DEFAULT 0,
            posts_seen INTEGER NOT NULL DEFAULT 0,
            flagged_seen INTEGER NOT NULL DEFAULT 0,
            live INTEGER NOT NULL DEFAULT 0,
            display TEXT
        );
        CREATE TABLE IF NOT EXISTS channel_mentions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            from_channel TEXT NOT NULL,
            to_channel TEXT NOT NULL,
            post_id TEXT NOT NULL,
            kind TEXT NOT NULL,
            flagged INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            UNIQUE (from_channel, to_channel, post_id, kind)
        );
        CREATE INDEX IF NOT EXISTS ix_mentions_to ON channel_mentions(to_channel);
        """)
        have = {r["name"] for r in conn.execute("PRAGMA table_info(watch_channels)")}
        for col, ddl in _LATER_COLUMNS.items():
            if col not in have:
                conn.execute(f"ALTER TABLE watch_channels ADD COLUMN {col} {ddl}")
        conn.commit()


# Parse an uploaded list (one channel per line: t.me links, @names or bare names; # starts a comment).
# Returns the valid @usernames (deduplicated, in order) and the lines that were skipped, with the reason.
def parse_channel_list(text: str) -> Dict[str, Any]:
    channels: List[str] = []
    skipped: List[Dict[str, Any]] = []
    lines = (text or "").splitlines()
    if len(lines) > MAX_LIST_LINES:
        raise ValueError(f"The list has {len(lines)} lines; the limit is {MAX_LIST_LINES}")
    for n, raw in enumerate(lines, start=1):
        line = raw.split("#", 1)[0].strip().strip(",;")
        if not line:
            continue
        if re.search(r"(?:t|telegram)\.me/(?:c/|s/)?-?\d{5,}", line) or re.fullmatch(r"-?100\d{6,}", line):
            skipped.append({"line": n, "value": line[:120], "reason": "numeric channel ID, not a public @username: "
                            "Telegram only lets members read a channel by its number, and joining is not allowed. "
                            "Ask for the channel's public t.me/<name> link instead"})
            continue
        if _INVITE.search(line):
            skipped.append({"line": n, "value": line[:120], "reason": "private invite link: reading it would mean joining, so it is skipped"})
            continue
        found = [clean_handle(m.group(0)) for m in _TME.finditer(line)]
        if not found:
            found = [clean_handle(m) for m in re.findall(r"(?<![\w.])@[A-Za-z][A-Za-z0-9_]{3,31}", line)]
        if not found:
            # bare names only when the line is nothing but names ("alpha_channel, beta_channel"), never prose
            parts = [x.strip() for x in re.split(r"[,;]+", line) if x.strip()]
            if parts and all(not re.search(r"\s", x) for x in parts):
                found = [clean_handle(x) for x in parts]
                if not all(found):
                    found = []
        found = [h for h in found if h]
        if not found:
            skipped.append({"line": n, "value": line[:120], "reason": "not a public channel link or @username"})
            continue
        for h in found:
            if h not in channels:
                channels.append(h)
    return {"channels": channels, "skipped": skipped}


# Add many channels at once (officer upload). Existing active ones are left as they are.
def add_channels_bulk(db_path: Path, handles: List[str], actor: str, reason: str) -> Dict[str, List[str]]:
    added, already, reactivated = [], [], []
    with closing(_connect(db_path)) as conn:
        for h in handles:
            row = _get(conn, h)
            if row and row["status"] == "ACTIVE":
                if not row["live"]:
                    conn.execute("UPDATE watch_channels SET live=1, empty_reads=0 WHERE handle=?", (h,))
                    reactivated.append(h)
                else:
                    already.append(h)
            elif row:
                conn.execute("UPDATE watch_channels SET status='ACTIVE', live=1, empty_reads=0, reason=? WHERE handle=?",
                             (reason[:300], h))
                reactivated.append(h)
            else:
                conn.execute("INSERT INTO watch_channels (handle, status, source, depth, reason, added_by, added_at, live) "
                             "VALUES (?, 'ACTIVE', 'MANUAL', 0, ?, ?, ?, 1)", (h, reason[:300], actor, _now()))
                added.append(h)
        conn.commit()
    return {"added": [f"@{h}" for h in added], "alreadyTracked": [f"@{h}" for h in already],
            "reactivated": [f"@{h}" for h in reactivated]}


# Approve channels waiting for review (all of them, or the given ones): they become ACTIVE and are read live
# (when they have an @username). Stops at MAX_CHANNELS. Returns the approved handles and how many were left.
def approve_candidates(db_path: Path, only: Optional[List[str]] = None) -> Dict[str, Any]:
    wanted = {channel_key(h) for h in only} if only else None
    approved: List[str] = []
    with closing(_connect(db_path)) as conn:
        conn.execute("BEGIN IMMEDIATE")
        rows = conn.execute("SELECT handle FROM watch_channels WHERE status='CANDIDATE' ORDER BY added_at, handle").fetchall()
        room = max(MAX_CHANNELS - _count_tracked(conn), 0)
        for r in rows:
            if wanted is not None and r["handle"] not in wanted:
                continue
            if len(approved) >= room:
                break
            conn.execute("UPDATE watch_channels SET status='ACTIVE', empty_reads=0, live=? WHERE handle=?",
                         (1 if _is_handle(r["handle"]) else 0, r["handle"]))
            approved.append(r["handle"])
        left = conn.execute("SELECT COUNT(*) FROM watch_channels WHERE status='CANDIDATE'").fetchone()[0]
        conn.commit()
    return {"approved": [f"@{h}" if _is_handle(h) else h for h in approved], "keys": approved,
            "stillToReview": left, "limitReached": left > 0 and wanted is None and len(approved) >= room,
            "maxChannels": MAX_CHANNELS}


# Last Telegram message id stored for a channel (0 = never read with the Telegram API).
def last_message_id(db_path: Path, handle: str) -> int:
    with closing(_connect(db_path)) as conn:
        row = _get(conn, handle)
    return int(row["last_message_id"] or 0) if row else 0


# Store the channel profile from the Telegram API, remember the newest message read, and follow links in the
# description (an "about" link from a channel with flagged posts is followed automatically, else reviewed).
def save_profile(db_path: Path, handle: str, profile: Dict[str, Any], newest_message_id: int) -> List[Dict[str, Any]]:
    import json
    changes: List[Dict[str, Any]] = []
    with closing(_connect(db_path)) as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = _get(conn, handle)
        if row is None:
            conn.rollback()
            return changes
        conn.execute("UPDATE watch_channels SET title=?, about=?, subscribers=?, profile_json=?, profile_at=?, "
                     "last_message_id=MAX(last_message_id, ?), display=COALESCE(display, ?) WHERE handle=?",
                     (profile.get("title"), (profile.get("about") or "")[:2000] or None, profile.get("subscribers"),
                      json.dumps(profile, ensure_ascii=False, default=str), _now(), int(newest_message_id or 0),
                      profile.get("title"), handle))
        suspicious = row["flagged_seen"] > 0
        for m in _TME.finditer(profile.get("about") or ""):
            to = clean_handle(m.group(1))
            if not to or to == handle:
                continue
            conn.execute("INSERT OR IGNORE INTO channel_mentions (from_channel, to_channel, post_id, kind, flagged, created_at) "
                         "VALUES (?,?,?,?,?,?)", (handle, to, f"about:{handle}", "ABOUT_LINK", 1 if suspicious else 0, _now()))
            if _get(conn, to) is None:
                status = "ACTIVE" if suspicious and row["depth"] < MAX_DEPTH and _count_tracked(conn) < MAX_CHANNELS else "CANDIDATE"
                conn.execute("INSERT INTO watch_channels (handle, status, source, depth, discovered_from, reason, added_by, "
                             "added_at, live) VALUES (?,?, 'DISCOVERED', ?, ?, ?, 'auto-discovery', ?, ?)",
                             (to, status, row["depth"] + 1, handle, f"link in the description of @{handle}", _now(), row["live"]))
                changes.append({"handle": to, "status": status, "from": handle, "postId": None, "kind": "ABOUT_LINK"})
        conn.commit()
    return changes


def _get(conn: sqlite3.Connection, handle: str) -> Optional[sqlite3.Row]:
    return conn.execute("SELECT * FROM watch_channels WHERE handle = ?", (handle,)).fetchone()


def _count_tracked(conn: sqlite3.Connection) -> int:
    return conn.execute("SELECT COUNT(*) FROM watch_channels WHERE status IN ('ACTIVE','UNREACHABLE','PAUSED')").fetchone()[0]


# Add a channel by hand, or re-activate one. Returns (row, created).
def add_channel(db_path: Path, handle_or_link: str, actor: str, reason: str = "") -> Dict[str, Any]:
    handle = clean_handle(handle_or_link)
    if not handle:
        raise ValueError("Give a public channel name like @channel_name or a t.me/channel_name link")
    with closing(_connect(db_path)) as conn:
        row = _get(conn, handle)
        if row and row["status"] == "ACTIVE":
            raise ValueError(f"@{handle} is already being tracked")
        if row:
            conn.execute("UPDATE watch_channels SET status='ACTIVE', empty_reads=0, added_by=?, reason=?, live=1 WHERE handle=?",
                         (actor, reason or row["reason"], handle))
        else:
            conn.execute("INSERT INTO watch_channels (handle, status, source, depth, reason, added_by, added_at, live) "
                         "VALUES (?, 'ACTIVE', 'MANUAL', 0, ?, ?, ?, 1)", (handle, reason[:300], actor, _now()))
        conn.commit()
        return _public(_get(conn, handle))


# Change a channel's status (ACTIVE / PAUSED / REMOVED; approving a CANDIDATE = ACTIVE).
def set_status(db_path: Path, handle: str, status: str) -> Optional[Dict[str, Any]]:
    handle, status = channel_key(handle) or "", (status or "").upper()
    if status not in ("ACTIVE", "PAUSED", "REMOVED"):
        raise ValueError("status must be ACTIVE, PAUSED or REMOVED")
    with closing(_connect(db_path)) as conn:
        if not _get(conn, handle):
            return None
        conn.execute("UPDATE watch_channels SET status=?, empty_reads=CASE WHEN ?='ACTIVE' THEN 0 ELSE empty_reads END "
                     "WHERE handle=?", (status, status, handle))
        conn.commit()
        return _public(_get(conn, handle))


# Switch live reading on/off for one channel (only channels with an @username can be read live).
def set_live(db_path: Path, key: str, live: bool) -> Optional[Dict[str, Any]]:
    key = channel_key(key) or ""
    with closing(_connect(db_path)) as conn:
        row = _get(conn, key)
        if not row:
            return None
        if live and not _is_handle(key):
            raise ValueError("This channel is known only by its display name; live reading needs its @username")
        conn.execute("UPDATE watch_channels SET live=?, empty_reads=0 WHERE handle=?", (1 if live else 0, key))
        conn.commit()
        return _public(_get(conn, key))


# Channel references in one post: t.me links, @handles, and the forwarded-from origin.
def mentions_in(post: Dict[str, Any]) -> List[Dict[str, str]]:
    found: Dict[str, str] = {}
    for m in _TME.finditer(post.get("rawText") or ""):
        h = clean_handle(m.group(1))
        if h:
            found.setdefault(h, "TME_LINK")
    for h in (post.get("entities") or {}).get("handles", []):
        h = clean_handle(h)
        if h:
            found.setdefault(h, "HANDLE")
    fwd = channel_key(post.get("forwardedFrom"))
    if fwd:
        found[fwd] = "FORWARDED_FROM"
    return [{"handle": h, "kind": k} for h, k in found.items()]


# Track the post's own channel and discover the channels it mentions. Returns newly added/candidate channels.
def observe_post(db_path: Path, post: Dict[str, Any]) -> List[Dict[str, Any]]:
    source = _TRACKED_SOURCES.get(post.get("sourceType") or "")
    platform = (post.get("platform") or "UNKNOWN").upper()
    src = channel_key(post.get("channel"))
    if not source or not src or platform not in ("TELEGRAM", "UNKNOWN"):
        return []
    flagged = bool(post.get("categories"))
    changes: List[Dict[str, Any]] = []
    with closing(_connect(db_path)) as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = _get(conn, src)
        live = 1 if source == "LIVE" else 0   # imported names are never read live automatically
        if row is None:
            conn.execute("INSERT INTO watch_channels (handle, status, source, depth, reason, added_by, added_at, live, display) "
                         "VALUES (?, 'ACTIVE', ?, 0, ?, 'system', ?, ?, ?)",
                         (src, source, f"seen in {source.lower()} data", _now(), live if _is_handle(src) else 0,
                          (post.get("channel") or "").lstrip("@")[:80]))
            row = _get(conn, src)
        conn.execute("UPDATE watch_channels SET posts_seen = posts_seen + 1, flagged_seen = flagged_seen + ? WHERE handle = ?",
                     (1 if flagged else 0, src))
        src_depth = row["depth"]
        for ref in mentions_in(post):
            to = ref["handle"]
            if to == src:
                continue
            conn.execute("INSERT OR IGNORE INTO channel_mentions (from_channel, to_channel, post_id, kind, flagged, created_at) "
                         "VALUES (?,?,?,?,?,?)", (src, to, post["id"], ref["kind"], 1 if flagged else 0, _now()))
            existing = _get(conn, to)
            why = f"{'flagged' if flagged else 'unflagged'} post {post['id']} in @{src} ({_KIND_LABEL[ref['kind']]})"
            if existing is None:
                if flagged and src_depth < MAX_DEPTH and _count_tracked(conn) < MAX_CHANNELS:
                    status = "ACTIVE"
                else:
                    status = "CANDIDATE"
                conn.execute("INSERT INTO watch_channels (handle, status, source, depth, discovered_from, discovered_post_id, "
                             "reason, added_by, added_at, live) VALUES (?,?, 'DISCOVERED', ?, ?, ?, ?, 'auto-discovery', ?, ?)",
                             (to, status, src_depth + 1, src, post["id"], why[:300], _now(),
                              live if _is_handle(to) else 0))
                changes.append({"handle": to, "status": status, "from": src, "postId": post["id"], "kind": ref["kind"]})
            elif existing["status"] == "CANDIDATE" and flagged and src_depth < MAX_DEPTH and _count_tracked(conn) < MAX_CHANNELS:
                conn.execute("UPDATE watch_channels SET status='ACTIVE', reason=?, discovered_from=?, discovered_post_id=? "
                             "WHERE handle=?", (why[:300], src, post["id"], to))
                changes.append({"handle": to, "status": "ACTIVE", "from": src, "postId": post["id"], "kind": ref["kind"]})
        conn.commit()
    return changes


def _public(r: Optional[sqlite3.Row]) -> Optional[Dict[str, Any]]:
    if r is None:
        return None
    is_handle = _is_handle(r["handle"])
    label = lambda k: (f"@{k}" if _is_handle(k) else k) if k else None  # noqa: E731
    import json
    try:
        profile = json.loads(r["profile_json"]) if r["profile_json"] else None
    except ValueError:
        profile = None
    return {"handle": label(r["handle"]), "key": r["handle"], "displayName": r["display"] or None,
            "title": r["title"], "about": r["about"], "subscribers": r["subscribers"], "profile": profile,
            "profileAt": r["profile_at"], "lastMessageId": r["last_message_id"],
            "hasUsername": is_handle, "live": bool(r["live"]),
            "status": r["status"], "source": r["source"], "depth": r["depth"],
            "discoveredFrom": label(r["discovered_from"]),
            "discoveredPostId": r["discovered_post_id"], "reason": r["reason"], "addedBy": r["added_by"],
            "addedAt": r["added_at"], "lastScannedAt": r["last_scanned_at"], "lastResult": r["last_result"],
            "postsSeen": r["posts_seen"], "flaggedSeen": r["flagged_seen"],
            "url": f"https://t.me/s/{r['handle']}" if is_handle else None}


# The full watchlist with mention counts, for the UI.
def list_channels(db_path: Path) -> Dict[str, Any]:
    with closing(_connect(db_path)) as conn:
        rows = conn.execute("SELECT * FROM watch_channels WHERE status != 'REMOVED' ORDER BY "
                            "CASE status WHEN 'CANDIDATE' THEN 0 WHEN 'ACTIVE' THEN 1 ELSE 2 END, flagged_seen DESC, handle").fetchall()
        mentions = conn.execute("SELECT from_channel, to_channel, kind, SUM(flagged) AS flagged, COUNT(*) AS n "
                                "FROM channel_mentions GROUP BY from_channel, to_channel, kind").fetchall()
    label = lambda k: f"@{k}" if _is_handle(k) else k  # noqa: E731
    links = [{"from": label(m["from_channel"]), "to": label(m["to_channel"]), "kind": m["kind"], "posts": m["n"],
              "flaggedPosts": m["flagged"]} for m in mentions]
    channels = [_public(r) for r in rows]
    counts = {s: sum(1 for c in channels if c["status"] == s) for s in STATUSES}
    counts["LIVE"] = sum(1 for c in channels if c["live"] and c["status"] == "ACTIVE")
    return {"channels": channels, "links": links, "counts": counts,
            "limits": {"maxDepth": MAX_DEPTH, "maxChannels": MAX_CHANNELS, "intervalMinutes": SCAN_INTERVAL_MIN}}


# Active channels due for a live read, least recently scanned first.
def due_channels(db_path: Path, limit: int = SCAN_BATCH) -> List[str]:
    with closing(_connect(db_path)) as conn:
        rows = conn.execute("SELECT handle FROM watch_channels WHERE status='ACTIVE' AND live=1 "
                            "ORDER BY COALESCE(last_scanned_at, '') ASC LIMIT ?", (limit,)).fetchall()
    return [r["handle"] for r in rows if _is_handle(r["handle"])]


# True when this channel may be read live (tracked, ACTIVE, live switched on, has an @username).
def is_live(db_path: Path, key: str) -> bool:
    with closing(_connect(db_path)) as conn:
        row = _get(conn, key)
    return bool(row) and row["status"] == "ACTIVE" and bool(row["live"]) and _is_handle(key)


# Record the outcome of one live read; repeated empty reads mark the name UNREACHABLE.
def record_scan(db_path: Path, handle: str, result: str, empty: bool) -> None:
    with closing(_connect(db_path)) as conn:
        conn.execute("UPDATE watch_channels SET last_scanned_at=?, last_result=?, "
                     "empty_reads = CASE WHEN ? THEN empty_reads + 1 ELSE 0 END WHERE handle=?",
                     (_now(), result[:200], 1 if empty else 0, handle))
        conn.execute("UPDATE watch_channels SET status='UNREACHABLE' WHERE handle=? AND status='ACTIVE' AND empty_reads >= ?",
                     (handle, EMPTY_READS_BEFORE_UNREACHABLE))
        conn.commit()


# Text stored as a channel's last result, and whether the read counts as empty (towards UNREACHABLE).
def scan_result_text(out: Dict[str, Any]) -> Tuple[str, bool]:
    if out.get("error"):
        return f"error: {out['error']}", True
    if out.get("read", 0) == 0:
        return "no posts in public preview (private, renamed, or a person's account)", True
    return f"{out['new']} new, {out['duplicates']} already stored", False


ScanOne = Callable[[str], Awaitable[Dict[str, Any]]]


class Scanner:
    """Background loop that reads the public preview of each ACTIVE channel in turn."""

    # `scan_one(handle)` fetches and ingests one channel and returns {"new", "duplicates", "read", "error"}.
    def __init__(self, db_path: Path, scan_one: ScanOne):
        self.db_path, self.scan_one = db_path, scan_one
        self.task: Optional[asyncio.Task] = None
        self._lock: Optional[asyncio.Lock] = None
        self.last_cycle: Optional[Dict[str, Any]] = None
        self.running = False

    # Created on first use inside the server's event loop (Python 3.9 binds a Lock to the loop current at creation).
    @property
    def lock(self) -> asyncio.Lock:
        if self._lock is None:
            self._lock = asyncio.Lock()
        return self._lock

    # Read up to `limit` due channels now (one cycle). Safe to call from an endpoint ("Scan now").
    async def run_cycle(self, handles: Optional[List[str]] = None, limit: int = SCAN_BATCH) -> Dict[str, Any]:
        async with self.lock:
            started = _now()
            todo = handles or due_channels(self.db_path, limit)
            results = []
            for i, h in enumerate(todo):
                if i:
                    await asyncio.sleep(SCAN_GAP_SECONDS)
                try:
                    out = await self.scan_one(h)
                except Exception as exc:   # one bad channel must not stop the cycle
                    out = {"new": 0, "duplicates": 0, "read": 0, "error": type(exc).__name__}
                record_scan(self.db_path, h, *scan_result_text(out))
                results.append({"handle": f"@{h}", **out})
            self.last_cycle = {"startedAt": started, "finishedAt": _now(), "channels": len(todo),
                               "newPosts": sum(r.get("new", 0) for r in results), "results": results}
            return self.last_cycle

    async def _loop(self) -> None:
        self.running = True
        try:
            await asyncio.sleep(20)   # let the server finish starting
            while True:
                try:
                    await self.run_cycle()
                except Exception:   # never let the loop die
                    log.exception("watchlist scan cycle failed")
                await asyncio.sleep(max(SCAN_INTERVAL_MIN, 1.0) * 60)
        finally:
            self.running = False

    # Start the background loop (no-op if disabled or already running).
    def start(self) -> bool:
        if SCAN_INTERVAL_MIN <= 0 or os.environ.get("PRAHARI_WATCH_ENABLED", "1").strip().lower() in ("0", "false", "no"):
            return False
        if self.task is None or self.task.done():
            self.task = asyncio.get_event_loop().create_task(self._loop())
        return True

    def status(self) -> Dict[str, Any]:
        return {"backgroundScanner": self.running, "intervalMinutes": SCAN_INTERVAL_MIN, "batch": SCAN_BATCH,
                "lastCycle": self.last_cycle, "busy": self._lock is not None and self._lock.locked()}
