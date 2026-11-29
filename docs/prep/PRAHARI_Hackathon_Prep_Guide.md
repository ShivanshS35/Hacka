<div class="cover">
<h1 class="cover-title">PRAHARI · प्रहारी</h1>
<div class="sub">Hackathon Preparation Guide: Telegram &amp; Social Media Illegal Trade Monitor (PS02)</div>
<div class="meta">
Rajasthan Police R4C Hackathon 2026 · 24-hour final<br>
Team Squirtle · Live site: <b>hacka-xi.vercel.app</b> · Code: github.com/ShivanshS35/Hacka<br>
Prepared from a read-only audit of the repository at commit <code style="background:#0e3a52;color:#cffafe;border-color:#0891b2">73a001b</code> (29 Nov 2026)
</div>
<div style="margin-top:18px">
<span class="pill">Executive summary</span><span class="pill">Requirement traceability</span><span class="pill">Screen walkthrough</span><span class="pill">5 diagrams</span><span class="pill">Pitch + demo flow</span><span class="pill">130 judge questions</span><span class="pill">Every page, every element</span><span class="pill">Cheat sheet</span>
</div>
<div class="meta" style="margin-top:22px;font-size:9.5px;color:#bae6fd">
Honesty rule used throughout: every claim points to a file, function or measured result in this repository. Anything that is shown on screen but not backed by working logic is marked <b>DEMO/PLACEHOLDER</b>. Accuracy figures come only from the two evaluation scripts in the repo, re-run for this guide.
</div>
</div>

<h1 style="break-before:page">Contents</h1>

<ol class="toc">
<li>Executive summary</li>
<li>Requirement traceability matrix (with audit status)</li>
<li>How the website works, screen by screen</li>
<li>Diagrams: architecture, pipeline, entity graph, evidence chain, risk scoring</li>
<li>Presentation flow: pitch, live-demo click path, "demo fails" fallback</li>
<li>Judge Q&amp;A bank (130 questions, 8 groups)</li>
<li>Page-by-page deep explanation (every numbered element) + cheat sheet</li>
<li>Appendix A: audit fact sheet · Appendix B: known issues and what to say · Appendix C: how to measure precision / recall / F1</li>
</ol>

## Glossary: terms used in this guide

| Term | Plain meaning |
|---|---|
| **OSINT** | Open-Source Intelligence: information collected from sources anyone can see (public channels, public posts). |
| **Public Telegram channel** | A one-to-many Telegram broadcast whose posts anyone can read at `t.me/s/<name>` without joining. |
| **Lexicon** | A curated word list. Here: slang words and emoji, each with a weight (how strongly it signals a crime). |
| **Classifier** | The part that decides whether a post is an illegal-sale ad and which category it belongs to. |
| **Confidence / rule-match score** | A number from 0 to 99% showing how strongly the post matches selling language. It is **not** a probability. |
| **Flag threshold** | The cut-off (70%) above which a post counts as flagged. |
| **Risk score / level** | A separate points total (0, 1, 2, …) built from transparent reasons; 5+ = HIGH, 3–4 = MEDIUM, otherwise LOW. |
| **Identifier** | A contact or payment detail a seller leaves: phone, UPI ID, crypto wallet, bank account, IFSC, @handle. |
| **Regex (regular expression)** | A text pattern used to find identifiers, e.g. "10 digits starting 6–9" for an Indian mobile number. |
| **Entity graph** | A network picture: dots (nodes) are posts and identifiers; lines (edges) mean "this post contains this identifier". |
| **TF-IDF + cosine similarity** | A standard way to measure how alike two texts are, from 0 (different) to 1 (identical). Used to find copy-paste ads. |
| **Perceptual hash (dHash)** | A 64-bit fingerprint of a picture that stays similar when the image is resized or re-compressed. |
| **SHA-256 hash** | A 64-character fingerprint of exact text. Change one letter and the hash changes completely. |
| **Ed25519 signature** | A digital signature that proves a record was produced by this PRAHARI server and not altered. |
| **Hash chain** | Each record stores the hash of the one before it, so deleting or editing an old record breaks the chain visibly. |
| **Section 63 BSA 2023** | The Bharatiya Sakshya Adhiniyam rule for electronic evidence (it replaced Section 65B of the Indian Evidence Act). |
| **API / endpoint** | A web address on the backend that the website calls, e.g. `GET /api/feed`. |
| **WebSocket** | A live connection the backend uses to push new posts to the dashboard instantly. |
| **Frontend / backend** | Frontend = the website in the browser (React). Backend = the Python server that does the analysis (FastAPI). |
| **JWT / RBAC** | JWT = the signed login token. RBAC = role-based access control (Constable, Inspector, DSP, Admin). |


# 1. Executive summary

<div class="grid2">
<div class="card">
<h4>The problem</h4>
Drug peddlers and mule-account recruiters advertise openly on public Telegram channels and Instagram, hiding behind coded words ("chitta", "maal", "kit", "fresh account") and emojis (🍀😮‍💨, 💊🍬, 🔌). Police monitor them by hand, one channel at a time. The same phone number or UPI ID shows up in many channels, but nobody puts those pieces together.
</div>
<div class="card">
<h4>Our solution: PRAHARI</h4>
A web dashboard that <b>collects public posts</b> (live Telegram or a provided dataset), <b>detects illegal-sale ads</b> with a slang- and emoji-aware classifier, <b>extracts the seller's identifiers</b>, <b>links the same identifier across channels</b> in an entity graph, and shows <b>alerts with sealed evidence</b> (text, time, channel, SHA-256) plus a draft Section 63 report.
</div>
</div>

## How it works in five lines

1. **Collect:** official Telegram API (Telethon) or the public `t.me/s/` preview, plus Telegram Desktop `result.json`, CSV/JSON, pasted text, screenshots (OCR) and NCRP complaint files.
2. **Classify:** a 343-term Hindi / Hinglish / English / emoji lexicon with context rules scores each post for Drugs, Arms, Documents or Financial (mule accounts, ATM kits, SIMs); posts at 70% or more are flagged. An optional Gemini AI second opinion is available for unsure posts.
3. **Extract:** regex rules pull phones, UPI IDs, wallets, bank accounts, IFSC codes and @handles, even when written as "9 8 7…" or "name (at) upi".
4. **Link:** a shared identifier joins posts in an entity graph; near-copy ads are grouped by text similarity (TF-IDF cosine ≥ 0.65); re-posted pictures by perceptual hash (distance ≤ 10).
5. **Alert and seal:** every post gets a SHA-256 hash in a signed, append-only chain; alerts get a transparent risk score with reasons; the dossier exports a draft Section 63 PDF and can e-mail it to a senior officer.

## Three headline impact points

<div class="grid3">
<div class="card"><div class="kpi">1,787 posts in ~40 s</div>The whole PS02 dataset (13 Telegram exports + 350 social posts) imports, classifies, links and seals in about 40 seconds on a laptop.</div>
<div class="card"><div class="kpi">95.8% / 92.0%</div>Precision / recall of the rules on a 50-post held-out set they were never tuned on (<code>backend/eval_classifier.py</code>, re-run 29 Nov). F1 ≈ 0.94.</div>
<div class="card"><div class="kpi">1 UPI → 3 channels</div>Example from the demo data: <code>simstore.rj@okhdfcbank</code> appears in 36 messages across 3 channels; PRAHARI links them automatically and cites them in the report.</div>
</div>

## What is unique

- **Explainable, not a black box:** every flag shows the exact slang that triggered it, and every risk score lists its reasons ("identifier seen in 2+ channels"). Officers can defend the result.
- **Hard negatives handled:** in the demo data the anti-drug awareness channel, the job channel, the gym channel and the old-mobile channel get **0 flags**; the student group gets only its 16 hidden drug ads out of 260 posts.
- **Evidence built in, not bolted on:** SHA-256 per post, Ed25519-signed hash chain, hash-chained audit log, and a draft Section 63 BSA 2023 report with a cited factual summary.
- **Stays inside the rules:** public content only, private invite links are skipped, no messaging, no buying, no fake accounts (the PS02 out-of-scope list).
- **Grows with the investigation:** auto-discovers new channels mentioned in flagged posts, learns suggested new slang, and lets officers add code words that apply instantly.

<div class="honest"><b>Honest positioning:</b> PRAHARI is a hackathon prototype. Its reports are drafts that an officer must sign; the confidence score is a rule strength, not a probability; the free hosting plan resets the database on every deploy.</div>


# 2. Requirement traceability matrix

Status legend: <span class="b ok">IMPLEMENTED</span> working code you can demo · <span class="b part">PARTIAL</span> works with a stated gap · <span class="b plan">PLANNED</span> not built, on the roadmap · <span class="b miss">MISSING</span> not built · <span class="b out">RESPECTED</span> an out-of-scope rule the code obeys.

## Must have

| # | Requirement (PS02) | Where in PRAHARI (screen · file · endpoint) | Status |
|---|---|---|---|
| M1 | Import a provided dataset (CSV/JSON) | Import Intel → *CSV / JSON Export* tab, *Choose dataset folder* · `UploadModal.tsx` · `POST /api/ingest/file` → `main.ingest_dataset_file` (Telegram `result.json`, CSV, JSON; 20 MB / 3,000 rows per file) | <span class="b ok">IMPLEMENTED</span> |
| M2 | Collect from 2–3 public channels | Import Intel → *Telegram Channels* (1–50 links) · `BatchChannelScanner.tsx` · `POST /api/scan/batch`; Watchlist auto-scan · `telegram_api.py` (Telethon, read-only) or `telegram_scraper.py` (public `t.me/s/` page) | <span class="b ok">IMPLEMENTED</span> (needs internet; Telegram API keys set on Render) |
| M3 | Classify posts | `classifier.classify_text` (lexicon + context rules), `gemini_classifier.hybrid_classify` (optional AI) | <span class="b ok">IMPLEMENTED</span> |
| M4 | Extract identifiers | `extractor.extract_entities` (phone, UPI, BTC/ETH/TRON wallets, bank account, IFSC, @handle, district) | <span class="b ok">IMPLEMENTED</span> |
| M5 | Link identifiers across channels | Entity Topology (case + global graph) · `graph_engine.EntityGraph` · `GET /api/graph`; fingerprint `GET /api/entity/{value}/fingerprint` | <span class="b ok">IMPLEMENTED</span> |
| M6 | Alert dashboard with evidence snapshots | Command Center feed, Alerts page, Forensic Dossier · `analytics.build_alerts` · `GET /api/alerts` (text, capture time, channel, SHA-256, risk reasons) | <span class="b ok">IMPLEMENTED</span> |

## Key features

| # | Feature | Where | Status |
|---|---|---|---|
| F1 | Public Telegram collector + CSV/JSON import | M1 + M2 above | <span class="b ok">IMPLEMENTED</span> |
| F2a | Curated slang + emoji lexicon (drugs, arms, documents, accounts, ATM cards) | `classifier.py` groups with weights; officer keywords `keywords.py`, `POST /api/keywords` | <span class="b ok">IMPLEMENTED</span> |
| F2b | "+ ML" classifier | No trained ML model. Optional **Gemini LLM** second opinion for unsure posts (`gemini_classifier.py`, key entered by the user). scikit-learn is used only for text similarity. | <span class="b part">PARTIAL</span> |
| F3 | Financial-ad detector (accounts, ATM/credit cards, net-banking kits, SIMs) with risk + evidence | FINANCIAL lexicon groups (`classifier.py`), direction detection (`detect_direction`: SELL/BUY/RENT_OFFER/RENT_WANTED), `analytics.risk_for` (+1 "financial ad with account/UPI detail") | <span class="b ok">IMPLEMENTED</span> |
| F4a | Phone, UPI, wallet, username extraction | `extractor.py` regex + de-obfuscation (`normalize_for_extraction`) | <span class="b ok">IMPLEMENTED</span> |
| F4b | Locations from text | District names and local areas (`RAJASTHAN_DISTRICT_SYNONYMS`, 41 districts) and a file's location column; first match wins | <span class="b part">PARTIAL</span> (district level only; no geocoding) |
| F4c | Identifiers from images | OCR in the browser (`tesseract.js`, English + Hindi) or on the server when `tesseract` is installed (off on Render's free plan) | <span class="b ok">IMPLEMENTED</span> |
| F5a | Same identifier across channels in an entity graph | `graph_engine.py` edges UPI ESCROW / CALL / CONTACT HANDLE / CRYPTO ESCROW / BANK ACCOUNT MENTION / FORWARDED FROM | <span class="b ok">IMPLEMENTED</span> |
| F5b | Repeated / coordinated ads, text similarity | `analytics.find_coordinated`: char 3–5-gram TF-IDF, cosine ≥ 0.65 · `GET /api/coordinated` · Alerts page "Coordinated ads" | <span class="b ok">IMPLEMENTED</span> |
| F5c | Image similarity | `images.dhash` 64-bit perceptual hash, Hamming distance ≤ 10 → `SIMILAR IMAGE` edge, +2 risk | <span class="b ok">IMPLEMENTED</span> |
| F6 | Alerts with evidence snapshot (text, time, channel, hash) | Alerts cards + dossier; `evidence` block in `build_alerts` | <span class="b ok">IMPLEMENTED</span> |

## Good to have

| # | Feature | Where | Status |
|---|---|---|---|
| G1 | OCR of images / posters | Import Intel → *Screenshot / Image*; folder import reads picture-only posts | <span class="b ok">IMPLEMENTED</span> |
| G2 | Hindi / Hinglish slang | Devanagari + Romanised terms in `classifier.py` (e.g. चिट्टा, कट्टा, माल, "kiraye", "milega"), leetspeak and spaced letters normalised | <span class="b ok">IMPLEMENTED</span> |
| G3 | Automatic evidence report (PDF) | Dossier → *Export Evidence PDF* / wax seal · `pdfGenerator.ts` (draft Section 63 BSA 2023, cited factual summary, hashes, signature check) · `GET /api/dossier/{id}/summary` | <span class="b ok">IMPLEMENTED</span> |

## Out of scope (rules PRAHARI must not break)

| Rule | How the code respects it | Status |
|---|---|---|
| No joining private groups / fake identities | Invite links (`t.me/+…`, `joinchat`) and numeric IDs are skipped in `watchlist.parse_channel_list` and `BatchChannelScanner`; `telegram_api.py` has no join call | <span class="b out">RESPECTED</span> |
| No interacting with sellers / buying | No send-message code exists anywhere in the collector | <span class="b out">RESPECTED</span> |
| No collecting from private accounts | Only public usernames are read; private channels return nothing and are marked UNREACHABLE after 2 empty reads | <span class="b out">RESPECTED</span> |
| Never real personal data | Demo uses the synthetic PS02 set; NCRP complaint files are uploaded at run time, never committed (`.gitignore`), and only identifiers are kept | <span class="b out">RESPECTED</span> |

## Extras beyond the brief (all IMPLEMENTED)

Watchlist with auto-discovery and live reading · officer keywords + suggested new slang · NCRP complaint cross-check (+2 risk) · officer logins with ranks · append-only Ed25519 hash chain + audit log · Direct Mail Evidence (SMTP or logged dry run) · identifier fingerprint radar · smart import that recognises non-post files.


# 3. How the website works, screen by screen

All screenshots in this guide are real captures of the running app (headless Chrome, 1440×900, local build of commit `73a001b`) with the PS02 demo dataset imported while the dashboard was open. Nothing in the app was changed to take them.

## 3.1 Landing page (Editorial)

![01_landing_top](screenshots/01_landing_top.png)

| | |
|---|---|
| **Judge sees** | Headline "The advertisements are public. The networks are not.", a console that cycles through what PRAHARI flags per category, measured numbers (343 lexicon terms, 95.8% / 92.0%), a classifier playground, the 5-stage pipeline and a comparison with manual work. |
| **I click** | *Test classifier* (paste a Hinglish ad, see the score live), then *Launch Command Center*. |
| **I say** | "Sellers advertise in public, but every channel looks like a separate case. PRAHARI turns scattered ads into one network an officer can act on." |
| **Behind the scenes** | Static React page (`EditorialShowcase.tsx`). The playground runs the browser copy of the classifier (`utils/detectionEngine.ts`), so it works even offline. No data is sent anywhere. |

## 3.2 Command Center

![04_command_selected](screenshots/04_command_selected.png)

| | |
|---|---|
| **Judge sees** | Left: the **signals feed** of flagged posts. Middle: the **Rajasthan map** of 41 districts with hotspots. Right: a **case-topology shortcut**, a mini **entity constellation**, the **inspected entity** and the **active intercept dossier**. |
| **I click** | Type "ATM" in the feed search → click the first card (`@kit_wholesale_in`, 87% Financial) → point at the highlighted slang and the sky-blue handle chip → point at the red districts on the map → *3D Topology* on the card. |
| **I say** | "Every card is one public post: the slang that triggered it is in red, the seller's identifiers are coloured chips, and the hash proves the text has not changed since we captured it." |
| **Behind the scenes** | On load: `GET /api/feed?limit=300` (newest first). New posts arrive over the WebSocket `/ws/stream` and are added to the feed, map and alert pop-up through one function (`registerPost` in `WarMonitorLiveApp.tsx`). District colours: 30+ posts = CRITICAL, 20+ = HIGH, 10+ = ELEVATED. |

## 3.3 Entity topology graph

![09_topology_hover](screenshots/09_topology_hover.png)

| | |
|---|---|
| **Judge sees** | The **Global graph**: the most-connected entity in the centre, 10 seeds on ring 1, four more rings of linked posts and identifiers. Hovering a seed lights only its branch. The right panel shows the entity's **fingerprint** over all stored posts. |
| **I click** | *Global graph* → hover phone `9783104472` → its posts light up on ring 2 and `partyking.jpr@ybl` fans out to ring 3 → click to pin → *Inspect Forensic Case Dossier*. |
| **I say** | "One phone number, 95 mentions, 8 districts, 77 days. Manually that is days of spreadsheet work; here it is one hover." |
| **Behind the scenes** | `GET /api/graph` returns nodes and edges built by `graph_engine.ingest_intercept` (post → identifier edges). The ring layout is computed in the browser (`EntityTopologyPage.tsx`, `globalLayout`): ring k+1 = neighbours of ring k, slots shared round-robin. Fingerprint: `GET /api/entity/{value}/fingerprint` (`fingerprint.compute`). |

## 3.4 Forensic dossier and PDF export

![11_dossier_fingerprint](screenshots/11_dossier_fingerprint.png)

| | |
|---|---|
| **Judge sees** | A case binder: exhibit cards (category + confidence, the message, district + source label, SHA-256 hash with *Re-verify*), extracted identifiers, the case record and raw text, the wax-seal export button, and *Direct Mail Evidence*. |
| **I click** | *Re-verify hash* (server recomputes and compares) → click an identifier chip (fingerprint radar) → *Export Evidence PDF* → open the PDF and show section 0 (cited factual summary) and section 6 (referenced messages with hashes) → *Direct Mail Evidence* (only the e-mail is typed). |
| **I say** | "The report is a draft in the Section 63 BSA format: every sentence of the summary cites the exact messages it rests on, and each message carries its SHA-256 so the court can check nothing changed." |
| **Behind the scenes** | `POST /api/dossier/{id}/verify` (`casework.verify_hash` re-hashes the stored text and checks the signed chain link); `GET /api/dossier/{id}/summary` (`factual_summary.build_summary`); PDF built in the browser by jsPDF (`utils/pdfGenerator.ts`); dispatch `POST /api/dossier/{id}/dispatch` (Inspector+, SMTP or logged dry run). |

## 3.5 Other screens you may open

- **Alerts** (`AlertsPanel.tsx`, `GET /api/alerts`): risk-ranked alerts (HIGH/MEDIUM/LOW with "Why:" reasons), status workflow, CSV/JSON export, *Coordinated ads* groups and the audit-log check.
- **Watchlist** (`WatchlistPage.tsx`, `GET /api/watchlist`): tracked channels, channel constellation (seeds and channels found 1–2 hops away), review queue, officer keywords and suggested new slang.
- **Import Intel** (`UploadModal.tsx`): Telegram channels (1–50 links), raw text, CSV/JSON/folder, screenshot OCR, NCRP complaints.
- **Global search** (magnifier or Ctrl/Cmd+K, `GlobalOsintSearchModal.tsx`): searches the posts loaded in the browser and shows inter-district matches.
- **Team** and **Settings → AI settings** (Gemini key, stored only in the user's browser).

## 3.6 Identifier chip colours

The same colour always means the same kind of identifier (`utils/highlightIdentifiers.tsx`, `KIND_CLASS`). Slang words that triggered the flag are shown in **rose/red** text.

| Chip | Colour | Example from the demo data |
|---|---|---|
| UPI ID | <span style="background:#cffafe;color:#155e75;border:1px solid #06b6d4;padding:0 4px;border-radius:3px">cyan</span> | `simstore.rj@okhdfcbank` |
| Phone | <span style="background:#fef3c7;color:#92400e;border:1px solid #f59e0b;padding:0 4px;border-radius:3px">amber</span> | `9783104472` |
| Bank account | <span style="background:#d1fae5;color:#065f46;border:1px solid #10b981;padding:0 4px;border-radius:3px">emerald</span> | `50200087431926` (the planted PS01 cross-link account) |
| Crypto wallet | <span style="background:#ede9fe;color:#5b21b6;border:1px solid #a855f7;padding:0 4px;border-radius:3px">purple</span> | `TTCnoz5Hix3A6dj2wSFdqr74xr1ZSjWY1m` (TRON / USDT) |
| Telegram / @handle | <span style="background:#e0f2fe;color:#075985;border:1px solid #0ea5e9;padding:0 4px;border-radius:3px">sky</span> | `@atmkit_wholesale` |

The extraction rule, an example match and a known failure case for each colour are in section 7.13.


# 4. Diagrams

## 4a. System architecture

<figure class="diagram">
<svg viewBox="0 0 760 380" xmlns="http://www.w3.org/2000/svg" font-family="Helvetica,Arial" font-size="11">
<defs><marker id="ar" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#334155"/></marker></defs>
<!-- sources -->
<rect x="10" y="20" width="160" height="340" rx="10" fill="#f0f9ff" stroke="#0891b2"/>
<text x="90" y="40" text-anchor="middle" font-weight="bold" fill="#0b1f3a">Data sources</text>
<g font-size="10"><rect x="22" y="52" width="136" height="34" rx="6" fill="#fff" stroke="#93c5fd"/><text x="90" y="67" text-anchor="middle">Public Telegram channels</text><text x="90" y="80" text-anchor="middle" fill="#475569">Telethon API / t.me/s preview</text>
<rect x="22" y="94" width="136" height="34" rx="6" fill="#fff" stroke="#93c5fd"/><text x="90" y="109" text-anchor="middle">Telegram Desktop export</text><text x="90" y="122" text-anchor="middle" fill="#475569">result.json (PS02)</text>
<rect x="22" y="136" width="136" height="34" rx="6" fill="#fff" stroke="#93c5fd"/><text x="90" y="151" text-anchor="middle">Social media CSV / JSON</text><text x="90" y="164" text-anchor="middle" fill="#475569">posts.csv (Insta, FB, X…)</text>
<rect x="22" y="178" width="136" height="34" rx="6" fill="#fff" stroke="#93c5fd"/><text x="90" y="193" text-anchor="middle">Screenshots / posters</text><text x="90" y="206" text-anchor="middle" fill="#475569">OCR (tesseract.js)</text>
<rect x="22" y="220" width="136" height="34" rx="6" fill="#fff" stroke="#93c5fd"/><text x="90" y="235" text-anchor="middle">Pasted text</text><text x="90" y="248" text-anchor="middle" fill="#475569">Raw slang scanner</text>
<rect x="22" y="262" width="136" height="34" rx="6" fill="#fff" stroke="#93c5fd"/><text x="90" y="277" text-anchor="middle">NCRP complaint CSVs</text><text x="90" y="290" text-anchor="middle" fill="#475569">identifiers only</text>
<rect x="22" y="304" width="136" height="44" rx="6" fill="#fff" stroke="#93c5fd"/><text x="90" y="320" text-anchor="middle">Channel lists (.txt)</text><text x="90" y="333" text-anchor="middle" fill="#475569">→ watchlist, read 4 at a time</text></g>
<!-- frontend -->
<rect x="215" y="20" width="230" height="160" rx="10" fill="#ecfeff" stroke="#06b6d4"/>
<text x="330" y="40" text-anchor="middle" font-weight="bold" fill="#0b1f3a">Frontend · Vercel</text>
<text x="330" y="56" text-anchor="middle" font-size="10" fill="#475569">React 18 + TypeScript + Vite + Tailwind</text>
<g font-size="10"><text x="228" y="78">• Command Center (feed, MapLibre map)</text><text x="228" y="94">• Entity topology (ring graph, radar)</text><text x="228" y="110">• Forensic dossier + jsPDF report</text><text x="228" y="126">• Alerts · Watchlist · Import · Search</text><text x="228" y="142">• OCR in browser (tesseract.js)</text><text x="228" y="158">• Gemini key kept in the browser only</text></g>
<!-- backend -->
<rect x="215" y="200" width="345" height="160" rx="10" fill="#f0fdf4" stroke="#10b981"/>
<text x="387" y="220" text-anchor="middle" font-weight="bold" fill="#0b1f3a">Backend · Render (FastAPI, Python)</text>
<g font-size="9.4"><text x="225" y="240">classifier.py · lexicon + rules</text><text x="225" y="255">gemini_classifier.py · optional AI</text><text x="225" y="270">extractor.py · identifiers</text><text x="225" y="285">graph_engine.py · entity graph</text><text x="225" y="300">analytics.py · risk, TF-IDF</text><text x="225" y="315">images.py · dHash, OCR</text>
<text x="398" y="240">evidence.py + sign.py · Ed25519</text><text x="398" y="255">casework.py · status, audit log</text><text x="398" y="270">auth.py · logins, ranks</text><text x="398" y="285">factual_summary · fingerprint</text><text x="398" y="300">dispatch.py · SMTP mail</text><text x="398" y="315">telegram_api · watchlist.py</text>
<text x="225" y="342" fill="#475569">Not NetworkX: the graph is plain Python dicts (graph_engine.py)</text></g>
<!-- db -->
<ellipse cx="670" cy="250" rx="75" ry="16" fill="#fef3c7" stroke="#d97706"/><rect x="595" y="250" width="150" height="70" fill="#fef3c7" stroke="#d97706"/><ellipse cx="670" cy="320" rx="75" ry="16" fill="#fef3c7" stroke="#d97706"/>
<text x="670" y="274" text-anchor="middle" font-weight="bold">SQLite</text><text x="670" y="290" text-anchor="middle" font-size="9.2">intercepts · evidence_chain</text><text x="670" y="303" text-anchor="middle" font-size="9.2">audit_log · users · watch</text>
<!-- externals -->
<rect x="580" y="40" width="160" height="34" rx="6" fill="#fff" stroke="#94a3b8" stroke-dasharray="4 3"/><text x="660" y="61" text-anchor="middle" font-size="10">Telegram (public only)</text>
<rect x="580" y="88" width="160" height="34" rx="6" fill="#fff" stroke="#94a3b8" stroke-dasharray="4 3"/><text x="660" y="109" text-anchor="middle" font-size="10">Google Gemini (optional)</text>
<rect x="580" y="136" width="160" height="34" rx="6" fill="#fff" stroke="#94a3b8" stroke-dasharray="4 3"/><text x="660" y="157" text-anchor="middle" font-size="10">SMTP mail server (optional)</text>
<!-- arrows -->
<line x1="170" y1="190" x2="212" y2="250" stroke="#334155" marker-end="url(#ar)"/>
<line x1="170" y1="110" x2="212" y2="100" stroke="#334155" marker-end="url(#ar)"/>
<line x1="330" y1="180" x2="330" y2="198" stroke="#334155" marker-end="url(#ar)"/><line x1="350" y1="198" x2="350" y2="182" stroke="#334155" marker-end="url(#ar)"/>
<text x="360" y="193" font-size="9" fill="#0e7490">REST API + WebSocket /ws/stream (JWT)</text>
<line x1="560" y1="285" x2="593" y2="285" stroke="#334155" marker-end="url(#ar)"/>
<line x1="560" y1="215" x2="578" y2="60" stroke="#334155" marker-end="url(#ar)"/>
<line x1="560" y1="225" x2="578" y2="108" stroke="#334155" marker-end="url(#ar)" stroke-dasharray="4 3"/>
<line x1="560" y1="235" x2="578" y2="155" stroke="#334155" marker-end="url(#ar)" stroke-dasharray="4 3"/>
</svg>
<figcaption>Figure 4a. Browser files go straight to the frontend (OCR) or to the backend (imports). The backend owns all analysis and storage. Dashed = optional services.</figcaption>
</figure>

## 4b. End-to-end data pipeline

<figure class="diagram">
<svg viewBox="0 0 760 330" xmlns="http://www.w3.org/2000/svg" font-family="Helvetica,Arial" font-size="10">
<defs><marker id="a2" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#0e7490"/></marker></defs>
<g>
<rect x="10" y="20" width="135" height="70" rx="8" fill="#e0f2fe" stroke="#0284c7"/><text x="77" y="40" text-anchor="middle" font-weight="bold">1 Ingest</text><text x="77" y="56" text-anchor="middle">CSV / JSON / result.json</text><text x="77" y="70" text-anchor="middle">public Telegram, OCR</text><text x="77" y="84" text-anchor="middle" fill="#475569">ingest_dataset_file</text>
<rect x="160" y="20" width="135" height="70" rx="8" fill="#e0f2fe" stroke="#0284c7"/><text x="227" y="40" text-anchor="middle" font-weight="bold">2 Normalise</text><text x="227" y="56" text-anchor="middle">leetspeak, spaced digits,</text><text x="227" y="70" text-anchor="middle">"(at)", look-alike letters</text><text x="227" y="84" text-anchor="middle" fill="#475569">normalize_for_extraction</text>
<rect x="310" y="20" width="135" height="70" rx="8" fill="#fce7f3" stroke="#db2777"/><text x="377" y="40" text-anchor="middle" font-weight="bold">3 Classify</text><text x="377" y="56" text-anchor="middle">343-term lexicon + emoji</text><text x="377" y="70" text-anchor="middle">+ context rules (+ AI)</text><text x="377" y="84" text-anchor="middle" fill="#475569">classify_text ≥ 0.70</text>
<rect x="460" y="20" width="135" height="70" rx="8" fill="#fef3c7" stroke="#d97706"/><text x="527" y="40" text-anchor="middle" font-weight="bold">4 Financial / mule</text><text x="527" y="56" text-anchor="middle">accounts, ATM kits, SIMs</text><text x="527" y="70" text-anchor="middle">direction: SELL/BUY/RENT</text><text x="527" y="84" text-anchor="middle" fill="#475569">detect_direction</text>
<rect x="610" y="20" width="140" height="70" rx="8" fill="#d1fae5" stroke="#059669"/><text x="680" y="40" text-anchor="middle" font-weight="bold">5 Extract</text><text x="680" y="56" text-anchor="middle">phone · UPI · wallet</text><text x="680" y="70" text-anchor="middle">bank · IFSC · handle · district</text><text x="680" y="84" text-anchor="middle" fill="#475569">extract_entities</text>
</g>
<path d="M145,55 H158" stroke="#0e7490" stroke-width="1.6" marker-end="url(#a2)"/><path d="M295,55 H308" stroke="#0e7490" stroke-width="1.6" marker-end="url(#a2)"/><path d="M445,55 H458" stroke="#0e7490" stroke-width="1.6" marker-end="url(#a2)"/><path d="M595,55 H608" stroke="#0e7490" stroke-width="1.6" marker-end="url(#a2)"/>
<path d="M680,90 V120 H90 V140" stroke="#0e7490" stroke-width="1.6" fill="none" marker-end="url(#a2)"/>
<g>
<rect x="10" y="142" width="170" height="78" rx="8" fill="#ede9fe" stroke="#7c3aed"/><text x="95" y="162" text-anchor="middle" font-weight="bold">6 Link analysis</text><text x="95" y="178" text-anchor="middle">shared identifiers → graph edges</text><text x="95" y="192" text-anchor="middle">text: TF-IDF cosine ≥ 0.65</text><text x="95" y="206" text-anchor="middle">image: dHash distance ≤ 10</text>
<rect x="200" y="142" width="170" height="78" rx="8" fill="#ede9fe" stroke="#7c3aed"/><text x="285" y="162" text-anchor="middle" font-weight="bold">7 Entity graph</text><text x="285" y="178" text-anchor="middle">nodes: posts + identifiers</text><text x="285" y="192" text-anchor="middle">edges: UPI ESCROW, CALL…</text><text x="285" y="206" text-anchor="middle" fill="#475569">graph_engine · GET /api/graph</text>
<rect x="390" y="142" width="170" height="78" rx="8" fill="#fee2e2" stroke="#dc2626"/><text x="475" y="162" text-anchor="middle" font-weight="bold">8 Risk score</text><text x="475" y="178" text-anchor="middle">additive points + reasons</text><text x="475" y="192" text-anchor="middle">≥5 HIGH · 3–4 MEDIUM · LOW</text><text x="475" y="206" text-anchor="middle" fill="#475569">analytics.risk_for</text>
<rect x="580" y="142" width="170" height="78" rx="8" fill="#f1f5f9" stroke="#334155"/><text x="665" y="162" text-anchor="middle" font-weight="bold">9 Seal + store</text><text x="665" y="178" text-anchor="middle">SHA-256 of raw text</text><text x="665" y="192" text-anchor="middle">Ed25519-signed chain link</text><text x="665" y="206" text-anchor="middle" fill="#475569">evidence.py · SQLite</text>
</g>
<path d="M180,181 H198" stroke="#0e7490" stroke-width="1.6" marker-end="url(#a2)"/><path d="M370,181 H388" stroke="#0e7490" stroke-width="1.6" marker-end="url(#a2)"/><path d="M560,181 H578" stroke="#0e7490" stroke-width="1.6" marker-end="url(#a2)"/>
<path d="M665,220 V250 H380 V262" stroke="#0e7490" stroke-width="1.6" fill="none" marker-end="url(#a2)"/>
<rect x="150" y="264" width="460" height="56" rx="10" fill="#0b1f3a"/>
<text x="380" y="286" text-anchor="middle" fill="#fff" font-weight="bold" font-size="11">10 Alert + evidence snapshot → dashboard (WebSocket push)</text>
<text x="380" y="304" text-anchor="middle" fill="#a5f3fc">text · capture time · channel · SHA-256 · matched slang · identifiers · risk reasons → PDF report</text>
</svg>
<figcaption>Figure 4b. Every post follows the same path. Steps 2–5 run in <code>process_and_store_post</code> (main.py); the risk score (step 8) is computed when alerts are requested.</figcaption>
</figure>

## 4c. Entity-graph example: one UPI ID shared by three channels (real result from the demo data)

<figure class="diagram">
<svg viewBox="0 0 760 300" xmlns="http://www.w3.org/2000/svg" font-family="Helvetica,Arial" font-size="10">
<g stroke="#06b6d4" stroke-width="1.6"><line x1="380" y1="150" x2="130" y2="70"/><line x1="380" y1="150" x2="130" y2="230"/><line x1="380" y1="150" x2="630" y2="70"/><line x1="380" y1="150" x2="630" y2="230"/><line x1="380" y1="150" x2="380" y2="270"/></g>
<g stroke="#0ea5e9" stroke-width="1.2" stroke-dasharray="4 3"><line x1="630" y1="230" x2="560" y2="275"/><line x1="130" y1="230" x2="560" y2="275"/></g>
<circle cx="380" cy="150" r="44" fill="#cffafe" stroke="#0891b2" stroke-width="2"/><text x="380" y="146" text-anchor="middle" font-weight="bold" font-size="9.5">UPI</text><text x="380" y="160" text-anchor="middle" font-size="8.6">simstore.rj@okhdfcbank</text>
<g><rect x="40" y="48" width="180" height="44" rx="8" fill="#fff" stroke="#64748b"/><text x="130" y="66" text-anchor="middle" font-weight="bold">@Pre-Activated SIM Store RJ</text><text x="130" y="81" text-anchor="middle" fill="#475569">"Pre-activated SIM… bina KYC"</text></g>
<g><rect x="40" y="208" width="180" height="44" rx="8" fill="#fff" stroke="#64748b"/><text x="130" y="226" text-anchor="middle" font-weight="bold">@All Services 24x7</text><text x="130" y="241" text-anchor="middle" fill="#475569">reseller, forwards other ads</text></g>
<g><rect x="540" y="48" width="180" height="44" rx="8" fill="#fff" stroke="#64748b"/><text x="630" y="66" text-anchor="middle" font-weight="bold">@Mobile Accessories Jaipur</text><text x="630" y="81" text-anchor="middle" fill="#475569">"virtual numbers for OTP…"</text></g>
<g><rect x="540" y="208" width="180" height="44" rx="8" fill="#fff" stroke="#64748b"/><text x="630" y="226" text-anchor="middle" font-weight="bold">post_39c575 (Facebook)</text><text x="630" y="241" text-anchor="middle" fill="#475569">93% FINANCIAL · Jaipur</text></g>
<g><rect x="300" y="256" width="160" height="30" rx="8" fill="#fff" stroke="#64748b"/><text x="380" y="275" text-anchor="middle">…36 messages in total</text></g>
<g><rect x="490" y="262" width="140" height="28" rx="14" fill="#e0f2fe" stroke="#0ea5e9"/><text x="560" y="280" text-anchor="middle">@preactive_sims_rj (48)</text></g>
<text x="380" y="22" text-anchor="middle" font-weight="bold" fill="#0b1f3a" font-size="11">Planted link S7 ↔ S8 in the PS02 README: "S8 forwards ads and shares a UPI ID with S7"</text>
<text x="380" y="38" text-anchor="middle" fill="#475569">Edge label in the graph: UPI ESCROW (post → UPI). A second shared identifier, the handle, links the same posts (dashed).</text>
</svg>
<figcaption>Figure 4c. From <code>GET /api/dossier/post_39c575/summary</code>: "The UPI ID simstore.rj@okhdfcbank also appears in 35 other stored messages from @All Services 24x7, @Mobile Accessories Jaipur, @Pre-Activated SIM Store RJ."</figcaption>
</figure>

## 4d. Evidence chain

<figure class="diagram">
<svg viewBox="0 0 760 260" xmlns="http://www.w3.org/2000/svg" font-family="Helvetica,Arial" font-size="9.6">
<defs><marker id="a3" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#0b1f3a"/></marker></defs>
<g>
<rect x="15" y="40" width="210" height="120" rx="8" fill="#f8fafc" stroke="#64748b"/><text x="120" y="58" text-anchor="middle" font-weight="bold">Chain link #1530</text><text x="25" y="76">record_sha256 = SHA-256(record JSON)</text><text x="25" y="92">prev_hash = chain_hash of #1529</text><text x="25" y="108">chain_hash = SHA-256(seq|prev|record|time)</text><text x="25" y="124">signature = Ed25519(link fields)</text><text x="25" y="140" fill="#475569">created_at = server clock (UTC)</text>
<rect x="275" y="40" width="210" height="120" rx="8" fill="#ecfeff" stroke="#0891b2" stroke-width="2"/><text x="380" y="58" text-anchor="middle" font-weight="bold">Chain link #1531 (post_39c575)</text><text x="285" y="76">record_sha256 = SHA-256(record JSON)</text><text x="285" y="92">prev_hash = chain_hash of #1530</text><text x="285" y="108">chain_hash = SHA-256(seq|prev|record|time)</text><text x="285" y="124">signature valid ✓ (key 5bad0f817d2f168c)</text><text x="285" y="140" fill="#475569">text SHA-256 match ✓ on re-verify</text>
<rect x="535" y="40" width="210" height="120" rx="8" fill="#f8fafc" stroke="#64748b"/><text x="640" y="58" text-anchor="middle" font-weight="bold">Chain link #1532</text><text x="545" y="76">record_sha256 = …</text><text x="545" y="92">prev_hash = chain_hash of #1531</text><text x="545" y="108">chain_hash = …</text><text x="545" y="124">signature = …</text><text x="545" y="140" fill="#475569">append-only (SQL triggers)</text>
</g>
<path d="M225,100 H273" stroke="#0b1f3a" stroke-width="1.8" marker-end="url(#a3)"/><path d="M485,100 H533" stroke="#0b1f3a" stroke-width="1.8" marker-end="url(#a3)"/>
<rect x="15" y="185" width="230" height="60" rx="8" fill="#fef3c7" stroke="#d97706"/><text x="130" y="205" text-anchor="middle" font-weight="bold">Re-verify (dossier button)</text><text x="130" y="221" text-anchor="middle">POST /api/dossier/{id}/verify: re-hash text,</text><text x="130" y="235" text-anchor="middle">check record hash, link and signature</text>
<rect x="265" y="185" width="230" height="60" rx="8" fill="#e0e7ff" stroke="#4f46e5"/><text x="380" y="205" text-anchor="middle" font-weight="bold">Audit log (separate chain)</text><text x="380" y="221" text-anchor="middle">ingest, status, verify, export, dispatch;</text><text x="380" y="235" text-anchor="middle">names the signed-in officer · /api/audit/verify</text>
<rect x="515" y="185" width="230" height="60" rx="8" fill="#d1fae5" stroke="#059669"/><text x="630" y="205" text-anchor="middle" font-weight="bold">Report export (PDF)</text><text x="630" y="221" text-anchor="middle">Part B prints the hashes, chain and</text><text x="630" y="235" text-anchor="middle">signature check + station public key</text>
<text x="380" y="22" text-anchor="middle" font-weight="bold" fill="#0b1f3a" font-size="11">Each record is chained to the one before it and signed by the station key</text>
</svg>
<figcaption>Figure 4d. Values for #1531 are from the real verify response for post_39c575. Not implemented: RFC 3161 trusted timestamp, WORM storage, hardware key (see Appendix B).</figcaption>
</figure>

## 4e. Risk-scoring logic

<figure class="diagram">
<svg viewBox="0 0 760 330" xmlns="http://www.w3.org/2000/svg" font-family="Helvetica,Arial" font-size="10">
<defs><marker id="a4" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#334155"/></marker></defs>
<rect x="300" y="8" width="160" height="28" rx="14" fill="#0b1f3a"/><text x="380" y="27" text-anchor="middle" fill="#fff" font-weight="bold">Flagged post (≥ 70%)</text>
<g>
<rect x="20" y="56" width="230" height="32" rx="6" fill="#fff" stroke="#db2777"/><text x="30" y="76">Confidence ≥ 90% → +2 · ≥ 70% → +1</text>
<rect x="20" y="96" width="230" height="32" rx="6" fill="#fff" stroke="#db2777"/><text x="30" y="116">More than one category → +1</text>
<rect x="20" y="136" width="230" height="32" rx="6" fill="#fff" stroke="#059669"/><text x="30" y="156">Any contact/payment identifier → +1</text>
<rect x="20" y="176" width="230" height="32" rx="6" fill="#fff" stroke="#7c3aed"/><text x="30" y="196">Identifier seen in 2+ channels → +2</text>
<rect x="265" y="56" width="230" height="32" rx="6" fill="#fff" stroke="#7c3aed"/><text x="275" y="76">Same picture in 2+ channels (dHash) → +2</text>
<rect x="265" y="96" width="230" height="32" rx="6" fill="#fff" stroke="#d97706"/><text x="275" y="116">FINANCIAL with bank account / UPI → +1</text>
<rect x="265" y="136" width="230" height="32" rx="6" fill="#fff" stroke="#dc2626"/><text x="275" y="156">Identifier in NCRP complaint → +2</text>
<rect x="265" y="176" width="230" height="32" rx="6" fill="#f1f5f9" stroke="#334155"/><text x="275" y="196" font-weight="bold">Total = sum of points (each = a reason)</text>
</g>
<path d="M380,36 V50" stroke="#334155" marker-end="url(#a4)"/>
<path d="M380,208 V232" stroke="#334155" marker-end="url(#a4)"/>
<rect x="270" y="234" width="220" height="30" rx="6" fill="#fff" stroke="#334155"/><text x="380" y="253" text-anchor="middle" font-weight="bold">Total ≥ 5 ?   Total ≥ 3 ?</text>
<rect x="110" y="282" width="150" height="34" rx="17" fill="#dc2626"/><text x="185" y="304" text-anchor="middle" fill="#fff" font-weight="bold">HIGH (≥ 5)</text>
<rect x="305" y="282" width="150" height="34" rx="17" fill="#d97706"/><text x="380" y="304" text-anchor="middle" fill="#fff" font-weight="bold">MEDIUM (3–4)</text>
<rect x="500" y="282" width="150" height="34" rx="17" fill="#64748b"/><text x="575" y="304" text-anchor="middle" fill="#fff" font-weight="bold">LOW (0–2)</text>
<path d="M300,264 L200,280" stroke="#334155" marker-end="url(#a4)"/><path d="M380,264 V280" stroke="#334155" marker-end="url(#a4)"/><path d="M460,264 L560,280" stroke="#334155" marker-end="url(#a4)"/>
<rect x="515" y="56" width="230" height="152" rx="8" fill="#fff7ed" stroke="#fdba74"/>
<text x="630" y="74" text-anchor="middle" font-weight="bold">Worked example (real alert)</text>
<text x="525" y="94">post_39c575 · "Indian virtual numbers</text><text x="525" y="108">for OTP… Pay simstore.rj@okhdfcbank"</text>
<text x="525" y="128">93% confidence ............. +2</text><text x="525" y="142">identifier present ............ +1</text><text x="525" y="156">UPI seen in 2+ channels ... +2</text><text x="525" y="170">financial ad with UPI ......... +1</text><text x="525" y="190" font-weight="bold">Total 6 → HIGH ("HIGH · 6")</text>
</svg>
<figcaption>Figure 4e. <code>analytics.risk_for</code> (backend/analytics.py lines 16–41); the complaint +2 is added in <code>main.py</code> when complaint files are loaded. The score is a transparent rule total, not a probability.</figcaption>
</figure>


# 5. Presentation flow

## 5.1 Pitch flow (6 minutes 30 seconds)

<figure class="diagram">
<svg viewBox="0 0 760 120" xmlns="http://www.w3.org/2000/svg" font-family="Helvetica,Arial" font-size="9.5">
<defs><marker id="a5" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#0e7490"/></marker></defs>
<g>
<rect x="5" y="20" width="80" height="60" rx="8" fill="#0b1f3a"/><text x="45" y="42" text-anchor="middle" fill="#fff" font-weight="bold">1 Hook</text><text x="45" y="58" text-anchor="middle" fill="#a5f3fc">0:00–0:30</text>
<rect x="100" y="20" width="80" height="60" rx="8" fill="#0e3a52"/><text x="140" y="42" text-anchor="middle" fill="#fff" font-weight="bold">2 Problem</text><text x="140" y="58" text-anchor="middle" fill="#a5f3fc">0:30–1:10</text>
<rect x="195" y="20" width="80" height="60" rx="8" fill="#0e7490"/><text x="235" y="42" text-anchor="middle" fill="#fff" font-weight="bold">3 Solution</text><text x="235" y="58" text-anchor="middle" fill="#cffafe">1:10–1:40</text>
<rect x="290" y="20" width="110" height="60" rx="8" fill="#0891b2"/><text x="345" y="42" text-anchor="middle" fill="#fff" font-weight="bold">4 LIVE DEMO</text><text x="345" y="58" text-anchor="middle" fill="#ecfeff">1:40–4:40</text>
<rect x="415" y="20" width="80" height="60" rx="8" fill="#0e7490"/><text x="455" y="42" text-anchor="middle" fill="#fff" font-weight="bold">5 Accuracy</text><text x="455" y="58" text-anchor="middle" fill="#cffafe">4:40–5:10</text>
<rect x="510" y="20" width="80" height="60" rx="8" fill="#0e3a52"/><text x="550" y="42" text-anchor="middle" fill="#fff" font-weight="bold">6 Evidence</text><text x="550" y="58" text-anchor="middle" fill="#a5f3fc">5:10–5:40</text>
<rect x="605" y="20" width="70" height="60" rx="8" fill="#0b1f3a"/><text x="640" y="42" text-anchor="middle" fill="#fff" font-weight="bold">7 Ethics</text><text x="640" y="58" text-anchor="middle" fill="#a5f3fc">5:40–6:00</text>
<rect x="690" y="20" width="65" height="60" rx="8" fill="#dc2626"/><text x="722" y="42" text-anchor="middle" fill="#fff" font-weight="bold">8 Ask</text><text x="722" y="58" text-anchor="middle" fill="#fee2e2">6:00–6:30</text>
</g>
<path d="M85,50 H98" stroke="#0e7490" stroke-width="1.6" marker-end="url(#a5)"/><path d="M180,50 H193" stroke="#0e7490" stroke-width="1.6" marker-end="url(#a5)"/><path d="M275,50 H288" stroke="#0e7490" stroke-width="1.6" marker-end="url(#a5)"/><path d="M400,50 H413" stroke="#0e7490" stroke-width="1.6" marker-end="url(#a5)"/><path d="M495,50 H508" stroke="#0e7490" stroke-width="1.6" marker-end="url(#a5)"/><path d="M590,50 H603" stroke="#0e7490" stroke-width="1.6" marker-end="url(#a5)"/><path d="M675,50 H688" stroke="#0e7490" stroke-width="1.6" marker-end="url(#a5)"/>
<text x="380" y="105" text-anchor="middle" fill="#475569">Half the time is the live demo. Everything else supports it.</text>
</svg>
</figure>

| # | Slide / time | The one sentence it must land | Speaker notes |
|---|---|---|---|
| 1 | **Hook** · 30 s | "The advertisements are public. The networks are not." | Show one real-looking (synthetic) ad: "🍀😮‍💨 + 💊🍬 dono available hai Sikar me, inbox karo". Ask: how long would it take to find every other ad by this seller? |
| 2 | **Problem** · 40 s | "Manual monitoring is slow, inconsistent and never connects the dots across channels." | Coded slang + emojis beat keyword search; identifiers are never collated; private-group infiltration is illegal and out of scope, so we must work smarter with public data. |
| 3 | **Solution** · 30 s | "PRAHARI collects, detects, extracts, links and seals, in one dashboard." | Show the pipeline diagram (Fig. 4b). Name the four crime verticals: drugs, arms, fake documents, mule accounts / ATM kits / SIMs. |
| 4 | **Live demo** · 3 min | "One click turns 1,787 scattered posts into a seller network with evidence." | Follow the click path in 5.2 exactly. Narrate the *why* of each screen, not every button. |
| 5 | **Accuracy** · 30 s | "Measured, not claimed: 95.8% precision and 92% recall on held-out data." | Explain held-out (never tuned on). Mention hard negatives: awareness, job, gym, toy-gun channels → 0 flags. Be honest that the PS02 100% is against our own labels on template data. |
| 6 | **Evidence** · 30 s | "Every alert is court-ready evidence material, not a screenshot." | SHA-256 per post, signed hash chain, audit log, draft Section 63 BSA report with cited summary; officer signs. |
| 7 | **Ethics** · 20 s | "We only read what the public can read." | No joining private groups, no messaging, no buying, no fake identities; complaint data keeps identifiers only. |
| 8 | **Ask** · 30 s | "Give us one district cyber cell and four weeks of public channels to pilot." | Next steps: persistent database, Hindi UI, NCRP/I4C link, trained model on police-labelled data. Thank the judges; invite questions. |

## 5.2 Live-demo click path (3 minutes)

<figure class="diagram">
<svg viewBox="0 0 760 360" xmlns="http://www.w3.org/2000/svg" font-family="Helvetica,Arial" font-size="9.6">
<defs><marker id="a6" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#0b1f3a"/></marker></defs>
<g>
<rect x="10" y="10" width="170" height="54" rx="8" fill="#ecfeff" stroke="#0891b2"/><text x="95" y="30" text-anchor="middle" font-weight="bold">① Landing → Launch</text><text x="95" y="46" text-anchor="middle">already signed in (inspector)</text>
<rect x="200" y="10" width="170" height="54" rx="8" fill="#ecfeff" stroke="#0891b2"/><text x="285" y="30" text-anchor="middle" font-weight="bold">② Import → dataset folder</text><text x="285" y="46" text-anchor="middle">PS02_demo_data · ~40 s, feed fills live</text>
<rect x="390" y="10" width="170" height="54" rx="8" fill="#ecfeff" stroke="#0891b2"/><text x="475" y="30" text-anchor="middle" font-weight="bold">③ Watch alerts pop up</text><text x="475" y="46" text-anchor="middle">&gt;85% side alerts, map turns red</text>
<rect x="580" y="10" width="170" height="54" rx="8" fill="#ecfeff" stroke="#0891b2"/><text x="665" y="30" text-anchor="middle" font-weight="bold">④ Feed: search "ATM"</text><text x="665" y="46" text-anchor="middle">click @kit_wholesale_in card</text>
</g>
<path d="M180,37 H198" stroke="#0b1f3a" stroke-width="1.6" marker-end="url(#a6)"/><path d="M370,37 H388" stroke="#0b1f3a" stroke-width="1.6" marker-end="url(#a6)"/><path d="M560,37 H578" stroke="#0b1f3a" stroke-width="1.6" marker-end="url(#a6)"/>
<path d="M665,64 V84 H95 V98" stroke="#0b1f3a" stroke-width="1.6" fill="none" marker-end="url(#a6)"/>
<g>
<rect x="10" y="100" width="170" height="54" rx="8" fill="#fdf2f8" stroke="#db2777"/><text x="95" y="120" text-anchor="middle" font-weight="bold">⑤ Point: slang + chips</text><text x="95" y="136" text-anchor="middle">rose = slang, sky = handle, %</text>
<rect x="200" y="100" width="170" height="54" rx="8" fill="#ede9fe" stroke="#7c3aed"/><text x="285" y="120" text-anchor="middle" font-weight="bold">⑥ 3D Entity Topology</text><text x="285" y="136" text-anchor="middle">Global graph · hover a seed</text>
<rect x="390" y="100" width="170" height="54" rx="8" fill="#ede9fe" stroke="#7c3aed"/><text x="475" y="120" text-anchor="middle" font-weight="bold">⑦ Pin 9783104472</text><text x="475" y="136" text-anchor="middle">95 mentions · 8 districts · 77 d</text>
<rect x="580" y="100" width="170" height="54" rx="8" fill="#fee2e2" stroke="#dc2626"/><text x="665" y="120" text-anchor="middle" font-weight="bold">⑧ Alerts page</text><text x="665" y="136" text-anchor="middle">HIGH · 6 + "Why:" reasons</text>
</g>
<path d="M180,127 H198" stroke="#0b1f3a" stroke-width="1.6" marker-end="url(#a6)"/><path d="M370,127 H388" stroke="#0b1f3a" stroke-width="1.6" marker-end="url(#a6)"/><path d="M560,127 H578" stroke="#0b1f3a" stroke-width="1.6" marker-end="url(#a6)"/>
<path d="M665,154 V174 H95 V188" stroke="#0b1f3a" stroke-width="1.6" fill="none" marker-end="url(#a6)"/>
<g>
<rect x="10" y="190" width="170" height="54" rx="8" fill="#fef3c7" stroke="#d97706"/><text x="95" y="210" text-anchor="middle" font-weight="bold">⑨ Open dossier</text><text x="95" y="226" text-anchor="middle">Re-verify hash → ✓ match</text>
<rect x="200" y="190" width="170" height="54" rx="8" fill="#fef3c7" stroke="#d97706"/><text x="285" y="210" text-anchor="middle" font-weight="bold">⑩ Export Evidence PDF</text><text x="285" y="226" text-anchor="middle">show §0 cited summary, §6</text>
<rect x="390" y="190" width="170" height="54" rx="8" fill="#fef3c7" stroke="#d97706"/><text x="475" y="210" text-anchor="middle" font-weight="bold">⑪ Direct Mail Evidence</text><text x="475" y="226" text-anchor="middle">type e-mail → dry-run receipt</text>
<rect x="580" y="190" width="170" height="54" rx="8" fill="#d1fae5" stroke="#059669"/><text x="665" y="210" text-anchor="middle" font-weight="bold">⑫ Watchlist</text><text x="665" y="226" text-anchor="middle">22 channels, 9 auto-found, 0 flags on hard negatives</text>
</g>
<path d="M180,217 H198" stroke="#0b1f3a" stroke-width="1.6" marker-end="url(#a6)"/><path d="M370,217 H388" stroke="#0b1f3a" stroke-width="1.6" marker-end="url(#a6)"/><path d="M560,217 H578" stroke="#0b1f3a" stroke-width="1.6" marker-end="url(#a6)"/>
<rect x="160" y="270" width="440" height="74" rx="10" fill="#f8fafc" stroke="#94a3b8" stroke-dasharray="5 4"/>
<text x="380" y="290" text-anchor="middle" font-weight="bold">Optional live-collection proof (only if Wi-Fi is good): Import → Telegram Channels</text>
<text x="380" y="306" text-anchor="middle">paste 2 well-known public channels (e.g. @telegram, @durov) → SCAN ALL CHANNELS LIVE</text>
<text x="380" y="322" text-anchor="middle">each row goes waiting → reading → read; posts stream into the feed. Never paste invite links.</text>
<text x="380" y="338" text-anchor="middle" fill="#475569">Proves M2 "collect from 2–3 public channels" with real public data, read-only.</text>
</svg>
<figcaption>Figure 5.2. Rehearse this path until it takes under 3 minutes. Steps ②–③ can be done before the judges arrive if time is tight; then start at ④.</figcaption>
</figure>

**Before the judges arrive (checklist):** open the live site and log in as `inspector_alwar`; import the dataset folder **after** opening the dashboard (the district map counts posts that arrive while the page is open, see Appendix B); dismiss old pop-ups; keep the sample PDF open in another tab; set the Watchlist to the most-flagged sort.

## 5.3 "Demo fails" fallback

<figure class="diagram">
<svg viewBox="0 0 760 250" xmlns="http://www.w3.org/2000/svg" font-family="Helvetica,Arial" font-size="9.8">
<defs><marker id="a7" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#334155"/></marker></defs>
<rect x="290" y="8" width="180" height="32" rx="16" fill="#0b1f3a"/><text x="380" y="29" text-anchor="middle" fill="#fff" font-weight="bold">Something breaks mid-demo</text>
<g>
<rect x="15" y="70" width="170" height="64" rx="8" fill="#fff" stroke="#d97706"/><text x="100" y="90" text-anchor="middle" font-weight="bold">Render backend asleep / slow</text><text x="100" y="106" text-anchor="middle">free plan wakes in ~30–60 s</text><text x="100" y="122" text-anchor="middle">→ open /api/health early</text>
<rect x="200" y="70" width="170" height="64" rx="8" fill="#fff" stroke="#d97706"/><text x="285" y="90" text-anchor="middle" font-weight="bold">Live site down / no Wi-Fi</text><text x="285" y="106" text-anchor="middle">run locally: npm run dev +</text><text x="285" y="122" text-anchor="middle">uvicorn (README "Run it locally")</text>
<rect x="385" y="70" width="170" height="64" rx="8" fill="#fff" stroke="#d97706"/><text x="470" y="90" text-anchor="middle" font-weight="bold">Telegram scan fails</text><text x="470" y="106" text-anchor="middle">say: "network-dependent"; show</text><text x="470" y="122" text-anchor="middle">the dataset import instead</text>
<rect x="570" y="70" width="175" height="64" rx="8" fill="#fff" stroke="#d97706"/><text x="657" y="90" text-anchor="middle" font-weight="bold">Laptop / browser crash</text><text x="657" y="106" text-anchor="middle">backup laptop or phone with</text><text x="657" y="122" text-anchor="middle">the screen-recording video</text>
</g>
<path d="M330,40 L100,68" stroke="#334155" marker-end="url(#a7)"/><path d="M360,40 L285,68" stroke="#334155" marker-end="url(#a7)"/><path d="M400,40 L470,68" stroke="#334155" marker-end="url(#a7)"/><path d="M430,40 L657,68" stroke="#334155" marker-end="url(#a7)"/>
<rect x="110" y="160" width="540" height="76" rx="10" fill="#f0fdf4" stroke="#059669"/>
<text x="380" y="180" text-anchor="middle" font-weight="bold">Last resort: offline pack in docs/prep/ (works with no internet)</text>
<text x="380" y="198" text-anchor="middle">screenshots/ (17 real captures used in this guide) · sample_evidence_report.pdf · this PDF</text>
<text x="380" y="214" text-anchor="middle">+ a 3-minute screen recording of the click path in 5.2 (record it the night before; keep it on the desktop and on a phone)</text>
<text x="380" y="230" text-anchor="middle" fill="#475569">Say calmly: "Let me show you the recording of exactly this flow" and continue the narration word for word.</text>
</svg>
</figure>


# 6. Judge Q&A bank

130 questions in eight groups. Each card: who is likely to ask, difficulty, a spoken answer (say it in 3–5 lines), the proof point to show in the app, and the follow-up trap with its answer. "Show this" always refers to a real screen or file.

## A. Problem and relevance to policing

**Q1. In one sentence, what does PRAHARI do?**  
*Police officer · Easy*  
**Answer:** It reads public Telegram channels and social-media posts, finds ads for drugs, illegal arms, fake documents and mule bank accounts, pulls out the seller's phone, UPI, wallet and handle, and links the same identifier across channels so one seller network becomes visible, with sealed evidence for each post.  
**Show this:** Command Center feed card → highlighted slang and identifier chips → 3D Topology.  
**Follow-up trap:** So it is just a keyword search? → No. A single keyword is not enough; ambiguous words need sale context (price, DM, delivery), news and awareness posts are held down, and identifiers are linked across channels, which keyword search cannot do.


**Q2. Why is this problem important for Rajasthan Police specifically?**  
*Senior officer · Easy*  
**Answer:** Sellers target Rajasthan towns by name (Jaipur, Sikar, Kota, Bikaner, the Sri Ganganagar border belt), use Hinglish and Marwari-flavoured slang, and mule-account rings recruit students. PRAHARI maps every flagged post to one of the 41 districts when the text names it, so a district cyber cell sees its own hotspots.  
**Show this:** Map with Jaipur (221), Kota (81), Ajmer (80), Jodhpur (51) in the demo data.  
**Follow-up trap:** What about posts that do not mention a district? → They are still flagged, linked and sealed; they are counted in the amber "posts with no district" badge instead of being pinned to a guessed location.


**Q3. How is this better than an officer scrolling Telegram?**  
*Police officer · Easy*  
**Answer:** Speed, consistency and memory. The whole demo dataset of 1,787 posts is classified, linked and sealed in about 40 seconds; every post is judged by the same rules; and the system remembers every identifier, so a number seen in March is linked to the same number in November.  
**Show this:** Watchlist channel table (posts / flagged per channel) and the fingerprint "time span" of a phone.  
**Follow-up trap:** Does it replace the officer? → No. It ranks and links; the officer reviews, marks false positives, escalates and signs the report. Escalate/close needs Inspector rank.


**Q4. Who is the user, a constable or an analyst?**  
*Senior officer · Easy*  
**Answer:** Both, with ranks. A constable triages the feed and marks status; an Inspector or DSP escalates, closes, tracks channel lists, adds slang and dispatches evidence. Ranks are enforced on the server, not just hidden buttons.  
**Show this:** Officer badge in the top bar; the demo users table in the README.  
**Follow-up trap:** What stops a constable from closing a case through the API? → The backend checks rank with `require_rank` on each protected endpoint and returns 403.


**Q5. What crimes does it cover?**  
*Police officer · Easy*  
**Answer:** Four categories: drugs (chitta, smack, MD, ganja, emoji codes), illegal arms (desi katta, tamancha, .315 bore, cartridges), fake documents (Aadhaar, PAN, licences, marksheets), and financial: rented bank accounts, ATM/debit card kits, net-banking kits and pre-activated SIMs.  
**Show this:** Category chips in the feed (Drugs / Arms / Docs / Financial).  
**Follow-up trap:** Why are SIM cards in "financial"? → Because pre-activated, no-KYC SIMs are part of the mule-account kit (account + card + linked SIM + net-banking login), which is how the PS02 data groups them.


**Q6. What does the officer get at the end?**  
*Senior officer · Medium*  
**Answer:** A ranked alert list with reasons, a dossier per post, and a draft Section 63 BSA 2023 report (PDF) that contains a cited factual summary, the officer declaration, the cryptographic checks and every referenced message with its SHA-256. It can be e-mailed to a senior officer from the dossier.  
**Show this:** Alerts page → Open dossier → Export Evidence PDF (sample: docs/prep/screenshots/sample_evidence_report.pdf).  
**Follow-up trap:** Is that report admissible as is? → It is a draft in the Schedule format. The officer must complete and sign it, and the legal cell should review it; PRAHARI never claims certification.


**Q7. What is the single most powerful thing it finds?**  
*Technical judge · Medium*  
**Answer:** Cross-channel identifier reuse. In the demo data the UPI ID simstore.rj@okhdfcbank appears in 36 messages across three channels, exactly the "reseller shares a UPI with the SIM store" link planted in the dataset. PRAHARI finds it with no manual work and cites the messages in the report.  
**Show this:** Global graph → the UPI node; dossier summary sentence 5.  
**Follow-up trap:** Could two innocent people share a UPI ID? → A UPI ID belongs to one account, so reuse is a strong lead, but the app labels it "a lead for review" and does not claim identity or guilt.


**Q8. How does it help catch sellers who change channels often?**  
*Police officer · Medium*  
**Answer:** The channel name changes, but the phone, UPI or wallet usually does not. The graph is built on identifiers, so a new channel with an old number joins the existing network immediately. Auto-discovery also adds channels mentioned in flagged posts.  
**Show this:** Watchlist constellation: seeds and channels found 1 and 2 hops away.  
**Follow-up trap:** What if they change the number too? → Then text similarity (copy-paste ads, cosine ≥ 0.65) and image similarity (same poster, dHash) still link them. These are the "coordinated ads" groups on the Alerts page.


**Q9. Does it work for Instagram and Facebook, or only Telegram?**  
*Police officer · Easy*  
**Answer:** Live collection is for public Telegram channels. Instagram, Facebook, X, YouTube comments and ShareChat are handled through CSV/JSON import, which is the path the PS02 brief describes. The demo's posts.csv has 350 such posts and they flow through the same pipeline.  
**Show this:** Feed cards with the platform badge (INSTAGRAM, FACEBOOK, X).  
**Follow-up trap:** Why not scrape Instagram directly? → Instagram's terms and login walls make automated collection a legal and ethical risk; the brief allows dataset import, and we stay within it.


**Q10. How quickly does a new post become an alert?**  
*Senior officer · Medium*  
**Answer:** As soon as it is stored: the backend pushes it over a WebSocket to every open dashboard. Posts above 85% confidence also pop up as a side alert on every tab. Live channels are read every 15 minutes by default, or on demand with Scan now.  
**Show this:** The high-confidence side alert (screenshot 02).  
**Follow-up trap:** 15 minutes is slow for an urgent case. → The interval is a setting (`PRAHARI_WATCH_INTERVAL_MINUTES`), and "Scan now" or the batch scan reads channels immediately.


**Q11. How many channels can it handle?**  
*Technical judge · Medium*  
**Answer:** The watchlist holds up to 200 channels by default and auto-discovery goes two hops deep. A batch scan reads up to 50 channels at a time, four in parallel. The demo tracks 22 channels: 13 from the dataset plus 9 found automatically.  
**Show this:** Watchlist pulse counters (22 tracked).  
**Follow-up trap:** Why only 200? → It is a safety cap for the free hosting plan (`PRAHARI_WATCH_MAX_CHANNELS`); on a proper server it can be raised.


**Q12. What happens to posts that are not illegal?**  
*Legal expert · Easy*  
**Answer:** They are stored and hashed like everything else but not flagged, so they do not appear in alerts. In the demo the job channel, gym channel, old-mobile channel and the anti-drug awareness channel get zero flags.  
**Show this:** Watchlist table: "rajasthan job bank updates 120 posts / 0 flagged".  
**Follow-up trap:** Why store harmless posts at all? → So the record is complete and a later keyword can be checked against earlier messages; the officer sees what the channel actually posted, not a filtered view.


**Q13. How does PRAHARI handle Hindi in Devanagari?**  
*Police officer · Medium*  
**Answer:** The lexicon includes Devanagari terms such as चिट्टा, कट्टा, माल, अफीम, and Devanagari digits are converted when extracting phone numbers. OCR reads posters in English and Hindi.  
**Show this:** Landing page playground: paste "माल available".  
**Follow-up trap:** And Rajasthani or Marwari words? → Some regional terms (doda post, afeem, "kiraye") are in the lexicon; officers can add new local words instantly from the Watchlist keywords panel.


**Q14. What did you learn from the problem statement that changed your design?**  
*Academic · Medium*  
**Answer:** Two things. First, "hard negatives": awareness posts and news use the same words, so we added context rules instead of plain keywords. Second, evidence: police need a defensible record, so we built hashing, a signed chain and a draft Section 63 report early, not at the end.  
**Show this:** Classifier playground: "Police seized 5 kg ganja" is not flagged; "ganja available DM" is.  
**Follow-up trap:** Did that cost you recall? → Slightly: on the held-out set recall is 92%, with misses like "sulfa aur snow" (new slang). Officer keywords and suggested slang close that gap.


**Q15. Is this only for the hackathon or could it be piloted?**  
*Senior officer · Medium*  
**Answer:** It is a working prototype that could be piloted in one district: it already has logins, ranks, an audit log, evidence sealing and a live collector. For a pilot we would add a persistent database, a Hindi interface and integration with NCRP/I4C.  
**Show this:** README "Limitations" and Section 8 "Ask".  
**Follow-up trap:** What is the biggest blocker to a pilot? → Persistent storage and a security review; the free plan resets the database on every deploy.


**Q16. How does this connect with existing police systems?**  
*Senior officer · Hard*  
**Answer:** It can import NCRP complaint CSVs and cross-check identifiers: a post whose UPI or phone appears in a complaint gets +2 risk and an "IN N COMPLAINTS" badge. Exports are CSV/JSON. There is no live API link to NCRP or CCTNS yet.  
**Show this:** Import Intel → Complaints (NCRP) tab.  
**Follow-up trap:** Why no live NCRP link? → It needs official access and an agreement; we used the masked Suspect Repository files the organisers provided.


**Q17. Why the name PRAHARI?**  
*Any judge · Easy*  
**Answer:** Prahari means sentinel or guard in Hindi: something that keeps watch continuously and raises the alarm. That is exactly the role: watch public channels and alert the cyber cell.  
**Show this:** Landing page title.  
**Follow-up trap:** Is it watching people? → It watches public advertisements, not individuals; it never logs into anyone's account or reads private chats.


## B. Data collection, legality and ethics

**Q18. Where does the data come from?**  
*Legal expert · Easy*  
**Answer:** Only from public sources: public Telegram channels (through the official Telegram API in read-only mode, or the public t.me/s/ web preview), files the organisers provided (Telegram Desktop exports, social-media CSV/JSON, posters), pasted text, and NCRP complaint files uploaded by an officer.  
**Show this:** Import Intel tabs.  
**Follow-up trap:** Is using the Telegram API with a personal account allowed? → It reads only public channels by username, the same content anyone sees without logging in; it never joins, posts or messages.


**Q19. Do you join private groups or create fake accounts?**  
*Legal expert · Easy*  
**Answer:** No. That is explicitly out of scope in PS02. Private invite links (t.me/+…, joinchat) and numeric channel IDs are skipped automatically; the code has no join or send function at all.  
**Show this:** Import Intel → Telegram Channels: paste an invite link and see "1 private skipped".  
**Follow-up trap:** What if an officer really needs a private group? → That needs legal authorisation and a different, supervised process; PRAHARI deliberately does not do it.


**Q20. Do you ever contact or buy from sellers?**  
*Legal expert · Easy*  
**Answer:** Never. There is no messaging capability anywhere. The dataset README itself warns not to contact numbers, and we follow that.  
**Show this:** `telegram_api.py`: only `get_entity` and message reading.  
**Follow-up trap:** Not even a test purchase for evidence? → Test purchases are an investigative decision for the police under law, not something a monitoring tool should automate.


**Q21. Is reading public Telegram channels legal?**  
*Legal expert · Medium*  
**Answer:** The content is published to anyone with a link, without login. Collecting open-source information for law enforcement is standard OSINT practice. We still minimise data: we store the post text, metadata and extracted identifiers needed for the case, and nothing from private sources.  
**Show this:** Watchlist collector mode label ("WEB PREVIEW" or Telegram API).  
**Follow-up trap:** What about the IT Act and DPDP Act? → Law-enforcement processing has specific exemptions, but the final legal opinion belongs to the police legal cell; we designed for minimisation, audit and access control so that review is easy.


**Q22. How do you handle personal data in complaint files?**  
*Legal expert · Hard*  
**Answer:** Only the acknowledgement number, district, police station, category, date and suspect identifiers are kept. Complaint text and victim names are discarded and masked e-mails are ignored. These files are never committed to the code repository.  
**Show this:** Import Intel → Complaints tab; `.gitignore` entry.  
**Follow-up trap:** Can anyone upload them? → Upload and clearing can be locked with an admin token (`PRAHARI_ADMIN_TOKEN`), and every upload is audit-logged.


**Q23. Is the demo data real?**  
*Any judge · Easy*  
**Answer:** No. The PS02 dataset is synthetic: sellers, numbers, UPI IDs and wallets are generated. The only real names are in a reference file of channels reported in the news, which we do not import as posts.  
**Show this:** Import the reference CSV: it is recognised as "List of reports", not imported.  
**Follow-up trap:** Why not show real channels? → The rules forbid real personal data; for live collection we demo only well-known public channels.


**Q24. What stops PRAHARI from being misused to watch activists or journalists?**  
*Legal expert · Hard*  
**Answer:** Three controls: it reads only public content; every action is written to a hash-chained audit log naming the signed-in officer; and powerful actions (channel lists, dispatch, closing cases) need Inspector rank. The classifier only flags illegal-trade language.  
**Show this:** Alerts page audit log check (`GET /api/audit/verify`).  
**Follow-up trap:** An Inspector could still add any channel. → Yes, and the audit log records who added it and why; oversight is a policy matter we support with evidence, not something software alone can prevent.


**Q25. How long is data kept?**  
*Legal expert · Medium*  
**Answer:** In this prototype records are append-only (they cannot be edited or deleted, by design, for evidence integrity). A retention policy, for example archiving after a case is closed, would be set by the police department before deployment.  
**Show this:** SQLite triggers that reject UPDATE/DELETE (`evidence.py`).  
**Follow-up trap:** Append-only conflicts with the right to erasure. → Evidence records for an investigation are a recognised exception; for non-flagged posts a retention job can be added. We list it as a pilot requirement.


**Q26. Does PRAHARI store images?**  
*Technical judge · Medium*  
**Answer:** No image files are stored. For an uploaded picture it keeps the SHA-256 of the file, a 64-bit perceptual hash for matching re-posts, and the OCR text. That is enough to prove which file was seen and to link copies.  
**Show this:** Import Intel → Screenshot / Image.  
**Follow-up trap:** Then how do you show the poster in court? → The officer keeps the original file; its SHA-256 in PRAHARI proves it is the same file.


**Q27. What if Telegram blocks your collector?**  
*Technical judge · Medium*  
**Answer:** The Telegram API collector waits out short rate limits (up to 60 s) and skips a channel for that cycle on longer ones. If the API is not configured, the public preview reader is used. Imports of exported files work with no internet at all.  
**Show this:** Watchlist "last read" column and status (unreachable after 2 empty reads).  
**Follow-up trap:** Do you rotate accounts to avoid limits? → No. That would be evasion; we stay within Telegram's limits.


**Q28. Can the public preview miss posts?**  
*Technical judge · Medium*  
**Answer:** Yes. The t.me/s page shows only the newest posts (about 20). The Telegram API reads up to 200 on the first visit and then only newer messages, which is why we prefer it when configured.  
**Show this:** Batch scanner "posts per channel" setting.  
**Follow-up trap:** So you might miss evidence? → For a live channel, the first API read fetches up to 200 messages, and regular scans keep up after that. For a full history, the officer can use Telegram Desktop's export, which PRAHARI imports.


**Q29. Why should a judge trust that collection is read-only?**  
*Technical judge · Hard*  
**Answer:** Because the code is open: `telegram_api.py` uses only entity lookup and message iteration, and the batch endpoint reuses the same reader. There is no join, send, react or forward call anywhere in the repository.  
**Show this:** Search the repo for "JoinChannel" or "send_message": no results.  
**Follow-up trap:** Could the session string be abused? → It is stored only as a server secret on Render, never in the browser or the repository.


**Q30. How do you make sure a scanned channel is public?**  
*Technical judge · Medium*  
**Answer:** We only accept usernames and t.me/name links. Private invites and numeric IDs are filtered before any request. If a username is private or deleted, Telegram returns nothing and the channel is marked unreachable.  
**Show this:** Import a .txt list with invite links: "N private links skipped".  
**Follow-up trap:** What about public groups (supergroups)? → Public supergroups are readable by username like channels; PS02 includes them, and we treat them the same way.


**Q31. Is the officer's own identity protected?**  
*Police officer · Medium*  
**Answer:** Officers log in with their own accounts; passwords are hashed with scrypt and sessions are 24-hour signed tokens. Nothing is ever posted to Telegram, so the investigation is invisible to sellers.  
**Show this:** Login dialog; `auth.py`.  
**Follow-up trap:** Can a seller see that we read their channel? → Channel owners cannot see who reads a public channel, especially through the web preview.


**Q32. How is consent handled?**  
*Academic · Hard*  
**Answer:** Consent is not the legal basis for public-source law-enforcement monitoring; legality and proportionality are. We support proportionality with minimisation (public posts, identifiers only from complaints), audit logging and role limits.  
**Show this:** Section 2 "Out of scope" table.  
**Follow-up trap:** Is collecting everything proportionate? → The classifier narrows attention to illegal-trade ads; harmless posts are not alerted, and retention rules can delete them.


**Q33. What did you do to avoid bias?**  
*Academic · Hard*  
**Answer:** The classifier looks at selling language and identifiers, not at names, religion, caste or location of the author. Hard negatives (awareness posts, gym "pills", toy guns, BGMI skins) were tested to avoid flagging ordinary people.  
**Show this:** Watchlist: hard-negative channels with 0 flags.  
**Follow-up trap:** But slang is regional; does that bias against some regions? → Possibly in recall (unfamiliar slang is missed); that is why officers can add local terms and the system suggests new slang.



## C. Slang/emoji lexicon, Hindi/Hinglish and the classifier

**Q34. How does the classifier decide a post is illegal?**  
*Technical judge · Medium*  
**Answer:** Every lexicon term has a weight (for example desi katta 0.98, chitta 0.96, fake aadhaar 0.98, "KYC account rent" 0.96, "5g" 0.60). The best matching weight per category is the base score; ambiguous words count fully only with sale words; extra matched terms add up to 3%. A post at 70% or more is flagged.  
**Show this:** `backend/classifier.py` (`classify_text`, `FLAG_THRESHOLD = 0.70`).  
**Follow-up trap:** Where did the weights come from? → Hand-set by us from the PS02 starter lexicon and labelled examples, then checked on a held-out set; they are transparent and editable, which a police user can audit.


**Q35. What is an "ambiguous" term and why does it matter?**  
*Technical judge · Medium*  
**Answer:** Words like charas, pistol, ATM card, "maal" or 🔥 also appear in news, games or normal shopping. Alone they are capped at 60% (not flagged); with sale words like available, DM, price, delivery, UPI, rent, milega they can reach 80%; with a second matched term and sale words, 86%.  
**Show this:** Playground: "pistol skin in BGMI" (not flagged) vs "pistol available DM" (flagged).  
**Follow-up trap:** Can't a seller avoid sale words? → Then a second matched term or an identifier usually gives them away; and the AI second opinion (if a key is set) looks at unsure posts.


**Q36. How big is the lexicon?**  
*Any judge · Easy*  
**Answer:** 343 terms across drugs, arms, documents and financial, in English, Hinglish, Devanagari and emoji, including emoji combinations like 🍀😮‍💨, 💊🍬 and ❄️👃. Officers can add more at any time.  
**Show this:** Landing page number "343 slang terms in lexicon".  
**Follow-up trap:** The PS02 starter lexicon has ~40 words; why so many more? → The starter list is deliberately incomplete; we added variants, misspellings, Devanagari forms and emoji codes found in the labelled examples.


**Q37. How do you handle emoji-only posts?**  
*Police officer · Medium*  
**Answer:** Emoji codes are lexicon terms: strong combinations (🍀😮‍💨, 💊🍬, ❄️👃) carry weight 0.90; single emojis like 🔥 or 🔫 are ambiguous and never flag alone. "🍀😮‍💨 ajmer 💯" scores 91% in the demo.  
**Show this:** Feed card "🍀😮‍💨 ajmer 💯" (Drugs 91%).  
**Follow-up trap:** An emoji alone could be innocent. → That is why one emoji alone never flags; it needs a combination, a second term or sale context.


**Q38. How does it handle leetspeak like g@nja or p!st0l?**  
*Technical judge · Medium*  
**Answer:** Before matching, a normalised copy of the text maps look-alike characters (@→a, 0→o, 1→i, Cyrillic/Greek look-alikes), removes zero-width characters and joins spaced letters ("k a t t a"). The stored text and its hash are never changed; only the copy is normalised.  
**Show this:** Playground: "ch1tta available".  
**Follow-up trap:** Doesn't that create false positives? → Normalisation only feeds the matcher; ambiguity and context rules still apply afterwards.


**Q39. Is there machine learning in the classifier?**  
*Technical judge · Hard*  
**Answer:** Not a trained model. The core is rules (lexicon + context), which is explainable and fast (about 2 ms per post). There is an optional AI second opinion with Google Gemini for posts the rules are unsure about (below 85%), and scikit-learn TF-IDF is used for similarity, not classification.  
**Show this:** Settings → AI settings (Gemini key); `gemini_classifier.py`.  
**Follow-up trap:** The brief says "lexicon + ML". Isn't that a gap? → Yes, partially: we chose rules for explainability with limited labelled data. The plan is a trained model once police-labelled data exists; the evaluation script is ready to compare it.


**Q40. How does the Gemini second opinion work and what are its limits?**  
*Technical judge · Hard*  
**Answer:** Only posts the rules are not sure about are sent. The AI can confirm a category (capped at 95%) or clear a weak flag if it is at least 70% sure the post is harmless. A bulk import asks the AI about at most 25 posts or 20 seconds per file, and stops at the first failure.  
**Show this:** `hybrid_classify` and `AiBudget` in `gemini_classifier.py`.  
**Follow-up trap:** Doesn't sending posts to Google leak data? → It is optional and off without a key; each user enters their own key in the browser, it is never stored on the server, and only the post text is sent.


**Q41. What accuracy do you get?**  
*Technical judge · Medium*  
**Answer:** On 50 held-out synthetic posts the rules were never tuned on: precision 95.8%, recall 92.0%, accuracy 94%, F1 about 0.94. On the 1,709 PS02 posts against our own labels: 100% precision and recall, 0 false flags on 842 normal posts. We say clearly that the PS02 figure is on template data with our labels.  
**Show this:** Run `python backend/eval_classifier.py` and `python backend/eval/eval_ps02.py <folder>`.  
**Follow-up trap:** 100% sounds overfitted. → It probably is to the dataset's templates; that is why we lead with the held-out 95.8% / 92% and would re-measure on the official answer key.


**Q42. What does a missed post look like?**  
*Technical judge · Medium*  
**Answer:** On the held-out set the misses were "sulfa aur snow, dono mil jayega" (unknown slang) and "paise ghumane wala account chahiye" (mule wording not in the lexicon). The one false alarm was "maal ready rakhna, cold drinks bhi" (party talk).  
**Show this:** Output of `eval_classifier.py` (lists every wrong case).  
**Follow-up trap:** How would you fix these? → Add "sulfa", "snow" and "paise ghumane" as officer keywords; the retro-hunt then shows earlier posts they would have caught.


**Q43. How do officers add new slang?**  
*Police officer · Easy*  
**Answer:** Watchlist → Keywords: type the word, choose category and strength (Always flag / Strong / Weak). It applies to new messages immediately and shows earlier messages it would have caught, including ones that were missed.  
**Show this:** Watchlist keywords panel.  
**Follow-up trap:** Can a constable add slang? → Adding or removing keywords needs Inspector rank; the change is audit-logged.


**Q44. Does PRAHARI suggest new slang by itself?**  
*Academic · Medium*  
**Answer:** Yes. It looks for words that are much more common in flagged posts than in other posts, or that appear in posts linked to flagged ones, and lists them with counts. Nothing is added until an officer approves.  
**Show this:** Watchlist → "Possible new slang".  
**Follow-up trap:** Isn't that a kind of ML? → It is simple statistics (frequency comparison), fully explainable, with a human in the loop.


**Q45. How does it tell a seller from a buyer?**  
*Police officer · Medium*  
**Answer:** A direction detector reads sale and request wording and labels flagged posts SELLING, BUYING, RENT OFFERED or RENT WANTED. Buyer questions without seller details are not counted as seller ads in the evaluation.  
**Show this:** Direction badges on feed cards (SELLING, RENT OFFERED).  
**Follow-up trap:** Why care about buyers? → Buyers point to demand hotspots and can be a lead; the badge lets officers filter them.


**Q46. Can a post have more than one category?**  
*Technical judge · Easy*  
**Answer:** Yes. Each category is scored separately; all categories at 70% or more are kept and the highest is the primary. Multiple categories add +1 to the risk score.  
**Show this:** Feed cards with two category chips, e.g. a seller offering drugs and fake IDs.  
**Follow-up trap:** Which one is shown first? → The highest score; the confidence shown is that top category's score.


**Q47. What is the confidence floor slider for?**  
*Police officer · Easy*  
**Answer:** It only filters the view. At the default 70% every flagged post shows; raising it to 85% leaves only the strongest cases. Nothing is deleted or reclassified.  
**Show this:** Command Center slider (70%).  
**Follow-up trap:** Can someone hide alerts by moving it? → It is a per-screen filter for that user; alerts and evidence are unchanged on the server.


**Q48. Why is the score not a probability?**  
*Academic · Hard*  
**Answer:** Because it is built from fixed weights and caps, not learned from data and calibrated. 90% means "very strong rule match", not "90% chance of crime". We say "rule-match score" everywhere for that reason.  
**Show this:** Report section 1: "classifier confidence".  
**Follow-up trap:** Then why show a percentage at all? → It is an intuitive ranking scale for officers; the reasons (matched terms) are always shown next to it.


**Q49. How fast is classification?**  
*Technical judge · Easy*  
**Answer:** About 1.4 to 1.9 ms per post on the evaluation sets, and 2.85 ms per unique text on PS02. The full 1,787-post import, including storing, hashing and signing, takes about 40 seconds.  
**Show this:** `eval_classifier.py` output: avg ms/post.  
**Follow-up trap:** And with the AI? → AI calls take seconds, which is why bulk imports cap them at 25 per file.


**Q50. Does it read text inside images?**  
*Police officer · Medium*  
**Answer:** Yes. OCR runs in the browser with tesseract.js (English + Hindi), using three passes (original, grey upscaled, denoised). The text is then classified like any post. On the 18 PS02 posters, 14 of 18 categories were right; emoji-only posters fail because OCR cannot read emoji.  
**Show this:** Import Intel → Screenshot / Image.  
**Follow-up trap:** Why not use a cloud OCR? → Browser OCR keeps images on the officer's machine and works without sending evidence to a third party.


## D. Financial-ad / mule-account detector and risk scoring

**Q51. What exactly counts as a financial / mule ad?**  
*Police officer · Easy*  
**Answer:** Buying, selling or renting savings or current accounts ("current account rent", "KYC verified account"), ATM/debit card kits ("ATM card + passbook + cheque book + SIM"), net-banking logins, credit cards on rent, and pre-activated or no-KYC SIMs and OTP numbers.  
**Show this:** Feed filtered to Financial: "@kit_wholesale_in · ATM card + passbook… 87%".  
**Follow-up trap:** Is "current account" alone flagged? → No. It has weight 0.60, below the threshold, unless rent/sale context or another term is present.


**Q52. How is the risk score calculated?**  
*Technical judge · Medium*  
**Answer:** It is an additive points system with a reason for each point: confidence ≥90% +2 (≥70% +1), more than one category +1, any identifier +1, identifier seen in 2+ channels +2, same image in 2+ channels +2, financial ad with account/UPI +1, identifier in an NCRP complaint +2. 5+ is HIGH, 3–4 MEDIUM, otherwise LOW.  
**Show this:** Figure 4e; Alerts card "Why:" line.  
**Follow-up trap:** Why these numbers? → They reflect investigative value: cross-channel reuse and complaints are stronger leads than wording alone. They are transparent and can be tuned with the police.


**Q53. Walk me through one real alert.**  
*Technical judge · Medium*  
**Answer:** post_39c575: "Indian virtual numbers for OTP… Pay simstore.rj@okhdfcbank". Confidence 93% (+2), identifier present (+1), the UPI appears in 2+ channels (+2), financial ad with UPI (+1): total 6 → HIGH. The card shows "HIGH · 6" and exactly those reasons.  
**Show this:** Alerts page top card.  
**Follow-up trap:** Would it still be HIGH without the reuse? → No: 4 points, MEDIUM. Cross-channel reuse is what pushes it to HIGH, which is the point.


**Q54. Why is risk separate from confidence?**  
*Senior officer · Medium*  
**Answer:** Confidence says how clearly the text is an illegal ad; risk says how valuable the lead is. A clear ad with no identifier is less actionable than a slightly weaker ad whose UPI appears in three channels and a complaint.  
**Show this:** Two alerts with similar confidence but different risk levels.  
**Follow-up trap:** Which should an officer act on first? → The Alerts page is sorted by risk level, then score: HIGH first.


**Q55. How does the NCRP complaint match change risk?**  
*Police officer · Medium*  
**Answer:** When complaint files are uploaded, every alert's identifiers are checked against suspect identifiers in the complaints. A match adds +2, adds the reason "identifier found in N cybercrime complaints" and shows the acknowledgement numbers.  
**Show this:** Import Intel → Complaints; alert badge "IN N COMPLAINTS".  
**Follow-up trap:** Do you store the complaint text? → No, only acknowledgement number, district, station, category, date and identifiers.


**Q56. What is "direction" and does it affect risk?**  
*Technical judge · Easy*  
**Answer:** Direction says whether the post sells, buys, offers rent or wants to rent. It is shown as a badge and exported, but it does not change the risk score in the current code.  
**Show this:** Feed badges SELLING / RENT OFFERED.  
**Follow-up trap:** Shouldn't a seller be riskier than a buyer? → Reasonable improvement: it is a one-line change we would discuss with officers before adding.


**Q57. Can the risk score be explained in court?**  
*Legal expert · Medium*  
**Answer:** Yes, because each point has a written reason and a fixed rule in the code. It is a prioritisation aid, not evidence of guilt; the evidence is the post text, its hash and the linked messages.  
**Show this:** Alert "Why:" line + `analytics.risk_for`.  
**Follow-up trap:** Could defence argue the weights are arbitrary? → They are triage rules, openly documented; the officer's investigation, not the score, establishes the case.


**Q58. What does "identifier seen in 2+ channels" really count?**  
*Technical judge · Hard*  
**Answer:** Among flagged posts, how many distinct channels mention the same exact identifier (lower-cased for UPI and handles, last 10 digits for phones). Generic numbers like helplines or 9999999999 and handles like @admin are excluded.  
**Show this:** `build_alerts` in `analytics.py`; `GENERIC_HANDLES` in `extractor.py`.  
**Follow-up trap:** A reseller forwarding someone's ad: is that two channels? → Yes, and that is intended: the PS02 reseller S8 forwards S7's ads, and the link is a real lead.


**Q59. How do you detect ATM kits written as "A.T.M" or "kit 📦"?**  
*Police officer · Medium*  
**Answer:** Normalisation joins spaced or dotted letters before matching, and "kit" plus banking words or the 📦 delivery context lifts the score. "ATM card + passbook + cheque book + SIM" matches several strong financial terms at once.  
**Show this:** Feed card with highlighted "ATM card", "cheque book", "kit".  
**Follow-up trap:** What about "kit" alone, like a gym kit? → Honest answer: "gym kit available" is currently flagged Financial at 80%, a known false positive (we tested it). The real gym channel in the demo has 0 flags, and the fix is to require a banking word next to "kit"; the officer can also mark it FALSE POSITIVE.


**Q60. Does PRAHARI detect credit-card rent?**  
*Police officer · Easy*  
**Answer:** Yes. "Credit card rent pe milega, limit 2L+, 10% commission" is flagged Financial at 93% with direction RENT OFFERED in the demo.  
**Show this:** Feed card from @kit_wholesale_in (RENT OFFERED, 93%).  
**Follow-up trap:** Is a bank's credit-card ad flagged? → Official bank ads lack rent/commission wording; the job and news channels in the demo stay at 0 flags.


**Q61. What about crypto (USDT) payments?**  
*Technical judge · Medium*  
**Answer:** TRON (T…), Bitcoin (bc1…, 1…, 3…) and Ethereum/USDT (0x…) wallet addresses are extracted and shown as purple chips. The PS02 planted link "S5 and S6 share the same USDT wallet" is found through that wallet node.  
**Show this:** Feed card "USDT only TTCnoz5Hix3A6dj2wS…" with the purple chip.  
**Follow-up trap:** Do you validate the checksum? → No, only the format. Checksum validation is a small addition we list as future work.


**Q62. How are bank account numbers recognised without false positives?**  
*Technical judge · Hard*  
**Answer:** Any 9–18 digit number is a candidate, but numbers already read as phone numbers are removed, and IFSC codes are read separately. Generic placeholder numbers are excluded from linking. It can still catch an order ID or a long reference number.  
**Show this:** `REGEX_PATTERNS["bank_account"]` in `extractor.py`.  
**Follow-up trap:** So a 12-digit Aadhaar number becomes a "bank account"? → It can; that is a known limitation we would fix with context words ("A/C", "account") and Aadhaar's checksum.


**Q63. How does the financial detector handle "fresh account" or "vintage account"?**  
*Police officer · Medium*  
**Answer:** These PS02 slang phrases are in the financial lexicon with sale context; "fresh/vintage account for rent, DM" is flagged. Alone, "fresh account" is not enough.  
**Show this:** Playground test.  
**Follow-up trap:** What if they say "khata" in Hindi? → "खाता rent" is in the lexicon; other variants can be added as officer keywords.


**Q64. Can risk go down?**  
*Technical judge · Medium*  
**Answer:** Risk is recalculated whenever alerts are requested, from the current data. It goes up when an identifier appears in a new channel or a complaint. It can go down only if the officer marks a post as a false positive, which removes it from the active workflow.  
**Show this:** Alerts status: FALSE POSITIVE.  
**Follow-up trap:** Does marking false positive delete evidence? → No. Status is stored separately and audit-logged; the evidence record never changes.


**Q65. How does the map colour relate to risk?**  
*Police officer · Medium*  
**Answer:** It does not use the risk score. District colour comes from the number of flagged posts that name the district: 30+ CRITICAL, 20+ HIGH, 10+ ELEVATED, otherwise MODERATE. It is a volume heat map, not a risk map.  
**Show this:** Map legend Critical / High / Elevated.  
**Follow-up trap:** So a district with one very dangerous seller looks calm? → Yes; that is why the Alerts page, ranked by risk, is the work queue and the map is the overview.



## E. Identifier extraction and link analysis

**Q66. Which identifiers does PRAHARI extract?**  
*Police officer · Easy*  
**Answer:** Indian mobile numbers, UPI IDs, Telegram/social handles, crypto wallets (Bitcoin, Ethereum/USDT, TRON), bank account numbers, IFSC codes and the district named in the text. Each kind gets its own colour chip.  
**Show this:** Feed card chips; section 3.6 colour table.  
**Follow-up trap:** Email addresses? → They are deliberately not treated as UPI IDs ("raj@gmail.com" is ignored), because the UPI rule requires a known UPI bank suffix.


**Q67. How do you catch a phone number written as words or with spaces?**  
*Police officer · Medium*  
**Answer:** Before extraction a normalised copy converts spelled-out digits in English and Hindi ("nau aath saat…", "nine eight…"), Devanagari and full-width digits, and joins digit runs split by spaces, dots or dashes. "nau aath saat chhe paanch chaar teen do ek shunya" becomes 9876543210.  
**Show this:** `normalize_for_extraction` and `_DIGIT_RUN` in `extractor.py` (tested live for this guide).  
**Follow-up trap:** Could it join two unrelated numbers? → It only keeps a run if it forms a valid Indian mobile pattern (10 digits starting 6–9, optional +91/0).


**Q68. How are disguised UPI IDs handled?**  
*Technical judge · Medium*  
**Answer:** Patterns like "raj.pay (at) oksbi", "name [at] ybl" or "name dot user at upi" are rejoined into name@bank when the bank part is a known UPI suffix (oksbi, ybl, okhdfcbank, paytm, about 60 in total).  
**Show this:** `_UPI_OBFUSCATED` and `UPI_HOSTS` in `extractor.py`.  
**Follow-up trap:** What about a new bank suffix? → The suffix list is in one place; a plain user@suffix written normally is still caught by the general UPI pattern if the suffix looks like a bank (ok…, …bank, …pay).


**Q69. What makes two entities "linked"?**  
*Technical judge · Easy*  
**Answer:** They appear in the same post. Each post is a node; each identifier is a node; an edge joins the post to every identifier it contains. Two posts are linked when they share an identifier node, for example the same UPI ID.  
**Show this:** Topology graph: post nodes on outer rings joined to identifier seeds.  
**Follow-up trap:** So two channels are never linked directly? → Channels are linked through shared identifiers, through FORWARDED FROM edges, and through near-identical images (SIMILAR IMAGE edges).


**Q70. What are the edge labels?**  
*Technical judge · Medium*  
**Answer:** UPI ESCROW (post→UPI), CALL / ORDER (post→phone), CONTACT HANDLE (post→@handle), CRYPTO ESCROW (post→wallet), BANK ACCOUNT MENTION, IFSC CODE MENTION, FORWARDED FROM (post→original channel) and SIMILAR IMAGE (d=distance).  
**Show this:** `graph_engine.ingest_intercept`; hover an edge in Case topology.  
**Follow-up trap:** Does "ESCROW" mean you proved money moved? → No, it is just the label for "payment identifier mentioned in this post".


**Q71. Do you use NetworkX for the graph?**  
*Technical judge · Medium*  
**Answer:** No. The graph is a small custom in-memory structure in `graph_engine.py` (Python dictionaries of nodes and edges), rebuilt from stored posts at start-up. It is enough for thousands of nodes and avoids a heavy dependency.  
**Show this:** `backend/graph_engine.py` (129 lines).  
**Follow-up trap:** How would you do centrality or community detection then? → We would add NetworkX or move to a graph database (for example Neo4j) for those algorithms; the current layout uses degree (link count) only.


**Q72. How does the global graph decide what to show?**  
*Technical judge · Hard*  
**Answer:** The most-connected entity is the centre; ring 1 holds the 10 most-connected identifiers ("seeds"); ring 2 holds what links to ring 1, ring 3 what links to ring 2, and so on, up to 5 rings (30/44/56/64 nodes). Slots are shared round-robin so every seed gets a branch.  
**Show this:** Global graph: "109 of 1817 entities · 5 rings".  
**Follow-up trap:** So most entities are hidden? → They are not drawn at once (that froze the page), but search and the type filters choose different seeds, so any entity can be brought into view.


**Q73. What happens when I hover a seed?**  
*Police officer · Easy*  
**Answer:** Only its branch lights up: the seed, its path to the centre and everything it links to outward ring by ring. Other seeds dim. Clicking pins the branch; clicking the centre resets.  
**Show this:** Screenshot 09: hovering 9783104472 lights its posts and partyking.jpr@ybl.  
**Follow-up trap:** Is the glow based on risk? → No, purely on links. Colours of dots show type or category, not risk.


**Q74. How does text similarity work?**  
*Technical judge · Hard*  
**Answer:** Flagged posts are turned into TF-IDF vectors of character 3–5-grams (robust to Hinglish spelling changes) and compared with cosine similarity. Pairs at 0.65 or more are grouped with union-find; groups spanning more than one channel are listed first as coordinated campaigns.  
**Show this:** Alerts page → "Coordinated ads"; `analytics.find_coordinated`.  
**Follow-up trap:** Why 0.65? → It groups copy-paste ads with small edits while keeping different ads apart in our tests; it is a constant (`SIMILARITY_THRESHOLD`) that can be tuned.


**Q75. How does image similarity work?**  
*Technical judge · Hard*  
**Answer:** Each uploaded image gets a 64-bit difference hash (dHash). Two images whose hashes differ in 10 bits or fewer are treated as the same picture re-encoded, resized or lightly edited; that adds a SIMILAR IMAGE edge and +2 risk if seen in 2+ channels.  
**Show this:** `images.dhash`, `SIMILAR_MAX_DISTANCE = 10`.  
**Follow-up trap:** Would a cropped poster match? → Light crops often do; heavy crops or a different photo of the same product will not. The PS02 pairs P02/P03 and P10/P11 are the test case.


**Q76. What is the fingerprint radar?**  
*Any judge · Medium*  
**Answer:** A six-axis picture of one identifier: mentions, crime categories, districts, time span, financial links and average confidence, computed over every stored post and scaled to fixed caps (50 mentions, 4 categories, 10 districts, 168 hours, 20 links, 100%). Shapes are compared side by side.  
**Show this:** Dossier → click two identifier chips.  
**Follow-up trap:** Can a big shape mean guilt? → No; it shows activity patterns. All values at the cap draw at the edge, and the raw numbers are printed underneath.


**Q77. How are locations extracted?**  
*Police officer · Medium*  
**Answer:** From district names and local area names in the text (for example Jaipur, Mansarovar, Pink City, Mewat → Alwar, Bhiwadi → Khairthal-Tijara) in English and Hindi, across all 41 districts, or from a file's location column. The first match in a fixed order wins.  
**Show this:** `RAJASTHAN_DISTRICT_SYNONYMS` in `extractor.py`.  
**Follow-up trap:** A post mentioning "Alwar & Ajmer"? → Only the first district in the list order is assigned; the post still appears for both in text search. Multi-district assignment is future work.


**Q78. How do you avoid linking everyone through a helpline number?**  
*Technical judge · Medium*  
**Answer:** Shared or generic identifiers (toll-free 1800/1860/1900 numbers, placeholder numbers like 9999999999, handles such as @admin or @support) are reported separately and never create links or raise risk. Extra ones can be configured.  
**Show this:** `generic_reason` and `GENERIC_HANDLES` in `extractor.py`.  
**Follow-up trap:** What if a seller uses a common number on purpose? → Then it looks generic and is not linked; the officer still sees it in the post text.


**Q79. How are identifiers normalised before linking?**  
*Technical judge · Medium*  
**Answer:** UPI IDs, handles and 0x wallets are lower-cased (UPI and handles are case-insensitive); phone numbers keep their last 10 digits. So "Raj.Pay@OKSBI" and "raj.pay@oksbi" are one node, and "+91 98765-43210" equals "9876543210".  
**Show this:** `extract_entities` comments; fingerprint `entity_key`.  
**Follow-up trap:** Do you merge similar handles like @seller_raj and @seller_raj1? → No, only exact matches; fuzzy merging risks joining different people.


**Q80. Did PRAHARI find the links the organisers planted?**  
*Technical judge · Hard*  
**Answer:** The ones we checked, yes: the S7/S8 shared UPI (simstore.rj@okhdfcbank across three channels), the S5/S6 shared USDT wallet, forwards from the reseller channel (FORWARDED FROM edges) and the PS01 cross-link bank account 50200087431926 as a node. We have not scored against the official entity-graph answer key, which we do not have.  
**Show this:** Global graph nodes; dossier summary for post_39c575.  
**Follow-up trap:** How would you score it? → Compare our identifier→posts map with `entity_graph_identifiers.csv` from the answer key: precision and recall of identifier–post pairs (Appendix C).


**Q81. What does the Watchlist "channel constellation" show?**  
*Police officer · Medium*  
**Answer:** Channel-to-channel discovery: seed channels in the middle and channels found 1 and 2 hops away through t.me links, @mentions, forwards or links in bio. Colour shows clean→flagged, and size shows the number of posts.  
**Show this:** Watchlist page (screenshot 06).  
**Follow-up trap:** Does a mention mean they are connected criminally? → It means one channel pointed to another; it is a reason to look, which is why new ones wait in the review queue.


**Q82. Can the graph mislead an officer?**  
*Academic · Hard*  
**Answer:** Yes, if read as proof. A shared number can be a reseller forwarding someone else's ad, and an @mention can be a complaint about a scammer. That is why the UI says "a lead for review and does not establish identity, coordination, or criminal activity".  
**Show this:** Command Center "Seen in 2+ channels" note.  
**Follow-up trap:** Then what is it good for? → Prioritising which leads to check first, with the exact messages one click away.


## F. Evidence integrity

**Q83. What is SHA-256 and why do you use it?**  
*Legal expert · Easy*  
**Answer:** SHA-256 is a standard fingerprint function: the same text always gives the same 64-character value, and changing even one character gives a completely different value. We compute it over the post's exact text (UTF-8 bytes) at capture, so anyone can later prove the text is unchanged.  
**Show this:** Dossier tag #04 (SHA-256 integrity hash).  
**Follow-up trap:** Can two different texts have the same hash? → In practice no; finding such a collision for SHA-256 is computationally infeasible.


**Q84. How does "Re-verify hash" work?**  
*Legal expert · Medium*  
**Answer:** The server re-hashes the text stored in the database now, compares it with the hash recorded at capture, and checks the record's chain link and Ed25519 signature. For post_39c575 all four checks passed: text match, record hash, chain link and signature.  
**Show this:** Dossier → Re-verify hash; `POST /api/dossier/{id}/verify`.  
**Follow-up trap:** What if someone edits the database directly? → The record hash and chain no longer match, and SQL triggers already block UPDATE and DELETE on evidence tables.


**Q85. What is the hash chain?**  
*Technical judge · Medium*  
**Answer:** Every stored record gets a chain link: its own hash, the previous link's hash, a sequence number and time, all hashed together and signed with the station's Ed25519 key. Removing or changing any old record breaks every later link.  
**Show this:** Figure 4d; `GET /api/chain/verify`.  
**Follow-up trap:** Couldn't an admin rebuild the whole chain? → Someone with full server control could re-sign it, which is why we tell officers to record the chain head and public key off the server daily.


**Q86. Who signs the records?**  
*Legal expert · Medium*  
**Answer:** The PRAHARI server, with an Ed25519 key created on first start (file permissions 0600, never committed). The signature proves the record came from this server unchanged. It does not identify the officer; officer identity is in the audit log and the report declaration.  
**Show this:** Report Part B: key ID and public key; `GET /api/pubkey`.  
**Follow-up trap:** Is that a digital signature under the IT Act? → No; it is a technical integrity signature. The legal signature is the officer's on the Section 63 certificate.


**Q87. How is the timestamp generated, and can it be trusted?**  
*Legal expert · Hard*  
**Answer:** The capture time is the server's UTC clock at storage (shown in IST on screen), and the source time comes from Telegram or the file when available. It is not independently attested: RFC 3161 trusted timestamping is not implemented and every record says so.  
**Show this:** Report section 1: capture time UTC/IST and source timestamp.  
**Follow-up trap:** So the time could be wrong? → The server clock could be wrong or manipulated by someone controlling the server; a trusted timestamp authority is on the roadmap.


**Q88. Is this chain of custody?**  
*Legal expert · Hard*  
**Answer:** Not by itself. It is tamper-evidence: it shows records have not changed since capture. Chain of custody also needs documented handling by people, which the audit log supports (who imported, verified, exported, dispatched) but does not replace.  
**Show this:** Alerts page audit-log check; report Part A declaration.  
**Follow-up trap:** Then why mention custody at all? → We only claim tamper-evidence and an audit trail; the README states clearly this is not chain of custody.


**Q89. What is in the Section 63 report?**  
*Legal expert · Medium*  
**Answer:** Section 0, a cited factual summary; 1, case metadata; 2, Schedule Part A, the officer declaration (pre-filled from the login); 3, the exhibit (verbatim text and identifiers); 4, Schedule Part B, cryptographic verification (hashes, chain, signature, public key); 5, legal note; 6, every referenced message with its SHA-256.  
**Show this:** docs/prep/screenshots/sample_evidence_report.pdf (4 pages).  
**Follow-up trap:** Who fills Part B? → It is printed from the server checks and must be signed by the person in charge of the computer and, where required, the expert.


**Q90. What is the factual summary and can AI hallucinate in it?**  
*Legal expert · Hard*  
**Answer:** It is 4 to 6 sentences built by rules from stored fields, not by AI, and every sentence ends with the message IDs it rests on. Its own SHA-256 is printed. The browser and server versions produce identical text and hash, which we tested.  
**Show this:** Report section 0 and section 6; `factual_summary.py`.  
**Follow-up trap:** Why not use AI for a nicer summary? → An evidence document cannot risk invented facts; deterministic sentences can be checked line by line.


**Q91. Is the report admissible?**  
*Legal expert · Hard*  
**Answer:** PRAHARI produces a draft in the format of the Schedule to Section 63 BSA 2023 (which replaced Section 65B). Admissibility depends on the signed certificate and the court. We never call it certified; the PDF footer says the officer must sign it and the legal cell should review it.  
**Show this:** PDF footer and section 5 "Legal note".  
**Follow-up trap:** Then what value does it add? → It saves hours of preparation and gives the certificate the technical facts it needs (hashes, device, times), consistently for every post.


**Q92. What does the audit log record?**  
*Legal expert · Medium*  
**Answer:** Imports, status changes, hash verifications, exports, keyword changes, channel imports and evidence dispatches, each with the signed-in officer's name and badge. Entries are hash-chained, so editing or deleting one is detected by `GET /api/audit/verify`.  
**Show this:** Alerts page audit check; a post's history (`GET /api/posts/{id}/history`).  
**Follow-up trap:** Can a user type a fake name? → No. The analyst name sent by the browser is ignored; the server uses the authenticated officer.


**Q93. How does Direct Mail Evidence keep the e-mail trustworthy?**  
*Senior officer · Medium*  
**Answer:** The officer types only the recipient address; subject and body are pre-filled and editable. The server attaches the PDF, adds who sent it and the PDF's SHA-256 below the message, and logs DISPATCH_EVIDENCE. Without SMTP settings it records a dry run and says so.  
**Show this:** Dossier → Direct Mail Evidence (screenshot 12).  
**Follow-up trap:** Could someone inject extra e-mail headers through the subject? → No; newlines in the subject are collapsed (tested), and only Inspectors and above can send.


**Q94. What if the post is deleted from Telegram after capture?**  
*Police officer · Medium*  
**Answer:** PRAHARI keeps the captured text, time, channel, source link (for API-read posts) and hash, so the evidence remains. The officer should also keep an official export or screenshot as the primary exhibit.  
**Show this:** Dossier raw text + source reference.  
**Follow-up trap:** How do you prove it existed if Telegram deletes it? → The hash, the signed chain link and the audit entry show what was captured and when (by the server clock); a trusted timestamp would strengthen this further.


**Q95. Why hash only the text and not the whole page?**  
*Technical judge · Medium*  
**Answer:** The text is what is classified and quoted; hashing exactly those bytes makes verification simple and reproducible. The full record JSON (channel, times, identifiers) is hashed separately in the chain link as record_sha256.  
**Show this:** Report Part B: text SHA-256 and record hash.  
**Follow-up trap:** So the metadata could change? → Not without breaking record_sha256 and the chain.


**Q96. Do screenshots in PRAHARI have hashes too?**  
*Police officer · Easy*  
**Answer:** Uploaded images get a file SHA-256 and a perceptual hash; the OCR text is hashed like any post. The image file itself is not stored on the server.  
**Show this:** Import Intel → Screenshot / Image result.  
**Follow-up trap:** Then where is the image? → With the officer; its SHA-256 proves it is the same file.


**Q97. What evidentiary weaknesses would you admit to a court?**  
*Legal expert · Hard*  
**Answer:** Four: no trusted timestamp (server clock), no write-once storage (ordinary SQLite file), the private key is a file on the server (no hardware module), and the signature identifies the server, not the officer. All four are listed in the README and in every report.  
**Show this:** README "Legal & evidentiary framework" table.  
**Follow-up trap:** Which would you fix first? → RFC 3161 timestamps from a trusted authority, then WORM storage.


**Q98. Why Section 63 BSA and not Section 65B?**  
*Legal expert · Easy*  
**Answer:** Since 1 July 2024 electronic records are governed by Section 63 of the Bharatiya Sakshya Adhiniyam, 2023, which replaced Section 65B of the Indian Evidence Act. 65B still applies to older proceedings, so the report mentions both and follows the Schedule format of Section 63.  
**Show this:** PDF title page: "Prepared in the format of the Schedule to Section 63… (erstwhile Section 65B)".  
**Follow-up trap:** What changed in the new law? → The certificate has a Schedule with Part A (the person producing the record) and Part B (the expert / person in charge of the device); our report mirrors both parts.


**Q99. What happens if the same file is imported twice?**  
*Technical judge · Easy*  
**Answer:** Nothing is duplicated. A post with the same channel, exact text and source timestamp is recognised and skipped, and the import reports how many were skipped. The evidence chain therefore has one record per real message.  
**Show this:** Import the same file again: "N already stored and skipped".  
**Follow-up trap:** What if the text changed by one character? → Then it is a different message with a different hash, stored separately; text similarity will group the two as near-duplicates.


**Q100. Can PRAHARI prove which officer exported a report?**  
*Legal expert · Medium*  
**Answer:** Yes, through the audit log: exports and dispatches are written with the authenticated officer's name and badge, hash-chained so entries cannot be quietly removed. The report's Part A is also pre-filled from that officer's login.  
**Show this:** Post history (`GET /api/posts/{id}/history`) after an export or dispatch.  
**Follow-up trap:** Is the PDF itself signed by the officer? → No digital signature on the PDF yet; the officer signs it on paper or with their own digital signature, and the dispatch log records the PDF's SHA-256.



## G. Architecture, deployment, scalability, security and privacy

**Q101. What is the tech stack?**  
*Technical judge · Easy*  
**Answer:** Frontend: React 18 with TypeScript, Vite, Tailwind CSS, Framer Motion, MapLibre for the map, jsPDF for reports and tesseract.js for OCR, hosted on Vercel. Backend: Python FastAPI with SQLite, Telethon for the Telegram API, PyNaCl for Ed25519, scikit-learn for similarity, hosted on Render.  
**Show this:** Figure 4a; README tech stack.  
**Follow-up trap:** Why SQLite and not PostgreSQL? → Zero setup for a 24-hour build and good enough for thousands of posts; SQLite triggers give us append-only evidence. PostgreSQL is the first step for a pilot.


**Q102. How do the frontend and backend talk?**  
*Technical judge · Easy*  
**Answer:** Through a REST API (for example `GET /api/feed`, `POST /api/ingest/file`, `GET /api/alerts`) with a JWT in the Authorization header, and a WebSocket `/ws/stream` that pushes new posts and channel-scan progress. The WebSocket's first message must carry the token.  
**Show this:** Network tab: `/ws/stream` messages NEW_INTERCEPT and CHANNEL_STATUS.  
**Follow-up trap:** Why send the token as the first message? → Browsers cannot set an Authorization header on WebSockets; an unauthenticated socket is closed with code 1008.


**Q103. How is login and access control done?**  
*Technical judge · Medium*  
**Answer:** Officers have accounts in a users table; passwords are hashed with scrypt (PBKDF2-SHA256 fallback) and checked with a constant-time compare. Login returns a 24-hour HS256 JWT. Ranks CONSTABLE < INSPECTOR < DSP < ADMIN are checked on the server for sensitive actions.  
**Show this:** `backend/auth.py`; officer badge in the top bar.  
**Follow-up trap:** Where is the JWT secret? → In `PRAHARI_JWT_SECRET` on Render, never in the code or browser bundle.


**Q104. How did you deploy it?**  
*Technical judge · Easy*  
**Answer:** The frontend builds on Vercel from the main branch; the backend runs on Render's free plan from the same repository (`render.yaml`), and both redeploy automatically on every push. Secrets such as the API token, JWT secret and Telegram credentials are Render environment variables.  
**Show this:** Live site hacka-xi.vercel.app; `GET /api/health` (shows `telegramApi: true`).  
**Follow-up trap:** What happens to data on redeploy? → On the free plan the SQLite file resets, so data must be re-imported; a persistent disk or managed database fixes it.


**Q105. How does it scale to many more channels and posts?**  
*Technical judge · Hard*  
**Answer:** Today: one backend process, the newest 5,000 posts in memory and all in SQLite, imports of about 500 posts in 2 s, and batch scans 4 channels in parallel. To scale: PostgreSQL, a task queue for collection (for example Celery or RQ), several API workers, and a graph database for very large networks.  
**Show this:** Settings `PRAHARI_MAX_POSTS`, `PRAHARI_WATCH_MAX_CHANNELS`.  
**Follow-up trap:** Where is the first bottleneck? → The in-memory graph rebuild and text similarity matrix (O(n²) on flagged posts); both move to the database or a vector index at scale.


**Q106. Why did the global graph lag earlier, and how did you fix it?**  
*Technical judge · Medium*  
**Answer:** It drew all 1,885 entities as detailed SVG figures with filters and animations. We now draw at most about 110 nodes in rings, with only ring 1 as figures and outer rings as light dots, and only lit links animate: roughly 1,400 SVG elements instead of 3,800 for 62 figures before.  
**Show this:** Global graph counter "109 of 1817 entities".  
**Follow-up trap:** Doesn't that hide data? → Search and filters choose the seeds, and the fingerprint counts every stored post on the server.


**Q107. How do you protect against malicious uploads?**  
*Technical judge · Hard*  
**Answer:** Files are size-limited (20 MB, 3,000 rows), must be UTF-8, and are parsed as data only. Channel names are cleaned of control and spreadsheet-formula characters, and CSV exports neutralise formulas so a cell like `=HYPERLINK(...)` cannot run in Excel.  
**Show this:** `_clean_channel` in `main.py`; export endpoint.  
**Follow-up trap:** What about huge JSON nesting or zip bombs? → JSON is read with size limits; there is no archive extraction on the server.


**Q108. Is the API protected from abuse?**  
*Technical judge · Medium*  
**Answer:** Every `/api/*` route except health and login needs a token; CORS allows only the configured frontend origin (wildcard refused); the login has lockout on repeated failures; dispatch can be limited to allowed recipient domains.  
**Show this:** `PRAHARI_CORS_ORIGINS`, `LoginLocked` in `auth.py`.  
**Follow-up trap:** Is there rate limiting? → Login lockout and the AI budget, yes; a general per-IP rate limiter would be added behind a gateway in production.


**Q109. Where are secrets kept?**  
*Technical judge · Easy*  
**Answer:** Only on the server as environment variables: API token, JWT secret, Telegram API ID/hash/session, SMTP password, signing key. The Gemini key is entered by each user in their own browser and sent only with their requests.  
**Show this:** README settings table.  
**Follow-up trap:** Is the Telegram session string dangerous if leaked? → Yes, it is a login; that is why it lives only in Render's secret settings and is never logged.


**Q110. How is personal data minimised?**  
*Legal expert · Medium*  
**Answer:** Public posts only; complaint uploads keep identifiers, not text or names; images are not stored; the dataset is synthetic; nothing is shared with third parties unless the optional Gemini key is used.  
**Show this:** Section 2 "Out of scope" table.  
**Follow-up trap:** Does Vercel see the data? → Vercel only serves the website files; data goes from the browser to the Render API over HTTPS.


**Q111. Can it work offline?**  
*Police officer · Medium*  
**Answer:** The analysis needs the backend, which can run on a laptop with no internet (README "Run it locally"). Dataset import, classification, graph, dossier and PDF all work offline; only live Telegram collection and the optional AI need the internet.  
**Show this:** Local run: `npm run dev` + `uvicorn main:app`.  
**Follow-up trap:** Could a district run it on its own server? → Yes, it is two processes and one SQLite file; Docker packaging is a small next step.


**Q112. How did you test it?**  
*Academic · Medium*  
**Answer:** The backend has 194 automated tests (pytest) covering ingestion, classifier rules, extraction tricks, evidence chain, rank checks, dispatch, batch scanning, summaries and fingerprints, plus the two evaluation scripts. Every UI change was checked in a real browser before pushing.  
**Show this:** `cd backend && python -m pytest -q` → 194 passed.  
**Follow-up trap:** Any frontend tests? → The frontend is type-checked (TypeScript) on every build; UI tests are future work.


**Q113. What happens if two officers edit the same case?**  
*Technical judge · Medium*  
**Answer:** Case status is stored separately from evidence and every change is audit-logged with the officer's name; the latest status wins and the history shows all changes. Evidence records themselves cannot be edited.  
**Show this:** Post history in the dossier / `GET /api/posts/{id}/history`.  
**Follow-up trap:** Could a status change be lost? → It is still in the audit history; locking or comments per case are future work.


**Q114. Why is the frontend so animated? Is it heavy?**  
*Any judge · Easy*  
**Answer:** The look helps a demo, but performance comes first: the dashboard respects the "reduce motion" setting, the graph draws only what matters, and heavy pages were optimised when they lagged. A pilot version would offer a plain "operations" theme.  
**Show this:** Global graph after the fix.  
**Follow-up trap:** Would a police officer want this style? → The layout (feed, map, alerts, dossier) is functional; the theme is cosmetic and can be simplified.


## H. Limitations, false positives, accuracy, future work and team

**Q115. What are the main limitations?**  
*Any judge · Medium*  
**Answer:** No trained ML model yet (rules plus optional AI); location only at district level from text; the score is a rule strength, not a probability; the free host resets the database on deploy; no trusted timestamp; and the district map counts only posts that arrive while the page is open (it does not reload totals).  
**Show this:** Appendix B (known issues).  
**Follow-up trap:** Which one hurts the demo most? → The map counter: we import after opening the dashboard so it fills live.


**Q116. How many false positives do you get?**  
*Technical judge · Medium*  
**Answer:** On the held-out set, 1 false alarm in 25 normal posts ("maal ready rakhna, cold drinks bhi"); on PS02, 0 false flags on 842 normal posts with our labels. We also found "gym kit available" is wrongly flagged Financial at 80%. Officers can mark FALSE POSITIVE, which is logged.  
**Show this:** `eval_classifier.py` output; Alerts status FALSE POSITIVE.  
**Follow-up trap:** Does a false positive harm anyone? → It creates review work, not an arrest: nothing leaves PRAHARI without an officer's decision.


**Q117. How would you measure accuracy on the official answer key?**  
*Academic · Hard*  
**Answer:** Join our results to `posts_labelled.csv` by post ID or text hash; count true positives, false positives and false negatives for "illegal vs normal" and per category; compute precision = TP/(TP+FP), recall = TP/(TP+FN), F1 = 2PR/(P+R). The script `eval/eval_ps02.py` already does this with our labels.  
**Show this:** Appendix C.  
**Follow-up trap:** And for the entity graph? → Compare identifier–post pairs with `entity_graph_identifiers.csv` the same way.


**Q118. Is 95.8% precision good enough for police use?**  
*Senior officer · Medium*  
**Answer:** For triage, yes: it means about 1 in 24 flagged posts is a false alarm, which an officer can dismiss in seconds. It is not good enough to act without review, which is why every alert goes to a human.  
**Show this:** Alerts workflow statuses.  
**Follow-up trap:** And 92% recall means 8% missed? → Yes, mostly new slang; officer keywords and suggested slang reduce that over time.


**Q119. What would you build next with more time?**  
*Any judge · Easy*  
**Answer:** A persistent database; a trained classifier on police-labelled data compared with the rules; trusted timestamps; Hindi interface; a clickable "posts with no district" list with suggested districts from linked posts; and a live NCRP / I4C integration.  
**Show this:** README "Limitations".  
**Follow-up trap:** Which first? → Persistent storage, because everything else depends on keeping data.


**Q120. Why should we believe the numbers on your landing page?**  
*Technical judge · Medium*  
**Answer:** Each one is reproducible: 343 is counted from the lexicon file; 95.8% / 92.0% come from `eval_classifier.py` and a backend test fails if they change; 41 districts is the size of the district table. We re-ran both evaluation scripts for this guide.  
**Show this:** Run `python backend/eval_classifier.py` live if asked.  
**Follow-up trap:** Did you tune on the held-out set? → No. The script keeps a DEV set for tuning and a HOLDOUT set never tuned on, and reports both.


**Q121. What is the hardest part you built?**  
*Academic · Medium*  
**Answer:** Making slang detection robust without drowning in false positives: leetspeak, spaced letters, Hindi digits and disguised UPI IDs on one side, and news, awareness posts and toy guns on the other. The context rules and the normalised copy that never changes the evidence text were the key.  
**Show this:** Playground: "ch1tta available" (flagged) vs "Police seized 5 kg ganja" (not flagged).  
**Follow-up trap:** Why not just use a large AI model? → Cost, speed, privacy and explainability; the AI is an optional second opinion, not the judge.


**Q122. What would make PRAHARI fail in the real world?**  
*Senior officer · Hard*  
**Answer:** New slang that no rule knows, sellers moving everything into images or private groups, and Telegram changing its preview page. Mitigations: officer keywords and suggested slang, OCR for images, the official API instead of scraping, and keeping private groups out of scope legally.  
**Show this:** Watchlist keywords; Screenshot / Image import.  
**Follow-up trap:** Images with no text? → Only perceptual-hash matching of re-posted pictures helps; recognising objects in photos is future work.


**Q123. What did each team member do?**  
*Any judge · Easy*  
**Answer:** Answer from the Team page: Atharv Singh (team leader), Shivansh Singh (lead developer), Sanskaar Tiwari and the other members with the roles you agree as a team. Prepare one sentence per person: what they built and one decision they made.  
**Show this:** Team page (dock → Team).  
**Follow-up trap:** Who wrote the classifier? → Prepare an honest answer as a team before the final; judges often ask a specific member to explain their part.


**Q124. You are first-year students. How did you build this much?**  
*Academic · Medium*  
**Answer:** By keeping the core simple and testable: explainable rules instead of training a model, SQLite instead of a cluster, open standard tools (FastAPI, React, SHA-256, Ed25519), and many automated tests. We used AI coding assistants for speed, and we can explain and change every part.  
**Show this:** The 194 tests and the code structure in the README.  
**Follow-up trap:** Did AI write it? → We used AI assistance like a pair programmer; we reviewed, tested and can walk through any file the judges pick.


**Q125. What is the cost to run this?**  
*Senior officer · Easy*  
**Answer:** The demo runs on free plans (Vercel and Render); the Telegram API is free; Gemini is optional and pay-per-use. A district pilot would need a small server and a managed database, roughly the cost of a basic cloud VM.  
**Show this:** README hosting note.  
**Follow-up trap:** Any licence costs? → All libraries are open source; the project is MIT-licensed.


**Q126. What did the judges' dataset teach you that the brief did not?**  
*Academic · Medium*  
**Answer:** That most difficulty is in hard negatives and disguised identifiers: awareness campaigns, gym and toy-gun posts, numbers written in words or Devanagari, and image-only posts. We added rules for each and the evaluation now reports them separately.  
**Show this:** Watchlist hard-negative channels at 0 flags.  
**Follow-up trap:** Which case is still unsolved? → Emoji-only posters (OCR cannot read emoji) and brand-new slang.


**Q127. How is PRAHARI different from commercial OSINT tools?**  
*Technical judge · Hard*  
**Answer:** It is narrow and local: built for Rajasthan's districts, Hinglish slang and the four PS02 crime types, with evidence sealing and a draft Section 63 report built in, open source and cheap to run. Commercial tools are broader but generic, costly and often closed.  
**Show this:** Dossier report + district map.  
**Follow-up trap:** Could it plug into such tools? → Yes, through CSV/JSON export and the REST API.


**Q128. If we give you one month, what will you show us?**  
*Senior officer · Medium*  
**Answer:** A pilot in one district cyber cell: 20–30 public channels read live, persistent storage, a weekly precision and recall report on officer-reviewed alerts, Hindi interface text, and the clickable unlocated-posts list with suggested districts.  
**Show this:** Section 5.1 slide 8 "Ask".  
**Follow-up trap:** How will you know it worked? → Measurable outcomes: hours saved per week, number of cross-channel links confirmed by officers, and precision and recall on reviewed alerts.


**Q129. What if a seller renames the channel?**  
*Police officer · Medium*  
**Answer:** Identifiers do not change with the name, so the renamed channel's posts still link to the same phone, UPI or wallet nodes. A renamed or deleted username stops returning posts and is marked unreachable after two empty reads, which is itself a signal to check.  
**Show this:** Watchlist status column (unreachable).  
**Follow-up trap:** Can you follow the new name automatically? → With the Telegram API the numeric channel ID is stored with each post, so a match can be made; automatic re-linking by ID is future work.


**Q130. How would you demo if the judges give you new data on the spot?**  
*Technical judge · Medium*  
**Answer:** Import it through CSV/JSON or the dataset folder; if its columns are unusual, PRAHARI recognises common text column names, and for other tables it asks which column holds the text. Files that are lists of channels or reports are recognised, and their public channels are offered for tracking instead of being turned into fake posts.  
**Show this:** Import Intel → CSV/JSON: drop the reference CSV and see "List of reports".  
**Follow-up trap:** And a plain .txt of links? → It is read as a channel list: public links are offered for tracking and private links are counted and skipped.



# 7. Page-by-page deep explanation

How to read this section: each page starts with a **real screenshot** with numbered orange markers. Below it, one entry per marker. "How it works" traces the data from the screen component to the API, the backend function and the database. "Parameters" gives the actual values in the code. Items marked <span class="b demo">DEMO/PLACEHOLDER</span> are shown on screen but not backed by working logic; each says what to tell a judge.

Routes that exist in the code: the landing page (`EditorialShowcase.tsx`) and the dashboard shell (`WarMonitorLiveApp.tsx`) with five tabs (Command Center, Entity Topology, Forensic Dossier, Alerts, Watchlist), plus the Team page, Import Intel dialog, Global search and AI settings dialog opened from the dock or top bar.

## 7.1 Landing page

![01_landing_top](screenshots/01_landing_top.png)

*(Numbered markers are drawn on this screenshot in the PDF/HTML version.)*

**(1) Brand header (PRAHARI // OSINT)**  
*What it is:* Logo, name and the subtitle "Rajasthan Police R4C Hackathon · PS02".  
*Why it is there:* Tells the judge what this is and which problem statement it answers.  
*How it works:* Static text in `EditorialShowcase.tsx`.  
*Parameters:* Hard-coded text.  
*Say to judges:* "PRAHARI means sentinel. This is our answer to PS02."  
*Judge asks:* Is this an official police system? → No. The page says "Hackathon prototype // not an official police system".


**(2) Test classifier link**  
*What it is:* Scrolls to the classifier playground lower on the page.  
*Why it is there:* Lets a judge type any Hinglish ad and see the score and identifiers live.  
*How it works:* Playground (`ClassifierPlayground.tsx`) runs the browser copy of the rules (`utils/detectionEngine.ts`); nothing is sent to the server.  
*Parameters:* Same idea as the backend rules; the backend (`classifier.py`) is the authority for stored posts.  
*Why this result:* Typing "ganja available DM" shows DRUGS ~93%; "Police seized 5 kg ganja" shows nothing (verified on the backend rules).  
*Say to judges:* "Try it yourself: type an ad in Hinglish."  
*Judge asks:* Is the browser classifier identical to the server one? → It mirrors it for the demo; all stored posts are classified on the server, so results there are authoritative.


**(3) Launch Command Center**  
*What it is:* Button that opens the dashboard (a login appears if not signed in).  
*Why it is there:* The way in for the demo.  
*How it works:* Switches the app view; login calls `POST /api/auth/login` and stores the 24-hour token in the browser.  
*Parameters:* Demo accounts are seeded on an empty database (password `Prahari@2026`).  
*Say to judges:* "Let me open the command center as an Inspector."  
*Judge asks:* Can anyone log in? → Only with an officer account; ranks limit what each user can do.


**(4) Prototype disclaimer**  
*What it is:* "Hackathon prototype // not an official police system".  
*Why it is there:* Honesty: avoids implying government endorsement.  
*How it works:* Static text.  
*Parameters:* Hard-coded.  
*Say to judges:* "We are clear this is a prototype for evaluation."  
*Judge asks:* Why say that? → Judges and the public must not mistake it for an operational police tool.


**(5) Headline**  
*What it is:* "The advertisements are public. The networks are not."  
*Why it is there:* The one-line idea of the product.  
*How it works:* Static text.  
*Parameters:* Hard-coded.  
*Say to judges:* "Each ad is public; the network behind them is what we reveal."  
*Judge asks:* What network? → Sellers sharing phones, UPI IDs and wallets across channels, visible in the entity graph.


**(6) Console: "What PRAHARI flags"**  
*What it is:* An animated console that cycles through the four categories with a description of what is detected in each.  
*Why it is there:* Quick visual explanation of the four crime verticals.  
*How it works:* `TacticalConsole3D.tsx`; cycles every 4.2 seconds.  
*Parameters:* Text is a description of capabilities, not captured posts (we removed the earlier sample ads).  
*Say to judges:* "Four verticals: drugs, arms, fake documents and mule accounts."  
*Judge asks:* Are these real intercepts? → No, they describe what the rules look for; real posts appear only in the dashboard.


**(7) Category signal tags**  
*What it is:* Short tags such as "SLANG · PRICE · DELIVERY" for the current category.  
*Why it is there:* Shows which signals the classifier combines for that category.  
*How it works:* Same component; tags per category.  
*Parameters:* Hard-coded descriptions matching the lexicon groups.  
*Say to judges:* "For drugs we combine slang, price and delivery language."  
*Judge asks:* Do you use price? → Weights include quantity words like "5g" (0.60) and sale words; price alone does not flag.


Further down the landing page (full-page capture `01_landing_full.png`): measured numbers (343 terms, 95.8% precision, 92.0% recall, 4 categories), the 5-stage pipeline, the playground, the "same identifier, two posts, one link" schematic, the report fields, the slang examples per category and a manual-vs-PRAHARI comparison table. All numbers are from the repository (see Appendix A).

## 7.2 High-confidence side alert

![02_alert_popup](screenshots/02_alert_popup.png)

*(Numbered markers are drawn on this screenshot in the PDF/HTML version.)*

**(1) High-confidence alert header**  
*What it is:* A card that slides in on the right of every dashboard tab.  
*Why it is there:* Officers should not miss the strongest new posts even when they are on another tab.  
*How it works:* Every new post passes through `registerPost` → `reportNewIntercept` (`HighConfidenceAlertPopup.tsx`).  
*Parameters:* Shown only when confidence > 0.85 (strictly above); at most 3 cards; auto-dismiss after 8 s, paused while hovered; one radar sound per batch.  
*Why this result:* During the import, "Pre-activated SIM available ✅ Jio / Airtel / Vi, bina KYC ke…" scored 96% Financial, so it popped up.  
*Say to judges:* "Anything above 85% pops up wherever I am."  
*Judge asks:* Won't 1,700 posts create 1,700 pop-ups? → Posts arriving together are batched and only the 3 most confident are shown.


**(2) Confidence %**  
*What it is:* The rule-match score of the post.  
*Why it is there:* Tells the officer how clear the ad is.  
*How it works:* `classification.confidence` from `classify_text`, ×100.  
*Parameters:* Pop-up threshold 85%; flag threshold 70%.  
*Why this result:* 96% = strong financial terms ("pre-activated SIM", "bina KYC") plus sale context.  
*Say to judges:* "96% means a very clear rule match, not 96% probability."  
*Judge asks:* Why 85% for pop-ups? → High enough that only very clear ads interrupt the officer.


**(3) Category chip**  
*What it is:* The primary category (DRUGS / ARMS / DOCUMENTS / FINANCIAL).  
*Why it is there:* Routes the alert to the right desk.  
*How it works:* `primary_category` of the classifier.  
*Parameters:* Category colours: drugs cyan, arms rose, documents violet, financial amber (pop-up styles in `HighConfidenceAlertPopup.tsx`).  
*Say to judges:* "Financial: this is a SIM-card mule ad."  
*Judge asks:* Why is a SIM ad "financial"? → Pre-activated SIMs are part of mule-account kits; PS02 groups them with bank accounts and ATM cards.


**(4) Top identifier**  
*What it is:* The most useful identifier in the post.  
*Why it is there:* The officer immediately sees the lead.  
*How it works:* First available in this order: UPI, phone, wallet, bank account, handle.  
*Parameters:* Order hard-coded in `topIdentifier`.  
*Why this result:* This post had only a handle: @preactive_sims_rj.  
*Say to judges:* "The seller's handle is right here."  
*Judge asks:* Why UPI first? → A UPI ID is tied to a bank account, the strongest financial lead.


**(5) Open dossier**  
*What it is:* Opens the forensic dossier for this post.  
*Why it is there:* One click from alert to evidence.  
*How it works:* Switches to the Dossier tab with this post selected.  
*Say to judges:* "One click to the evidence file."  
*Judge asks:* Does it change the post? → No, it only navigates.


**(6) View on map**  
*What it is:* Jumps to the Command Center and focuses the post's district.  
*Why it is there:* Shows where the activity is.  
*How it works:* Sets the selected post and district.  
*Parameters:* Posts with no district cannot be located (they show "Unknown").  
*Say to judges:* "And here is where it is happening."  
*Judge asks:* This one says Unknown. → The text named no district, so we do not guess.


## 7.3 Command Center (exhaustive)

![04_command_selected](screenshots/04_command_selected.png)

*(Numbered markers are drawn on this screenshot in the PDF/HTML version.)*

**(1) Main navigation tabs**  
*What it is:* Command Center, 3D Entity Topology, Forensic Dossier, Alerts, Watchlist.  
*Why it is there:* The five working areas of the investigation.  
*How it works:* Tab state `activeNavTab` in `WarMonitorLiveApp.tsx`; the bottom dock mirrors it.  
*Parameters:* Default tab: Command Center.  
*Say to judges:* "Five areas: overview, network, evidence, alerts and channels."  
*Judge asks:* Is there a separate URL for each? → They are tabs in one page; the Team page has its own route.


**(2) Backend status (PYTHON OSINT: ONLINE)**  
*What it is:* Green pill showing the backend is reachable.  
*Why it is there:* The officer knows live data is flowing.  
*How it works:* The app checks the backend health endpoint (`GET /api/health`), which also reports whether the Telegram API collector is configured.  
*Parameters:* Green = reachable.  
*Say to judges:* "The analysis server is online."  
*Judge asks:* What if it goes offline? → The pill changes, imports and scans fail with a clear message, and no fake data is shown.


**(3) Signed-in officer badge**  
*What it is:* Rank, name, badge number and district, e.g. "INSPECTOR Vikram Singh Rathore [RJ-CY-4412] • Alwar", plus Logout.  
*Why it is there:* Accountability: every action is logged under this officer.  
*How it works:* From the login response (`auth.py`), stored with the token in the browser.  
*Parameters:* Demo officer (seeded); rank controls permissions.  
*Say to judges:* "I am signed in as an Inspector; everything I do is audit-logged."  
*Judge asks:* Can I change the name in the browser? → The server ignores client names and uses the authenticated officer.


**(4) Signals feed header**  
*What it is:* Title of the left column listing flagged posts.  
*Why it is there:* The officer's live queue.  
*How it works:* `LiveInterceptFeed.tsx`; posts come from `GET /api/feed?limit=300` on load and from the WebSocket afterwards.  
*Parameters:* Up to 300 posts kept in the browser, newest first.  
*Say to judges:* "This is the live feed of flagged posts."  
*Judge asks:* Older posts? → They are stored on the server; the Alerts page, graph and fingerprint use all stored posts.


**(5) Active count**  
*What it is:* Number of posts currently shown, e.g. "4 active".  
*Why it is there:* Shows how many posts match the current filters.  
*How it works:* Count of posts after the category, search and confidence filters.  
*Parameters:* Depends on filters; with "ATM" typed it was 4.  
*Why this result:* Without a search the feed showed "70 active": 70 of the newest 300 posts are flagged at 70% or more.  
*Say to judges:* "Four posts match 'ATM' right now."  
*Judge asks:* Why not 1,787? → The feed holds the newest 300 posts and counts only those passing the filters.


**(6) Import button**  
*What it is:* Opens Import Intel (channels, text, files, screenshots, complaints).  
*Why it is there:* How data enters the system.  
*How it works:* Opens `UploadModal.tsx`.  
*Say to judges:* "Data comes in through here."  
*Judge asks:* Who can import? → Any signed-in officer; channel lists need Inspector rank.


**(7) Feed search**  
*What it is:* Text box: "Search channels, identifiers, keywords…".  
*Why it is there:* Find a seller, number or word in the feed instantly.  
*How it works:* Filters the loaded posts by channel, text and identifiers in the browser.  
*Parameters:* Case-insensitive substring match on loaded posts only.  
*Why this result:* "ATM" kept the four ATM-kit posts.  
*Say to judges:* "Let me filter to ATM kits."  
*Judge asks:* Does it search the server? → No, the loaded feed. The global search and graph search cover more.


**(8) Category filter chips**  
*What it is:* All / Drugs / Arms / Docs / Financial.  
*Why it is there:* Each desk sees its own crime type.  
*How it works:* Keeps posts whose `categories` include the chosen one.  
*Parameters:* Default: All.  
*Say to judges:* "Financial desk view is one click."  
*Judge asks:* Can a post be in two? → Yes, it shows under both.


**(9) Confidence floor slider**  
*What it is:* Minimum confidence for posts to show, shown as 70%.  
*Why it is there:* Lets an officer see only the strongest cases.  
*How it works:* Filters `post.confidence >= minConfidence` in `LiveInterceptFeed.tsx`.  
*Parameters:* Default 0.70 (the backend flag threshold); view filter only.  
*Say to judges:* "At 70% I see every flagged post; at 90% only the clearest."  
*Judge asks:* Does moving it delete anything? → No, it only filters this screen.


**(10) Card: channel and district**  
*What it is:* "@kit_wholesale_in · Jodhpur".  
*Why it is there:* Who posted and where.  
*How it works:* `post.channel` (from the file's account column) and `post.districtName`.  
*Parameters:* District from the text or the file's location column; "Unknown" if none.  
*Why this result:* The text says "All India courier" (no district); Jodhpur came from the posts.csv location column.  
*Say to judges:* "Posted by @kit_wholesale_in, tagged Jodhpur."  
*Judge asks:* Is the district verified? → It is what the post or file says; it is a lead, not a geolocation.


**(11) Card: platform badge**  
*What it is:* "X" (also TELEGRAM, INSTAGRAM, FACEBOOK…).  
*Why it is there:* Where the post was published.  
*How it works:* `post.platform` from the import file or TELEGRAM for collected channels.  
*Parameters:* From data.  
*Say to judges:* "This one came from X."  
*Judge asks:* Can you collect from X live? → Not live; social platforms come in through CSV/JSON import.


**(12) Card: direction badge**  
*What it is:* SELLING (also BUYING, RENT OFFERED, RENT WANTED).  
*Why it is there:* Seller ads matter more than questions from buyers.  
*How it works:* `detect_direction` in `classifier.py` on flagged posts.  
*Parameters:* Shown only when known.  
*Say to judges:* "It is a seller."  
*Judge asks:* Does direction change the risk? → Not in the current scoring; it is shown and exported.


**(13) Card: category and confidence**  
*What it is:* "Financial 87%".  
*Why it is there:* The classifier's verdict at a glance.  
*How it works:* `categories` and `confidence` from `classify_text`.  
*Parameters:* Flag at ≥ 70%. Ambiguous term + sale words + second term → up to 86%, +1% per extra concept.  
*Why this result:* "ATM card" and "cheque book" are ambiguous financial terms (weight 0.95); with sale context and a second term the score is capped at 0.86, plus 0.01 for two concepts = 0.87.  
*Say to judges:* "87% financial: ATM card and cheque book with sale context."  
*Judge asks:* Why not 95%? → Ambiguous words never reach "confident" alone; corroboration caps them at 86%.


**(14) Card: highlighted slang (rose text)**  
*What it is:* Words that triggered the flag, in rose: "ATM card", "cheque book", "kit".  
*Why it is there:* The officer sees why the post was flagged.  
*How it works:* `matchedSlang` from the classifier, highlighted by `highlightIdentifiers.tsx`.  
*Parameters:* Terms from the lexicon and officer keywords.  
*Say to judges:* "These red words are why it was flagged."  
*Judge asks:* Can a word be highlighted but not count? → Highlights are the matched terms of the flagged categories only.


**(15) Card: identifier chip (handle, sky)**  
*What it is:* "@atmkit_wholesale" in a sky-blue box inside the text.  
*Why it is there:* Identifiers stand out for copying and linking.  
*How it works:* From `entities` (extractor); colour by kind (`KIND_CLASS`).  
*Parameters:* UPI cyan, phone amber, wallet purple, bank emerald, handle sky.  
*Say to judges:* "Sky blue is a Telegram handle."  
*Judge asks:* Why is the poster's own account not a chip? → The poster is the channel field; chips are identifiers mentioned in the text.


**(16) Card: identifier row**  
*What it is:* "TG: @atmkit_wholesale" under the text.  
*Why it is there:* A compact list of all identifiers in the post.  
*How it works:* Same `entities` list grouped by kind.  
*Parameters:* TG = handle; also UPI, phone, wallet and bank rows when present.  
*Say to judges:* "All identifiers in one row."  
*Judge asks:* Are duplicates removed? → Yes, each identifier appears once per post.


**(17) Card: capture time**  
*What it is:* "29 NOV · 08:46 IST".  
*Why it is there:* When PRAHARI stored the post.  
*How it works:* `capturedAt` set by the server at storage, shown in IST.  
*Parameters:* Capture time, not the original posting time. The source time is in the dossier and report.  
*Why this result:* 08:46 IST is when we imported the dataset for these screenshots.  
*Say to judges:* "Captured at 08:46 IST; the original post time is in the dossier."  
*Judge asks:* Why show capture time? → It is the time PRAHARI can vouch for; the source time comes from the platform or file.


**(18) Card: 3D TOPOLOGY button**  
*What it is:* Opens the Case topology for this post.  
*Why it is there:* From one post to its network in one click.  
*How it works:* Selects the post and switches to the Topology tab.  
*Say to judges:* "Let's see who else uses this handle."  
*Judge asks:* What does it show? → This post's identifiers and every post that shares them.


**(19) Card: source label and digest**  
*What it is:* "Uploaded dataset · posts.csv · SHA-256 text digest".  
*Why it is there:* Provenance: where the record came from.  
*How it works:* `sourceType` and `sourceReference` (file name) on the record.  
*Parameters:* Source types: TELEGRAM_API, LIVE_TELEGRAM_PREVIEW, UPLOADED_DATASET, UPLOADED_IMAGE, ANALYST_SUBMISSION.  
*Say to judges:* "It came from the uploaded posts.csv and has a SHA-256 digest."  
*Judge asks:* Where is the hash? → In the dossier and the alert card.


**(20) Map header**  
*What it is:* "RAJASTHAN | 41 DISTRICTS · 7 DIVISIONS".  
*Why it is there:* Scope of the map.  
*How it works:* District list in `data/mockData.ts` (geography only, no fake counts).  
*Parameters:* Hard-coded geography.  
*Say to judges:* "All 41 districts including the new ones."  
*Judge asks:* Are new districts like Kotputli-Behror included? → Yes, with local synonyms (Behror, Neemrana).


**(21) Posts with no district**  
*What it is:* Amber badge "1261 NEW POSTS WITH NO DISTRICT".  
*Why it is there:* Honesty: posts that name no district are counted, not guessed onto the map.  
*How it works:* `registerPost` increments `unlocatedCount` when `districtId` is not a known district.  
*Parameters:* Counts every new post without a district (flagged or not) since the page opened; not clickable.  
*Why this result:* 1,261 of 1,787 demo posts named no district.  
*Say to judges:* "These posts don't name a place, so we don't pin them anywhere."  
*Judge asks:* Can I see them? → Not from the badge today; they are in the feed and alerts. A clickable list is planned.


**(22) Syndicate Arcs toggle**  
*What it is:* Button to show arcs between districts.  
*Why it is there:* Intended to draw lines between districts that share an identifier.  
*How it works:* `RajasthanMap.tsx` draws `connections`, but the dashboard never fills that list (`setConnections` is never called).  
*Parameters:* DEMO/PLACEHOLDER: no arcs are drawn from data.  
*Say to judges:* If asked: "Arcs between districts are the next step; today cross-district links are shown in the graph and in global search ('inter-district record matches')."  
*Judge asks:* Why is the button there if it does nothing? → It is wired for a feature we did not finish in time; the same links are available in the topology graph.


**(23) Radar Pulse toggle**  
*What it is:* Turns the animated pulse rings on the map on or off.  
*Why it is there:* Visual emphasis of hotspots.  
*How it works:* Local state `showRadar` in `RajasthanMap.tsx`.  
*Parameters:* Cosmetic only; default on.  
*Say to judges:* "Just a visual pulse; it doesn't change data."  
*Judge asks:* Does it affect performance? → Slightly; it can be turned off.


**(24) Hotspot marker (Jaipur, CRITICAL)**  
*What it is:* Red ring at Jaipur with the label "Jaipur (221)".  
*Why it is there:* Where activity concentrates.  
*How it works:* Count of posts naming the district (`bumpDistrict` per arriving post); colour from `levelForCount`.  
*Parameters:* ≥30 CRITICAL (rose #F43F5E, larger marker r=10), ≥20 HIGH (amber #F59E0B), ≥10 ELEVATED (cyan #22D3EE), else MODERATE (grey).  
*Why this result:* 221 posts named Jaipur (Mansarovar, Pink City… count too) → CRITICAL.  
*Say to judges:* "Jaipur has 221 posts naming it: critical."  
*Judge asks:* 221 flagged posts? → 221 posts naming Jaipur, flagged or not. It is a volume map, not a risk map.


**(25) Selected district (Jodhpur)**  
*What it is:* Highlighted district outline at Jodhpur.  
*Why it is there:* Shows which district the card refers to.  
*How it works:* Clicking a district sets `selectedDistrict` and selects the first post from that district.  
*Parameters:* Selection follows the clicked district or the selected post.  
*Say to judges:* "Jodhpur is selected because the selected post is from Jodhpur."  
*Judge asks:* Does clicking filter the feed? → It selects the district and a post from it; the feed keeps its own filters.


**(26) Map legend**  
*What it is:* Critical / High / Elevated and UPI / Phone / Crypto.  
*Why it is there:* Explains the colours.  
*How it works:* Static legend in `RajasthanMap.tsx`.  
*Parameters:* The UPI/Phone/Crypto colours belong to the (unfilled) arcs, see item 22.  
*Say to judges:* "Red, amber and cyan are activity levels."  
*Judge asks:* Where are the UPI and phone colours used? → On the arcs, which are not drawn yet (placeholder).


**(27) District card**  
*What it is:* "Jodhpur Focused".  
*Why it is there:* Summary of the selected district.  
*How it works:* From `selectedDistrict`.  
*Say to judges:* "Jodhpur is in focus."  
*Judge asks:* Can I change it? → Click another district.


**(28) District case count**  
*What it is:* "51 cases".  
*Why it is there:* Activity in this district.  
*How it works:* The same count as the map label (`flaggedCount`).  
*Parameters:* Counts posts naming the district since the page opened (flagged or not), despite the word "cases".  
*Why this result:* 51 posts named Jodhpur.  
*Say to judges:* "51 posts mention Jodhpur."  
*Judge asks:* After a page refresh it says 0? → Yes: the map counts posts arriving while the page is open and does not reload totals from `/api/districts` (known issue, Appendix B). Import after opening the page.


**(29) Top entity**  
*What it is:* "Top Entity:" (empty).  
*Why it is there:* Intended to show the most frequent identifier in the district.  
*How it works:* Reads `topIdentifiers[0]`, which nothing fills.  
*Parameters:* DEMO/PLACEHOLDER: always empty.  
*Say to judges:* If asked: "The top identifier per district is not computed yet; the fingerprint and global graph give it per identifier."  
*Judge asks:* Why empty? → The district top-identifier list was never populated after we removed demo data; a small fix is listed.


**(30) View Dossier**  
*What it is:* Opens the dossier for the first post from this district.  
*Why it is there:* From place to evidence.  
*How it works:* Finds the first loaded post with this district; opens nothing if none (no invented examples).  
*Say to judges:* "Here is a Jodhpur case file."  
*Judge asks:* Which post opens? → The first loaded post from that district.


**(31) 3D Case Topology card**  
*What it is:* "Explore 3D network connecting @kit_wholesale_in's extracted UPIs, Telegram handles…" with a district badge.  
*Why it is there:* Shortcut to the network of the selected post.  
*How it works:* Uses `selectedPost`; the button switches to the Topology tab.  
*Parameters:* Badge shows the post's district (JODHPUR).  
*Say to judges:* "This shortcut opens the selected seller's network."  
*Judge asks:* Why "3D"? → The figures are styled in 3D; the layout is a 2D graph.


**(32) Entity constellation (mini graph) + LIVE**  
*What it is:* A small network of the most-connected entities with a LIVE badge and zoom buttons.  
*Why it is there:* A constant reminder of the cross-channel network.  
*How it works:* `EntityGraph.tsx` loads `GET /api/graph` and refreshes every 10 seconds; LIVE means the data came from the backend.  
*Parameters:* Refresh 10 s; shows a subset of the most-connected nodes.  
*Say to judges:* "This mini graph updates live from the server."  
*Judge asks:* Is it the same as the topology page? → Same data, smaller view.


**(33) Constellation node count**  
*What it is:* "showing 26 of 1817 nodes".  
*Why it is there:* Honest about the subset.  
*How it works:* Layout picks the most-connected nodes (`utils/graphLayout.ts`); total = graph size.  
*Parameters:* 1,817 nodes = posts + identifiers in the demo graph.  
*Say to judges:* "26 of 1,817 nodes are drawn here."  
*Judge asks:* Why only 26? → Readability; the full exploration is on the topology page.


**(34) Inspected entity**  
*What it is:* "INSPECTED ENTITY · PHONE · 9783104472".  
*Why it is there:* Details of the node selected in the constellation.  
*How it works:* Selected node of `EntityGraph` (defaults to the most-connected identifier), not the selected feed post.  
*Parameters:* Type badge from node type.  
*Why this result:* 9783104472 is the most-connected phone (the planted S1 drug seller).  
*Say to judges:* "This phone links a drug channel, a student group and an Instagram account."  
*Judge asks:* Why doesn't it match the selected post? → The constellation has its own selection; click a node there to change it.


**(35) Linked channels count**  
*What it is:* "3 linked channels" and the list "@Jaipur Party Supplies, @Raj Students Chill Zone, @jpr.party.vibes".  
*Why it is there:* Cross-channel reuse is the strongest lead.  
*How it works:* `node.channels` from the graph (channels of posts containing the identifier).  
*Why this result:* Matches the PS02 plant: "S1 posts in its own channel, in a student group (ch09) and on Instagram".  
*Say to judges:* "Same number in three places, including a student group."  
*Judge asks:* Is that proof it is one person? → No, a lead; the note below says so.


**(36) Seen in 2+ channels note**  
*What it is:* Red note: "This identifier appears in more than one channel. It is a lead for review and does not establish identity, coordination, or criminal activity."  
*Why it is there:* Prevents over-reading the graph.  
*How it works:* Shown when the node is in 2 or more channels.  
*Parameters:* Threshold: 2 channels.  
*Say to judges:* "We present it as a lead, not a conclusion."  
*Judge asks:* Why so careful? → False accusations are worse than a missed lead; officers decide.


**(37) Active intercept dossier**  
*What it is:* The selected post's quick dossier: channel, platform, direction, text, SHA-256.  
*Why it is there:* Evidence summary without leaving the overview.  
*How it works:* `selectedPost` fields; the hash is the stored `sha256`.  
*Parameters:* "PROTOTYPE REPORT" label: it is a quick view, not the formal report.  
*Say to judges:* "Here is the evidence snapshot: text, time, channel and hash."  
*Judge asks:* Is this the official report? → No; the full draft Section 63 report is in the Forensic Dossier.


**(38) Rule match %**  
*What it is:* "87% MATCH" in red.  
*Why it is there:* Repeats the confidence for the selected post.  
*How it works:* `selectedPost.confidence`.  
*Parameters:* 0–99%.  
*Say to judges:* "87% rule match."  
*Judge asks:* Why red? → Styling for emphasis; colour does not encode risk here.


**(39) Bottom dock**  
*What it is:* Icons for Dashboard (and Landing page), Alerts, Watchlist & keywords, Network graph, Evidence dossier, Team, Settings (AI settings, Import intel).  
*Why it is there:* Fast navigation, also on small screens.  
*How it works:* `BottomDock.tsx`.  
*Parameters:* Settings menu hosts the Gemini key and Import.  
*Say to judges:* "The dock gives quick access to every area."  
*Judge asks:* Where is the AI key stored? → Only in this browser.



## 7.4 Alerts

![05_alerts](screenshots/05_alerts.png)

*(Numbered markers are drawn on this screenshot in the PDF/HTML version.)*

**(1) Alerts header and count**  
*What it is:* "Alerts · 100 shown".  
*Why it is there:* The risk-ranked work queue.  
*How it works:* `AlertsPanel.tsx` → `GET /api/alerts` → `analytics.build_alerts` (+ complaint matches, + case status).  
*Parameters:* Sorted HIGH → MEDIUM → LOW, then by score; the page requests 100, API maximum 200.  
*Say to judges:* "The most valuable leads come first."  
*Judge asks:* Only 100? → The top 100 by risk; filters and export cover what an officer needs; the limit can be raised.


**(2) Risk filter**  
*What it is:* ALL / HIGH / MEDIUM / LOW.  
*Why it is there:* Focus on the strongest leads.  
*How it works:* Filters by `riskLevel`.  
*Parameters:* HIGH ≥ 5 points, MEDIUM 3–4, LOW 0–2.  
*Say to judges:* "HIGH means at least five points of evidence value."  
*Judge asks:* What gives points? → See Figure 4e: confidence, identifiers, cross-channel reuse, image reuse, financial detail, complaints.


**(3) Status filter (dropdown, not marked)**  
*What it is:* ANY STATUS / NEW / REVIEWING / ESCALATED / FALSE POSITIVE / CLOSED.  
*Why it is there:* Track work in progress.  
*How it works:* Filters by the case status stored separately from evidence (`casework.py`).  
*Parameters:* Default: any status.  
*Say to judges:* "I can see only what is still new."  
*Judge asks:* Where is status stored? → In its own table, so working a case never changes the evidence record.


**(4) Export CSV / JSON**  
*What it is:* Downloads the alerts matching the filters.  
*Why it is there:* Share with other teams or tools.  
*How it works:* Export endpoint with spreadsheet-formula neutralisation; the export is written to the audit log.  
*Parameters:* Formats CSV and JSON.  
*Say to judges:* "One click to export what I see, and it is logged."  
*Judge asks:* Could a malicious post break Excel? → Cells starting with = + - @ are neutralised.


**(5) Risk level · score**  
*What it is:* "HIGH · 6".  
*Why it is there:* Priority at a glance.  
*How it works:* `risk_for` total and level.  
*Why this result:* post_39c575: +2 (93%) +1 (identifier) +2 (UPI in 2+ channels) +1 (financial with UPI) = 6 → HIGH.  
*Say to judges:* "Six points: strong match, identifier, cross-channel UPI, financial detail."  
*Judge asks:* Is 6 the maximum? → No: images (+2), multiple categories (+1) and complaints (+2) can add more.


**(6) Alert ID**  
*What it is:* "ALRT-2026-11-29-9963".  
*Why it is there:* A short reference for reports and calls.  
*How it works:* `ALRT-<capture date>-<first 8 hex of SHA-256 as a number mod 10000>`.  
*Parameters:* Derived from the text hash.  
*Why this result:* Known issue: identical text posted under different districts gets the same ID (seen in the demo: the same SIM ad appears for Jaipur and Ajmer).  
*Say to judges:* "Each alert has a short ID derived from its hash."  
*Judge asks:* Two alerts have the same ID? → Same text means same hash; the post ID in the dossier is unique. Making alert IDs unique is a listed fix.


**(7) Why: risk reasons**  
*What it is:* "Why: strong slang match · contact/payment identifier present · identifier seen in 2+ channels (2) · financial ad with account/UPI detail".  
*Why it is there:* Explainability: every point has a reason.  
*How it works:* `riskReasons` list built by `risk_for`.  
*Parameters:* "(2)" = number of identifiers in the post that are reused across channels.  
*Say to judges:* "Here is exactly why it is HIGH."  
*Judge asks:* Can I disagree? → Mark it FALSE POSITIVE or REVIEWING; the change is logged.


**(8) Status workflow buttons**  
*What it is:* NEW → REVIEWING → ESCALATED / FALSE POSITIVE / CLOSED.  
*Why it is there:* Case management without leaving the screen.  
*How it works:* `POST /api/posts/{id}/status` with an optional note.  
*Parameters:* ESCALATED and CLOSED need INSPECTOR rank (`require_rank`); every change is audit-logged.  
*Say to judges:* "I escalate it; a constable could only triage."  
*Judge asks:* Does closing delete the post? → No, it only changes status.


**(9) Evidence hash**  
*What it is:* "SHA-256 6ba3156b0c76618cfbad…".  
*Why it is there:* Ties the alert to the sealed evidence.  
*How it works:* `evidence.sha256` from the stored record.  
*Parameters:* SHA-256 of the UTF-8 text.  
*Say to judges:* "The same hash appears in the dossier and the report."  
*Judge asks:* Can I verify it? → Open the dossier and press Re-verify.


**(10) Open dossier**  
*What it is:* Link to the full evidence file.  
*Why it is there:* From lead to evidence.  
*How it works:* Switches to the Dossier tab with this post.  
*Say to judges:* "Let's open the evidence."


Further down the Alerts page (not in the screenshot): **Coordinated ads** (groups of near-identical ads from `GET /api/coordinated`, cross-channel groups first, with size, channels and max similarity), the NCRP complaint summary, and the **audit-log check** (`GET /api/audit/verify`).

## 7.5 Watchlist

![06_watchlist](screenshots/06_watchlist.png)

*(Numbered markers are drawn on this screenshot in the PDF/HTML version.)*

**(1) Track**  
*What it is:* Add a public channel by @name or t.me link.  
*Why it is there:* Officers bring new channels into monitoring.  
*How it works:* `POST /api/watchlist` (`watchlist.add_channel`).  
*Parameters:* Public usernames only; invite links refused.  
*Say to judges:* "Add any public channel to watch."  
*Judge asks:* Can I add a private group? → No; invite links are rejected.


**(2) Import .txt**  
*What it is:* Upload a list of channel links.  
*Why it is there:* Seed dozens of channels at once.  
*How it works:* `POST /api/watchlist/import-list` → new channels read at once through the batch worker (4 in parallel).  
*Parameters:* Up to 500 lines; INSPECTOR rank; private and numeric links skipped.  
*Say to judges:* "A list of 36 links is tracked and read in seconds."  
*Judge asks:* Who can do this? → Inspector or above, logged.


**(3) Scan now**  
*What it is:* Reads the channels that are due for a live read.  
*Why it is there:* On-demand refresh.  
*How it works:* `POST /api/watchlist/scan` → `Scanner.run_cycle`.  
*Parameters:* Background scanner every 15 minutes when enabled (`PRAHARI_WATCH_INTERVAL_MINUTES`); disabled in the local capture ("auto-scan off").  
*Say to judges:* "Read everything due right now."  
*Judge asks:* Why was auto-scan off in your screenshot? → The local test server ran with auto-scan disabled; on Render it runs every 15 minutes.


**(4) Pulse counters**  
*What it is:* 22 TRACKED · 0 READ LIVE · 0 TO REVIEW · 0 NEW POSTS.  
*Why it is there:* Health of monitoring at a glance.  
*How it works:* From `GET /api/watchlist`.  
*Why this result:* 22 = 13 dataset channels + 9 found automatically from mentions and forwards.  
*Say to judges:* "13 channels came with the data, 9 were discovered automatically."  
*Judge asks:* Why 0 read live? → Dataset channels are not read live unless an Inspector switches it on (they may be synthetic names).


**(5) Collector mode**  
*What it is:* "WEB PREVIEW" (or Telegram API).  
*Why it is there:* Shows how live reading works on this server.  
*How it works:* `telegram_api.configured()`; the health check also reports it.  
*Parameters:* Telegram API when its three secrets are set (on Render: yes), otherwise the public t.me/s preview.  
*Say to judges:* "On our live server the official API is configured."  
*Judge asks:* Difference? → The API reads up to 200 messages with full metadata; the preview shows about 20.


**(6) Channel constellation**  
*What it is:* Seeds in the centre, channels found 1 and 2 hops away; legend clean→flagged; edge types t.me link, @mention, forward, link in bio; size = posts.  
*Why it is there:* How channels point to each other.  
*How it works:* `channel_mentions` table from auto-discovery (`watchlist.py`).  
*Parameters:* Discovery depth 2 (`PRAHARI_WATCH_MAX_DEPTH`), max 200 channels.  
*Say to judges:* "Flagged channels lead us to new channels."  
*Judge asks:* Are discovered channels tracked automatically? → From flagged posts they are added; others wait in the review queue.


**(7) Channel table (below the visible area)**  
*What it is:* Rows per channel with filters all/live/unreachable/paused and sort.  
*Why it is there:* Detailed monitoring list.  
*How it works:* `ChannelTable.tsx`.  
*Parameters:* Unreachable after 2 empty reads.  
*Say to judges:* "Every channel with its counts."


**(8) Posts / flagged columns (below the visible area)**  
*What it is:* For each channel: posts seen and posts flagged.  
*Why it is there:* Shows which channels are clean and which are trade channels.  
*How it works:* Counters updated as posts are stored.  
*Why this result:* Job, gym, old-mobile and awareness channels: 0 flagged; student group: 16 of 260; ATM kit channel: 84 of 84.  
*Say to judges:* "Hard negatives stay at zero."  
*Judge asks:* Why only 16 of 260 in the student group? → Most posts are normal chat; only the hidden seller ads are flagged.


## 7.6 Entity topology: Case view

![07_topology_case](screenshots/07_topology_case.png)

*(Numbered markers are drawn on this screenshot in the PDF/HTML version.)*

**(1) Case / Global switch**  
*What it is:* CASE TOPOLOGY vs GLOBAL GRAPH.  
*Why it is there:* One case in detail, or the whole network.  
*How it works:* `viewScope` state in `EntityTopologyPage.tsx`.  
*Say to judges:* "Case view for one post, global view for everything."


**(2) Case chips**  
*What it is:* A row of recent cases (channel + district) to switch between.  
*Why it is there:* Quick case switching.  
*How it works:* From the loaded posts.  
*Say to judges:* "I can jump between cases here."  
*Judge asks:* Why "(Unknown)"? → That post named no district.


**(3) Search in topology**  
*What it is:* "Search identifier in this topology…".  
*Why it is there:* Find a node quickly.  
*How it works:* Filters nodes by id, label, type or channel; in the global view it picks the seeds.  
*Say to judges:* "Search any number or handle."


**(4) Type filters**  
*What it is:* All Nodes / Hero-Escrow / Handles / Crypto / Posts.  
*Why it is there:* Focus on one kind of identifier.  
*How it works:* Filters node types.  
*Say to judges:* "Show only crypto wallets, for example."


**(5) Inspector panel**  
*What it is:* Type // DOSSIER panel for the selected node: identifier, 80 px fingerprint radar, fingerprint over all stored posts, linked channels, relations, Locate on map, Inspect dossier.  
*Why it is there:* Everything about one entity in one place.  
*How it works:* Fingerprint from `GET /api/entity/{value}/fingerprint` (`fingerprint.compute`), falling back to the loaded posts.  
*Parameters:* Fingerprint caps: 50 mentions, 4 categories, 10 districts, 168 h, 20 links, 100%.  
*Say to judges:* "Full profile of this identifier across all stored posts."  
*Judge asks:* Why can counts differ from the feed? → The fingerprint counts all stored posts on the server; the feed holds only the newest 300.


## 7.7 Entity topology: Global graph (hover)

![09_topology_hover](screenshots/09_topology_hover.png)

*(Numbered markers are drawn on this screenshot in the PDF/HTML version.)*

**(1) Global graph tab**  
*What it is:* The whole network in rings.  
*Why it is there:* See the biggest networks first.  
*How it works:* `globalLayout` in `EntityTopologyPage.tsx` over `GET /api/graph`.  
*Say to judges:* "The whole network, most connected in the middle."


**(2) Entity / ring counter**  
*What it is:* "109 of 1817 entities · 5 rings".  
*Why it is there:* Honest about what is drawn.  
*How it works:* Ring capacities 10 / 30 / 44 / 56 / 64 nodes.  
*Parameters:* Ring 1 radius 210, then +140 per ring; opens zoomed on rings 1–2.  
*Say to judges:* "109 of 1,817 entities, in five rings."  
*Judge asks:* Where are the others? → Choose seeds with search or filters; nothing is deleted.


**(3) Hover hint**  
*What it is:* "Hover a ring 1 seed to light its links · click to pin · centre resets".  
*Why it is there:* Teaches the interaction.  
*How it works:* Static text.  
*Say to judges:* "Hover to light a branch."


**(4) Centre entity**  
*What it is:* The most-connected entity (here @corp_ac_supply).  
*Why it is there:* Anchor of the view.  
*How it works:* The first candidate by link count, or a node marked hero.  
*Why this result:* @corp_ac_supply: 104 mentions, 4 districts, 78-day span (fingerprint).  
*Say to judges:* "The most-connected identifier sits in the centre."  
*Judge asks:* Is the centre the boss? → It is just the most-connected node, not a role.


**(5) Hovered seed (ring 1)**  
*What it is:* Phone 9783104472, highlighted; other seeds dimmed.  
*Why it is there:* Show one seller's branch only.  
*How it works:* Lit set = the seed, its path to the centre and all descendants ring by ring.  
*Why this result:* Lights its posts on ring 2 and the UPI partyking.jpr@ybl on ring 3 with its own posts.  
*Say to judges:* "This phone's network lights up: posts, then a linked UPI, then that UPI's posts."  
*Judge asks:* What does a line mean? → "This post contains this identifier."


**(6) Lit branch on outer rings**  
*What it is:* Red dots (posts, coloured by category) with labels along the spokes; cyan dot partyking.jpr@ybl.  
*Why it is there:* The linked part only, readable.  
*How it works:* Outer rings drawn as light dots; only lit links animate.  
*Parameters:* Post dot colour = category (drugs rose, arms amber, documents indigo, financial emerald); identifier dot colour = type.  
*Say to judges:* "Dots outside are the posts and identifiers on this branch."  
*Judge asks:* Why dots, not figures? → Speed: hundreds of figures froze the browser.


**(7) Inspector fingerprint**  
*What it is:* "FINGERPRINT (ALL STORED POSTS)": mentions 104, categories 1/4, districts 4, time span 78 d, financial links 2, average confidence 92%.  
*Why it is there:* Activity profile of the selected entity.  
*How it works:* `GET /api/entity/{value}/fingerprint`.  
*Parameters:* Normalisation caps listed in 7.6 item 5.  
*Say to judges:* "104 mentions over 78 days."  
*Judge asks:* Why 1/4 categories? → All its posts are one category (financial).


**(8) Channels linked in graph**  
*What it is:* "5" and the list (@Current Account Rent High Limit, @All Services 24x7, @Part Time Income Group…).  
*Why it is there:* Cross-channel spread.  
*How it works:* `node.channels` in the graph.  
*Say to judges:* "Five channels use this handle."


**(9) Locate on Rajasthan Map**  
*What it is:* Jumps to the Command Center map at the node's district.  
*Why it is there:* From network to geography.  
*How it works:* Uses the district of the node's posts.  
*Say to judges:* "Where is this network active?"


**(10) Inspect Forensic Case Dossier**  
*What it is:* Opens the dossier of a post linked to this node.  
*Why it is there:* From network to evidence.  
*How it works:* Switches to the Dossier tab.  
*Say to judges:* "And here is the evidence."


## 7.8 Forensic dossier

![11_dossier_fingerprint](screenshots/11_dossier_fingerprint.png)

*(Numbered markers are drawn on this screenshot in the PDF/HTML version.)*

**(1) Open binder / Archive shelf**  
*What it is:* Binder view of one case, or a shelf of volumes per category built from flagged posts.  
*Why it is there:* Two ways to browse cases.  
*How it works:* `ForensicDossier.tsx` view mode.  
*Parameters:* Shelf volumes only for categories that have posts (no invented cases).  
*Say to judges:* "Each volume is one crime category."


**(2) Case counter**  
*What it is:* "CASE: 231 / 300".  
*Why it is there:* Position in the loaded cases.  
*How it works:* Index in the loaded posts.  
*Say to judges:* "This is case 231 of the 300 loaded."


**(3) Export evidence PDF**  
*What it is:* Builds and downloads the draft Section 63 report.  
*Why it is there:* The court-oriented output.  
*How it works:* `collectReportContext` (officer, `POST …/verify`, public key, risk, `GET …/summary`) → `generateDossierPDF` (jsPDF).  
*Parameters:* Filename `PRAHARI_Section63_Draft_<post id>.pdf`.  
*Say to judges:* "One click gives the draft certificate and report."  
*Judge asks:* Generated on the server? → In the browser, from server-verified facts.


**(4) Direct mail evidence**  
*What it is:* Opens the e-mail dialog (section 7.9).  
*Why it is there:* Send evidence to a senior officer in one step.  
*How it works:* `DispatchToAuthority.tsx`.  
*Say to judges:* "Only the recipient's e-mail needs typing."


**(5) Exhibit 1: category and confidence**  
*What it is:* "MULE ACCOUNTS · Jodhpur police jurisdiction · CONF: 87%".  
*Why it is there:* The classification exhibit.  
*How it works:* Post category, district and confidence.  
*Parameters:* "Jodhpur police jurisdiction" is a label built from the district name.  
*Say to judges:* "Exhibit 1: classified mule accounts at 87%."


**(6) Exhibit 2: message card**  
*What it is:* Channel, views, the message text, source label and capture time; caption "EXHIBIT #02 · TELEGRAM CHAT".  
*Why it is there:* The message as captured.  
*How it works:* `rawText`, `views`, `capturedAt`, `sourceType`.  
*Parameters:* DEMO/PLACEHOLDER detail: the caption always says "TELEGRAM CHAT", even for an X or Instagram post; the platform is correct elsewhere.  
*Say to judges:* "Exhibit 2: the message itself."  
*Judge asks:* It says Telegram but the post is from X. → The caption is fixed text; the platform field and report show the real source.


**(7) Tag 3: sector and source label**  
*What it is:* "SECTOR: JODHPUR · UPLOADED DATASET · Jodhpur CYBER CELL · Source as labelled · FLAGGED".  
*Why it is there:* Where and from which source.  
*How it works:* District + `sourceType`.  
*Parameters:* "CYBER CELL" is a label built from the district name.  
*Say to judges:* "Source: the uploaded dataset."


**(8) Tag 4: SHA-256 integrity hash**  
*What it is:* The full 64-character hash of the text.  
*Why it is there:* Proof the text has not changed.  
*How it works:* Computed at capture (`generate_sha256`).  
*Say to judges:* "This is the text's fingerprint."


**(9) Re-verify hash**  
*What it is:* Asks the server to re-check.  
*Why it is there:* Live proof of integrity.  
*How it works:* `POST /api/dossier/{id}/verify` → text match, record hash, chain link, signature.  
*Why this result:* post_39c575: all four valid (chain #1531, key 5bad0f817d2f168c).  
*Say to judges:* "The server re-computes it now: it matches."


**(10) Identifier chips**  
*What it is:* "HANDLE: @atmkit_wholesale"; click shows its fingerprint, two compare side by side.  
*Why it is there:* Profile and compare sellers.  
*How it works:* `useFingerprint` → server fingerprint.  
*Say to judges:* "Click a number to see its profile."


**(11) Case record table**  
*What it is:* Case dossier ID, broadcast channel, source timestamp, crime vertical, estimated reach, rule match score.  
*Why it is there:* The formal record.  
*How it works:* Post fields; source timestamp from the platform or file.  
*Parameters:* "Estimated reach" shows views when known, otherwise "Unknown".  
*Say to judges:* "The formal case record."


**(12) Raw text**  
*What it is:* Verbatim text.  
*Why it is there:* The exact evidence.  
*How it works:* `rawText` (never altered; normalisation uses a copy).  
*Say to judges:* "Exactly as captured."


**(13) Wax seal (export prototype report)**  
*What it is:* Red seal button; same as Export Evidence PDF.  
*Why it is there:* A memorable export control.  
*How it works:* Calls the same PDF builder.  
*Say to judges:* "Pressing the seal exports the report."


**(14) Fingerprint radar panel**  
*What it is:* Six-axis radar for the clicked identifier.  
*Why it is there:* Visual comparison of sellers.  
*How it works:* Server fingerprint; raw values below; notes when there is no data or all axes are equal.  
*Why this result:* @atmkit_wholesale: 63 mentions, 2 districts, 79-day span, 90% average confidence.  
*Say to judges:* "This handle: 63 mentions over 79 days."


**(15) Previous / next case**  
*What it is:* Navigate cases.  
*Why it is there:* Fast review.  
*How it works:* Index in the loaded posts.  
*Say to judges:* "Next case."


### What the exported PDF contains (sample: post_39c575, 4 pages)

![17_pdf_page1](screenshots/17_pdf_page1.png)

| Section | Content | Source |
|---|---|---|
| Header | "DRAFT - Section 63 BSA 2023 - PRH-…" on every page | `pdfGenerator.ts` |
| 0 Factual summary | 4–6 cited sentences + summary SHA-256 | `GET /api/dossier/{id}/summary` (`factual_summary.py`) |
| 1 Case metadata | IDs, capture time UTC/IST, platform, channel, source type and time, direction, categories, risk, district, report time | post record + alert risk |
| 2 Schedule Part A | Officer declaration pre-filled from the login, device description, signature block | login profile |
| 3 Exhibit | Verbatim text, matched slang, extracted identifiers | post record |
| 4 Schedule Part B | Text SHA-256, record hash, chain link and Ed25519 signature check, station public key | `POST …/verify`, `GET /api/pubkey` |
| 5 Legal note | Draft status, limitations | fixed text |
| 6 Referenced records | Summary SHA-256 + each cited message: id, channel, time, full SHA-256, text | summary records |

## 7.9 Direct mail evidence

![12_direct_mail](screenshots/12_direct_mail.png)

*(Numbered markers are drawn on this screenshot in the PDF/HTML version.)*

**(1) Recipient e-mail**  
*What it is:* The only field the officer must fill.  
*Why it is there:* One-step dispatch.  
*How it works:* Validated in the browser and on the server.  
*Parameters:* Optional allowed-domain list (`PRAHARI_DISPATCH_ALLOWED_DOMAINS`).  
*Say to judges:* "I just type the SP's e-mail."


**(2) Subject (editable)**  
*What it is:* "Sir, Evidence Report for Case POST_… - Username @… (district)".  
*Why it is there:* A ready, formal subject.  
*How it works:* Template in `DispatchToAuthority.tsx`; newlines collapsed on the server.  
*Say to judges:* "Pre-filled, editable."


**(3) Message (editable)**  
*What it is:* Body with case ID, category, SHA-256 and capture time.  
*Why it is there:* The senior officer has the key facts in the mail.  
*How it works:* Template; the server appends the sender and the PDF SHA-256.  
*Say to judges:* "The server adds who sent it and the PDF hash."


**(4) Send evidence mail**  
*What it is:* Builds the PDF in memory and sends it.  
*Why it is there:* One click.  
*How it works:* `POST /api/dossier/{id}/dispatch` (Inspector+) → SMTP, or a logged dry run when SMTP is not configured.  
*Why this result:* In our test: "DRY RUN: SMTP is not set up, so nothing was e-mailed", PDF 36.1 KB, hash shown, DISPATCH_EVIDENCE logged.  
*Say to judges:* "Sent and logged with the PDF's hash."  
*Judge asks:* Did it really e-mail? → Only if SMTP is configured on Render; otherwise it says dry run clearly.


**(5) Open in local mail app**  
*What it is:* Opens a draft in the officer's own mail program.  
*Why it is there:* Fallback if the server cannot send.  
*How it works:* `mailto:` link with subject and body; attach the downloaded PDF.  
*Say to judges:* "Fallback through my own mail app."


## 7.10 Import Intel

![13_import_channels](screenshots/13_import_channels.png)

*(Numbered markers are drawn on this screenshot in the PDF/HTML version.)*

**(1) Import tabs**  
*What it is:* Telegram Channels / Raw Slang Scanner / CSV-JSON Export / Screenshot-Image / Complaints (NCRP).  
*Why it is there:* Every PS02 input path in one dialog.  
*How it works:* `UploadModal.tsx`.  
*Say to judges:* "All inputs in one place."


**(2) Channel links box**  
*What it is:* Paste 1–50 public links or @names.  
*Why it is there:* Live collection from public channels.  
*How it works:* `BatchChannelScanner.tsx` → `POST /api/scan/batch`.  
*Parameters:* 4 channels at a time, 0.4 s staggered starts; Telegram API if configured, else preview.  
*Say to judges:* "Paste channel links and scan them live."


**(3) Live public / private count**  
*What it is:* "N public · N private skipped · N not recognised".  
*Why it is there:* Shows what will and will not be read.  
*How it works:* Browser preview of the same rules the server applies.  
*Why this result:* Our three test lines: 2 public, 1 private skipped.  
*Say to judges:* "Invite links are skipped automatically."


**(4) Posts per channel**  
*What it is:* 5 / 10 / 20 / 30 / 50.  
*Why it is there:* Control the depth of the first read.  
*How it works:* `limit` sent to the batch endpoint.  
*Say to judges:* "Read the newest 10 posts per channel."


**(5) Scan all channels live**  
*What it is:* Starts the background scan; per-channel progress (waiting → reading → read) streams back.  
*Why it is there:* Visible, live collection.  
*How it works:* WebSocket messages CHANNEL_STATUS and BATCH_DONE.  
*Say to judges:* "Each channel ticks off as it is read."


![14_import_files](screenshots/14_import_files.png)

*(Numbered markers are drawn on this screenshot in the PDF/HTML version.)*

**(1) Drop zone**  
*What it is:* Drag files here.  
*Why it is there:* Fast import of exports.  
*How it works:* `processFiles` → `POST /api/ingest/file` per file.  
*Parameters:* 20 MB and 3,000 rows per file; 3-minute timeout per file; AI capped at 25 checks or 20 s per file.  
*Say to judges:* "Drop the dataset here."


**(2) Choose files**  
*What it is:* Pick one or more files.  
*Why it is there:* Import specific exports.  
*How it works:* Same path.  
*Say to judges:* "Or pick files."


**(3) Choose dataset folder**  
*What it is:* Pick the whole PS02 folder.  
*Why it is there:* One-click import of the full dataset.  
*How it works:* Keeps only post files (result.json, posts.csv); skips lexicon, reference and complaint files.  
*Why this result:* 14 files, 1,787 posts in about 40 s.  
*Say to judges:* "The whole dataset in one go."  
*Judge asks:* What about the reference CSV? → It is recognised as a list of reports and only its public channels are offered for tracking.


**(4) OCR picture-only posts**  
*What it is:* Checkbox: read picture-only posts with OCR during folder import.  
*Why it is there:* Some PS02 posts are image-only.  
*How it works:* tesseract.js in the browser, each unique picture once.  
*Say to judges:* "Pictures are read too."


**(5) Source platform**  
*What it is:* Dropdown to label the platform of the imported file.  
*Why it is there:* Correct provenance.  
*How it works:* Sent as `platform` with the upload (rows with their own platform column keep it).  
*Say to judges:* "Tell PRAHARI where the file came from."


## 7.11 Global search

![15_search](screenshots/15_search.png)

*(Numbered markers are drawn on this screenshot in the PDF/HTML version.)*

**(1) Global search box**  
*What it is:* Search across the loaded posts; type is auto-detected (UPI, phone, handle, wallet, district, keyword).  
*Why it is there:* Instant cross-referencing.  
*How it works:* `GlobalOsintSearchModal.tsx` over the posts loaded in the browser (newest 300).  
*Parameters:* Pivots = identifiers seen in 2+ loaded posts; "Inter-district record matches" groups matches by district. DEMO/PLACEHOLDER wording: the panel still says "Demonstration entity links across Rajasthan district boundaries" and the district pop-up says "DEMO CATEGORY".  
*Why this result:* "@atmkit_wholesale" → 4 records · 1 channel · 2 districts (Jodhpur 2, Kota 2).  
*Say to judges:* "Search any identifier and see where it appears."  
*Judge asks:* Why doesn't an older handle show? → It searches only the 300 posts in the browser; the topology search and fingerprint use all stored posts.


## 7.12 Team page

![16_team](screenshots/16_team.png)

Shows Team Squirtle members (Atharv Singh, Team Leader; Sanskaar Tiwari; Shivansh Singh, Lead Developer; from `src/data/team.ts`). <span class="b demo">DEMO/PLACEHOLDER</span>: some roles read "Role to be added", photos are placeholder initials and several contact links read "not added yet". Fill `src/data/team.ts` before the final.

## 7.13 Identifier chips: extraction rules, examples and failure cases

| Chip | Rule (in `backend/extractor.py`) | Example match | Known failure |
|---|---|---|---|
| UPI (cyan) | `[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}` with a known UPI suffix (oksbi, ybl, okhdfcbank, paytm… ~60) or a bank-shaped suffix; obfuscated "name (at) bank" rejoined | `simstore.rj@okhdfcbank`; "raj.pay (at) oksbi" → `raj.pay@oksbi` | A brand-new bank suffix not shaped like a bank is missed; e-mails are ignored (correct) |
| Phone (amber) | `(?:\+91|91|0)?[6-9]\d{4}[-.\s]?\d{5}`, plus spelled-out digits (English/Hindi), Devanagari digits and split runs; stored as last 10 digits | "call 98765 43210" → `9876543210`; "nau aath saat…" → `9876543210` | Landline numbers are not extracted; numbers split in unusual ways may be missed |
| Bank account (emerald) | Any 9–18 digit run not already a phone; IFSC `[A-Z]{4}0[A-Z0-9]{6}` separately | "A/c 123456789012 IFSC SBIN0001234" | Any long number (order ID, a 12-digit Aadhaar) can be taken as an account |
| Crypto (purple) | BTC `bc1…` / legacy `1…`, `3…`; ETH/USDT `0x` + 40 hex (lower-cased); TRON `T` + 33 chars | `TTCnoz5Hix3A6dj2wSFdqr74xr1ZSjWY1m` | No checksum validation, so a random 34-character "T…" word could match |
| Handle (sky) | `@[a-zA-Z0-9_]{4,32}` (lower-cased); generic handles (@admin, @support) excluded from linking | `@atmkit_wholesale` | A handle shorter than 4 characters is missed; handles written without "@" are not found |

## 7.14 Cheat sheet

<div class="cheat">
<div class="card"><h4>Landing</h4><ul><li>"The ads are public; the networks are not."</li><li>Playground runs the rules live.</li><li>Numbers are measured (343 terms, 95.8% / 92.0%).</li></ul></div>
<div class="card"><h4>Command Center</h4><ul><li>Feed: newest 300, flagged ≥ 70%; rose = slang, chips = identifiers.</li><li>Map: posts naming each district; 30+ critical. Counts only posts arriving while open.</li><li>Right: constellation + inspected entity = "seen in 2+ channels" lead.</li></ul></div>
<div class="card"><h4>Alerts</h4><ul><li>Ranked by risk: ≥ 5 HIGH, 3–4 MEDIUM.</li><li>"Why:" = one reason per point.</li><li>Status workflow; Inspector escalates/closes; all logged.</li></ul></div>
<div class="card"><h4>Topology</h4><ul><li>Node = post or identifier; edge = "post contains identifier".</li><li>Global: 10 seeds, 5 rings; hover lights a branch.</li><li>Fingerprint: 6 axes over all stored posts.</li></ul></div>
<div class="card"><h4>Dossier + PDF</h4><ul><li>SHA-256 of raw text + signed chain; Re-verify checks 4 things.</li><li>PDF: §0 cited summary … §6 referenced messages.</li><li>Draft only; officer signs; not certified.</li></ul></div>
<div class="card"><h4>Watchlist + Import</h4><ul><li>22 channels: 13 + 9 auto-found; hard negatives at 0.</li><li>Batch scan 1–50 public links, 4 at a time; invites skipped.</li><li>Dataset folder: 1,787 posts in ~40 s.</li></ul></div>
<div class="card"><h4>Say if asked about placeholders</h4><ul><li>Syndicate arcs and "Top Entity": not wired yet; links are in the graph.</li><li>"Telegram chat" caption and "demo" wording in search: fixed labels.</li><li>Team roles: to be filled.</li></ul></div>
<div class="card"><h4>Three numbers to remember</h4><ul><li>95.8% precision / 92.0% recall (held-out).</li><li>36 messages, 3 channels for one UPI.</li><li>9783104472: 3 channels incl. a student group.</li></ul></div>
</div>


# Appendix A. Audit fact sheet (read-only audit, commit 73a001b)

| Area | What the code actually does | File / function |
|---|---|---|
| Flag threshold | Posts flagged at confidence ≥ 0.70 | `classifier.py` `FLAG_THRESHOLD` |
| Ambiguous caps | alone 0.60 · with sale words 0.80 · + second term 0.86 · +0.01 per extra concept (max +0.03), overall max 0.99 | `classifier.py` `AMBIGUOUS_*`, `classify_text` |
| Lexicon | 343 terms (Hindi, Hinglish, English, emoji) in weighted groups; officer keywords added at runtime | `classifier.py`, `keywords.py` |
| AI second opinion | Optional Gemini for confidence < 0.85; AI confirm capped 0.95; AI can clear a weak flag at ≥ 0.70; bulk import budget 25 calls / 20 s per file | `gemini_classifier.py` `hybrid_classify`, `AiBudget` |
| ML | No trained classifier; scikit-learn TF-IDF only for similarity | `analytics.py` |
| Text similarity | char_wb 3–5-gram TF-IDF, cosine ≥ 0.65, union-find groups, cross-channel first | `analytics.find_coordinated` |
| Image similarity | 64-bit dHash, Hamming ≤ 10 → SIMILAR IMAGE edge, +2 risk | `images.py` |
| Risk score | conf ≥ 0.9 +2 / ≥ 0.7 +1; >1 category +1; identifier +1; identifier in 2+ channels +2; image in 2+ channels +2; financial with bank/UPI +1; complaint +2; HIGH ≥ 5, MEDIUM ≥ 3 | `analytics.risk_for`, `main.py` (complaints) |
| Identifiers | phone, UPI (~60 suffixes + bank-shaped), BTC/ETH/TRON, bank 9–18 digits, IFSC, @handle 4–32; generic ones excluded from linking | `extractor.py` |
| District | 41 districts + local synonyms (English/Hindi); first match in dict order; file location column | `extractor.py` `RAJASTHAN_DISTRICT_SYNONYMS` |
| Graph | Custom in-memory dict graph (not NetworkX): post → identifier edges, FORWARDED FROM, SIMILAR IMAGE | `graph_engine.py` |
| Evidence | SHA-256 of UTF-8 raw text; record_sha256 of canonical JSON; chain_hash = SHA-256(seq · prev · record · time); Ed25519 signature; SQL triggers block UPDATE/DELETE | `evidence.py`, `sign.py` |
| Audit | Hash-chained audit log naming the authenticated officer | `casework.py` |
| Auth | scrypt (PBKDF2 fallback), HS256 JWT 24 h, ranks CONSTABLE < INSPECTOR < DSP < ADMIN, login lockout | `auth.py` |
| Collection | Telethon read-only (first read ≤ 200 messages, then newer only; flood wait ≤ 60 s) or t.me/s preview; batch 1–50 channels, 4 parallel, 0.4 s stagger; watchlist scan every 15 min, depth 2, max 200 channels | `telegram_api.py`, `telegram_scraper.py`, `watchlist.py`, `main.py` |
| Limits | 20 MB and 3,000 rows per import file; 5,000 newest posts in memory; feed shows newest 300 | `main.py`, `WarMonitorLiveApp.tsx` |
| Frontend map | District level from count: ≥ 30 CRITICAL, ≥ 20 HIGH, ≥ 10 ELEVATED; counts posts arriving while the page is open | `WarMonitorLiveApp.tsx` `levelForCount`, `registerPost` |
| Pop-up | confidence > 0.85, max 3, 8 s auto-dismiss | `HighConfidenceAlertPopup.tsx` |
| Report | Draft Section 63 BSA 2023 PDF (jsPDF), sections 0–6 | `pdfGenerator.ts`, `factual_summary.py` |
| Tests | 194 passed, 1 skipped (pytest) | `backend/test_*.py` |
| Measured accuracy | Held-out 50: P 95.8%, R 92.0%, acc 94.0%, F1 ≈ 0.94, ~1.9 ms/post · Dev 60: P 100%, R 87.5% · PS02 1,709 posts vs our labels: P = R = F1 = 100%, 0/842 false flags | `eval_classifier.py`, `eval/eval_ps02.py` (re-run 29 Nov 2026) |

**Planted links verified in the stored demo data (29 Nov):** wallet `TTCnoz5Hix3A6dj2wSFdqr74xr1ZSjWY1m` and phone `9672300418` both appear in @ATM Kit Wholesale India (S6) and @Current Account Rent High Limit (S5) → "S5 + S6 are the same operator"; UPI `simstore.rj@okhdfcbank` in @Pre-Activated SIM Store RJ, @All Services 24x7 and @Mobile Accessories Jaipur → "S8 shares a UPI with S7"; phone `9783104472` in @Jaipur Party Supplies, @Raj Students Chill Zone and @jpr.party.vibes → "S1 posts in its own channel, a student group and Instagram".

# Appendix B. Known issues and what to say

| # | Issue (verified) | What to say if a judge notices | Fix (small) |
|---|---|---|---|
| 1 | District map counts only posts that arrive while the page is open; after a refresh it shows 0 (the backend `/api/districts` has totals but the frontend never calls it) | "The map is fed by the live stream; we import with the dashboard open. Loading saved totals on refresh is a one-function fix." | Call `/api/districts` on load |
| 2 | "Cases" on the district card counts every post naming the district, flagged or not; backend uses > 30 / > 20 while frontend uses ≥ 30 / ≥ 20 | "It is post volume per district, not confirmed cases." | Count flagged only; align thresholds |
| 3 | Syndicate Arcs never drawn (`connections` never filled) | DEMO/PLACEHOLDER: "Cross-district links are in the graph and in search's inter-district matches." | Build arcs from shared identifiers |
| 4 | District "Top Entity" always empty | DEMO/PLACEHOLDER: "Per-identifier profiles are in the fingerprint." | Fill `topIdentifiers` from posts |
| 5 | Identical text in different posts gets the same alert ID (ID from text hash) | "The post ID is unique; the alert ID is a short hash-based reference." | Include post ID in the alert ID |
| 6 | "gym kit available" → Financial 80% (false positive) | "Known edge case; officers mark false positives, and we will require a banking word next to 'kit'." | Context rule for "kit" |
| 7 | Global search covers only the newest 300 posts in the browser | "Graph search and fingerprints cover all stored posts." | Server-side search endpoint |
| 8 | Dossier caption "EXHIBIT #02 · TELEGRAM CHAT" fixed; "demo" wording left in search panel and district pop-up | DEMO/PLACEHOLDER labels: "The platform field shows the real source." | Use the post's platform; reword |
| 9 | Team page roles/links incomplete | Fill before the final | Edit `src/data/team.ts` |
| 10 | Import dialog does not close with Escape | Use the ✕ button | Add an Escape handler |
| 11 | Free Render plan resets the database on each deploy | "Persistent storage is the first pilot requirement." | Persistent disk / PostgreSQL |
| 12 | No RFC 3161 timestamp, no WORM storage, file-based key | "Listed openly in the README and every report." | TSA, WORM, HSM |

# Appendix C. How to measure precision, recall and F1

**Definitions.** For "illegal vs normal": TP = illegal posts we flagged; FP = normal posts we flagged; FN = illegal posts we missed. **Precision** = TP / (TP + FP): of what we flag, how much is right. **Recall** = TP / (TP + FN): of what is illegal, how much we catch. **F1** = 2 × P × R / (P + R): one balanced number.

**Already in the repo (re-run for this guide):**

```
cd backend
python eval_classifier.py                         # DEV 60 + HOLDOUT 50 synthetic posts
python eval/eval_ps02.py /path/to/PS02_demo_data  # 1,709 posts vs our labels (ps02_labels.json)
```

Held-out result: precision 95.8%, recall 92.0% → F1 = 2 × 0.958 × 0.920 / (0.958 + 0.920) ≈ **0.939**.

**With the official answer key** (`99_answer_key/posts_labelled.csv`, judges only):

1. Import the dataset folder; export all posts (`GET /api/feed?limit=500` repeatedly, or the CSV export) with post text, channel and categories.
2. Join our rows to the answer key by message ID where available, otherwise by SHA-256 of the text (the key file lists hashes for images; for posts, hash the text the same way).
3. Map categories: drugs → DRUGS, arms → ARMS, fake_documents → DOCUMENTS, bank_account_sale / atm_card_sale / sim_card_sale → FINANCIAL, normal → none.
4. Count TP/FP/FN overall and per category; also report by difficulty (easy / medium / hard) using the key's difficulty column.
5. For identifiers, compare our identifier → post pairs with `entity_graph_identifiers.csv` and compute precision/recall of pairs; for coordinated ads, compare our groups with `coordinated_campaigns.csv`; for images, compare SIMILAR IMAGE edges with `near_duplicate_images.csv`.
6. Report the numbers with the date and commit, and list the errors (like `eval_classifier.py` does) so the judges see what fails, not just the score.
