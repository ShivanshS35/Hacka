"""Deterministic, cited factual summary of one intercept for the evidence report.

No language model is used: every sentence is assembled from stored fields, and each ends with the ids of the
messages it rests on, e.g. "[post_ab12cd]". The same algorithm is mirrored in src/utils/factualSummary.ts so the
PDF still gets a summary when the backend is offline.
"""
import datetime
import hashlib
import re
from typing import Any, Dict, List, Optional, Tuple

LABEL = "Deterministic summary built from the stored records; every claim is cited to a message listed in the referenced records."
MAX_RELATED_IDENTIFIERS = 2
MAX_CITES_PER_SENTENCE = 3

# entity list key -> label used in sentences
_KINDS: List[Tuple[str, str]] = [("upis", "UPI ID"), ("phones", "phone"), ("wallets", "wallet"),
                                 ("bankAccounts", "bank account"), ("handles", "handle")]


# Canonical identifier (same rule as src/utils/entityFingerprint.ts entityKey).
def entity_key(value: str) -> str:
    v = value.strip().lower().lstrip("@")
    digits = re.sub(r"\D", "", v)
    if len(digits) >= 10 and re.fullmatch(r"[\d\s+\-()]+", v):
        return digits[-10:]
    return v


# Identifiers of a post as (kind label, original value, key), minus generic/shared ones flagged by the extractor.
def _identifiers(post: Dict[str, Any]) -> List[Tuple[str, str, str]]:
    shared = {entity_key(s.get("value", "")) for s in post.get("sharedIdentifiers") or [] if isinstance(s, dict)}
    ents = post.get("entities") or {}
    out, seen = [], set()
    for field, label in _KINDS:
        for v in ents.get(field) or []:
            k = entity_key(str(v))
            if k and k not in shared and k not in seen:
                seen.add(k)
                out.append((label, str(v), k))
    return out


# "YYYY-MM-DD HH:MM UTC" from the source time, else the capture time; "an unknown time" if neither parses.
def _when(post: Dict[str, Any]) -> str:
    for raw in (post.get("sourceTimestamp"), post.get("capturedAtUtc")):
        if not raw:
            continue
        try:
            d = datetime.datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
        except ValueError:
            continue
        if d.tzinfo is None:
            d = d.replace(tzinfo=datetime.timezone.utc)
        return d.astimezone(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    return "an unknown time"


def _cite(ids: List[str]) -> str:
    return " ".join(f"[{i}]" for i in ids)


# Builds the summary for `post` using `pool` (all stored posts) to find other messages sharing its identifiers.
def build_summary(post: Dict[str, Any], pool: List[Dict[str, Any]]) -> Dict[str, Any]:
    pid = post["id"]
    sentences: List[Dict[str, Any]] = []

    def add(text: str, cites: List[str]) -> None:
        sentences.append({"text": f"{text} {_cite(cites)}", "citations": cites})

    cats = ", ".join(post.get("categories") or []) or "no crime category"
    pct = round(float(post.get("confidence") or 0) * 100)
    add(f"Message {pid} was published in {post.get('channel') or 'an unknown channel'} at {_when(post)} "
        f"and the rules classify it as {cats} with a rule-match score of {pct}%.", [pid])

    ids = _identifiers(post)
    if ids:
        listed = ", ".join(f"{label} {value}" for label, value, _ in ids[:4])
        more = f" and {len(ids) - 4} more" if len(ids) > 4 else ""
        add(f"It contains {len(ids)} identifier{'s' if len(ids) != 1 else ''}: {listed}{more}.", [pid])
    else:
        add("No phone number, UPI ID, wallet, bank account or handle was extracted from it.", [pid])

    slang = post.get("matchedSlang") or []
    if slang:
        add(f"The matched terms are: {', '.join(slang[:6])}.", [pid])
    district = post.get("districtName")
    if district and (post.get("districtId") or "unknown") != "unknown":
        add(f"The text places it in {district} district.", [pid])

    referenced: List[str] = [pid]
    linked = 0
    for label, value, key in ids:
        if linked >= MAX_RELATED_IDENTIFIERS:
            break
        others = [p for p in pool if p.get("id") != pid and key in {k for _, _, k in _identifiers(p)}]
        if not others:
            continue
        others.sort(key=lambda p: (_when(p), p.get("id")))
        cites = [p["id"] for p in others[:MAX_CITES_PER_SENTENCE]]
        channels = sorted({p.get("channel") or "?" for p in others})
        chan_text = ", ".join(channels[:3]) + (f" and {len(channels) - 3} more" if len(channels) > 3 else "")
        add(f"The {label} {value} also appears in {len(others)} other stored message{'s' if len(others) != 1 else ''} "
            f"from {chan_text}.", cites)
        referenced += [c for c in cites if c not in referenced]
        linked += 1
    if ids and not linked:
        add("No other stored message shares these identifiers.", [pid])

    if len(sentences) < 4:
        add(f"The SHA-256 digest of its raw text begins {str(post.get('sha256') or '')[:16]}.", [pid])
    sentences = sentences[:6]

    by_id = {p.get("id"): p for p in pool}
    by_id[pid] = post
    records = [{"id": r, "channel": by_id[r].get("channel"), "timestamp": _when(by_id[r]),
                "sha256": by_id[r].get("sha256"), "text": by_id[r].get("rawText") or ""}
               for r in referenced if r in by_id]
    text = "\n".join(s["text"] for s in sentences)
    return {"postId": pid, "mode": "deterministic", "label": LABEL, "sentences": sentences, "summaryText": text,
            "summarySha256": hashlib.sha256(text.encode("utf-8")).hexdigest(), "records": records}
