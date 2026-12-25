# Files, one by one

> MedBridge AI is an educational portfolio project, tested with synthetic data only. It is not clinically validated and it is not medical advice.

Every tracked source file, grouped by folder, with one or two lines on what it does. Paths are from the repository root.

This page has two parts. **Part 1** (below) is the v1.1.1 app that is live (on 2026-12-19) and the files it shares with the SaaS. **[Part 2](#part-2-the-saas-m1-to-m10)** is the SaaS: the API in `backend/medbridge/saas/`, migrations `db/migrations/0001` to `0044`, the workspaces in `frontend/src/saas/`, their tests, the operator scripts, the Blueprints and the CI jobs. Both parts describe the batch build `1a35c3e` (branch `saas-m10-final`). `frontend/src/app/` is frozen at `6bd029c` (zero diff), so its Part 1 entries stay correct for the SaaS branches too.

Generated folders (`node_modules/`, `frontend/dist*/`, `frontend/public/demo-data/`, `frontend/public/ocr/`, `backend/.fastembed_cache/`, `test-results/`) are not tracked and are listed only where they matter.

# Part 1: v1.1.1 and shared files

## Repository root

| File | What it is |
|---|---|
| `README.md` | Public project page: problem, features, architecture, privacy, tests, cost, known limitations, run commands |
| `LICENSE` | MIT License, copyright 2026 Ramakrishna Chepuri |
| `.gitignore` | Ignores Python caches, `.venv/`, every `.env` except `.env.example`, `node_modules/`, build outputs, copied demo data and OCR files, Playwright output |
| `.env.example` | Settings for the **legacy** local backend (`LLM_PROVIDER`, Ollama/OpenAI-compatible settings, `LIVE_MEDICINE_APIS`). Placeholders only |
| `render.yaml` | Render Blueprint for the v1.1.1 hosted API `medbridge-api` (branch `main`): free plan, `region: singapore`, build and start commands, health check path, non-secret env values, secrets declared `sync: false` |
| `requirements.txt` | Pinned Python packages for the legacy backend (Chroma, LangGraph, pdfplumber, pytesseract) |
| `requirements-dev.txt` | `requirements.txt` plus pytest, ruff and the corpus/sample generators (beautifulsoup4, lxml, reportlab). Used by CI job "Backend" |
| `docker-compose.yml` | Legacy full stack: API with Tesseract plus the UI behind nginx on http://localhost:8080 |
| `.nvmrc` | Node major version (`22`) for nvm / nvm-windows / fnm; matches CI. `frontend/package.json` also declares `"engines": {"node": ">=22.13.0"}` |
| `CHANGELOG.md` | Release notes for v1.0.0 to v1.1.1 and the SaaS milestone branches. The M10 batch is summarised in [RELEASE-NOTES-M10.md](RELEASE-NOTES-M10.md) |
| `.dockerignore` | Keeps `node_modules`, build output, Playwright output and caches out of every Docker build context |
| `.env.saas.example` | Placeholders for `docker-compose.saas.yml` (copy to `.env.saas`, which git ignores). No values |
| `docker-compose.saas.yml` | SaaS review stack on any machine: PostgreSQL 16, the API and the static workspaces behind nginx. Host-neutral twin of `render.review.yaml` ([PROVIDER-SWITCH.md](PROVIDER-SWITCH.md)) |
| `render.review.yaml` | Render Blueprint of the invite-only review site: `medbridge-review-api`, `medbridge-review-web` (one site, `/api/*` rewritten to the API) and `medbridge-review-db`, all free, branch `saas-review` ([REVIEW-DEPLOY.md](REVIEW-DEPLOY.md)) |
| `render.production.yaml` | Render Blueprint of SaaS production: `medbridge-saas-api` and `medbridge-web`, free, auto deploy off, every integration flag pinned off, branch `saas-production` (created by Hark from the approved SHA at cutover, [PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md)) |
| `requirements-saas.txt` | Pinned runtime packages of the SaaS API (FastAPI, uvicorn, psycopg, py_webauthn and the rest). What the review and production Blueprints install |
| `requirements-saas-dev.txt` | `requirements-saas.txt` plus the test and lint tools (includes `requirements-dev.txt`). Used by the SaaS CI jobs and local setup ([SETUP-VSCODE.md](SETUP-VSCODE.md)) |

## `.github/workflows/` and `.github/actions/`

| File | What it does |
|---|---|
| `ci.yml` | The full test run. Triggers: push to `main` and the SaaS milestone branches listed under `on.push`, pull requests, and by hand (workflow_dispatch). A branch that is not in that list, such as `saas-m10-final`, runs CI only when started by hand or through a pull request. 21 jobs, 25 runs once the two matrices expand. The job list is in [CI jobs](#ci-jobs-githubworkflowsciyml) in Part 2 |
| `pages.yml` | Runs on push to `main` and by hand. Builds `frontend` with `npm run build:demo`, `DEMO_BASE_PATH=/` and `VITE_API_BASE` set to the Render URL (line 43), then deploys `frontend/dist-demo` to GitHub Pages |
| `review-export.yml` | Review database export on a schedule (21:30 UTC daily) and by hand: encrypted artifacts kept 7 days; warns 9 and 3 days before the free review database expires (repository variable `REVIEW_DB_CREATED`). Never on push or pull request (`tests_render/test_review_workflows.py`) |
| `review-health.yml` | Read-only health check of the review site twice a day (04:15 and 12:15 UTC) and by hand; skips itself until the repository variables `REVIEW_WEB_URL` and `REVIEW_API_URL` are set |
| `review-restore.yml` | By hand only: restores a `review-export` artifact into a NEW, empty review database after you type `RESTORE` |
| `.github/actions/playwright-browsers/action.yml` | Shared step: installs the Playwright browsers and their apt packages with a free `actions/cache` |

## `frontend/` config files

| File | What it is |
|---|---|
| `frontend/package.json` | npm scripts (`dev`, `build`, `build:demo`, `lint`, `typecheck`, `parity`, `test:unit`, `test:e2e:v2`, `build:remote-test`, `test:e2e:remote`, `test:e2e:live`, `ux:audit`) and dependencies |
| `frontend/package-lock.json` | Exact versions for `npm ci` |
| `frontend/index.html` | The v1.1.1 app page Vite builds from. In the production build (`build:demo`, `VITE_ROOT_LANDING=1`) it is rewritten at build time into the MedBridge landing page (`src/build/rootLanding.ts`, owner decision D1 of 2026-12-20) |
| `frontend/records/index.html` | The same v1.1.1 app (`src/main.tsx`) at the unlisted page `/records/`, noindex (D1, 2026-12-20): where the device records open on production |
| `frontend/vite.config.ts` | Base path (`/` in every build since v1.1.0; override with `DEMO_BASE_PATH` when `VITE_DEMO=1`), React and Tailwind plugins, dev server on port 5173 with a `/api` proxy to `API_URL` or `http://127.0.0.1:8000` |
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
| `main.tsx` | Loads the bundled fonts and CSS, mounts `<App />`. In the SaaS batch build it has one guarded branch: an address with `#v=<code>` loads the public prescription check page (lazy chunk `saas/clinical/verifyEntry.tsx`) instead of the app; the check API answers 404 while `SAAS_FLAG_RX_PUBLIC_VERIFY` is off |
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
| `pages-fallback.mjs` | Copies `index.html` to `404.html` so a mistyped link on the site still opens the app (in the production build the root and so `404.html` are the landing page; on GitHub Pages, v1.1.1, it is the app, which is how `/records/` still opens there after a DNS rollback) |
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
| `docs/v1/backend.md` | Detailed hosted backend notes: pipeline, budgets, quota handling, Upstash, Render steps, live evaluation |
| `docs/v1/frontend-v2.md` | Frontend layout and privacy model |
| `docs/eval/*.json`, `*.jsonl` | Offline, Ollama and live evaluation results |
| `docs/screenshots/*.png` | README screenshots (demo family only) |
| `docs/handover/` | This handover set |

## VS Code helpers added with the handover

| File | What it does |
|---|---|
| `.vscode/extensions.json` | Recommended extensions |
| `.vscode/launch.json` | Debug the backend (uvicorn), the hosted tests, the Vite dev server and a browser |
| `.vscode/settings.json` | Python interpreter in `backend/.venv`, LF line endings, ruff and ESLint wiring |

# Part 2: the SaaS (M1 to M10)

Everything below is new with the SaaS (milestones M1 to M10, batch build `1a35c3e`). It runs beside v1.1.1: the SaaS API is `medbridge.saas.app` (routes under `/api/v2`), the v1 API (`medbridge.hosted`, `/api/v1`) is unchanged, and the SaaS web pages are separate HTML entry points next to the frozen v1.1.1 `index.html`. How the parts fit together: [ARCHITECTURE.md](ARCHITECTURE.md). Every route: [API.md](API.md). Every setting and flag: [SAAS-ENV.md](SAAS-ENV.md).

## CI jobs (`.github/workflows/ci.yml`)

21 jobs. Two use a matrix (`e2e-review-session` 2 runs, `e2e-review-samesite` 4 runs), so a full CI run shows **25 jobs**. The two newest jobs, `e2e-review-m10final` and `e2e-saas-tablets`, were split out in `1a35c3e` after CI #213 hit the 25 and 30 minute job limits (same tests, no timeout change).

| Job id | What it runs | Time limit |
|---|---|---|
| `backend` | v1 legacy backend: ruff, `pytest -v` (`backend/tests`, with OCR), offline evals, parity reference up to date | 25 min |
| `backend-hosted` | v1 hosted API exactly as Render installs it: ONNX model, ruff, `pytest tests_hosted` | 15 min |
| `saas-backend` | SaaS on PostgreSQL 16 as a superuser: ruff on `medbridge/saas` and `tests_saas`, then `pytest tests_saas` in two steps (AI safeguards, providers, security, audit, admin security, adapters, integrations first; the rest second) | 25 min |
| `saas-backend-nonsuperuser` | `pytest tests_saas` again with a `LOGIN CREATEROLE CREATEDB NOSUPERUSER NOBYPASSRLS` owner, like Render and Neon | 25 min |
| `frontend` | `npm run lint`, `typecheck`, `build` (with `check-bundle.mjs`), `build:demo`, `parity`, `test:unit` (Node checks and vitest) | 15 min |
| `e2e` | Playwright v1 app part 1: Chromium, Pixel 7, Firefox (APIs mocked) | 30 min |
| `e2e-v2-webkit` | Playwright v1 app part 2: WebKit, iPhone 13, iPad | 30 min |
| `e2e-remote` | v1 remote contract suite and the sandboxed single-file preview on six browsers | 30 min |
| `e2e-saas` | SaaS workspaces part 1 (`playwright.saas.config.ts`, mocked API and PGlite demo environment): Chromium, Pixel 7 | 30 min |
| `e2e-saas-tablets` | SaaS part 6, same specs: iPad-size Chromium and an Android tablet (new in `1a35c3e`) | 30 min |
| `e2e-saas-firefox` | SaaS part 5: Firefox, and Firefox with form history on | 30 min |
| `e2e-saas-webkit` | SaaS part 2: WebKit, plus the fixed clocks and zones projects `tz` and `tz-mobile` | 30 min |
| `e2e-saas-tablet` | SaaS part 3: iPad | 30 min |
| `e2e-saas-iphone` | SaaS part 4: iPhone 13 | 30 min |
| `render-yaml` | `pytest tests_render`: the Blueprints stay free, hold no secret, keep their settings; review workflows; production scripts | 10 min |
| `backup-roundtrip` | Review backup round trip: TLS only, read-only backup login, encrypted `pg_dump`, restore into a fresh PostgreSQL 16, compare table counts | 20 min |
| `docker` | Builds `saas-api` and `saas-web` images, `docker compose up`, `/api/v2/health`, smoke test | 25 min |
| `e2e-review` | Review build against a real local API in review mode (`npm run test:e2e:review`): `review.spec.ts` on six browsers, then `signin`, `farah`, `booking`, `auth-screens`, `uat-fixes`, `docfix` on the browsers the script names | 25 min |
| `e2e-review-m10final` | M10 final review specs (`npm run test:e2e:review:m10final`): `integ` on Chromium, Firefox and Pixel 7, `legacy-audit` on Chromium and Firefox, `rx-notify` on Chromium, Pixel 7 and Firefox (new in `1a35c3e`) | 25 min |
| `e2e-review-session` | Session persistence after reload, matrix `one-site` and `cross-site`, Chromium and Firefox | 25 min |
| `e2e-review-samesite` | Safari same-site layouts, matrix: same-origin on Chromium, Firefox and WebKit, and cross-site TLS on all three | 25 min |

## Frontend entry pages and config (SaaS)

| File | What it is |
|---|---|
| `frontend/patient.html` | Patient workspace page (also where Continue with Google returns, `SAAS_GOOGLE_SIGNIN_REDIRECT_URI`) |
| `frontend/family.html` | Family workspace page |
| `frontend/doctor.html` | Doctor workspace page |
| `frontend/admin.html` | Clinic admin (`#clinic`) and platform admin (`#platform`) workspace page |
| `frontend/welcome.html` | Landing page, Terms of Use (`#terms`) and Privacy Notice (`#privacy`); in the production build the site root is the same page (`src/build/rootLanding.ts`), with Sign in to the five workspaces and no Get started |
| `frontend/src/build/rootLanding.ts` | D1 (2026-12-20): turns the root `index.html` into the landing page in the production build (noindex) and names `/records/` |
| `scripts/rollback/records-redirect.html` | D1: on the rollback branch `rollback-v111-prod` it is `frontend/public/records/index.html`, forwarding `/records/` to the v1.1.1 root |
| `frontend/e2e-saas/saas-m10-rootlanding.spec.ts` | D1: the root is the landing page (no v1.1.1 form, no link to it), sign in to the five workspaces, `/records/` opens the device records, noindex, the Rx check at `/#v=`, layout at three sizes |
| `frontend/gcal/callback/index.html` | Google Calendar connect return page (`/gcal/callback/`) |
| `frontend/vite.config.ts` | Besides the v1 settings: builds the six pages above plus `index.html`, defines `__DEMO_ENV__` and `__REVIEW_ENV__`, writes the CSP meta tag, emits the app-shell service worker, and in the review build makes the root the common sign-in page; builds `records/index.html` (the v1.1.1 app at `/records/`) and, in the production build, makes the root the landing page (`__ROOT_LANDING__`) |
| `frontend/playwright.saas.config.ts` | SaaS suite (`e2e-saas`) against the production patient build and the PGlite demo environment; projects chromium, mobile, firefox, firefox-formfill, webkit, iphone, tablet, tablet-chromium, android-tablet, tz, tz-mobile |
| `frontend/playwright.review.config.ts` | Review suite (`e2e-review`) against `dist-review` and a real local API; one worker; snapshots and restores the database per test |
| `frontend/playwright.sandbox.config.ts` | Single-file preview inside a sandboxed iframe (`e2e-sandbox`) |
| `frontend/e2e-firefox.ts` | Firefox launch preferences shared by every Playwright config (form history off except in `firefox-formfill`) |

## `frontend/src/` outside `app/` (SaaS and shared build code)

| Path | What it does |
|---|---|
| `src/demoenv.ts`, `src/reviewenv.ts` | Build flags `__DEMO_ENV__` and `__REVIEW_ENV__`; other builds drop the demo-only and review-only code |
| `src/build/csp.ts` | The Content Security Policy written into each page at build time (tests in `csp.test.ts`) |
| `src/build/reviewHtml.ts` | Review build only: the root becomes the common sign-in page; static admin alias pages |
| `src/build/swPlugin.ts` | Emits `/sw.js`, the SaaS app-shell service worker, with its precache list (tests in `swPlugin.test.ts`) |
| `src/demo-env/` | The demo environment: a PostgreSQL database in the browser (PGlite in a worker) that runs the same migrations and seed, a role switcher and the demo banner. Never in the production patient bundle (`scripts/check-bundle.mjs`) |
| `src/v111-fixture/` | Test fixture only: the v1.1.1 data layer as released (tag `v1.1.1`), so unit tests prove a v1.1.1 build reads what the SaaS leaves on a device |
| `src/e2eIsolation.test.ts` | Guards that every in-browser Playwright suite starts each test with fresh state |

## `frontend/src/saas/` (the five workspaces)

169 source files and their `*.test.ts` vitest files. By folder:

| Folder | What it holds |
|---|---|
| `src/saas/` (top level) | Page entry (`entry.tsx`), `WorkspaceApp.tsx` and `WorkspaceView.tsx` (which workspace to draw), sign-in screens (`CommonSignIn.tsx`, `ReviewSignIn.tsx`, `signin-entry.tsx`, `signinRoutes.ts`), the shared HTTP client (`http.ts`, `networkError.ts`), the review banner and the string context |
| `shell/` | The workspace frame: header, navigation (`navConfig.ts`, two levels), phone bottom bar, role badge, other devices, account security, date and zone formatting (`format.ts`, `zone.ts`), charts, icons |
| `ds/` | Design system: burgundy and white tokens, components, initials avatars, icon paths |
| `ui/` | Small shared parts: fields, press and hold, reveal |
| `auth/` | Account screens (register, verify, forgot, recovery), `StepUp.tsx`, `SetupAccount.tsx` (first owner account), the "Sign-in and calendar" dialog (`AccountExtras.tsx`), Continue with Google by redirect (`googleRedirect.ts`), Calendar callback, email link handling (`emailLink.ts`) |
| `patient/` | Patient workspace: records, Ask MedBridge (`askLibrary.ts`, `askLocal.ts`), medicines, visit preparation, data rights and delete flows, the v1.1.1 restore parts |
| `patient/v2/` | The redesigned patient screens: Home, Visits, Records, Sharing, Privacy, Profile, prescription email setting |
| `patient/reports/` | Reports read on the device (PDF, photo, camera), review, trends |
| `family/` | Family workspace |
| `clinical/` | Doctor workspace: visits, notes, prescriptions, `rxPdf.ts` (one PDF generator for doctor and patient), withdraw and replace, the public check page (`VerifyPage.tsx`, `verifyEntry.tsx`) |
| `admin/` | Clinic admin and platform admin workspaces (`AdminWorkspace.tsx`), clinic insights, invitations, activity log words in EN, TE and HI |
| `landing/`, `legal/` | Landing page; Terms of Use and Privacy Notice in EN, TE and HI (`legalText.ts`, the source of `docs/legal/*-DRAFT.md`) |
| `legacy/` | "Records on this device": import of what v1.1.1 left in the browser |
| `offline/` | Offline banner, offline Ask, the service worker core (`swCore.ts`) |
| `voice/` | Voice input and read aloud |

## `frontend/scripts/` (added for the SaaS)

| File | What it does |
|---|---|
| `check-bundle.mjs` | Build guard: the production patient bundle must not contain role switching, the demo banner or the in-browser database |
| `pglite-assets.mjs` | Copies the PGlite runtime files into `src/demo-env/pglite-assets/` (generated, not committed) |
| `embed-demo-data.ts` | Vite plugin for the single-file preview: embeds the demo data files |
| `legal-drafts.ts` | Writes `docs/legal/TERMS-DRAFT.md` and `PRIVACY-DRAFT.md` from `src/saas/legal/legalText.ts` |
| `rollback-rehearsal.mjs` | Local rollback rehearsal on one site (with `scripts/rollback/`) |

## `frontend/e2e-saas/`, `e2e-review/`, `e2e-sandbox/` (Playwright)

| Path | What it covers |
|---|---|
| `e2e-saas/*.ts` (not specs) | Helpers: `mockApi.ts` (mocked `/api/v2`), `fakes.ts`, `clock.ts` (fixed clocks), `a11y.ts` (axe), `inView.ts`, `nav.ts`, `patient.ts` |
| `e2e-saas/saas-m1` to `saas-m9-*.spec.ts` | One spec per milestone track: M1 entry points, M2 clinical, M4 admin, M5 patient, M7 inventory, tasks, copy and accessibility, M8 Firefox form fill, M9 Ask voice, boot watchdog, offline, parity, reports, restore, tablet layout, time zones, ui2 layout |
| `e2e-saas/saas-m10-*.spec.ts` | M10: Phase 2 foundation, patient, family and doctor, admin, phone audit, Phase 4 accessibility, results in view, legacy records, final gaps, final UI |
| `e2e-review/fixtures.ts`, `global-setup.ts`, `creds.ts` | Review harness: database snapshot per test (`scripts/review-e2e-db.py`), review accounts, sign-in steps |
| `e2e-review/*.spec.ts` | Review site against a real local API: `review`, `signin`, `auth-screens`, `booking`, `farah`, `docfix`, `uat-fixes`, `session`, `samesite`, and the M10 final specs `integ`, `legacy-audit`, `rx-notify` (job `e2e-review-m10final`) |
| `e2e-sandbox/` | `server.mjs` serves the single-file preview inside a sandboxed iframe; `sandboxed-iframe.spec.ts` |

## `backend/medbridge/saas/` (the SaaS API)

Run: `uvicorn medbridge.saas.app:create_app --factory`. Every data request passes two walls: the API checks membership, permission, two-step sign-in and scope; PostgreSQL row level security checks again.

| File | What it does |
|---|---|
| `app.py` | API factory `create_app()`: mounts every route family, CORS, headers, health `/api/v2/health`; mounts review routes only with `SAAS_ENV=review` |
| `settings.py` | `SaasSettings` from the environment (`SAAS_*`), refusals per environment (dev, test, demo, review, prod) |
| `flags.py` | M10 feature flags, all off by default; bad values fail closed; production refuses a Google return page that is not a workspace page |
| `prod_guard.py` | Production start checks C1 to C9 (PROD-B1): secure cookies, origin, strong distinct keys, rate limits, password policy, step-up, no dev or review paths, no synthetic seed, registration rules |
| `db.py` | Per-request transaction with the row level security context (`SET LOCAL`) |
| `migrate.py` | `python -m medbridge.saas.migrate [--seed] [--reset]`: applies `db/migrations` (and `db/seed` with `--seed`, refused on production) once each; refuses a changed file (checksum drift) |
| `auth.py` | Sign-in engine (`AUTH_PROVIDER=local`): short access JWT, rotating refresh tokens with reuse detection, device revoke, authenticator codes |
| `tokens.py`, `totp.py`, `secretbox.py`, `fieldcrypt.py` | JWT and refresh tokens; RFC 6238 codes; AES-256-GCM for authenticator seeds (`SAAS_TOTP_KEY`) and for the `*_enc` columns (`SAAS_FIELD_KEY`); `open_lenient` for older rows |
| `cookies.py`, `client_ip.py` | Refresh token in an httpOnly cookie with a CSRF header; the caller's IP for sign-in limits without trusting a forged `X-Forwarded-For` |
| `accounts.py` | M10 accounts: email registration and verification, password sign-in with a risk-based second step, forgot password, lost authenticator recovery, email change, staff reset, Google and passkeys |
| `stepup.py` | Fresh identity check (5 minutes) before sensitive actions |
| `idtoken.py`, `oidc.py` | Continue with Google: ID token checks; the redirect flow (code, PKCE S256, state, nonce; migration 0040) |
| `passkeys.py` | Passkeys (WebAuthn) on py_webauthn |
| `links.py`, `mailer.py` | Every email link names a workspace page, never the site root; account and appointment email (`SAAS_EMAIL_SENDER` none, resend or capture), with only a code or link |
| `bootstrap.py` | `python -m medbridge.saas.bootstrap create-owner` and `new-setup-link`: the first platform admin on production, one time, owner-run |
| `verification.py` | D5, off by default: the read-only MedBridge Verification Clinic on production ([PRODUCTION-VERIFICATION-ACCOUNTS.md](PRODUCTION-VERIFICATION-ACCOUNTS.md)) |
| `review.py`, `review_farah.py` | Review environment only: invite-only synthetic accounts with password and authenticator; the single-use enrolment for the sixth account |
| `clinical.py`, `clinical_ai.py` | Doctor workspace routes (visits, notes, prescriptions, checks); transcriber and note draft adapters (mock by default) |
| `rxnotify.py` | Signed prescription: patient notice, secure email link, PDF check code, public check, Resend webhooks, withdraw and replace routes |
| `admin.py` | Clinic admin and platform admin routes over the `adm_*` database functions, including feature requests (migration 0016) |
| `patient.py`, `restore.py` | Patient and family routes over `pt_*` and `fam_*` functions; the v1.1.1 features restored in M9 (medicines, profiles, data rights) |
| `scheduling.py` | Join consultation, optional Google Calendar and Meet sync, booking emails, "Delete my data" list |
| `ask_library.py`, `emergency.py` | Ask MedBridge for patients from the MedlinePlus library; emergency numbers by country (`data/emergency.json`) |
| `audit_verify.py` | Independent check of the audit hash chain |
| `adapters.py`, `integrations_api.py` | M4 adapters (email, refunds) and the M6 integration routes, which fail closed with `adapter_unavailable` |
| `integrations/` | One adapter per kind, chosen by environment: `ai.py` (AI chain), `calendar.py` (.ics), `email.py` (outbox, smtp), `esign.py` (document seals, not a legal signature), `fhir.py` (FHIR R4 JSON export), `gcal.py` and `gcal_fake.py` (Google Calendar and its test fake), `health_info.py`, `maps.py` (OpenStreetMap links), `messaging.py` (mock only), `notify.py` (in-app notices), `pdf.py` (built-in PDF writer), `video.py` (room links) |
| `__init__.py` | Package docstring |

## `backend/tests_saas/` and `backend/tests_render/`

`tests_saas` (CI jobs `saas-backend` and `saas-backend-nonsuperuser`) needs a real PostgreSQL 16 (`SAAS_TEST_ADMIN_URL`); `conftest.py` builds one template database per run from `db/migrations` and `db/seed` and gives each test a copy. Helpers: `m10_support.py` (flags on, a local fake Google issuer), `access_support.py` (production-shaped app, fake Resend).

| Files | What they cover |
|---|---|
| `test_schema_rls.py`, `test_access.py`, `test_nonsuperuser_owner.py`, `test_m9_cross_tenant.py`, `test_m9_membership_rls.py` | Schema, migrations, the row level security matrix, API and database walls together, non-superuser owner, cross-tenant isolation on every table |
| `test_auth.py`, `test_security.py`, `test_m9_client_ip.py`, `test_m9_cors_frontend.py`, `test_m9_session_persistence.py`, `test_m9_samesite_rewrite.py` | Sign-in, tokens, limits, headers, redaction, CORS, cookies and session after reload |
| `test_audit_immutability.py`, `test_field_encryption.py`, `test_backup_coverage.py` | Audit log cannot be changed; encrypted columns; the backup login reads every table |
| `test_clinical.py`, `test_ai_safeguards.py`, `test_providers.py`, `test_m10_docfix_record.py` | Doctor workspace, AI safeguards and providers |
| `test_admin.py`, `test_admin_security.py`, `test_m7_roles.py`, `test_adapters.py` | Clinic and platform admin, authorisation fuzzing, roles, M4 adapters |
| `test_patient.py`, `test_m9_restore_*.py`, `test_m9_reports.py`, `test_m9_ask_*.py`, `test_m9_parity_ask.py`, `test_m9_int_*.py`, `test_m9_booking_no_duplicates.py`, `test_m9_tz.py`, `test_m9_revoke_backup.py` | Patient and family, restored v1.1.1 features, Ask MedBridge, bookings, time zones, revocations through a restore |
| `test_integrations.py`, `test_integrations_api.py` | Every M6 adapter contract and route |
| `test_review_env.py`, `test_review_farah.py` | Review environment |
| `test_m10_*.py` | M10: accounts, flags, step-up, Google and passkeys, Google redirect and return page, Calendar reconnect, email links and scheduling, legacy import, Phase 1 fixes, final gaps, legacy audit, unreadable profile values, prescription notice, withdraw and replace, patient onboarding gate, bootstrap, sign-in with registration off |
| `test_prod_auth_guard.py`, `test_prod_blueprint_api.py`, `test_prod_local_auth.py` | Production start checks C1 to C9 and the production Blueprint against the API |

`tests_render` (CI job `render-yaml`, needs only `pyyaml` and `pytest`):

| File | What it covers |
|---|---|
| `test_render_review_yaml.py`, `test_render_review_samesite.py` | Review Blueprint stays free, holds no secret, runs as one site |
| `test_render_production_yaml.py` | Production Blueprint stays free, holds no secret, pins every flag off, cannot deploy over v1.1.1 or the review |
| `test_review_migration_drift.py`, `review_applied.sha256` | Every migration and seed the review database already applied stays byte for byte the same |
| `test_review_scripts_tls.py`, `test_review_workflows.py` | Review scripts refuse plain connections; review workflows run only by hand or on a schedule |
| `test_prod_scripts.py` | `scripts/prod` connection rules, HMAC tags, retention, refusals |
| `test_live_privacy_patch_guard.py` | The SaaS lineage keeps the live v1.1.1 privacy patch |

## `db/` (PostgreSQL 16)

The API applies these itself at start (`migrate --seed` on review, `migrate` on production). Forward only; an applied file is never edited (checksum drift is refused). Numbers 0025, 0026, 0032 to 0034, 0036 to 0039 and 0042 are unused (parallel track ranges). After 0044 the schemas `mb`, `mb_auth` and `mb_meta` hold **87 tables** (still 87 after 0045, 0048 and 0051, which add no table).

| File | What it does |
|---|---|
| `migrations/0001_core_schema.sql` | Core schema (41 tables): organisations (`tenants`), users, roles and permissions, memberships, plans and flags, patients, consents, family links, access grants, emergency access (`break_glass_sessions`), clinics, doctors, schedules, slots, appointments, visits (`encounters`), notes, prescriptions, reports, payments, audit log, with row level security |
| `migrations/0002_auth.sql` | Sign-in store for `AUTH_PROVIDER=local` |
| `migrations/0003_rbac_consent_guards.sql` | Permission matrix, consent notices, consent and family link guards |
| `migrations/0004_clinical.sql` | Clinical workspace: visits, recording consent, transcripts (no raw audio), note versions, prescriptions |
| `migrations/0005_totp_secret_encryption.sql` | Authenticator secrets encrypted at rest |
| `migrations/0006_audit_chain_v2.sql` | Audit hash chain v2 |
| `migrations/0007_problems_vitals_documents.sql` | Problem list, vitals, visit documents, issued prescriptions |
| `migrations/0008_simulation_flags.sql` | Simulated AI output is labelled and cannot be signed as is |
| `migrations/0009_synthetic_tenant_boundary.sql` | Synthetic and real organisations kept apart |
| `migrations/0010_nonsuperuser_owner.sql` | Works with a non-superuser owner (`mb_definer` role) |
| `migrations/0011_review_env.sql` | Review invite list and password plus authenticator sign-in |
| `migrations/0012_consent_notices_te_hi_review_marker.sql` | Telugu and Hindi consent notices, marked AI-written |
| `migrations/0013_clinic_admin_workspace.sql` | Clinic and admin workspace (`adm_*` functions, five tables) |
| `migrations/0014_patient_family_workspace.sql` | Patient and family workspace (`pt_*`, `fam_*` functions) |
| `migrations/0015_integration_outbox.sql` | Notification outbox for the adapters |
| `migrations/0016_feature_change_requests.sql` | A clinic asks for a feature change; one audit row per request, no new table |
| `migrations/0017_patient_report_review.sql` | Reports read on the device, reviewed and saved |
| `migrations/0018_membership_in_read_policies.sql` | Read policies also need an active membership |
| `migrations/0019_patient_medicines.sql`, `0020_patient_profiles.sql`, `0021_data_rights.sql` | M9 restore of v1.1.1 medicines, profiles and data controls |
| `migrations/0022_booking_key_one_request_at_a_time.sql` | One request at a time per booking key |
| `migrations/0023_single_delete_tombstones.sql`, `0024_revocation_records_restore_gate.sql` | Deletions and revocations survive a backup restore; a restored database stays sealed until replayed |
| `migrations/0027_timezone_clinic_day.sql` | One clock, named zones |
| `migrations/0028_directory_person_key.sql` | One directory card per doctor |
| `migrations/0029_m10_accounts_google_passkeys.sql` | M10 accounts, verification, recovery, Google, passkeys |
| `migrations/0030_m10_scheduling_video.sql` | Join consultation, optional Google Calendar and Meet |
| `migrations/0031_rx_notify.sql` | Prescription notice, public check, email link, delivery status (five tables) |
| `migrations/0035_m10_clinic_doctor_gaps.sql` | Cancel reasons, emergency access refusal, doctor pause, My hours, Home counts |
| `migrations/0040_m10_google_oidc.sql` | Google redirect sign-in states |
| `migrations/0041_m10_video_fallback.sql` | The doctor's own room link |
| `migrations/0043_m10_rx_withdraw_replace.sql` | Withdraw and replace a signed prescription; notice version 2026-12-rx2 |
| `migrations/0044_m10_access_fixes.sql` | Calendar reconnect marker; `rx_withdraw` with its own checks |
| `migrations/0045_uatfix_care_plan_once.sql` | UAT fix: an identical open follow-up on the same note is refused (trigger, serialised per note), and the doctor may remove a follow-up while the note is unsigned (DELETE grant and policy `cp_doctor_del`). No new table (87 tables unchanged) |
| `migrations/0048_uatfix_schedule_open_times.sql` | UAT fix: weekly hours and open times in one step (`adm_schedule_open_times`), remove a weekly session (`adm_schedule_remove`). Functions only, no new table (87 tables unchanged) |
| `migrations/0051_verification_writes.sql` | Production verification: `pt_listed(..., 'prod_verification')` lists only the synthetic verification doctor during the owner's write window. Function only, no new table (87 tables unchanged) |
| `seed/0001_synthetic.sql` to `seed/0006_platform_brand_name.sql` | Synthetic seed (review, tests, demo only; refused on production): people, clinical rows, admin settings, patient and family values, one seed clock, platform name "MedBridge platform" |
| `tests/rls_smoke.sql` | Row level security smoke test run by `tests_saas` |

## `scripts/` (review and production operator scripts)

| File | What it does |
|---|---|
| `review-local-api.sh` | Runs the SaaS API as `render.review.yaml` starts it, on a local or CI PostgreSQL 16 |
| `review-smoke.py` | Smoke test for any review deployment |
| `review-e2e-db.py` | Review e2e only: database snapshot and restore per test, older-shaped rows for the legacy audit |
| `review-dburl.sh` | TLS guard sourced by every database script |
| `review-backup-role.sql` | Creates the read-only backup login `mb_backup`; prints the table count it covers |
| `review-export.sh`, `review-verify-export.sh` | Encrypted export and its check without a database |
| `review-ledger.sh`, `review-replay.sh` | The restore ledger (deletions and revocations) and its replay into a restored database |
| `review-restore.sh`, `review-restore-seal.sql`, `review-roles.sql` | Restore into a new, empty database: roles first, sealed restore |
| `review-table-counts.sh` | Exact row count of every MedBridge table |
| `review-privilege-snapshot.sql` | One hash over every security setting, to compare before and after |
| `review-enrol-farah-value.py` | Makes the one-time value for the sixth review account, on the owner's computer |
| `review-tls-proxy.mjs`, `fake-resend.mjs` | Review e2e only: a local HTTPS proxy and a local fake of the Resend API |
| `prod/prod-db.sh` | Production connection rules (Neon, `verify-full`) |
| `prod/neon-owner.sql`, `prod/platform-tenant.sql`, `prod/neondb-cleanup.sql` | One-time Neon owner without BYPASSRLS; the platform organisation on a new production database (refuses any role but a plain owner of its database); the one-time repair after migrations ran on Neon's default `neondb_owner`/`neondb` (2026-12-20) |
| `prod/backup.sh`, `prod/verify-backup.sh`, `prod/restore.sh`, `prod/hmac_tag.py`, `prod/prune-backups.py` | Owner-run production backup, check, restore, tamper tag, retention ([PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md)) |
| `prod/rls-check.sql` | Read-only data protection check on production |
| `prod/post-production-checks.sh`, `prod/verification_pass.py` | Read-only checks over public HTTPS after a deploy (with D5, an authenticated read-only pass) |
| `prod/headers-smoke.mjs`, `prod/local_render_site.py`, `prod/rehearse-local.sh` | Local production rehearsal only |
| `rollback/one_site_server.py`, `rollback/rehearse-local.sh` | Local rollback rehearsal |
| `rollback/sw-retire.js` | Copied as `/sw.js` into a v1.1.1 build deployed back on the SaaS origin, to remove the SaaS service worker (gate G8) |

## `docker/` (SaaS)

| File | What it does |
|---|---|
| `saas-api.Dockerfile` | SaaS API image, same start as the review Blueprint |
| `saas-web.Dockerfile`, `nginx-saas.conf` | Review build served by nginx with the review headers, `/api` proxied to the API |
| `pg-init/01-owner.sh` | Creates a non-superuser owner like Render does |
| `compose.ci.yml` | CI-only override for the `docker` job |

## `docs/` (SaaS)

| Path | What it is |
|---|---|
| `docs/handover/` | This handover set; the index is [README.md](README.md). Release notes for the batch: [RELEASE-NOTES-M10.md](RELEASE-NOTES-M10.md). Taking over the source: [SOURCE-HANDOVER.md](SOURCE-HANDOVER.md) |
| `docs/legal/TERMS-DRAFT.md`, `PRIVACY-DRAFT.md` | Drafts of the Terms of Use and Privacy Notice, written from the app texts. Not reviewed by a lawyer |
| `docs/security/` | Client IP handling, dependency audit, Safari same-site, session persistence |
| `docs/saas-m1.md`, `docs/saas-m2.md`, `docs/providers.md`, `docs/security-backlog.md`, `docs/v2-prototype.md` | Earlier milestone notes, kept for history |
