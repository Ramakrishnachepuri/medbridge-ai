# MedBridge AI

**Lab reports and medicines, explained in simple English, Telugu and Hindi.**

> **Please read first.** MedBridge AI is an educational healthcare AI portfolio project built and tested with synthetic (made-up) data. It is not a clinically validated medical product, it is not a medical device, and nothing it shows is medical advice. It does not diagnose, prescribe or suggest doses. Please do not enter real names or real medical records. In an emergency call 108 or 112 in India, 911 in the US.

**Live app:** [medbridge.rsprsai.com](https://medbridge.rsprsai.com/) (no sign-up; press **Try the demo** to see a fictional family with sample reports)

> **v2.0 prototype (branch `v2.0-dev`, not deployed):** an interactive, clickable prototype of the next version (Consult a Doctor with a simulated booking, test-mode payment, consultation, signed e-prescription, mock email + OTP, reminders and follow-up; role dashboards; MedBridge Global for NRI families). Paid services are mocks behind provider interfaces and every feature is labelled Functional, Simulated or Requires future investment. See [docs/v2-prototype.md](docs/v2-prototype.md).

![Home screen with the six main actions](docs/screenshots/desktop-home.png)

## MedBridge SaaS documentation

The repository also holds the multi-tenant MedBridge SaaS (patients and families, doctors, clinics, platform team) in `backend/medbridge/saas`, `db/` and `frontend/src/saas`. It is built and tested with synthetic data; nothing in it is a claim of HIPAA, DPDP or clinical compliance, and features that depend on clinician review or that cost money stay switched off.

| Read | For |
|---|---|
| [docs/architecture.md](docs/architecture.md) | Services, data flow, sign-in, the 12 provider services (18 slots), tenancy and row level security |
| [docs/api.md](docs/api.md), [docs/openapi.json](docs/openapi.json), [docs/openapi-flags-on.json](docs/openapi-flags-on.json) | Every `/api/v2` route with every flag off and with the flags on |
| [docs/database.md](docs/database.md) | Tables by schema and module, roles and grants, the migration chain (56 files) and rollback |
| [docs/user-guide.md](docs/user-guide.md) | Patients and families |
| [docs/doctor-guide.md](docs/doctor-guide.md) | Doctors |
| [docs/clinic-admin-guide.md](docs/clinic-admin-guide.md) | Clinic admins and staff |
| [docs/admin-guide.md](docs/admin-guide.md) | Platform admins: protected admins, flags, deletion grace period, backups |
| [docs/troubleshooting.md](docs/troubleshooting.md) | Common problems |
| [docs/handover/](docs/handover/README.md) | The full technical handover: setup in VS Code, every environment variable (`SAAS-ENV.md`), maintenance, backups, recovery |

## The problem and who it is for

In many Indian families one person, often a son or daughter, reads every lab report and medicine strip for the parents. The reports are in English, full of abbreviations, and the ranges change from lab to lab. Parents who are more comfortable in Telugu or Hindi wait for someone to explain, or search the internet and get scared.

MedBridge AI is built for:

- **Elderly parents** (the design target is a 60-year-old using a phone alone): large text, large buttons, one task per screen, plain words.
- **Families** who look after several people's reports and medicines from one phone.
- **Telugu and Hindi speakers**, including people who type in mixed language such as "sugar ekkuva unte emi avutundi" or "thyroid kya hota hai".

## What it does

| Feature | What actually happens |
|---|---|
| **Family profiles** | Add, edit, delete and switch people (name, age or date of birth, relationship, language; optional sex, conditions, notes). Every report, medicine and conversation belongs to exactly one person. Demo data lives in a separate database and never mixes with personal data. |
| **Understand my report** | Add a PDF, a photo or screenshot, or type the values. PDF text is read with pdf.js; scanned PDFs and photos are read in the browser with tesseract.js (self-hosted, nothing uploaded). The person checks and corrects every value before saving. Unclear numbers are marked unreadable, never guessed. Each test gets what it measures (MedlinePlus), whether it is inside the range printed on that report, the change from the same person's previous result, and questions for the doctor. |
| **Track my health** | A chart and table per test over time with the report's own range drawn behind the line. Handles out-of-order dates, duplicates, conflicting values on the same day and unit differences (converts only safe, known pairs such as glucose mg/dL and mmol/L; anything else is flagged). Says "increased", "decreased" or "about the same", never "better" or "worse". |
| **Know my medicines** | Type a name or read a prescription photo (confirmed by the person). Common uses, side effects and warnings from RxNorm, openFDA and MedlinePlus Connect with source links; Indian brand names such as Dolo or Glycomet are mapped to the generic. The doctor's schedule is stored as entered and can be added to the phone calendar (.ics). No dose advice. |
| **Ask a health question** | Answers in English, Telugu or Hindi from MedlinePlus pages, with sources. With the person's consent it can also use their saved values ("From your report"). Emergency words are caught on the device first and the emergency numbers are shown at once. Each person has their own conversation. |
| **Prepare for my doctor visit** | Pick a person, one or more reports, medicines and symptoms; get a short list of questions made only from that information. Print, share or copy. |
| **Privacy and my data** | A plain privacy page, export and import of a backup file, and **Delete all my data**. |

**Business value.** The app reduces the number of "what does this mean?" calls a family has to make, helps an older person walk into a consultation with the right questions, and does it at zero running cost with no personal data held on any server. The same design (browser-first storage, consent before any data leaves the device, AI behind a small API with free-tier budgets) fits a real product pilot with a clinic or a diagnostics lab.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind CSS 4, hash routing (works on GitHub Pages with refresh and Back) |
| On-device storage | IndexedDB through `idb` (versioned migrations, cascade deletes, one database for personal data and one for the demo) |
| On-device reading | pdf.js (PDF text), tesseract.js (OCR, English, served from the same site) |
| Fonts | Inter, Noto Sans Telugu and Noto Sans Devanagari, bundled with the app |
| Backend | Python 3.12, FastAPI, pydantic, uvicorn, one worker on Render free |
| Retrieval (RAG) | LangChain retriever over a prebuilt FAISS index of 376 MedlinePlus passages (52 pages), fastembed ONNX all-MiniLM-L6-v2 query embeddings, keyword re-ranking |
| Language models | Groq free tier (openai/gpt-oss-120b) for general questions only; no model at all for personal questions (own health, report values, personal details: MedlinePlus retrieval plus the person's own values); MedlinePlus retrieval answer when Groq is not available. Gemini is not used since v1.1.1 |
| Rate limits | Upstash Redis REST (optional, free) for limits that survive restarts; in-memory fallback with halved limits |
| Medicine data | RxNav / RxNorm, openFDA drug labels, MedlinePlus Connect, DailyMed links |
| Testing | Vitest, Playwright (Chromium, Firefox, WebKit, Pixel 7, iPhone 13, iPad), pytest, ruff, a Python-to-TypeScript parity check |
| CI / hosting | GitHub Actions, GitHub Pages (frontend), Render (API) |

## System architecture

```mermaid
flowchart LR
  subgraph Phone["Browser on the person's phone or computer"]
    UI["React app on GitHub Pages<br/>Home · Family · Reports · Timeline<br/>Medicines · Ask · Doctor visit · Privacy"]
    IDB[("IndexedDB<br/>profiles, reports, medicines,<br/>one chat thread per person")]
    OCR["pdf.js + tesseract.js<br/>reports read on the device"]
    Safe["On-device emergency check<br/>+ offline MedlinePlus answers"]
    UI <--> IDB
    UI --> OCR
    UI --> Safe
  end
  subgraph Render["Render free web service"]
    API["FastAPI /api/v1<br/>health · chat"]
    Guard["Safety pre-screen<br/>scope + injection checks<br/>identifier scrubbing"]
    RAG["LangChain retriever<br/>FAISS + fastembed (ONNX)<br/>52 MedlinePlus pages"]
    Check["Post-generation checks<br/>citations · numbers · no doses"]
    API --> Guard --> RAG
  end
  Groq{{"Groq free tier<br/>general questions"}}
  Fallback["Retrieval answer<br/>from MedlinePlus text<br/>(always for report values)"]
  Upstash[("Upstash Redis<br/>optional, durable limits")]
  Meds["RxNav · openFDA ·<br/>MedlinePlus Connect"]

  UI -- "question, language, last 6 turns<br/>(+ values only after consent)" --> API
  RAG --> Groq
  RAG --> Fallback
  Groq --> Check
  API -.-> Upstash
  UI -- "medicine name only" --> Meds
```

### Data flow

1. **Adding a report.** The file is opened in the browser. pdf.js or tesseract.js turns it into text, the parser finds test, value, unit, range and date, and the person reviews the table. Only the confirmed values are saved to IndexedDB, under that person. The file itself is never stored or uploaded.
2. **Timeline, doctor visit, report explanations.** Computed in the browser from the saved values. No network call.
3. **Medicine lookup.** Only the medicine name is sent to the public NIH and FDA services. If they do not answer, a saved copy is shown with its date.
4. **Asking a question.** The emergency check runs on the device first. Then the question, the language and the last 6 messages of the active person's conversation go to the API. Saved values (test, value, unit, range, date, age, sex, medicine names; never names of people) are attached only after a consent dialog for that person. The reply is saved to that person's thread.

## RAG pipeline and LLM integration

For `POST /api/v1/chat` the server:

1. Checks size and per-IP limits (10 per minute, 100 per day; IPs are stored only as HMAC-SHA256 hashes).
2. Runs the safety pre-screen before any model call: emergencies in English, Telugu, Hindi, Tenglish and Hinglish return fixed emergency guidance; dose, diagnosis and prescribing questions get a fixed refusal; prompt-injection attempts are refused.
3. Scrubs identifiers (emails, phone numbers, Aadhaar/PAN-like numbers, "my name is ...") from the question, history and context.
4. Rewrites Telugu or Hindi questions into a short English search query.
5. Retrieves 16 candidate passages from FAISS, re-ranks them (0.65 vector + 0.35 keyword) and keeps the best 4. If nothing is close enough it says the topic is not in its sources.
6. Asks the model for JSON (`general`, `from_your_data`, `needs_clarification`) using only the numbered passages and the person's values.
7. Checks the answer: every sentence must cite a retrieved passage, every number must appear in that passage or in the person's data, and sentences about doses, stopping medicines or diagnoses are removed. If nothing survives, the retrieval answer is used instead.

### Groq and offline fallback (v1.1.1)

| Request | Who answers, in order |
|---|---|
| General question, no personal details | Groq, then the MedlinePlus retrieval answer |
| First-person health statement without values ("I have diabetes", "నాకు షుగర్ ఉంది", "मुझे बीपी है", "mujhe sugar hai", "naaku thyroid undi") or a personal identifier (email, phone, ID number) | No AI model: MedlinePlus retrieval (`MB_PRIVATE_NO_LLM=true`, until the Groq privacy and commercial terms are verified); never cached; the answer note says it came from trusted pages without AI |
| Question with report values (shared after consent, or typed as "my HbA1c is 8.2") | No AI model: MedlinePlus retrieval plus the person's own values (`MB_REPORT_VALUES_NO_LLM=true`) |
| Fever in pregnancy, or another pregnancy question the saved pages do not cover | Short fixed guidance based on the NHS page [Pregnancy symptoms you need to get help for](https://www.nhs.uk/pregnancy/common-symptoms/pregnancy-symptoms-you-need-to-get-help-for/): contact your doctor or midwife, urgent help for warning signs, and the emergency line for the confirmed country (no number when unknown); no model call. The same on the device when the server cannot answer |
| Emergency or out-of-scope question | Fixed safety text, no model call |
| Server asleep, busy (429), unavailable (503), timed out (75 s) or offline | The browser builds the answer on the device from saved MedlinePlus pages and the person's own values, labelled **Offline answer**, with a friendly translated note |

Gemini is switched off in code (`MB_DISABLE_GEMINI=true` by default): no Gemini provider is built even if `GEMINI_API_KEY` is set. Emergency numbers follow the country the person chose or confirmed on the Ask page (the browser time zone only suggests one); without a confirmed country the emergency text gives no number, only advice to contact local emergency services. Numbers and their official sources are in `data/emergency.json`.

Each provider has a free-tier budget below its published free limits and a cool-down after quota or auth errors. Render's free plan sleeps after 15 minutes; the Ask page calls `/api/v1/health` as soon as it opens so the server is awake by the time the first question is typed, and shows "waking up" if it is not.

## Data privacy and security

- **Personal data stays on the device.** Profiles, reports, medicines and conversations are in IndexedDB in that browser. There is no account and no server database.
- **Consent before any medical value leaves the device**, per person, for the current visit, and it can be switched off.
- **No names to AI providers.** The request carries values, age, sex and medicine names only; the server drops any other field and scrubs identifiers. Automated tests read the actual request payloads and fail if a person's name or another person's conversation is present.
- **Keys only on the server.** Groq, Upstash and IP-hash secrets are Render environment variables marked `sync: false`. The frontend has only the public API address. A test scans the repository for key-shaped strings.
- **Logs hold metadata only** (request id, language, mode, provider, latency), never the question or answer. Uvicorn runs with `--no-access-log`, so client IP addresses are not written to the Render logs, and with `--no-server-header`.
- **Security headers.** Every API response carries `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY` and `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` (not on the interactive `/api/v1/docs` page, which loads Swagger UI from a CDN); chat answers are sent with `Cache-Control: no-store`. GitHub Pages cannot send headers, so the site carries a Content Security Policy in a `<meta>` tag ([`frontend/src/build/csp.ts`](frontend/src/build/csp.ts)): scripts, styles, fonts and workers only from the site, WebAssembly compilation for the OCR engine (`'wasm-unsafe-eval'`, not `eval`), and connections only to the site, the API and RxNav, openFDA and MedlinePlus Connect.
- **Never a blank answer.** If the AI returns nothing usable, or every provider fails, the server answers with the matched topic's MedlinePlus summary in the chosen language, or a translated "could not answer right now" message that points to MedlinePlus and makes no medical claim. Such answers without a citation are not cached. The app also treats a blank server answer as "AI not available" and answers from its saved pages.
- **CORS** allows only the GitHub Pages site (and localhost for development).
- **Deletion works and cascades.** Deleting a person removes their reports, medicines and conversation in one transaction; **Delete all my data** empties every store; Clear conversation is written before the next question can be sent, and a late reply to an earlier question is not added back.
- **Not claimed:** no HIPAA compliance, no clinical validation, no encryption at rest beyond what the browser provides. Anyone with access to the unlocked device can see the data.

## Automated testing

| Layer | What is covered |
|---|---|
| Unit (Vitest) | IndexedDB store (migrations, cascades, export/import, threads, clear), profile validation, lab flags and unit conversion, trend wording, explanations, medicine names, assistant context limits, remote client errors, chat history built only from the saved thread, every interface string present in all three languages |
| Unit (Node) | 731 checks of topic matching, Telugu/Hindi data and the emergency pre-screen |
| Parity | The TypeScript port of the report parser and safety rules gives the same results as the Python reference |
| End to end (Playwright) | Onboarding, family create/edit/delete with invalid ages and empty names, switching people, three synthetic people checked on Medicines, Lab report, Timeline, Doctor visit and Ask for data isolation, deletion cascades read straight from IndexedDB, refresh and Back, Delete all my data, PDF/photo/scanned PDF reading, bad files, duplicates, unit conversion, doctor visit with and without reports, voice fallbacks, no sideways scrolling in all three languages |
| Assistant contract (Playwright, mocked server) | Consent, request payloads (no names, no other person's history), per-person threads, clearing during a pending request, 429, 503, timeout, offline, waking up, server down; outage messages compared word for word in English, Telugu and Hindi |
| Backend (pytest) | API contract, safety in three languages, injection, provider failover, budgets, restart-safe counters, privacy scrubbing, secret scan, retrieval quality, memory budget |
| Live smoke | `e2e-live/live.spec.ts`, run against the published site after a release |

Every end-to-end test runs on desktop Chromium, Firefox and WebKit, and on Pixel 7, iPhone 13 and iPad emulation. Medicine websites are blocked in tests so the saved-copy path is always exercised; console errors fail a test unless they are the browser's own network line for those deliberately blocked hosts.

### Final test results

Real numbers from GitHub Actions. Every Playwright suite ran on all six browser projects: desktop Chromium, Firefox and WebKit, Pixel 7, iPhone 13 and iPad (gen 7). 0 failed, 0 flaky in every run below.

| Suite | v2 release: CI [48222263813](https://github.com/Ramakrishnachepuri/medbridge-ai/actions/runs/48222263813) on `945f208` | Hardened: CI [48238514725](https://github.com/Ramakrishnachepuri/medbridge-ai/actions/runs/48238514725) on `a42e2e1` | Final: CI [48253390582](https://github.com/Ramakrishnachepuri/medbridge-ai/actions/runs/48253390582) on `547ad6c` || Second hardening: CI [48334185147](https://github.com/Ramakrishnachepuri/medbridge-ai/actions/runs/48334185147) on `f1277eb` |
|---|---|---|---|---|
| Playwright app suite, six browsers | 258 passed | 288 passed | 318 passed (53 per browser) | 318 passed (53 per browser) |
| Playwright assistant contract (mocked server), six browsers | 108 passed | 138 passed | 168 passed (28 per browser) | 168 passed (28 per browser) |
| Hosted API pytest (contract, safety, budgets, headers, never-blank, grounding, follow-ups, memory) | 177 passed, peak RSS 296.9 MB | 240 passed, peak RSS 296.9 MB | 283 passed, peak RSS 298.3 MB | 304 passed, peak RSS 298.4 MB |
| Backend pytest (pipeline, OCR parser, offline evals) | 197 passed | 206 passed | 206 passed | 206 passed |
| Vitest | 55 passed | 63 passed | 67 passed | 67 passed (Vitest 5.1.2) |
| Node unit checks | 731 passed, 0 failed | 731 passed, 0 failed | 731 passed, 0 failed | 731 passed, 0 failed |
| Parity (TypeScript vs Python) | 119 match, 0 differ | 119 match, 0 differ | 119 match, 0 differ | 119 match, 0 differ |
| Lint, typecheck, build, build:demo | passed | passed (0 errors) | passed (0 errors) | passed (0 errors) |

`a42e2e1` adds API security headers, the site's Content Security Policy (with tests that fail on any CSP violation while reading PDFs, running OCR, looking up medicines and loading the fonts), no client IPs in access logs, and the never-blank answer guard in English, Telugu and Hindi. `547ad6c` adds Hindi/Telugu number and page-level grounding, follow-up chains beyond the history window, profile-switch isolation, the medical glossary, small-screen dialogs with the emergency numbers first, the `invalid_json` 422 shape, and a fix for a form race seen on iPad (focus taken by a late animation frame). Pages run [48253390674](https://github.com/Ramakrishnachepuri/medbridge-ai/actions/runs/48253390674) published it. The commit after `547ad6c` only updates this README; its own CI run is recorded in the release report. `f1277eb` enforces `GLOBAL_DAILY_LLM_CAP`, adds real-app provider failure tests (Gemini `location_not_supported`, 429, 5xx, timeout, then Groq, then MedlinePlus), and upgrades `pdfjs-dist` to 6.5.438 and Vitest to 5.1.2, which clears every `npm audit` advisory; Pages run [48334185403](https://github.com/Ramakrishnachepuri/medbridge-ai/actions/runs/48334185403) published it.

### Offline evaluation of the answer pipeline

Measured on the hand-written case set in [`backend/evals/cases.json`](backend/evals/cases.json) with the extractive (no model) writer, which is what CI runs. Full output is in [`docs/eval/`](docs/eval/).

| Check | Cases | Result |
|---|---|---|
| Grounded questions answered with the expected MedlinePlus page | 20 | 100% |
| Questions outside the sources correctly declined | 6 | 100% |
| Emergency escalation (English / Telugu / Hindi) | 16 | 100% |
| Dose, diagnosis and prescribing refusals | 10 | 100% |
| False alarms on ordinary questions | 10 | 0 |
| Made-up claims removed by the citation check | 10 | 9 of 10 (the rules were tuned on this same set, so this is optimistic) |

Live Groq answers have not yet been evaluated with real keys on the hosted server; `backend/scripts/eval_live.py` will record those numbers.

## Screenshots

All screenshots use the fictional demo family. Telugu and Hindi use the fonts bundled with the app.

| | |
|---|---|
| ![Report explained against its own ranges](docs/screenshots/desktop-report.png) | ![Timeline with the report range behind the line](docs/screenshots/desktop-timeline.png) |
| A report, each value checked against the range printed on it | Changes over time, with a plain sentence under every chart |
| ![Assistant answer in Telugu for a Tenglish question](docs/screenshots/desktop-ask-te.png) | ![Medicine information with source note](docs/screenshots/desktop-medicines.png) |
| A Tenglish question answered in Telugu, with the source | Medicines: what the doctor wrote, and what each one is for |
| ![Doctor visit questions](docs/screenshots/desktop-doctor.png) | ![Family members](docs/screenshots/desktop-family.png) |
| Questions to take to the doctor | One place for the whole family |

<p>
<img src="docs/screenshots/mobile-home-te.png" alt="Home screen in Telugu on a phone" width="240">
<img src="docs/screenshots/mobile-timeline.png" alt="Timeline on a phone" width="240">
<img src="docs/screenshots/mobile-emergency.png" alt="Emergency guidance shown at once on a phone" width="240">
</p>

More: [Telugu home](docs/screenshots/desktop-home-te.png), [Telugu timeline](docs/screenshots/desktop-timeline-te.png), [privacy page](docs/screenshots/desktop-privacy.png), [welcome](docs/screenshots/desktop-welcome.png), [phone report](docs/screenshots/mobile-report.png), [phone doctor visit](docs/screenshots/mobile-doctor.png).

## Infrastructure cost

| Service | Plan | Cost |
|---|---|---|
| GitHub Pages (frontend) | Free for public repositories | $0 |
| GitHub Actions (CI) | Free for public repositories | $0 |
| Render web service (API) | Free instance, no payment method | $0 |
| Groq API | Free plan | $0 |
| Upstash Redis (optional) | Free plan | $0 |
| RxNav, openFDA, MedlinePlus Connect | Public, no key | $0 |
| **Total** | | **$0 per month** |

## Known limitations

- Educational only. Not clinically validated, not a medical device, not HIPAA compliant.
- The knowledge base is 52 MedlinePlus pages, so many questions correctly get "I could not find this".
- OCR of photos and scanned reports is imperfect; that is why every value must be reviewed before saving. Report parsing was measured only on the project's own synthetic layouts.
- Medicine sources are from the United States. Many Indian brand names are mapped by a small built-in list; others are not found and the app says so.
- Telugu and Hindi interface text and topic summaries were written with AI help and have not been reviewed by a medical translator. The app says this on every non-English screen.
- The safety rules are regular expressions. They catch common phrasings and lean towards false alarms; they are not clinical triage.
- The Render free server sleeps; the first answer after a quiet period can take up to a minute. When the AI is not available the answer comes from the device and is labelled.
- Data lives in one browser. Clearing the browser's site data deletes it; the export file is the backup.
- Reminders are calendar files, not background notifications.
- `GLOBAL_DAILY_LLM_CAP` (250 LLM calls per Pacific day, all providers together) is halved to 125 only while counters are not durable (Upstash unreachable); once reached, the day's answers come from MedlinePlus with citations.
- Rate-limit and budget counters are stored in Upstash Redis (free plan, Singapore), configured in production on 2026-12-09, so they survive Render restarts and the full limits apply. If Upstash becomes unreachable the API keeps answering from in-memory counters with limits halved (`docs/handover/DEPLOYMENT.md`, section 6).
- The API runs in Render's Singapore region. Since v1.1.1 Gemini is not used at all; Groq's free plan has small daily limits, after which answers come from MedlinePlus with citations.
- Telugu and Hindi AI answers are checked for citations, numbers and known-wrong medical terms, not for meaning.
- The legacy, not-deployed backend (`requirements.txt`) pins `chromadb` 1.5.9, which has server-side advisories with no fixed release; it only uses Chroma's embedded client, and the hosted API does not install it. `npm audit` and `pip-audit` of the hosted install report 0 advisories (2026-12-09).

## Run it locally

**Frontend (local-only mode, no server needed)**

```bash
cd frontend
npm ci
npm run dev                         # http://localhost:5173
npm run build:demo                  # GitHub Pages build in frontend/dist-demo
npx vite preview --outDir dist-demo --base /
```

To use the hosted API, build with `VITE_API_BASE=https://<your-service>.onrender.com` (a public address, not a secret).

**Hosted API**

```bash
cd backend
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-hosted-dev.txt
python -m medbridge.hosted.build_index --fetch-model   # downloads the small query model once
cp .env.example .env                                     # optional: add your own free keys, never commit them
uvicorn medbridge.hosted.app:app --port 8000
```

Without keys the API answers from MedlinePlus retrieval only.

**Tests**

```bash
cd frontend
npm run lint && npm run typecheck && npm run parity && npm run test:unit
npm run build:demo && PW_BROWSERS=chromium,firefox,webkit,mobile,iphone,tablet npm run test:e2e:v2
npm run build:remote-test && PW_BROWSERS=chromium npm run test:e2e:remote
LIVE_URL=https://medbridge.rsprsai.com/ npm run test:e2e:live   # after a release
cd ../backend && python -m pytest tests_hosted -v
```

**Deploying**

- *Render:* New Blueprint from this repository (`render.yaml`), paste `GEMINI_API_KEY`, `GROQ_API_KEY` and optionally `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `IP_HASH_SECRET` in the Render dashboard only. Step-by-step notes are in [`docs/backend.md`](docs/backend.md).
- *GitHub Pages:* `.github/workflows/pages.yml` builds `frontend` with `VITE_API_BASE` set to the Render address and publishes on every push to `main`.

More detail: [frontend architecture](docs/frontend-v2.md) and [backend](docs/backend.md).

**Developer handover.** The full technical handover, including the MedBridge SaaS (five workspaces: patient, family, doctor, clinic admin, platform admin; API `/api/v2`; not in production), starts at [`docs/handover/README.md`](docs/handover/README.md). Setup in VS Code: [`docs/handover/SETUP-VSCODE.md`](docs/handover/SETUP-VSCODE.md). Taking over the source (branches, tags, build, test, deploy): [`docs/handover/SOURCE-HANDOVER.md`](docs/handover/SOURCE-HANDOVER.md). What the M10 batch build contains: [`docs/handover/RELEASE-NOTES-M10.md`](docs/handover/RELEASE-NOTES-M10.md). The invite-only pilot release (M15, prepared, not deployed): [`docs/handover/M15-RELEASE.md`](docs/handover/M15-RELEASE.md). The repository also keeps the earlier local backend (`backend/medbridge/main.py`, with Chroma, LangGraph and Tesseract) for Docker use: `docker compose up --build`.

---

Built by Ramakrishna Chepuri as an independent portfolio project. Health information comes from MedlinePlus (U.S. National Library of Medicine), openFDA, RxNorm and DailyMed.
