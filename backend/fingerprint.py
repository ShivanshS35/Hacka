"""Six-axis fingerprint of one identifier over every stored post (mirror of src/utils/entityFingerprint.ts).

The browser only holds the newest few hundred posts, so the graph (which covers all stored posts) asks the server.
Normalisation caps are fixed and non-zero, so there is no division by zero.
"""
import datetime
from typing import Any, Dict, List, Optional

from factual_summary import entity_key

CAPS = {"mentions": 50, "categories": 4, "districts": 10, "timeSpanHours": 168, "financialLinks": 20, "avgConfidence": 100}
AXES = list(CAPS)


# Identifier keys a post references (its own channel counts as a handle), as in the browser version.
def _post_keys(post: Dict[str, Any]) -> set:
    e = post.get("entities") or {}
    keys = {entity_key(str(v)) for f in ("phones", "upis", "handles", "wallets", "bankAccounts") for v in e.get(f) or [] if v}
    if post.get("channel"):
        keys.add(entity_key(str(post["channel"])))
    return keys


def _financial_keys(post: Dict[str, Any]) -> List[str]:
    e = post.get("entities") or {}
    return [entity_key(str(v)) for f in ("wallets", "upis", "bankAccounts") for v in e.get(f) or [] if v]


def _time(post: Dict[str, Any]) -> Optional[float]:
    for raw in (post.get("sourceTimestamp"), post.get("capturedAtUtc")):
        if not raw:
            continue
        try:
            d = datetime.datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
        except ValueError:
            continue
        if d.tzinfo is None:
            d = d.replace(tzinfo=datetime.timezone.utc)
        return d.timestamp()
    return None


# Raw and 0-100 values of the six axes for `value` over `posts`, plus the dominant category.
def compute(value: str, posts: List[Dict[str, Any]]) -> Dict[str, Any]:
    key = entity_key(value)
    hits = [p for p in posts if key in _post_keys(p)]
    cats: Dict[str, int] = {}
    districts, fin = set(), set()
    times: List[float] = []
    conf_sum = 0.0
    for p in hits:
        for c in p.get("categories") or []:
            cats[c] = cats.get(c, 0) + 1
        if p.get("districtId") and p["districtId"] != "unknown":
            districts.add(p["districtId"])
        fin.update(f for f in _financial_keys(p) if f != key)
        t = _time(p)
        if t is not None:
            times.append(t)
        c = float(p.get("confidence") or 0)
        conf_sum += c * 100 if c <= 1 else c
    span = round((max(times) - min(times)) / 3600, 1) if len(times) > 1 else 0
    raw = {"mentions": len(hits), "categories": len(cats), "districts": len(districts), "timeSpanHours": span,
           "financialLinks": len(fin), "avgConfidence": round(conf_sum / len(hits)) if hits else 0}
    normalised = {a: round(min(max(raw[a], 0), CAPS[a]) / CAPS[a] * 100) for a in AXES}
    ranked = sorted(cats.items(), key=lambda kv: -kv[1])
    if len(ranked) == 1 or (len(ranked) > 1 and ranked[0][1] > ranked[1][1]):
        dominant = ranked[0][0]
    else:
        dominant = "MIXED" if ranked else None
    n = [normalised[a] for a in AXES]
    return {"value": value, "raw": raw, "normalised": normalised, "dominantCategory": dominant,
            "allAxesEqual": all(x == n[0] for x in n), "postsSearched": len(posts)}
