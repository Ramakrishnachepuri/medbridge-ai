# Files, one by one

> MedBridge AI is an educational portfolio project, tested with synthetic data only. It is not clinically validated and it is not medical advice.

Every tracked source file, grouped by folder, with one or two lines on what it does. Paths are from the repository root. Generated folders (`node_modules/`, `frontend/dist*/`, `frontend/public/demo-data/`, `frontend/public/ocr/`, `backend/.fastembed_cache/`, `test-results/`) are not tracked and are listed only where they matter.

## Repository root

| File | What it is |
|---|---|
| `README.md` | Public project page: problem, features, architecture, privacy, tests, cost, known limitations, run commands |
| `LICENSE` | MIT License, copyright 2026 Ramakrishna Chepuri |
| `.gitignore` | Ignores Python caches, `.venv/`, every `.env` except `.env.example`, `node_modules/`, build outputs, copied demo data and OCR files, Playwright output |
| `.env.example` | Settings for the **legacy** local backend (`LLM_PROVIDER`, Ollama/OpenAI-compatible settings, `LIVE_MEDICINE_APIS`). Placeholders only |
| `render.yaml` | Render Blueprint for the hosted API: free plan, `region: singapore`, build and start commands, health check path, non-secret env values, secrets declared `sync: false` |
| `requirements.txt` | Pinned Python packages for the legacy backend (Chroma, LangGraph, pdfplumber, pytesseract) |
| `requirements-dev.txt` | `requirements.txt` plus pytest, ruff and the corpus/sample generators (beautifulsoup4, lxml, reportlab). Used by CI job "Backend" |
| `docker-compose.yml` | Legacy full stack: API with Tesseract plus the UI behind nginx on http://localhost:8080 |
| `.nvmrc` | Node major version (`22`) for nvm / nvm-windows / fnm; matches CI. `frontend/package.json` also declares `"engines": {"node": ">=22.13.0"}` |

## `.github/workflows/`

| File | What it does |
|---|---|
| `ci.yml` | Runs on push to `main` and `enhance-v2`, on pull requests and by hand. Four jobs: **backend** (legacy: ruff, pytest with OCR, offline evals, parity reference up to date), **backend-hosted** (installs exactly what Render installs, downloads the ONNX model, ruff, `pytest tests_hosted`), **frontend** (lint, typecheck, build, build:demo, parity, unit), **e2e** (Playwright app suite and remote contract suite on six browsers; uploads traces on failure) |
| `pages.yml` | Runs on push to `main` and by hand. Builds `frontend` with `npm run build:demo`, `DEMO_BASE_PATH=/medbridge-ai/` and `VITE_API_BASE` set to the Render URL (line 43), then deploys `frontend/dist-demo` to GitHub Pages |

## `frontend/` config files

| File | What it is |
|---|---|
| `frontend/package.json` | npm scripts (`dev`, `build`, `build:demo`, `lint`, `typecheck`, `parity`, `test:unit`, `test:e2e:v2`, `build:remote-test`, `test:e2e:remote`, `test:e2e:live`, `ux:audit`) and dependencies |
| `frontend/package-lock.json` | Exact versions for `npm ci` |
| `frontend/index.html` | The single HTML page Vite builds from |
| `frontend/vite.config.ts` | Base path (`/medbridge-ai/` when `VITE_DEMO=1`, else `/`, override with `DEMO_BASE_PATH`), React and Tailwind plugins, dev server on port 5173 with a `/api` proxy to `API_URL` or `http://127.0.0.1:8000` |
| `frontend/vitest.config.ts` | Vitest runs `src/**/*.test.ts` in Node with `fake-indexeddb` |
| `frontend/tsconfig.json` | Strict TypeScript settings; includes `src`, the three e2e folders, `scripts` and the configs |
| `frontend/eslint.config.js` | ESLint flat config: recommended JS and TypeScript rules, React hooks, react-refresh |
| `frontend/playwright.v2.config.ts` | App suite against the Pages build in `dist-demo` on port 4175; picks browsers from `PW_BROWSERS` (`chromium`, `mobile`, `firefox`, `webkit`, `iphone`, `tablet`), default `chromium` |
| `frontend/playwright.remote.config.ts` | Remote contract suite against `dist-remote` on port 4176; the fake API host `https://api.medbridge.test` is answered by route mocks |
| `frontend/playwright.live.config.ts` | Live smoke test against `LIVE_URL` (required) on Chromium and Pixel 7 |
| `frontend/public/favicon.svg` | Site icon |

## `frontend/src/` (entry and shared)

| File | What it does |
|---|---|
| `main.tsx` | Loads the bundled fonts and CSS, mounts `<App />` |
| `index.css` | Tailwind import and theme (colours, font stack with Inter, Noto Sans Telugu, Noto Sans Devanagari) |
| `lib/types.ts` | Shared types that mirror the legacy Python models (`Lang`, `Flag`, report and medicine shapes) |
| `lib/suggestions.ts` | Suggested questions in three languages; the English text is the key for recorded answers |
| `components/ui-strings.ts` | Older interface labels (v1) still used by `ui/MedicineInfo.tsx` |

## `frontend/src/app/` (the v2 app)

| File | What it does |
|---|---|
| `App.tsx` | Route switch; heavy pages (reports, timeline, medicines, ask, doctor, data) are lazy loaded |
| `state.tsx` | App-wide state: language, personal or demo mode, the people, the selected person, and `guard()` which runs one write at a time behind a "Saving..." overlay |
| `state.test.ts` | `useAsync` never returns one person's data to a render for another person (jsdom) |
| `test-setup.ts` | One line: loads `fake-indexeddb/auto` for Vitest |

### `src/app/data/`

| File | What it does |
|---|---|
| `model.ts` | Types `Profile`, `Report`, `LabResult`, `Medicine`, `Schedule`; every record carries `profileId`; `newId()` and `nowIso()` |
| `db.ts` | IndexedDB layer (schema v2, `MIGRATIONS`, two databases `medbridge-personal` and `medbridge-demo`): CRUD, cascade delete, threads with atomic clear and append, export/import with validation, delete all |
| `db.test.ts` | Store tests: migrations including v1 to v2, cascades, export/import, threads, clear |
| `demo.ts` | Seeds the fictional Rao family into the demo database only |
| `validate.ts` | Profile rules: name required (max 60), age 0 to 120 or a real past date of birth, relationship, language |
| `validate.test.ts` | Tests for those rules |

### `src/app/lib/`

| File | What it does |
|---|---|
| `router.ts` | Hash routes (`#/reports/new?method=pdf` and so on) so refresh, deep links and Back work on Pages |
| `prefs.ts` | localStorage preferences: `mb.lang`, `mb.mode`, `mb.active.<namespace>` |
| `extract.ts` | Report intake in the browser: pdf.js text, OCR with tesseract.js for photos and scanned PDFs, unreadable rows (confidence below 60), day-first dates, plausibility notes, duplicate detection |
| `labs.ts` | Flags against the report's own range, test categories, safe unit conversions only, `buildTrends` (sort, dedupe, conflicts, "increased / decreased / about the same") |
| `labs.test.ts` | Tests for flags, conversions and trends |
| `explain.ts` | Plain explanation of one saved result: what it measures, meaning against its range, change from the previous result, questions for the doctor |
| `explain.test.ts` | Tests for explanations |
| `meds.ts` | Indian brand and UK/India generic names to U.S. database names, prescription text parsing, `.ics` calendar export |
| `meds.test.ts` | Tests for name mapping, parsing and `.ics` |
| `answer.ts` | Local assistant answer and `buildContext()` (age, sex, newest 40 results, 15 medicines; never names) |
| `answer.test.ts` | Tests for context limits and "From your report" |
| `history.ts` | `historyFromTurns()`: last 6 messages, each cut to 1,000 characters, from the saved thread only |
| `history.test.ts` | Tests that history comes only from the saved thread and respects clear |

### `src/app/services/`

| File | What it does |
|---|---|
| `config.ts` | Reads `VITE_API_BASE` at build time; empty means local-only mode |
| `remote.ts` | Typed client for `/api/v1/health` and `/api/v1/chat`: 75 s timeout, waking callback after 5 s, typed errors (`rate_limited`, `unavailable`, `timeout`, `network`, `bad_response`) |
| `remote.test.ts` | Tests for the client's error handling |
| `local.ts` | Creates the in-browser engine (`src/demo/backend.ts`) once |

### `src/app/i18n/`

| File | What it does |
|---|---|
| `strings.ts` | Every v2 interface string in English, Telugu and Hindi, plus `tr()` with `{placeholder}` filling |
| `strings.test.ts` | Fails if any key misses a language or a placeholder, if any string has an em dash, or if trend wording says improved, better or worse |
| `terminology.test.ts` | Key medical terms (`data/medical_glossary.json`): every UI string, saved summary and lab explanation in Telugu and Hindi is free of known-wrong words (e.g. "वैट" for fat); the "not reviewed by a medical translator" label stays |

### `src/app/pages/`

| File | Screen |
|---|---|
| `Welcome.tsx` | First visit: start with your own family or try the demo |
| `Home.tsx` | The six main actions |
| `Family.tsx` | List, switch and delete people |
| `ProfileForm.tsx` | Add or edit a person, with validation |
| `Reports.tsx` | The selected person's reports |
| `ReportNew.tsx` | Choose method (PDF, photo, type in), read the file, review and correct every value, save |
| `ReportDetail.tsx` | One report explained, value by value, with read aloud |
| `Timeline.tsx` | Charts and tables per test over time, date range and category filters |
| `Medicines.tsx` | The person's medicines, doctor's schedule as entered, lookup, prescription photo, `.ics` reminders |
| `Ask.tsx` | Assistant: per-person thread, consent dialog, health wake-up, remote or local answer, clear conversation |
| `Doctor.tsx` | Build a question list for the doctor from chosen reports, medicines and symptoms; print, share, copy |
| `Privacy.tsx` | Plain privacy page (text changes when a server is configured) |
| `DataPage.tsx` | Export, import and "Delete all my data" |

### `src/app/ui/`

| File | What it does |
|---|---|
| `Layout.tsx` | Page frame: language selector, navigation, demo banner, disclaimer and emergency line |
| `kit.tsx` | Shared buttons, fields, notices, spinner, date format; 48 px tap targets. `Modal` (native `<dialog>`, top layer, fits the visible screen with `dvh`, only the text scrolls, Tab kept inside, Escape closes, focus returns to the opener) and `Confirm` built on it |
| `TrendChart.tsx` | Line chart drawn at the real pixel width, with each report's range as a band |
| `MedicineInfo.tsx` | Medicine details from RxNorm, openFDA and MedlinePlus with saved-copy fallback; dose sentences hidden |
| `voice.tsx` | Voice input (Web Speech API) and read aloud, hidden where the browser lacks support |
| `icons.tsx` | Simple line icons |

## `frontend/src/demo/` (in-browser engine, ported from Python)

| File | What it does |
|---|---|
| `backend.ts` | `DemoBackend`: the in-browser "backend" (report parsing, safety, medicines, topics, recorded answers) |
| `data.ts` | Imports the JSON data files from `data/` and sets `DEMO_BASE` (where demo files are fetched) |
| `parse.ts` | TypeScript port of `backend/medbridge/reports` (catalog, parse, analyze); checked by `npm run parity` |
| `safety.ts` | TypeScript port of `backend/medbridge/safety.py`; checked by parity on every case in `backend/evals/cases.json` |
| `pdf.ts` | pdf.js text-layer reader that rebuilds lines |
| `text.ts` | Sentence splitting, same rules as `agent/writer.py` |
| `topics.ts` | Matches a question to one of the 52 topic summaries using aliases (including Tenglish/Hinglish) |
| `medicines.ts` | Calls RxNav, openFDA and MedlinePlus Connect from the browser, falls back to cached JSON |
| `family.ts` | Browser version of `backend/medbridge/family.py` (demo timeline and doctor questions) |
| `i18n.ts` | Lookup in `data/i18n.json`, same behaviour as the Python `t()` |

## `frontend/scripts/`

| File | What it does |
|---|---|
| `build-demo-data.mjs` | Copies sample reports, cached medicines, recorded answers and `topics.json` into `public/demo-data`, and the tesseract.js engine and English data into `public/ocr`. Every build script runs it first |
| `pages-fallback.mjs` | Copies `index.html` to `404.html` so a mistyped link under `/medbridge-ai/` still opens the app |
| `parity.ts` | Compares the TypeScript port with the Python reference output |
| `parity-reference.json` | The Python reference output; regenerated by `scripts/parity_reference.py` (CI fails if it is stale) |
| `unit.ts` | 731 Node checks of topic matching, Telugu/Hindi data and the emergency pre-screen |
| `screenshots.mjs` | Takes the README screenshots from the demo build |
| `ux-audit.mjs` | Checks every screen at 390, 768 and 1280 px in three languages for sideways scrolling, small tap targets, small text and untranslated text |

## `frontend/e2e-v2/`, `e2e-remote/`, `e2e-live/` (Playwright)

| File | What it covers |
|---|---|
| `e2e-v2/helpers.ts` | Shared steps (start personal mode, add/select person, manual report), console watcher with the blocked-host allowlist, medicine API mocks |
| `e2e-v2/foundation.spec.ts` | Onboarding, profiles, routing, language, no sideways scroll |
| `e2e-v2/reports.spec.ts` | PDF, photo and scanned PDF reading, bad files, duplicates, review and save |
| `e2e-v2/timeline-doctor.spec.ts` | Out-of-order reports, unit conversion, unsafe units flagged, doctor visit with and without reports |
| `e2e-v2/medicines.spec.ts` | Medicines per person, lookups with saved copy, prescription OCR, outage messages in three languages |
| `e2e-v2/ask.spec.ts` | Assistant in local mode: cited offline answers, Tenglish/Hinglish, emergency, refusals, "From your report", clarifying question, voice fallbacks |
| `e2e-v2/regression.spec.ts` | Release regression: family CRUD and validation, three-person isolation on every page with IndexedDB checks, cascades, refresh/Back, delete all, save race |
| `e2e-v2/dialogs.spec.ts` | At 320x568 and 360x640: every confirm dialog (delete person, report, medicine, all data; duplicate report) has its title and buttons on screen and uncovered, keeps Tab inside, closes with Escape and returns focus; emergency call numbers on screen; switching person never carries doctor-visit notes, a medicine form or reports over |
| `e2e-remote/remote.spec.ts` | Assistant against mocked API v1: consent, payloads (no names, no other person's history), badges, 429, 503, timeout, offline, waking up, server down, word-for-word outage text in three languages |
| `e2e-remote/clear.spec.ts` | "Clear conversation" removes a thread everywhere, including during a pending request and after reload |
| `e2e-remote/switching.spec.ts` | Switching person while an answer is in flight (A to B, and A to B to A), report-context consent per person, only that person's values sent |
| `e2e-remote/dialogs.spec.ts` | The consent dialog at 320x568 and 360x640: on screen, Tab kept inside, Escape, focus return |
| `e2e-live/live.spec.ts` | Smoke test of the published site with the demo family; `LIVE_CHAT=1` also sends one synthetic question to the live API |

## `backend/` config

| File | What it is |
|---|---|
| `backend/pyproject.toml` | Package metadata, ruff settings (line length 180, rules E F W I B UP), pytest default `testpaths = ["tests"]` (the legacy suite) |
| `backend/requirements-hosted.txt` | Exactly what Render installs for the hosted API |
| `backend/requirements-hosted-dev.txt` | The above plus pytest, psutil, ruff |
| `backend/.env.example` | Hosted API settings with empty key placeholders. Copy to `backend/.env` for local runs |
| `backend/.gitignore` | Ignores `.fastembed_cache/` |

## `backend/medbridge/hosted/` (the deployed API)

| File | What it does |
|---|---|
| `app.py` | FastAPI app factory `create_app()`: CORS, validation errors without echoing values, `client_ip()`, `/api/v1/health`, `/api/v1/chat`, metadata-only logging, background warm-up |
| `chat.py` | The chat pipeline (`ChatService`): safety, privacy, query rewrite, retrieval, generation, post-checks, fallback, `answer_safe()` that never returns 500 |
| `safety.py` | Emergency, scope and injection pre-screen including Tenglish and Hinglish; `forbidden_output()` for the post-check |
| `privacy.py` | `scrub()` identifier patterns, `clean_context()`, the data block given to the model, range parsing and flags |
| `prompts.py` | System prompt per language, the query-rewrite prompt, and message layout with user text in tags |
| `numbers.py` | Numbers for the Telugu/Hindi source check: Devanagari/Telugu digits, digits inside a name in any script (एचबीए1सी), Hindi/Telugu number words before a unit, English number words in MedlinePlus passages ("two to three months") |
| `glossary.py` | Reads `data/medical_glossary.json`: the term line in the Telugu/Hindi prompts, `fix_terms()` for known-wrong words in AI answers, `known_wrong()` for tests |
| `providers.py` | `GeminiProvider`, `GroqProvider`, `ProviderPool` (lanes, cooldowns, diagnostics for health), `build_pool()` |
| `quota.py` | Reads Gemini `RESOURCE_EXHAUSTED` details and Groq rate-limit headers; Pacific midnight helper; short tags like `location_not_supported` |
| `limits.py` | `RateLimiter` (per-IP), `ProviderBudget` (RPM/RPD/TPM/TPD), `Conservative` factor, `IpHasher`, `TTLCache` |
| `store.py` | `MemoryStore` and `UpstashStore` (REST pipeline, key allow-list, TTLs, 0.3 s timeout, fail-open, daily command cap) |
| `rag.py` | `PassageIndex` (FAISS + passages), `FastEmbedQueryEmbeddings`, `MedlinePlusRetriever` (LangChain), `VerifierKB` for the verifier |
| `lang.py` | Offline Telugu/Hindi to English word lists, `needs_translation()`, translated notices (`notice()`) |
| `schemas.py` | API contract v1 models: `ChatRequest`, `Context`, `ChatResponse`, `Health` |
| `settings.py` | `HostedSettings` from environment and `backend/.env`, key-shaped redaction patterns |
| `build_index.py` | `python -m medbridge.hosted.build_index` rebuilds the index; `--fetch-model` only downloads the query model (Render build step) |
| `index/index.faiss` | Committed FAISS index of 376 passage vectors (384 dimensions) |
| `index/passages.json` | The passage texts with id, url, title, section |
| `index/meta.json` | Model name, dimensions, counts and `corpus_sha1`, checked by tests |
| `__init__.py` | Empty package marker |

## `backend/medbridge/` (shared and legacy)

| File | What it does |
|---|---|
| `__init__.py` | Package docstring and `__version__ = "1.0.0"` |
| `config.py` | Legacy settings (`LLM_PROVIDER`, Ollama/OpenAI, Chroma index, `CORS_ORIGINS`) and `DATA_DIR` used by both APIs |
| `safety.py` | Core emergency and scope rules in English, Telugu and Hindi script; reused by the hosted API |
| `models.py` | Pydantic models for the legacy API |
| `main.py` | Legacy FastAPI app under `/api` (not deployed) |
| `cli.py` | `python -m medbridge.cli build-index | ask | report` for the legacy stack |
| `family.py` | Fictional family dashboard, timeline and doctor questions built from the sample PDFs |
| `i18n/__init__.py` | `t(key, lang)` over `data/i18n.json`; used by both APIs |
| `agent/graph.py` | Legacy LangGraph agent: extract, retrieve, safety, generate, verify, translate, respond |
| `agent/verify.py` | Citation verifier: removes sentences without a valid, supporting citation. Reused by the hosted API |
| `agent/writer.py` | `ExtractiveWriter`: picks cited sentences from sources; used by the hosted fallback and CI |
| `agent/translate.py` | Telugu/Hindi helpers and script sanity checks |
| `knowledge/store.py` | Legacy Chroma store; also `load_chunks()`, `Hit` and `tokens()` used by the hosted index and tests |
| `llm/providers.py` | Legacy providers: offline, Ollama, any OpenAI-compatible endpoint |
| `medicines/sources.py` | RxNav, openFDA and MedlinePlus Connect clients with cache |
| `medicines/assistant.py` | Medicine view with sources and label interactions; removes dose sentences |
| `reports/extract.py` | Server-side PDF text and OCR, in memory |
| `reports/parse.py` | Line parser for test, value, flag, unit, range |
| `reports/catalog.py` | Lab test catalog lookups (`data/lab_catalog.json`) |
| `reports/analyze.py` | Extraction plus parsing, quality checks and explanations |
| `agent/__init__.py`, `knowledge/__init__.py`, `llm/__init__.py`, `medicines/__init__.py`, `reports/__init__.py` | Package markers |

## `backend/tests_hosted/` (hosted API tests, CI job "Hosted API")

| File | What it covers |
|---|---|
| `conftest.py` | Blanks `GEMINI_API_KEY` and `GROQ_API_KEY` and turns warm-up off, so real keys never reach tests |
| `helpers.py` | `FakeProvider`, app factories |
| `fake_upstash.py` | In-process fake of the Upstash REST `/pipeline` (INCRBY, EXPIRE, MGET, SET EX) |
| `test_contract.py` | Response shapes, health, validation, input size limits |
| `test_safety_hosted.py` | Emergencies and refusals in five language styles never reach a model |
| `test_failover.py` | Gemini to Gemini fallback to Groq to retrieval; report context goes to Groq only |
| `test_budgets.py` | RPM/RPD/TPM/TPD budgets, Pacific-day reset, translated notice when all are used up |
| `test_quota_handling.py` | Gemini and Groq quota signals, cooldowns, header sync, "AI is resting", never a 500, health diagnostics |
| `test_postcheck.py` | Citation, number and forbidden-advice checks |
| `test_multilingual_grounding.py` | Correct Telugu/Hindi answers pass the source check (digits for number words, Indic digits, names in script, page-level citations, `[1-2]`), and wrong numbers, invented number words, bad citations, uncited claims and forbidden advice are still removed |
| `test_followups_window.py` | 4, 5 and 7-turn follow-up chains in English, Telugu and Hindi ("and for my mother?"): topic kept, `<follow_up_of>` in the prompt, who-should-be-tested passage among sources, cited answer even when the model says NOT_FOUND, no diagnosis |
| `test_terminology.py` | Glossary covers the key terms and is in the prompts; no known-wrong term in summaries and fixed texts; "वैट" corrected in an AI answer; 422 for malformed JSON has a message and no byte offset |
| `test_privacy_secrets.py` | Scrubbing, what reaches the model, key handling, repository secret scan, `sync: false` in render.yaml |
| `test_limits_cors.py` | Per-IP limits, cache, CORS |
| `test_store_restart.py` | Durable counters survive a restart, key allow-list and TTLs, fail-open to conservative limits |
| `test_rag_multilingual.py` | Index matches the corpus (376 / 52, up to date), retrieval quality, no-key answers in three languages |
| `test_memory.py` | Starts real uvicorn and fails above 450 MB RSS |
| `__init__.py` | Package marker |

## `backend/tests/` (legacy tests, CI job "Backend")

| File | What it covers |
|---|---|
| `conftest.py` | Forces `LLM_PROVIDER=offline` and cached medicines |
| `test_api.py` | Legacy `/api` endpoints |
| `test_agent.py` | Cited answers, translation checks, report-linked answers |
| `test_safety.py` | Emergency and scope rules |
| `test_parse.py` | Range and line parsing |
| `test_reports.py` | Report extraction and analysis on the samples, including OCR (needs Tesseract) |
| `test_medicines_family.py` | Medicine view without doses, family dashboard and doctor questions |
| `test_topics.py` | `data/topics.json`: exactly 52 summaries, English built from its own page, citations and correct script in Telugu/Hindi |
| `__init__.py` | Package marker |

## `backend/evals/` and `backend/scripts/`

| File | What it does |
|---|---|
| `evals/cases.json` | Hand-written evaluation set (grounded, out of scope, emergencies, refusals, false alarms, made-up claims) |
| `evals/run_evals.py` | `python -m evals.run_evals --provider offline --min-pass` in CI; fails on any missed emergency or false alarm |
| `scripts/eval_live.py` | Live evaluation against a running API with keys (not in CI); writes `docs/eval/results-live.json` |

## `scripts/` (repository root, Python helpers)

| File | What it does |
|---|---|
| `fetch_medlineplus.py` | Downloads the public-domain MedlinePlus pages listed in `LAB_TESTS` and `HEALTH_TOPICS` into `data/corpus/medlineplus.jsonl` |
| `fetch_medicines.py` | Refreshes `data/cache/medicines/<name>.json` |
| `make_samples.py` | Generates the synthetic sample PDFs and PNGs from `data/samples/family.json` |
| `parity_reference.py` | Writes `frontend/scripts/parity-reference.json` from the Python code |
| `record_demo.py` | Records real backend outputs (assistant answers, sample OCR) for the browser demo |
| `e2e-server.sh` | Starts the legacy backend serving the built UI. Not used by the current CI or Playwright configs |

## `docker/`

| File | What it does |
|---|---|
| `api.Dockerfile` | Legacy API image (Python 3.12 slim, Tesseract) |
| `frontend.Dockerfile` | Builds the UI with Node 22 and serves it with nginx |
| `nginx.conf` | nginx site: static files, `/api/` proxied to the `api` container |

## `data/` (content the app and tests read)

| Path | What it is |
|---|---|
| `data/corpus/medlineplus.jsonl` | 376 MedlinePlus sections from 52 pages; the knowledge base |
| `data/topics.json` | Short cited summaries of the 52 pages in English, Telugu and Hindi, with aliases |
| `data/lab_catalog.json` | Lab tests: names, aliases, units, plausible ranges, plain descriptions |
| `data/i18n.json` | Answer and safety strings in three languages (used by Python and the browser engine) |
| `data/glossary_terms.json` | Telugu/Hindi words to English search terms |
| `data/medical_glossary.json` | Key medical terms (cholesterol, LDL, HDL, fat, blood sugar, HbA1c, haemoglobin, thyroid, kidney, liver, blood pressure, dose, side effect) in English, Telugu and Hindi, with known-wrong words and their fixes; used in the AI prompt and in tests. Not reviewed by a medical translator |
| `data/medicine_terms.json` | Terms to find one medicine mentioned in another's label |
| `data/cache/medicines/*.json` | Saved medicine lookups (nine medicines) |
| `data/samples/family.json` | The fictional Rao family |
| `data/samples/reports/*` | Synthetic PDFs and PNGs, each marked "SYNTHETIC SAMPLE" |
| `data/recorded/assistant-recorded.json`, `data/recorded/ocr/*.json` | Recorded outputs for the demo |

## `docs/`

| Path | What it is |
|---|---|
| `docs/backend.md` | Detailed hosted backend notes: pipeline, budgets, quota handling, Upstash, Render steps, live evaluation |
| `docs/frontend-v2.md` | Frontend layout and privacy model |
| `docs/eval/*.json`, `*.jsonl` | Offline, Ollama and live evaluation results |
| `docs/screenshots/*.png` | README screenshots (demo family only) |
| `docs/handover/` | This handover set |

## VS Code helpers added with the handover

| File | What it does |
|---|---|
| `.vscode/extensions.json` | Recommended extensions |
| `.vscode/launch.json` | Debug the backend (uvicorn), the hosted tests, the Vite dev server and a browser |
| `.vscode/settings.json` | Python interpreter in `backend/.venv`, LF line endings, ruff and ESLint wiring |
