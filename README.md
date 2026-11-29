# PRAHARI // प्रहारी
### Cross-Channel OSINT & Illicit Trade Intelligence Platform
**Built for the Rajasthan Police R4C Hackathon 2026 · Problem Statement PS02**

### 🔗 Live: **[hacka-xi.vercel.app](https://hacka-xi.vercel.app/)** · API: [prahari-osint-backend.onrender.com](https://prahari-osint-backend.onrender.com/api/health)

[![React](https://img.shields.io/badge/Frontend-React_18_%2B_Vite_%2B_TypeScript-00E5FF?style=for-the-badge&logo=react)](https://react.dev/)
[![FastAPI](https://img.shields.io/badge/Backend-Python_FastAPI_%2B_SQLite-10B981?style=for-the-badge&logo=fastapi)](https://fastapi.tiangolo.com/)
[![Telegram](https://img.shields.io/badge/Collector-Telegram_API_(Telethon)-26A5E4?style=for-the-badge&logo=telegram)](https://docs.telethon.dev/)
[![License](https://img.shields.io/badge/License-MIT-blue?style=for-the-badge)](LICENSE)

> *"The advertisements are public. The networks are not."*

---

## What is PRAHARI?

**PRAHARI** ("sentinel" in Hindi) is a web platform that helps a police cyber cell find people who **sell drugs, illegal weapons, fake documents and rented ("mule") bank accounts** through public Telegram channels and social media.

Sellers advertise openly, but each channel looks like a separate case. PRAHARI reads those public posts, recognises the coded slang they use, pulls out the contact details they leave (phone numbers, UPI IDs, crypto wallets, bank accounts, @handles) and **links the same identifier across channels**, so scattered ads turn into one visible network an officer can act on.

**The concept in one line:** *collect public posts → detect illegal selling → extract identifiers → link them across channels → map, alert and package the evidence.*

### Who it is for
- **Cyber cell constables and analysts:** watch channels, triage the flagged feed, mark false positives.
- **Inspectors / DSPs:** escalate cases, track new channels, add new slang, and send evidence to senior officers.
- **Senior officers:** see district hotspots, cross-channel networks, and a draft Section 63 evidence report.

### What it is not
PRAHARI only reads **public** content. It never joins private groups (invite links are skipped), never messages or buys from anyone, and never logs into someone else's account. Its reports are **drafts** to support a legal certificate; an officer must review and sign them.

---

## How it works

```
 Public Telegram channels ─┐
 Telegram Desktop exports ─┤      ┌──────────────────────── FastAPI backend ────────────────────────┐
 CSV / JSON social exports ┼────► │ 1 Collect → 2 Classify → 3 Extract → 4 Link → 5 Locate → 6 Seal │
 Pasted text / screenshots ┤      │        (slang rules +   (phones, UPI,  (graph)  (district)  (SHA-256,
 NCRP complaint files ─────┘      │         optional AI)     wallets…)                          Ed25519 chain)
                                  └──────────────┬───────────────────────────────────────────────────┘
                                                 │ REST API + live WebSocket
                                                 ▼
                        React dashboard: feed · map · graph · dossier · alerts · watchlist
```

1. **Collect:** read public channels through the official **Telegram API** (Telethon) or, if that is not configured, the public `t.me/s/` preview. Also accepts Telegram Desktop exports, CSV/JSON, pasted text, screenshots (OCR) and NCRP complaint files.
2. **Classify:** a slang lexicon of 343 Hindi, Hinglish, English and emoji terms scores each post for **Drugs, Arms, Documents, or Financial (mule accounts / SIMs)**. Optional Google Gemini second opinion for posts the rules are unsure about.
3. **Extract:** phone numbers, UPI IDs, crypto wallets, bank accounts, IFSC codes and @handles, even when disguised (`9 8 7…`, `name (at) upi`, look-alike letters).
4. **Link:** the same identifier in two posts joins them in the entity graph. Generic numbers (helplines, `9999999999`, `@admin`) are never used for linking.
5. **Locate:** a post is placed on the Rajasthan map only when its text names one of the 41 districts. PRAHARI does not guess locations.
6. **Seal:** every post gets a SHA-256 hash, an Ed25519-signed link in an append-only chain, and an entry in a tamper-evident audit log.

---

## The confidence score, simply

The score is a **rule-match strength, not a probability**:

- Every slang term has a weight, e.g. `desi katta` 0.98, `chitta` 0.96, `fake aadhaar` 0.98, `KYC account rent` 0.96, `5g` 0.60.
- **Ambiguous words** (`charas`, `pistol`, `ATM card`…) count only when the post reads like a sale (*available, DM, price, delivery, UPI, rent, milega*…): alone they are capped at 60%, with sale words at 80%, with a second term at 86%.
- **News and awareness posts** ("police seized…", "beware of…") need an explicit offer to sell.
- Each extra matched term adds up to +3% (maximum 99%). **Posts below 70% are not flagged.**
- Optional AI: unsure posts (below 85%) can get a Gemini second opinion; AI scores are capped at 95%, and bulk imports are limited to 25 AI checks per file so they stay fast.
- The **confidence slider** in the Command Center only hides lower-scoring posts from view; nothing is deleted.

Example: *"Chitta available Jaipur, 5g, advance on UPI"* → `chitta` + sale words + 3 terms → **98%, DRUGS**.

---

## Features

### Command Center
- **Signals feed** of flagged posts with category, confidence, highlighted slang and identifiers; filters by category and confidence.
- **Rajasthan map** of all 41 districts: hotspots, syndicate arcs between districts that share an identifier, and a count of posts that named no district.
- **High-confidence side alerts** (>85%) on every tab, with *Open dossier* / *View on map*.
- **Global search** (`Cmd/Ctrl + K`) across channels, identifiers and keywords.

### Entity Topology (network graph)
- **Case topology:** one post's identifiers and every post that shares them.
- **Global graph:** the most-connected entity in the centre, **10 seeds on ring 1**, and up to four more rings of what links to them, ring by ring. Only ring 1 is lit at first; **hover a seed to light up just its branch**, click to pin it. Outer rings are drawn as light dots so hundreds of entities stay smooth.
- **Fingerprint radar** for every identifier: mentions, crime categories, districts, time span, financial links and average confidence, computed over every stored post.

### Forensic Dossier
- Case file per post: raw text, SHA-256, server re-verification, extracted identifiers and source label.
- **Draft Section 63 BSA 2023 report (PDF)** with a cited **factual summary** (every sentence ends with the message IDs it rests on), the officer declaration (Part A), cryptographic verification (Part B) and the referenced messages with their hashes.
- **Direct Mail Evidence:** type only the recipient's e-mail; subject, message and the PDF are filled in and sent over SMTP (or logged as a dry run when SMTP is not configured). Inspector rank or above.
- **Fingerprint comparison:** click two identifiers to compare their radars side by side.

### Watchlist & keywords
- Track channels, read them live, and **auto-discover** new channels mentioned in flagged posts; *Track all* for the review queue.
- **Import a list** of up to 500 `t.me` links (one per line); new channels are read at once, 4 at a time.
- **Officer keywords** (new slang with strength) apply immediately and show earlier posts they would have caught; PRAHARI also **suggests possible new slang**.

### Import Intel
- **Telegram channels:** paste 1–50 links, *Scan all channels live*; posts stream to the feed as each channel finishes.
- **Files:** Telegram `result.json`, CSV/JSON, or a whole dataset folder. Files that are not posts (a channel list, a list of news reports) are recognised and their public channels offered for tracking, never turned into fake posts.
- **Screenshots** (OCR in the browser, perceptual-hash matching of re-posted images) and **NCRP complaints** (identifier matches add risk and an `IN N COMPLAINTS` badge).

### Security & roles
- Officer accounts with ranks **CONSTABLE < INSPECTOR < DSP < ADMIN** (JWT sessions, scrypt-hashed passwords). Escalating, closing, dispatching evidence and managing channel lists need INSPECTOR or above.
- Append-only SQLite records, Ed25519-signed hash chain, hash-chained audit log naming the signed-in officer.

---

## Measured results

| What | Result |
|---|---|
| Rules on 50 held-out synthetic posts | **95.8% precision, 92.0% recall** (checked by a backend test) |
| PS02 demo dataset (1,787 posts, 13 exports + `posts.csv`) | full folder imports in **~40 s**; 100% / 100% against our own labels of the 215 unique texts (template-generated data, so this shows rule coverage, not real-world accuracy) |
| Import speed | ~2 s for 500 posts; rules take about 1 ms per post |
| Backend tests | 194 passing (`pytest`) |

---

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 18, TypeScript, Vite, Tailwind CSS, Framer Motion, MapLibre, jsPDF, tesseract.js · hosted on **Vercel** |
| Backend | Python, FastAPI, SQLite, Telethon (Telegram API), PyNaCl (Ed25519), optional Google Gemini · hosted on **Render** |
| Live updates | WebSocket stream (`/ws/stream`): new posts, channel scan progress |

---

## Run it locally

**Requirements:** Node.js 18+, Python 3.10+.

```bash
git clone https://github.com/ShivanshS35/Hacka.git
cd Hacka
npm install
npm run dev            # frontend on http://localhost:5173
```

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
export PRAHARI_API_TOKEN=$(python -c 'import secrets; print(secrets.token_urlsafe(32))')
export PRAHARI_JWT_SECRET=$(python -c 'import secrets; print(secrets.token_urlsafe(48))')
python -m uvicorn main:app --host 127.0.0.1 --port 8000
```

API docs: `http://localhost:8000/docs`. Tests: `cd backend && python -m pytest -q`.

**Demo officers** (seeded into an empty database; disable with `PRAHARI_SEED_DEMO_OFFICERS=0`), password `Prahari@2026`:

| Username | Officer | Rank |
|---|---|---|
| `inspector_alwar` | Vikram Singh Rathore, Alwar | INSPECTOR |
| `dsp_jaipur` | Ananya Sharma, Jaipur Rural | DSP |
| `constable_ganganagar` | Manish Meena, Sri Ganganagar | CONSTABLE |

### Main settings (environment variables)

| Variable | Where | Purpose |
|---|---|---|
| `VITE_API_URL`, `VITE_WS_URL` | Vercel | Backend HTTPS URL and `wss://…/ws/stream` |
| `PRAHARI_API_TOKEN`, `PRAHARI_JWT_SECRET` | Render | Service token and login-signing secret |
| `PRAHARI_CORS_ORIGINS` | Render | Exact frontend origin(s) |
| `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, `TELEGRAM_SESSION` | Render | Official Telegram collector (create the session with `backend/scripts/telegram_login.py`) |
| `PRAHARI_SMTP_HOST`, `PRAHARI_SMTP_USER`, `PRAHARI_SMTP_PASS` (+ `_PORT`, `_FROM`) | Render | Real e-mail for Direct Mail Evidence; without them sends are logged dry runs |
| `PRAHARI_DISPATCH_ALLOWED_DOMAINS` | Render | Optional allowlist of recipient domains |

A Gemini key is optional and is entered by each user in the app (*AI settings*); it is never stored on the server.

> **Hosting note:** on Render's free plan the SQLite database resets on every deploy, so data must be re-imported. A persistent disk or PostgreSQL fixes this.

---

## Repository structure

```
backend/
  main.py                 FastAPI app: ingest, scan, feed, graph, dossier, dispatch, WebSocket
  classifier.py           Slang lexicon and confidence scoring
  gemini_classifier.py    Optional AI second opinion (with per-import budget)
  extractor.py            Phone / UPI / wallet / bank / handle extraction
  graph_engine.py         Entity graph
  telegram_api.py         Telethon collector · telegram_scraper.py: public preview reader
  watchlist.py            Channel tracking, auto-discovery, background scanner
  factual_summary.py      Cited summary for the evidence report
  fingerprint.py          Six-axis identifier fingerprint
  dataset_shape.py        Recognises files that are not posts
  evidence.py, sign.py    Append-only records, Ed25519 hash chain
  casework.py, auth.py    Case status, audit log, officer accounts and ranks
  dispatch.py             SMTP evidence dispatch
src/
  components/             Dashboard shell, feed, map, topology, dossier, watchlist, import
  utils/                  PDF report, fingerprints, factual summary, colours, audio
  services/api.ts         API and WebSocket client
```

---

## Legal & evidentiary framework

Electronic records in Indian courts are governed by **Section 63 of the Bharatiya Sakshya Adhiniyam, 2023 (BSA)**, in force since 1 July 2024, which replaced Section 65B of the Indian Evidence Act, 1872 (65B still applies to older proceedings). Admissibility depends on the certificate in the BSA Schedule, signed by the person in charge of the device and, where required, an expert. **PRAHARI is not "compliant" with Section 63 and does not issue that certificate.** It produces data that can support preparing one: a per-record SHA-256 hash and a signed, verifiable integrity trail. Have the police legal cell confirm any evidentiary use.

| Control | Status | Details |
|---|---|---|
| SHA-256 content hash | Implemented | Over the UTF-8 bytes of `rawText`, recorded at capture; re-checked by `POST /api/dossier/{id}/verify` |
| Ed25519 station signature | Implemented | Real signature (PyNaCl / libsodium) over each chain link's canonical JSON; public key at `GET /api/pubkey` |
| Append-only evidence chain | Implemented | `evidence_chain` table in SQLite: `chain_hash = sha256(sequence\|prevHash\|recordSha256\|createdAt)`, written in the same transaction as the record; `GET /api/chain/verify`, `GET /api/chain/head` |
| Append-only records | Implemented | SQLite triggers reject UPDATE/DELETE on records, chain links and keys |
| Hash-chained audit log | Implemented | Status changes, verifications, exports; `GET /api/audit/verify` |
| Officer authentication & RBAC | Implemented | Per-officer accounts (scrypt-hashed passwords, 24 h HS256 session tokens). Ranks CONSTABLE < INSPECTOR < DSP < ADMIN; ESCALATED/CLOSED and NCRP complaint upload/delete need INSPECTOR+. Audit entries name the signed-in officer, never a client-typed name, and the officer's badge is inside each entry's hash |
| RFC 3161 trusted timestamp | **Not implemented** | Needs an external Time Stamping Authority. `createdAt` is the server clock and is not independently attested; records say `"notImplemented": true` |
| External WORM / write-once storage | **Not implemented** | Records live in an ordinary SQLite file |
| Hardware key storage (HSM) | **Not implemented** | The private key is a file (or env var) on the server |
| Per-officer identity in signatures | **Not implemented** | The signature identifies the server, not the person who collected the content |

**Known limitation:** someone with full control of the server holds both the database and the private key, and could rebuild and re-sign the entire chain. Record the output of `GET /api/chain/head` and `GET /api/pubkey` somewhere off the server (printout, e-mail, case file) at least daily so a rebuilt chain would be noticed. Records captured before this chain was added are reported as `unchainedRecords` and are not covered.

## Limitations

- Reads public content only; private groups and numeric-ID channels are skipped by design.
- Location comes only from district names in the text (or a location column in imported files).
- The confidence score is a rule strength, not a calibrated probability; officers make the final call.
- The SHA-256 / signature chain shows a record has not changed since capture; it does not prove who captured it or when (no RFC 3161 timestamp), and someone controlling the server could rebuild it.
- Reports are drafts in the Section 63 format, not certificates. Have the police legal cell review them.

---

## Authors & Acknowledgments

- **Lead Developer**: Sanskaar Tiwari
  - LinkedIn: [sanskaar-tiwari](https://www.linkedin.com/in/sanskaar-tiwari/)
  - Email: [sanskaar0tiwari@gmail.com](mailto:sanskaar0tiwari@gmail.com)
  - GitHub: [@sanskaar-tiwari](https://github.com/sanskaar-tiwari)
- **Developer**: Shivansh Singh
  - GitHub: [@ShivanshS35](https://github.com/ShivanshS35)
- **Context**: R4C Hackathon 2026 concept demonstration; no official agency endorsement is implied.
- Dedicated to modernizing cyber defense, dark web surveillance, and illicit trade prevention for law enforcement agencies across India.

---
*License: [MIT](LICENSE) · Hackathon concept prototype*
