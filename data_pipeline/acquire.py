"""Download every source in sources.json into PRAHARI-DATA/raw/source_###/.

Files are saved byte-for-byte as served, never edited. For each file we record
URL, size, SHA-256 and the download time in metadata/source_manifest.json.

    python data_pipeline/acquire.py --only source_003 source_020      # pick sources
    python data_pipeline/acquire.py --list                              # show sizes, download nothing
    python data_pipeline/acquire.py --all [--cap-gb 50]                 # everything (360+ GB with no cap)

Nothing is downloaded unless --only or --all is given. Entries whose URL is a
Hugging Face folder (Sangraha) are listed only; fetch them with huggingface-cli.
Where the publisher gives an MD5 (Zenodo), it is checked after download.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import shutil
import sys
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent


def sha256_and_md5(path: Path) -> tuple[str, str]:
    h, m = hashlib.sha256(), hashlib.md5()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 22), b""):
            h.update(chunk)
            m.update(chunk)
    return h.hexdigest(), m.hexdigest()


def fetch(url: str, dest: Path) -> None:
    tmp = dest.with_suffix(dest.suffix + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": "prahari-data-pipeline/1.0"})
    with urllib.request.urlopen(req, timeout=120) as r, tmp.open("wb") as out:
        shutil.copyfileobj(r, out, 1 << 20)
    tmp.rename(dest)


def dir_size(root: Path) -> int:
    return sum(p.stat().st_size for p in root.rglob("*") if p.is_file())


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=os.path.expanduser("~/Downloads/PRAHARI-DATA"))
    ap.add_argument("--only", nargs="*")
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--cap-gb", type=float, default=0, help="stop before raw/ would exceed this size; 0 = no cap")
    a = ap.parse_args()
    reg_preview = json.loads((HERE / "sources.json").read_text())
    if a.list or not (a.only or a.all):
        for s in reg_preview["sources"]:
            print(f"{s['id']}  {s.get('total_bytes', 0) / 1e9:9.2f} GB  {s['licence'][:20]:20}  {s['name'][:70]}")
        tot = sum(s.get("total_bytes", 0) for s in reg_preview["sources"])
        print(f"total {tot / 1e9:.1f} GB. Nothing downloaded; pass --only <ids> or --all.")
        return 0
    cap = a.cap_gb * 1e9 if a.cap_gb else None
    root = Path(a.root)
    reg = json.loads((HERE / "sources.json").read_text())
    manifest_path = root / "metadata" / "source_manifest.json"
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {"sources": {}}

    for src in reg["sources"]:
        if a.only and src["id"] not in a.only:
            continue
        d = root / "raw" / src["id"]
        d.mkdir(parents=True, exist_ok=True)
        entry = {k: src[k] for k in ("name", "publisher", "landing", "licence", "synthetic", "role", "language")}
        entry["files"] = []
        if src.get("skip_reason"):
            entry["status"] = "not_downloaded"
            entry["skip_reason"] = src["skip_reason"]
            manifest["sources"][src["id"]] = entry
            print(f"[{src['id']}] skipped: {src['skip_reason'][:70]}")
            continue
        for f in src["files"]:
            dest = d / f["name"]
            if "/tree/" in f["url"]:
                print(f"[{src['id']}] {f['name']}: folder location only, use huggingface-cli to fetch")
                entry["files"].append({"name": f["name"], "url": f["url"], "status": "location_only"})
                continue
            if not dest.exists():
                if cap and dir_size(root / "raw") + (f.get("size") or 0) > cap:
                    print(f"cap of {a.cap_gb} GB would be exceeded by {f['name']}; stopping", file=sys.stderr)
                    return 1
                print(f"[{src['id']}] downloading {f['name']} ...", flush=True)
                fetch(f["url"], dest)
            sha, md5 = sha256_and_md5(dest)
            rec = {"name": f["name"], "url": f["url"], "bytes": dest.stat().st_size, "sha256": sha,
                   "downloaded_utc": dt.datetime.utcfromtimestamp(dest.stat().st_mtime).isoformat() + "Z",
                   "status": "ok"}
            if f.get("md5"):
                rec["publisher_md5"] = f["md5"]
                rec["md5_match"] = md5 == f["md5"]
                if not rec["md5_match"]:
                    rec["status"] = "checksum_mismatch"
            entry["files"].append(rec)
            print(f"[{src['id']}] {f['name']}: {rec['bytes']:,} B sha256={sha[:16]} {rec['status']}")
        manifest["sources"][src["id"]] = entry

    manifest["generated_utc"] = dt.datetime.utcnow().isoformat() + "Z"
    manifest["raw_total_bytes"] = dir_size(root / "raw")
    manifest["cap_bytes"] = cap
    manifest["not_downloaded"] = reg["not_downloaded"]
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False))
    print(f"raw total: {manifest['raw_total_bytes'] / 1e9:.2f} GB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
