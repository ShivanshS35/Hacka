"""Officer-managed keywords and discovery of new slang.

* Officers (INSPECTOR+) add a term with a category and a strength; it applies to every message classified from then on.
  Stored records are never re-written (they are append-only evidence); instead, adding a term reports which earlier
  messages it would have caught ("retro-hunt"), so they can be reviewed.
* Discovery proposes terms for an officer to approve; nothing is added automatically:
  - words/phrases much more common in flagged posts than in normal ones (smoothed log-odds),
  - words from "missed" posts: not flagged, but sharing a phone/UPI/wallet/bank account with flagged posts,
    or posted by a watched channel that has flagged posts.
"""
import datetime
import math
import re
import sqlite3
from collections import Counter, defaultdict
from contextlib import closing
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

import classifier

CATEGORIES = tuple(classifier.SLANG_DICTIONARY.keys())
STRENGTHS = tuple(classifier.CUSTOM_STRENGTHS.keys())
_TOKEN = re.compile(r"[a-zऀ-ॿ][a-z0-9ऀ-ॿ_\-]{2,24}")
_STOP = set("""
the and for you your are with this that have from will our all any can get not now just more only call contact dm
msg message whatsapp telegram channel group join link click here today best price rate rs inr rupees per pcs piece
available avail free fast delivery deliver home order book booking new offer sale sell buy pay payment upi gpay paytm
phonepe account bank number num mob mobile phone send what when where how who why yes ok okay sir bhai bro ji hai
hain ho hoga ka ki ke ko se me mein par aur ya bhi koi kya kar karo karna kare liye wala wale wali apna apne hum tum
aap yaha yahan waha wahan abhi jaldi sab sabhi sirf bas ek do teen jaipur jodhpur alwar kota bikaner ajmer udaipur
rajasthan delhi india please plz pls thanks thank good nice http https www com via also into than then them they
milega milegi milenge mil ready inbox bulk details detail limit side dono bina sath saath bhi wala waala kitna kitne
kitni kab kal aaj abhi raha rahi rahe gaya gayi gaye hoga hogi hua hui tha thi the kya kyu kyon kaise kaun kahan
yahi wohi woh vo ye yeh isme usme jo jab tak pe par pr se tk h hu hun ho bhai bhaiya log logo logon sabko sabka
quality price stock new old latest original genuine contact number details limit high low full fully best top
nagar colony road chowk circle bazar bazaar market sector phase area side near city station metro
exam hostel mess canteen library class college school study notes""".split())
# A channel counts as a "suspicious source" for missed-message mining only if most of its posts are flagged.
SUSPICIOUS_CHANNEL_SHARE = 0.5
_STRIP = re.compile(r"(?:https?://)?(?:t|telegram)\.me/\S+|@[A-Za-z0-9_.]+|\S+@\S+|\+?\d[\d\s\-]{6,}\d|\b0x[0-9a-fA-F]{8,}\b|\bT[1-9A-HJ-NP-Za-km-z]{25,}\b")
MIN_FLAGGED_DOCS = 2


def _now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def _connect(db_path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(db_path, timeout=30)
    conn.row_factory = sqlite3.Row
    return conn


# Create the tables and load the active keywords into the classifier.
def init_tables(db_path: Path) -> None:
    with closing(_connect(db_path)) as conn:
        conn.executescript("""
        CREATE TABLE IF NOT EXISTS custom_keywords (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            term TEXT NOT NULL,
            term_norm TEXT NOT NULL UNIQUE,
            category TEXT NOT NULL,
            strength TEXT NOT NULL,
            note TEXT,
            source TEXT NOT NULL DEFAULT 'OFFICER',
            added_by TEXT NOT NULL,
            added_at TEXT NOT NULL,
            active INTEGER NOT NULL DEFAULT 1,
            removed_by TEXT,
            removed_at TEXT
        );
        CREATE TABLE IF NOT EXISTS keyword_dismissed (
            term_norm TEXT PRIMARY KEY,
            dismissed_by TEXT NOT NULL,
            dismissed_at TEXT NOT NULL
        );
        """)
        conn.commit()
    reload(db_path)


# Push the active keywords into the classifier; returns how many are active.
def reload(db_path: Path) -> int:
    with closing(_connect(db_path)) as conn:
        rows = conn.execute("SELECT category, term, strength FROM custom_keywords WHERE active = 1 ORDER BY id").fetchall()
    return classifier.set_custom_terms([(r["category"], r["term"], r["strength"]) for r in rows])


def _row(r: sqlite3.Row) -> Dict[str, Any]:
    return {"id": r["id"], "term": r["term"], "category": r["category"], "strength": r["strength"], "note": r["note"],
            "source": r["source"], "addedBy": r["added_by"], "addedAt": r["added_at"], "active": bool(r["active"]),
            "removedBy": r["removed_by"], "removedAt": r["removed_at"]}


# All keywords (active first), for the UI.
def list_keywords(db_path: Path, include_removed: bool = True) -> List[Dict[str, Any]]:
    where = "" if include_removed else "WHERE active = 1"
    with closing(_connect(db_path)) as conn:
        rows = conn.execute(f"SELECT * FROM custom_keywords {where} ORDER BY active DESC, id DESC").fetchall()
    return [_row(r) for r in rows]


# Validate and store a new keyword (or re-activate a removed one), then reload the classifier.
def add_keyword(db_path: Path, term: str, category: str, strength: str, actor: str, note: str = "",
                source: str = "OFFICER") -> Dict[str, Any]:
    term = re.sub(r"\s+", " ", (term or "").strip())
    category, strength = (category or "").upper(), (strength or "").upper()
    if not 2 <= len(term) <= 60:
        raise ValueError("Keyword must be 2-60 characters")
    if category not in CATEGORIES:
        raise ValueError(f"category must be one of {', '.join(CATEGORIES)}")
    if strength not in STRENGTHS:
        raise ValueError(f"strength must be one of {', '.join(STRENGTHS)}")
    norm = classifier._normalize(term)
    if not norm or not re.search(r"\w", norm):
        raise ValueError("Keyword must contain letters or digits")
    with closing(_connect(db_path)) as conn:
        existing = conn.execute("SELECT * FROM custom_keywords WHERE term_norm = ?", (norm,)).fetchone()
        if existing and existing["active"]:
            raise ValueError(f"'{existing['term']}' is already an active keyword")
        if existing:
            conn.execute("UPDATE custom_keywords SET term=?, category=?, strength=?, note=?, source=?, added_by=?, "
                         "added_at=?, active=1, removed_by=NULL, removed_at=NULL WHERE id=?",
                         (term, category, strength, note[:300], source, actor, _now(), existing["id"]))
            kid = existing["id"]
        else:
            kid = conn.execute("INSERT INTO custom_keywords (term, term_norm, category, strength, note, source, added_by, added_at) "
                               "VALUES (?,?,?,?,?,?,?,?)", (term, norm, category, strength, note[:300], source, actor, _now())).lastrowid
        conn.execute("DELETE FROM keyword_dismissed WHERE term_norm = ?", (norm,))
        conn.commit()
        row = conn.execute("SELECT * FROM custom_keywords WHERE id = ?", (kid,)).fetchone()
    reload(db_path)
    return _row(row)


# Deactivate a keyword (kept for the record), then reload the classifier.
def remove_keyword(db_path: Path, keyword_id: int, actor: str) -> Optional[Dict[str, Any]]:
    with closing(_connect(db_path)) as conn:
        cur = conn.execute("UPDATE custom_keywords SET active=0, removed_by=?, removed_at=? WHERE id=? AND active=1",
                           (actor, _now(), keyword_id))
        conn.commit()
        row = conn.execute("SELECT * FROM custom_keywords WHERE id = ?", (keyword_id,)).fetchone()
    if not row or cur.rowcount == 0:
        return None
    reload(db_path)
    return _row(row)


# Hide a suggested term from future suggestions.
def dismiss_suggestion(db_path: Path, term: str, actor: str) -> str:
    norm = classifier._normalize(term or "")
    if not norm:
        raise ValueError("term required")
    with closing(_connect(db_path)) as conn:
        conn.execute("INSERT OR REPLACE INTO keyword_dismissed (term_norm, dismissed_by, dismissed_at) VALUES (?,?,?)",
                     (norm, actor, _now()))
        conn.commit()
    return norm


def _dismissed(db_path: Path) -> set:
    with closing(_connect(db_path)) as conn:
        return {r["term_norm"] for r in conn.execute("SELECT term_norm FROM keyword_dismissed")}


# Stored posts whose text contains `term` (same normalisation as the classifier). Newest first.
def retro_hunt(posts: Iterable[Dict[str, Any]], term: str, limit: int = 25) -> Dict[str, Any]:
    norm = classifier._normalize(term)
    rx = re.compile(rf"(?<!\w){re.escape(norm)}(?!\w)")
    hits = []
    for p in posts:
        if rx.search(classifier.normalize_text(p.get("rawText") or "")):
            hits.append({"postId": p["id"], "channel": p.get("channel"), "flagged": bool(p.get("categories")),
                         "categories": p.get("categories") or [], "capturedAtUtc": p.get("capturedAtUtc"),
                         "excerpt": (p.get("rawText") or "")[:160]})
    return {"term": term, "matches": len(hits), "previouslyUnflagged": sum(1 for h in hits if not h["flagged"]),
            "sample": hits[:limit],
            "note": "Earlier records are not changed; new messages are classified with this keyword from now on."}


def _tokens(text: str) -> List[str]:
    text = _STRIP.sub(" ", text or "")   # mentions, links, UPI IDs, phones and wallets are identifiers, not slang
    words = [w.strip("-_") for w in _TOKEN.findall(classifier.normalize_text(text))]
    # skip stop-words and identifier-like tokens (phone numbers, wallets, IDs carry 3+ digits)
    words = [w for w in words if len(w) >= 3 and w not in _STOP and sum(c.isdigit() for c in w) < 3]
    return words + [f"{a} {b}" for a, b in zip(words, words[1:])]


def _identifiers(post: Dict[str, Any]) -> set:
    e = post.get("entities") or {}
    return {f"{k}:{v}".lower() for k in ("phones", "upis", "wallets", "bankAccounts") for v in e.get(k, [])}


# Rank candidate new slang from the stored posts. `watched_flagged_channels`: channels with flagged history.
def suggest(db_path: Path, posts: List[Dict[str, Any]], watched_flagged_channels: Optional[set] = None,
            limit: int = 25) -> Dict[str, Any]:
    known = classifier.known_terms()
    dismissed = _dismissed(db_path)
    flagged = [p for p in posts if p.get("categories")]
    normal = [p for p in posts if not p.get("categories")]
    flagged_ids = set().union(*[_identifiers(p) for p in flagged]) if flagged else set()
    watched = {c.lower() for c in (watched_flagged_channels or set())}
    per_channel = defaultdict(lambda: [0, 0])
    for p in posts:
        ch = (p.get("channel") or "").lower()
        per_channel[ch][0] += 1
        per_channel[ch][1] += 1 if p.get("categories") else 0
    suspicious = {ch for ch, (n, f) in per_channel.items()
                  if (n >= 5 and f / n >= SUSPICIOUS_CHANNEL_SHARE) or (ch in watched and n and f / n >= SUSPICIOUS_CHANNEL_SHARE)}

    # "Missed" posts: not flagged, yet tied to flagged activity by a shared identifier or a suspicious channel.
    missed = []
    for p in normal:
        shared = _identifiers(p) & flagged_ids
        if shared or (p.get("channel") or "").lower() in suspicious:
            missed.append((p, sorted(shared)))

    def doc_freq(group):
        df, cats, chans = Counter(), defaultdict(Counter), defaultdict(set)
        for p in group:
            for t in set(_tokens(p.get("rawText") or "")):
                df[t] += 1
                for c in p.get("categories") or []:
                    cats[t][c] += 1
                chans[t].add((p.get("channel") or "").lower())
        return df, cats, chans

    missed_ids = {p["id"] for p, _ in missed}
    f_df, f_cats, f_chans = doc_freq(flagged)
    n_df, _, _ = doc_freq([p for p in normal if p["id"] not in missed_ids])   # baseline = clearly ordinary posts
    m_df, _, m_chans = doc_freq([p for p, _ in missed])
    nf, nn = max(len(flagged), 1), max(len(normal) - len(missed_ids), 1)

    # Skip terms already in the lexicon, dismissed by an officer, or phrases built from a known/dismissed word.
    def blocked(t: str) -> bool:
        return t in known or t in dismissed or any(part in known or part in dismissed for part in t.split(" "))

    candidates = []
    for t, fc in f_df.items():
        if fc < MIN_FLAGGED_DOCS or blocked(t) or t in known:
            continue
        nc = n_df.get(t, 0)
        # smoothed log-odds of appearing in a flagged vs a normal post
        score = math.log((fc + 0.5) / (nf + 1)) - math.log((nc + 0.5) / (nn + 1))
        if score < 0.5:
            continue
        category = f_cats[t].most_common(1)[0][0] if f_cats[t] else None
        candidates.append({"term": t, "suggestedCategory": category, "flaggedPosts": fc, "normalPosts": nc,
                           "channels": len(f_chans[t]), "missedPosts": m_df.get(t, 0), "score": round(score, 2),
                           "why": f"in {fc} flagged post(s) across {len(f_chans[t])} channel(s), {nc} normal post(s)"})
    # words that only appear in missed posts are also worth a look
    for t, mc in m_df.items():
        if mc < MIN_FLAGGED_DOCS or blocked(t) or t in known or t in f_df:
            continue
        nc = n_df.get(t, 0)
        if nc > mc:   # common in ordinary posts too
            continue
        candidates.append({"term": t, "suggestedCategory": None, "flaggedPosts": 0, "normalPosts": max(nc, 0),
                           "channels": len(m_chans[t]), "missedPosts": mc, "score": round(0.5 + math.log(mc + 1), 2),
                           "why": f"in {mc} unflagged post(s) linked to flagged activity"})
    # A word that only ever appears inside one phrase ("malviya" in "malviya nagar") is shown as the phrase.
    by_term = {c["term"]: c for c in candidates}
    for c in candidates:
        if " " in c["term"]:
            for part in c["term"].split(" "):
                p = by_term.get(part)
                if p and p["flaggedPosts"] == c["flaggedPosts"] and p["missedPosts"] == c["missedPosts"]:
                    p["absorbed"] = True
    candidates = [c for c in candidates if not c.pop("absorbed", False)]
    candidates.sort(key=lambda c: (c["score"] + 0.15 * min(c["missedPosts"], 5), -len(c["term"])), reverse=True)
    out = candidates[:limit]
    return {
        "suggestions": out,
        "missedPosts": [{"postId": p["id"], "channel": p.get("channel"), "sharedIdentifiers": shared,
                         "excerpt": (p.get("rawText") or "")[:160]} for p, shared in missed[:30]],
        "stats": {"flaggedPosts": len(flagged), "normalPosts": len(normal), "missedPosts": len(missed)},
        "note": "Suggestions are statistical leads for an officer to review. Nothing is added until an officer approves it.",
    }
