# PRAHARI: Machine-Learning Development Blueprint

*Planning document, no code yet. Prepared 7 Dec 2026 from the PRAHARI repository and web checks of every public dataset listed. **No PS02 data is used anywhere in this plan** (organiser demo data, our PS02 labels, the PS02 answer key and the ps02_max file are all excluded). Rule followed throughout: no dataset, number or licence is stated unless it was verified; anything unverified is marked as such.*

---

## 0. Bottom line

1. **Build one real model, not eight.** The core need is a **5-class text classifier** (DRUGS, ARMS, DOCUMENTS, FINANCIAL, BENIGN) for Hindi, Hinglish and English posts. "Suspicious message detection" and "threat category" are the same model's output. Everything else is better done with rules, algorithms or a pre-trained model used as-is.
2. **No public dataset matches PRAHARI's task.** There is no released, labelled dataset of Indian Hinglish Telegram ads for drugs, arms, fake documents and mule accounts. Public data helps only for *hard negatives* (spam, phishing, scams), *general language*, and *method comparison*. Our own data (real collected posts, officer feedback, and synthetic data we generate ourselves) must carry the training.
3. **Keep the rules.** They're explainable, measured (95.8% precision, 92.0% recall on held-out data), and needed as a fallback, for weak labelling and for explanations. The ML model is added beside them, not instead of them.
4. **The biggest risk isn't the model; it's evaluation.** Without PS02 we start with almost no real labelled data, and any synthetic data we generate is template-based: a model trained and tested on it will score near 100% and still fail on real posts. A **real, human-labelled test set that is never trained on** must be the acceptance gate.
5. **Deployment constraint:** Render's free instance (512 MB RAM; check your plan) can't comfortably serve a transformer. Plan for a small, quantised model on CPU or a paid instance.

---

## 1. What exists today (facts from the repo)

| Area | Current implementation | File |
|---|---|---|
| Classification | Weighted slang lexicon (343 terms) + context rules; flag at 0.70 | `backend/classifier.py` |
| Measured accuracy | Held-out 50 synthetic posts: precision 95.8%, recall 92.0%, F1 ≈ 0.94; dev 60: precision 100%, recall 87.5% | `backend/eval_classifier.py` |
| Optional LLM | Gemini second opinion for posts < 0.85, budget 25 calls / 20 s per file | `backend/gemini_classifier.py` |
| Entity extraction | Regex + de-obfuscation (spelled digits, "(at)" UPI, leetspeak) | `backend/extractor.py` |
| Similarity | TF-IDF char 3–5-grams, cosine ≥ 0.65; image dHash ≤ 10 | `backend/analytics.py`, `images.py` |
| Graph | In-memory dict graph (not NetworkX) | `backend/graph_engine.py` |
| Risk | Additive points with reasons | `analytics.risk_for` |
| Officer feedback | Case statuses NEW / REVIEWING / ESCALATED / FALSE POSITIVE / CLOSED (stored, audit-logged) | `casework.py` |

**Starting data position (PS02 excluded):**

| Source | Status |
|---|---|
| Real posts collected by PRAHARI (Telegram API / public preview) | Available as the collector runs; **unlabelled** |
| Officer case statuses (ESCALATED / CLOSED vs FALSE POSITIVE) | Being recorded; **few so far** |
| Rule set + `eval_classifier.py` held-out set (110 hand-written synthetic posts, not PS02) | Available; small; usable only as a sanity check |
| PS02 demo data, our 215 PS02 labels, PS02 answer key, `ps02_max_under500mb_dataset.csv` | **Excluded by decision** |

So the first real work is **building a labelled dataset from scratch** (section 4). Anything synthetic we generate ourselves is for training only, never for testing, and must be split by template so it can't leak into evaluation.

---

## 2. Which components need ML (and which don't)

| # | Component | Problem it solves | Right approach | Own model? | Recommended method | Input → Output | Training data | Metrics | Compute |
|---|---|---|---|---|---|---|---|---|---|
| 1 | **Threat / suspicious message detection** | Is this post an illegal-trade ad? | **ML** (+ rules) | **Yes, merged with #2** | Same model as #2: "suspicious" = P(not BENIGN) | text → probability | as #2 | precision, recall, PR-AUC, FP rate on hard negatives | as #2 |
| 2 | **Multi-class categorisation** | Which trade: drugs / arms / documents / financial | **ML (deep learning)** + rules | **Yes, the one core model** | Stage A: TF-IDF char n-gram + logistic regression (baseline). Stage B: fine-tuned multilingual transformer (MuRIL or HingBERT), distilled / quantised for CPU | text → 5 probabilities (multi-label option) | 5–20k **real-looking**, human-checked examples + synthetic + hard negatives | macro-F1, per-class precision and recall, confusion matrix, calibration (ECE) | Stage A: laptop CPU, minutes. Stage B: 1 GPU (free Colab / Kaggle), hours; CPU inference |
| 3 | **Threat severity prediction** | How urgent is this lead? | **Rules now; learning-to-rank later** | **No (not yet)** | Keep the transparent risk score. After ~1,000 officer decisions, train a small ranker (logistic regression or gradient boosting on risk features) to predict ESCALATED vs FALSE POSITIVE | features → rank score | officer statuses (doesn't exist yet) | precision@k, NDCG | CPU, seconds |
| 4 | **Suspicious message detection** | (same as #1) | — | **No separate model** | Output of #2 | — | — | — | — |
| 5 | **Named-entity recognition** | Find people, places, identifiers in text | **Rules for identifiers; ML optional for names** | **No for identifiers**; optional later for person/location names | Phones, UPI IDs, wallets, IFSC and bank accounts have fixed formats: regex + checksums beats NER. Districts: gazetteer (already 41 districts + synonyms). Only if officers need person names: fine-tune a token classifier on our own annotations | text → spans | 1–2k hand-annotated posts (only if needed) | span-level F1 | GPU hours (optional) |
| 6 | **Entity extraction and normalisation** | Turn "nau aath…", "raj (at) oksbi" into canonical IDs | **Traditional programming** | **No** | Extend `extractor.py`: add wallet checksum validation (Base58Check / bech32 / EIP-55) and Aadhaar Verhoeff check to reject false bank accounts | text → canonical IDs | unit tests | precision / recall on a labelled identifier set | trivial |
| 7 | **Duplicate / semantic similarity** | Same ad re-posted, paraphrased or translated | **Existing TF-IDF + pre-trained embeddings** | **No training** | Keep char TF-IDF for near-copies; add multilingual sentence embeddings (pre-trained) for paraphrases; MinHash-LSH if > 100k posts | text pairs → similarity / groups | none (evaluate on a hand-labelled set of ad pairs from our own collection) | pairwise precision and recall, cluster purity | CPU; embeddings ~1–5 ms/post |
| 8 | **Relationship identification** | Which entities and channels form one network | **Graph algorithms** | **No** | Connected components, Louvain / Leiden community detection, PageRank or degree centrality on the existing graph (NetworkX or igraph). Link prediction only if there's ground truth later | graph → communities, key nodes | none | modularity, agreement with confirmed cases | CPU |

**Verdict:** one trained classifier (#1 + #2 + #4), one pre-trained embedding model used as-is (#7), graph algorithms (#8), and better rules (#5, #6). Severity (#3) waits for officer-feedback data. Anything more would be sophistication for show.

### Model choice for the classifier (#2)

| Option | Why consider | Licence (verified) | Risk |
|---|---|---|---|
| TF-IDF char 3–5-gram + Logistic Regression | Fast, CPU, robust to Hinglish spelling, explainable via feature weights; we already use the same features for similarity | scikit-learn BSD | Weaker on unseen wording |
| **google/muril-base-cased** | BERT pre-trained on 17 Indian languages **and their transliterated forms**, a good fit for romanised Hinglish | Apache-2.0 | Base-size model is heavy for 512 MB RAM; needs distillation or ONNX int8 |
| **l3cube-pune/hing-bert** | BERT fine-tuned on L3Cube-HingCorpus (52.93M Hinglish sentences from Twitter), made for romanised code-mixed text | CC-BY-4.0 (model card) | Twitter-domain; Devanagari coverage weaker |
| Gemini (current, optional) | No training | Google API terms | Cost, latency, data leaves the system, not reproducible: keep as optional second opinion only |

**Recommendation:** ship Stage A (TF-IDF + LR) first as the ML baseline. It's deployable on the free tier today. Then fine-tune MuRIL and HingBERT and keep whichever wins on the **real** test set. Serve it quantised (ONNX int8) or as a distilled student model if it beats Stage A by a margin that justifies the cost.

---

## 3. Dataset research

### 3.1 Verified: publicly downloadable

| Dataset | Source / URL | Publisher | Size | Labels | Language | Format | Licence | Relevance | Limitations / bias |
|---|---|---|---|---|---|---|---|---|---|
| **SMS Spam Collection** | [UCI #228](https://archive.ics.uci.edu/dataset/228/sms+spam+collection), mirror `ucirvine/sms_spam` | Almeida & Hidalgo (2011) | 5,574 SMS (4,827 ham / 747 spam) | ham / spam | English | TSV | **CC BY 4.0** (UCI page; some mirrors say "unknown") | Low–medium: hard negatives (spam ≠ illegal trade) | Old (2011), UK/Singapore SMS, no Hinglish |
| **telegram-spam-ham** | [HF thehamkercat/telegram-spam-ham](https://huggingface.co/datasets/thehamkercat/telegram-spam-ham) | single contributor | 6.76 MB CSV; card says 10K–100K rows (local copy shows 20,272 used) | spam / ham (undocumented) | mostly English | CSV | **WTFPL** (card) | Medium: real Telegram style, good negatives | No documentation of collection or labels; a 23-byte README |
| **phishing-dataset** | [HF ealvaradob/phishing-dataset](https://huggingface.co/datasets/ealvaradob/phishing-dataset) | E. Alvarado | texts (e-mail + SMS), 800k+ URLs, 80k websites | phishing / benign | English | JSON | apache-2.0 tag, but the loader's licence field is empty (inconsistent) | Low–medium: scam hard negatives | Phishing ≠ PRAHARI categories; don't map to FINANCIAL |
| **SMS Phishing Dataset** | [Mendeley f45bkkt8pr](https://data.mendeley.com/datasets/f45bkkt8pr) (DOI 10.17632/f45bkkt8pr.1) | S. Mishra & D. Soni (2022) | 5,971 (4,844 ham / 489 spam / 638 smishing) | ham / spam / smishing | English | CSV | **Not confirmed**: page shows a copyright line; check before use | Low–medium | Reported 4,753 overlapping messages with UCI: don't count both as independent |
| **WNUT-17** | [HF wnut_17](https://huggingface.co/datasets/wnut_17) | Derczynski et al. (2017) | ~3,394 / 1,009 / 1,287 | person, location, group, corporation, product, creative-work | English social media | CoNLL / HF | **CC BY 4.0** (card) | Low: only if we build name NER | No identifier types |
| **Naamapadam** | [HF ai4bharat/naamapadam](https://huggingface.co/datasets/ai4bharat/naamapadam) | AI4Bharat | 11 Indic languages incl. Hindi (see paper for counts) | PER / LOC / ORG | Hindi (Devanagari) + others | HF | **CC0-1.0** | Low–medium: Hindi name NER | Training labels are **machine-projected** (silver); Hindi test set is manually annotated |
| **LinCE (Hindi-English NER)** | [HF lince](https://huggingface.co/datasets/lince), config `ner_hineng` | Aguilar, Kar, Solorio (LREC 2020) | not verified | BIO (PERSON, …) | Hinglish code-mixed | HF | each sub-dataset has its own terms: **not verified** | Medium for code-mixed NER research | Small; tweets |
| **TGDataset** | [GitHub SystemsLab-Sapienza/TGDataset](https://github.com/SystemsLab-Sapienza/TGDataset), Zenodo | La Morgia, Mei, Mongardini (Sapienza; KDD 2025) | 120,979 channels, 400M+ messages; ~460 GB unzipped / ~71 GB zipped | **none** (unlabelled) | many | JSON | **not verified**: check the Zenodo record | Medium: real Telegram language for pre-training / negatives | Unlabelled; huge; may contain illegal and personal content: filter and minimise |
| **Darknet Market Archives** | [gwern.net/dnm-archive](https://gwern.net/dnm-archive) | Gwern Branwen et al. | ~89 markets and forums, 2011–2015 (raw mirrors) | none | mostly English | HTML / CSV exports | **CC0** (per citation record) | Medium: real drug, weapon and document listings for vocabulary | Old, Western markets, raw HTML; contains illicit content |
| **Agora listings (Kaggle)** | "Dark Net Marketplace Data (Agora 2014–2015)", Philip James (Kaggle; file also mirrored in the Gwern archive) | Philip James | 100,000+ listings | category column (drugs, weapons, services…) | English | CSV | **not verified**: check the Kaggle licence field | **High for category vocabulary**: real listings with categories | Western 2014–15 darknet; missing fields reported; English only |
| **Drug trade messages on Tor (FI/EN/PL)** | [Zenodo 15300503](https://zenodo.org/records/15300503) | J. Nurmi (2025) | 3 datasets (counts not verified) | drug trade | Finnish, English, Polish | — | "freely available to the academic community" (terms not verified) | Low–medium: method comparison | Not Indian, not Telegram |

### 3.2 Verified to exist, but gated (request access)

| Dataset | Source | Size | Access | Relevance | Limitations |
|---|---|---|---|---|---|
| **CoDA** (dark-web text) | [HF s2w-ai/CoDA](https://huggingface.co/datasets/s2w-ai/CoDA); Jin et al., NAACL 2022 | 10,000 documents, 10 categories (incl. drugs, weapons, financial) | Request with institution e-mail; **research/academic use only; no redistribution** | Medium–high: categories close to ours | Dark web, English; licence forbids product use |
| **DUTA-10K** | Al-Nabki et al. (2017, 2019) | 10,367 onion services | Access terms **not found**; contact authors | Medium | Highly skewed; reported only 51% unique texts |

### 3.3 Only mentioned in papers or blogs (no verified public release)

- **Polish Telegram drug ads:** a blog post with 300 manually labelled messages ([write-up](https://anastasiiamorozova.github.io/website/posts/drugs/)). No public release found.
- **Dutch Telegram drug-market thesis** (TU Delft): 1.4M messages from 45 channels. Release and labels not confirmed.
- **Instagram illicit drug trafficking (multimodal)**: [arXiv 2108.08920](https://arxiv.org/pdf/2108.08920). Dataset release not verified.
- **Pre-trained dark-web model DarkBERT** ([arXiv 2305.08596](https://arxiv.org/pdf/2305.08596)): access restricted; not usable for us.

**Conclusion:** we found **no public, labelled, India-specific Telegram or Instagram dataset for drugs, arms, fake documents or mule accounts.** Plan around our own data.

### 3.4 Pre-trained models (not datasets, but needed)

| Model | Licence (verified) | Use |
|---|---|---|
| [google/muril-base-cased](https://huggingface.co/google/muril-base-cased) | Apache-2.0 | Classifier backbone (Indian languages + transliteration) |
| [l3cube-pune/hing-bert](https://huggingface.co/l3cube-pune/hing-bert) | CC-BY-4.0 | Classifier backbone (romanised Hinglish) |
| [sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2) | Apache-2.0; 384-dim, ~118M params; 50 languages (Hindi **not confirmed** from the card) | Paraphrase / duplicate detection (#7). Test on Hinglish before relying on it |
| Tesseract LSTM (already used) | Apache-2.0 | OCR |

---

## 4. Data strategy (the real work)

1. **Label schema (fixed before any labelling)**
   - **Primary label:** DRUGS · ARMS · DOCUMENTS · FINANCIAL · BENIGN.
   - **Secondary flags:** BUYER_QUERY, SCAM (non-trade fraud), AWARENESS/NEWS, multi-category.
   - **Written guidelines** with 5+ examples and edge cases per class: e.g. "gym pills", "toy gun", "BGMI skin", "police seized…" are BENIGN; "current account rent" is FINANCIAL.
2. **Sources, in order of value**
   1. **Real, lawfully collected public posts** from PRAHARI's own Telegram collection, minimised and pseudonymised: identifiers hashed before export for labelling.
   2. **Officer feedback** already stored: ESCALATED / CLOSED (positive) vs FALSE POSITIVE (negative) per post.
   3. **Synthetic data we generate ourselves** (new generator, not PS02), used for training only, never for testing; diversified by template family.
   4. Public hard negatives: UCI spam, telegram-spam-ham, phishing. Labelled BENIGN or SCAM, **never remapped** into trade classes.
3. **Weak supervision to bootstrap:** use the existing rules (`classify_text`) and Gemini (optional) as labelling functions on unlabelled real posts. Humans then check a stratified sample.
4. **Active learning loop:** each week, send humans the posts where the model is **least sure** or where the **rules and model disagree**. That is the fastest way to useful labels.
5. **Quality control:** two annotators on 10% of items; measure **Cohen's kappa** (target ≥ 0.75); an adjudicator resolves disagreements.
6. **Splits that don't lie**
   - **Group split** by template family / `syndicate_id` / channel, so no channel or template appears in both train and test.
   - A **time split** for real data: train on older, test on newer.
   - A **locked "gold" test set**: ≥ 1,000 real, human-labelled posts, including ≥ 200 hard negatives. Never used for training or tuning.
7. **Targets:** about 5,000 human-checked real posts to start (≥ 500 per positive class), growing to 20,000. Synthetic can add volume but doesn't count toward these targets.
8. **Privacy and legality:** public sources only, minimised fields, hashed identifiers in exports, access-controlled storage, a retention period, and a data card documenting all of it.

---

## 5. Training and evaluation plan

| Phase | What | Pass criteria on the **gold test set** |
|---|---|---|
| **P0 Baseline** | Rules only (current) | Record precision, recall, F1 per class: the bar to beat |
| **P1 Classical ML** | TF-IDF char 3–5 + word 1–2-grams → Logistic Regression (class-balanced); 5-fold **group** cross-validation | ≥ rules on macro-F1, and **FP rate on hard negatives ≤ rules** |
| **P2 Transformer** | Fine-tune MuRIL and HingBERT (lr 2e-5, 3–5 epochs, max length 128, early stopping on group-val); temperature scaling for calibration | ≥ P1 by ≥ 3 macro-F1 points, ECE ≤ 0.05; else ship P1 |
| **P3 Hybrid decision** | Combine rule score + model probability (e.g. logistic stacker), keep rule explanations | Best macro-F1; no class recall below rules |
| **P4 Robustness** | Test on leetspeak, spaced letters, Devanagari, emoji-only, OCR text, buyer questions | Report per slice; no slice worse than rules |

**Metrics**
- **Main:** per-class precision, recall, F1, macro-F1, and PR-AUC.
- **Hard negatives:** false-positive rate on hard negatives specifically.
- **Errors:** confusion matrix.
- **Calibration:** ECE, so "90%" really means about 90%.
- **Speed:** latency p95 per post.

**Compute**
- **P1:** a laptop CPU, minutes.
- **P2:** one free Colab or Kaggle GPU, a few hours per run.
- **Inference:** CPU; a quantised ONNX model, or P1 on the free tier.

---

## 6. Integration with PRAHARI (keep the architecture)

- **New module** `backend/ml_classifier.py`:
  - loads a versioned model file at start-up;
  - `predict(text) → {probs, label, model_version}`.
- **Hybrid in `process_and_store_post`:**
  - store the **rule result, the model result, the model version and the final decision**;
  - the dashboard keeps showing the matched slang (explanation), plus "model: FINANCIAL 0.91 (v1.2)".
- **Rollout:**
  1. **Shadow mode first:** the model scores posts, but only the rules flag. Compare for 2–4 weeks.
  2. **Then** let the model flag.
  3. **Rule fallback** if the model fails to load.
- **Audit:** every classification records `model_version` and the model file's SHA-256, so a report can say exactly which model produced a score.
- **Feedback capture:** officer statuses already exist. Export them weekly as training data for active learning and the future severity ranker.
- **Severity (#3) later:** a logistic regression over existing risk features, trained on ESCALATED vs FALSE POSITIVE, kept beside the points system so reasons stay visible.
- **Graph (#8):** add community detection and centrality as a batch job over the existing graph; show "network #12, 34 entities" in the dossier.

---

## 7. MLOps and governance

- **Versioning:** data snapshots (hash + date) and model files in a registry folder with model cards (training data, metrics per slice, known failures, intended use).
- **Reproducibility:** fixed seeds, pinned library versions, a training script with a config file, an evaluation report saved per run.
- **Monitoring:** weekly score distribution, flag rate per channel, the share of officer FALSE POSITIVEs, and drift in new slang (out-of-vocabulary rate).
- **Retraining:** monthly, or when the FALSE POSITIVE rate rises; always re-run the locked gold test before promotion.
- **Ethics and law:**
  - **Human in the loop:** the model ranks leads; officers decide.
  - **Bias checks:** test that region, script or language doesn't change outcomes for BENIGN posts.
  - **No profiling of individuals:** the model classifies posts, not people.
  - **Disclosure:** document the model in the Section 63 report as a triage aid, not evidence.

---

## 8. Timeline (for a 2–3 person team)

| Week | Deliverable |
|---|---|
| 1 | Label schema + guidelines; export unlabelled real posts from PRAHARI's collection (hashed identifiers); gold-test collection starts; download verified public hard negatives |
| 2 | 1,000-post gold test set labelled (double-annotated subset, kappa); P0 rules baseline measured |
| 3 | P1 TF-IDF + LR trained, group-CV, compared with rules; `ml_classifier.py` in shadow mode |
| 4–5 | Active-learning rounds (≥ 3,000 more labels); P2 MuRIL vs HingBERT fine-tunes; calibration |
| 6 | P3 hybrid; robustness slices; model card; ONNX int8 export; latency on the target server |
| 7 | Shadow comparison review → switch-on decision; graph communities; weekly feedback export |
| 8+ | Severity ranker once ≥ 1,000 officer decisions exist; monthly retraining |

---

## 9. Risks and how we handle them

| Risk | Mitigation |
|---|---|
| Synthetic data inflates scores | Gold real test set is the only gate; group splits by template |
| Too little real labelled data at first (no PS02) | Weak labels from rules, active learning, start with the P1 classical model that needs less data |
| Label noise from remapped public data | Treat it as hard negatives or SCAM, never as trade positives |
| New slang the model never saw | Keep rules + officer keywords; active learning; out-of-vocabulary monitoring |
| Model can't run on the free server | P1 fallback; ONNX int8; distilled student; or a paid instance |
| Over-trust in "AI says 0.95" | Calibrate; show reasons; human decision required; model version in audit |
| Licence violations | Use only verified-licence data for training; gated sets (CoDA) for research comparison only, never redistributed |
| Personal data | Public sources only, minimisation, hashed identifiers, retention policy |

## 10. What we will NOT build (and why)

- **A separate "suspicious detector":** it's the same as P(not BENIGN).
- **An ML NER for phones, UPI IDs or wallets:** fixed formats; regex + checksums are more accurate and explainable.
- **A trained severity model now:** no labels yet; the transparent points system is better until officer feedback exists.
- **A graph neural network:** no ground-truth links to train on; classic graph algorithms answer the question.
- **A large self-hosted LLM:** cost, hardware and auditability; Gemini stays an optional second opinion.

---

## Sources (checked 7 Dec 2026)
- [UCI SMS Spam Collection](https://archive.ics.uci.edu/dataset/228/sms+spam+collection) · [HF sms_spam](https://huggingface.co/datasets/sms_spam)
- [HF thehamkercat/telegram-spam-ham](https://huggingface.co/datasets/thehamkercat/telegram-spam-ham/tree/main)
- [HF ealvaradob/phishing-dataset](https://huggingface.co/datasets/ealvaradob/phishing-dataset)
- [Mendeley SMS Phishing Dataset (f45bkkt8pr)](https://data.mendeley.com/datasets/f45bkkt8pr)
- [HF wnut_17](https://huggingface.co/datasets/wnut_17/blob/main/README.md)
- [HF ai4bharat/naamapadam](https://huggingface.co/datasets/ai4bharat/naamapadam/raw/main/README.md) · [Naamapadam paper](https://arxiv.org/pdf/2212.10168)
- [LinCE paper](https://arxiv.org/abs/2005.04322) · [HF lince card](https://huggingface.co/datasets/lince/blob/main/README.md)
- [TGDataset GitHub](https://github.com/SystemsLab-Sapienza/TGDataset) · [TGDataset paper](https://arxiv.org/html/2303.05345v3)
- [Gwern Darknet Market Archives](https://gwern.net/dnm-archive)
- [Agora classification project (secondary source)](https://pbabu-github.github.io/ML-Projects/posts/Final_project/blog.html)
- [Zenodo 15300503: Tor drug-trade messages](https://zenodo.org/records/15300503)
- [HF s2w-ai/CoDA](https://huggingface.co/datasets/s2w-ai/CoDA) · [CoDA paper (NAACL 2022)](https://aclanthology.org/2022.naacl-main.412)
- [DUTA-related papers](https://arxiv.org/pdf/1905.05543) · [DarkBERT](https://arxiv.org/pdf/2305.08596)
- [Polish Telegram drug-ad blog](https://anastasiiamorozova.github.io/website/posts/drugs/) · [Instagram drug trafficking paper](https://arxiv.org/pdf/2108.08920)
- [google/muril-base-cased](https://huggingface.co/google/muril-base-cased) · [MuRIL paper](https://arxiv.org/pdf/2103.10730v2)
- [l3cube-pune/hing-bert](https://huggingface.co/l3cube-pune/hing-bert) · [HingBERT paper](https://arxiv.org/abs/2204.08398)
- [sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2)
