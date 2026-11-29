"""Work out what an uploaded table is before importing it.

A row becomes a post only when the file has a column that holds message text. Files without one (a list of
channels, a list of news reports, any other table) are described instead of imported, and any public Telegram
channels they mention are returned so the officer can track them. Nothing here guesses a text column from
free-form notes: a "details" column of a news-report list must never turn into invented posts.
"""
import re
from typing import Any, Dict, Iterable, List, Optional

import watchlist

# Column names (lower-case) that hold the text of a post, in order of preference.
TEXT_ALIASES = ("text", "message", "rawtext", "raw_text", "caption", "content", "body", "post", "post_text",
                "message_text", "msg", "full_text", "tweet", "comment")

# Column names that mark a list of reports or citations rather than posts.
_REFERENCE_COLUMNS = {"reported_by", "source_url", "citation", "reference", "references", "report", "article",
                      "news_source", "publisher"}
_URL = re.compile(r"https?://([^/\s]+)", re.I)
_AT_HANDLE = re.compile(r"(?<![\w.@])@([A-Za-z][A-Za-z0-9_]{3,31})(?![A-Za-z0-9_])")
_PRIVATE = re.compile(r"(?:t|telegram)\.me/(?:\+|joinchat/|c/\d)", re.I)


# The text column to use: `preferred` when it exists, else the first known alias; None when there is none.
def find_text_column(columns: Iterable[str], preferred: Optional[str] = None) -> Optional[str]:
    lowered = {c.strip().lower(): c for c in columns if c}
    if preferred and preferred.strip().lower() in lowered:
        return preferred.strip().lower()
    return next((a for a in TEXT_ALIASES if a in lowered), None)


# Public channels mentioned anywhere in the rows (t.me links and @handles only, never bare words) + private links.
def _channels(rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    found: List[str] = []
    private = 0
    for row in rows:
        for value in row.values():
            if not isinstance(value, str) or not value:
                continue
            private += len(_PRIVATE.findall(value))
            names = [m.group(1) for m in watchlist._TME.finditer(value)] + _AT_HANDLE.findall(value)
            for n in names:
                h = watchlist.clean_handle(n)
                if h and h not in found:
                    found.append(h)
    return {"channels": [f"@{h}" for h in found], "privateLinks": private}


# Describes a table that has no text column: what it looks like, its columns, and any public channels in it.
def describe(rows: List[Dict[str, Any]], columns: List[str], filename: str) -> Dict[str, Any]:
    cols = [c for c in columns if c]
    lower = {c.strip().lower() for c in cols}
    links = [m.group(1).lower() for r in rows for v in r.values() if isinstance(v, str) for m in _URL.finditer(v)]
    non_telegram_links = [d for d in links if not re.search(r"(^|\.)(t|telegram)\.me$", d)]
    ch = _channels(rows)
    if lower & _REFERENCE_COLUMNS or (rows and len(non_telegram_links) >= max(1, len(rows) // 2)):
        kind, what = "reference_list", "a list of reports or articles about channels (with source links)"
    elif ch["channels"]:
        kind, what = "channel_list", "a list of channels"
    else:
        kind, what = "table", "a table"
    found = len(ch["channels"])
    message = (f"{filename} looks like {what}, not a set of posts: no column holds message text "
               f"(columns: {', '.join(cols[:8])}{'…' if len(cols) > 8 else ''}).")
    if found:
        message += f" {found} public channel{'s' if found != 1 else ''} found that can be tracked and read."
    if ch["privateLinks"]:
        message += f" {ch['privateLinks']} private link{'s' if ch['privateLinks'] != 1 else ''} skipped (reading would mean joining)."
    return {"code": "NOT_POSTS", "looksLike": kind, "filename": filename, "columns": cols, "rows": len(rows),
            "channels": ch["channels"], "privateLinks": ch["privateLinks"], "message": message,
            # a column may be chosen as the text only for a plain table, never for a list of reports
            "textColumnChoosable": kind != "reference_list"}


# Reads a plain list of channels (a .txt of t.me links / @names, one per line). None when it holds no channels.
def describe_channel_text(raw: str, filename: str) -> Optional[Dict[str, Any]]:
    try:
        parsed = watchlist.parse_channel_list(raw)
    except ValueError:
        return None
    if not parsed["channels"]:
        return None
    private = sum(1 for s in parsed["skipped"] if "private" in s["reason"] or "numeric" in s["reason"])
    other = len(parsed["skipped"]) - private
    n = len(parsed["channels"])
    message = (f"{filename} is a list of channels, not a set of posts. {n} public channel{'s' if n != 1 else ''} "
               f"found that can be tracked and read.")
    if private:
        message += f" {private} private link{'s' if private != 1 else ''} skipped (reading would mean joining)."
    if other:
        message += f" {other} line{'s' if other != 1 else ''} not recognised."
    return {"code": "NOT_POSTS", "looksLike": "channel_list", "filename": filename, "columns": [],
            "rows": n + len(parsed["skipped"]), "channels": [f"@{h}" for h in parsed["channels"]],
            "privateLinks": private, "message": message, "textColumnChoosable": False}


# True when a "header" is really data: a t.me link or @handle (a headerless list of channels).
def header_is_channel(fieldnames: List[str]) -> bool:
    return len([f for f in fieldnames if f]) == 1 and bool(watchlist._TME.search(fieldnames[0]) or _AT_HANDLE.search(fieldnames[0]))

