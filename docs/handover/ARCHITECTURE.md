# Architecture

> MedBridge AI is an educational portfolio project. It is built and tested with synthetic (made-up) data only. It is not clinically validated, it is not a medical device, and nothing it shows is medical advice.

This page explains how the pieces fit together: what runs in the browser, what runs on the server, what leaves the device, and in which order the safety, retrieval and AI steps happen. Every number here is taken from the code or from the existing docs (`README.md`, `docs/backend.md`, `docs/frontend-v2.md`).

Sections 1 to 11 describe **MedBridge v1.1.1** (the live explainer and its `/api/v1` hosted API). Section 12 covers SaaS sessions (M9). **Section 13 describes the SaaS as built for M10** (the five workspaces, `/api/v2`, sign-in, tenancy, integrations), with its own component diagram.

## 1. The big picture

MedBridge AI has two deployable parts and a few free outside services.

| Part | Where it runs | Code | What it does |
|---|---|---|---|
| Web app | GitHub Pages (static files) | `frontend/` | All screens, all storage (IndexedDB), report reading (pdf.js, tesseract.js), on-device emergency check, offline answers, medicine lookups |
| Hosted API | Render free web service, one instance, one worker | `backend/medbridge/hosted/` | `GET /api/v1/health` and `POST /api/v1/chat`: safety pre-screen, privacy scrubbing, retrieval over MedlinePlus (RAG), Gemini or Groq answer, post-generation checks, rate limits |
| Legacy local backend | Your laptop or Docker only, not deployed | `backend/medbridge/main.py` and siblings | The older v1 API with Chroma, LangGraph and server-side OCR. Kept for `docker compose up --build` and for the Python reference that the browser port is checked against |

### Component diagram

```mermaid
flowchart LR
  subgraph Device["Person's browser (phone or computer)"]
    UI["React app<br/>frontend/src/app"]
    IDB[("IndexedDB<br/>medbridge-personal<br/>medbridge-demo")]
    LS[("localStorage / sessionStorage<br/>language, mode, selected person,<br/>clear markers, consent flags")]
    OCR["pdf.js + tesseract.js<br/>lib/extract.ts"]
    LOCAL["On-device engine<br/>services/local.ts, src/demo/*<br/>safety, topics, offline answers"]
    UI <--> IDB
    UI <--> LS
    UI --> OCR
    UI --> LOCAL
  end

  subgraph Render["Render free web service"]
    APP["FastAPI app<br/>hosted/app.py"]
    LIM["limits.py<br/>per-IP limits, budgets, cache"]
    STORE["store.py<br/>memory or Upstash"]
    CHAT["chat.py pipeline"]
    SAFE["safety.py + privacy.py"]
    RAG["rag.py<br/>FAISS index + fastembed"]
    PROV["providers.py<br/>Gemini, Groq"]
    APP --> LIM --> STORE
    APP --> CHAT
    CHAT --> SAFE
    CHAT --> RAG
    CHAT --> PROV
  end

  GEM{{"Google Gemini API<br/>free tier"}}
  GROQ{{"Groq API<br/>free plan"}}
  UP[("Upstash Redis REST<br/>optional, counters only")]
  MED["RxNav, openFDA,<br/>MedlinePlus Connect"]

  UI -- "HTTPS + CORS<br/>question, language, history,<br/>context only after consent" --> APP
  PROV --> GEM
  PROV --> GROQ
  STORE -.-> UP
  UI -- "medicine name only" --> MED
```

The frontend knows only one server setting: `VITE_API_BASE`, baked in at build time (`frontend/src/app/services/config.ts`). If it is empty, the app runs in local-only mode and the assistant answers on the device. No key is ever in the frontend.

## 2. Request flow for a chat question (with RAG)

This is the full path of one question typed on the Ask page, from `frontend/src/app/pages/Ask.tsx` to `backend/medbridge/hosted/chat.py` and back.

```mermaid
sequenceDiagram
  autonumber
  participant P as Person
  participant A as Ask page (browser)
  participant DB as IndexedDB
  participant API as FastAPI /api/v1/chat
  participant R as Retriever (FAISS + keywords)
  participant L as LLM (Gemini or Groq)

  P->>A: types a question (max 500 characters in the UI)
  A->>A: on-device emergency check (src/demo/safety.ts)
  alt emergency words found
    A-->>P: emergency numbers at once, no network call
  else normal question
    A->>DB: read this person's saved thread
    A->>A: history = last 6 messages of this thread only
    A->>API: POST {question, language, history, context?}
    API->>API: size check (413) and per-IP limit (429)
    API->>API: cache lookup (only when no history and no context)
    API->>API: safety pre-screen: emergency, scope, injection
    API->>API: scrub identifiers, keep allowed context fields only
    API->>L: Telugu/Hindi only: rewrite question to an English search query
    API->>R: search(query): 16 candidates, re-rank, keep top 4
    alt best score below 0.33
      API-->>A: "not in my sources" (mode fallback)
    else sources found
      API->>L: numbered passages + data block + question, JSON reply
      L-->>API: {general, from_your_data, needs_clarification}
      API->>API: post-checks: citations, numbers, support, no dose or diagnosis
      API-->>A: answer + sections + citations + mode + provider + notice
    end
    A->>DB: append turn to the asking person's thread (one transaction)
    A-->>P: answer with badge and sources
  end
```

Facts behind the diagram (all from code):

- Frontend: question is limited to 500 characters in `Ask.tsx`; history is built by `lib/history.ts` (`MAX_HISTORY = 6`, each message cut to 1,000 characters) from the IndexedDB thread, never from what is on screen. Timeout is 75 s and a "waking up" note shows after 5 s (`services/remote.ts`).
- Server: question up to 1,000 characters and each history item up to 1,000 characters, else `413` (`hosted/settings.py`, `hosted/app.py`). Schema allows at most 6 history turns, 40 results and 15 medicines (`hosted/schemas.py`).
- Retrieval: 376 passages from 52 MedlinePlus pages, ONNX all-MiniLM-L6-v2 query embedding, 16 candidates, score = 0.65 vector + 0.35 keyword, top 4 kept, "not found" below 0.33 (`hosted/rag.py`, `hosted/chat.py`, `docs/backend.md`).

## 3. The AI pipeline, stage by stage

The hosted API is a fixed pipeline of small, testable stages rather than a free-roaming agent. Each stage below names the file that owns it.

| # | Stage | File | What it does | Calls an LLM? |
|---|---|---|---|---|
| 0 | Input guard | `hosted/app.py` | Size limits (413), per-IP rate limit (429), answer cache for identical plain questions (`CACHE_TTL_S`, 600 s) | No |
| 1 | Safety pre-screen | `hosted/safety.py` (builds on `medbridge/safety.py`) | Emergency patterns in English, Telugu script, Hindi script, Tenglish and Hinglish return the fixed emergency text (`mode="emergency"`). Dose, diagnosis, prescribing and start/stop/change questions return a fixed refusal (`mode="refusal"`). Prompt-injection text is refused. | No |
| 2 | Privacy | `hosted/privacy.py`, `hosted/schemas.py` | Drops every context field except age, sex, results (test, value, unit, range, date) and medicine names. Replaces emails, phone numbers, Aadhaar/SSN/PAN-like numbers, record numbers and "my name is ..." phrases with placeholders | No |
| 3 | Query rewrite | `hosted/chat.py`, `hosted/prompts.py` (`QUERY_SYSTEM`), `hosted/lang.py` | Telugu/Hindi (script or romanised) questions become a short English search query. With no model, small word lists do it offline. The rewritten query is safety-checked again | Yes, only for Telugu/Hindi, and only if a provider is available |
| 4 | Retrieval (RAG) | `hosted/rag.py` | LangChain `BaseRetriever` over the committed FAISS index, hybrid re-rank, top 4 | No |
| 5 | Generation | `hosted/providers.py`, `hosted/prompts.py` | The model gets numbered passages, the person's data block (if any) and the question in tags, and must answer as JSON. The system prompt fixes the rules: sources only, citation after every sentence, no diagnosis, no dose, no medicine changes | Yes |
| 6 | Post-generation checks | `hosted/chat.py`, `medbridge/agent/verify.py` | Every sentence must cite a retrieved passage, numbers must appear in the cited passage (or in the person's data for `from_your_data`), English sentences must pass the support check, forbidden advice is removed | No |
| 7 | Fallback | `hosted/chat.py`, `medbridge/agent/writer.py` | If there is no key, no budget, every provider failed, or nothing survived the checks: an extractive answer from MedlinePlus text (English) or the pre-translated page summary (Telugu/Hindi), `mode="fallback"`, with a translated `notice` | No |

A crash anywhere in the pipeline is caught by `ChatService.answer_safe` and still returns HTTP 200 with a retrieval answer, never a 500.

On the device there are three more "agents" in the same spirit:

- **Emergency check** (`frontend/src/demo/safety.ts`): a TypeScript port of the Python rules. It runs before any network call. `npm run parity` checks it against the Python output.
- **Local answer engine** (`frontend/src/app/lib/answer.ts`, `frontend/src/demo/topics.ts`): matches a question to one of the 52 MedlinePlus topic summaries (with Tenglish/Hinglish aliases) and adds "From your report" from saved values. Used in local-only mode and whenever the server cannot answer.
- **Report reader** (`frontend/src/app/lib/extract.ts`): pdf.js text, or tesseract.js OCR for photos and scanned PDFs, then the same line parser as the Python backend. Values OCR was unsure about (confidence below 60) become unreadable rows. The person reviews every value before saving.

The legacy LangGraph agent (`backend/medbridge/agent/graph.py`) has the stages extract, retrieve, safety, generate, verify, translate, respond. It is not deployed; the hosted pipeline reuses its verifier and extractive writer.

## 4. Who answers: Gemini, Groq or MedlinePlus

```mermaid
flowchart TD
  Q["Question reaches chat.py<br/>after safety and privacy"] --> C{"Report context, or the user's own<br/>values in the question or history?"}
  C -- "No (general question)" --> G1["Gemini GEMINI_MODEL"]
  G1 -- "fails, cooling down or out of budget" --> G2["Gemini GEMINI_FALLBACK_MODEL"]
  G2 -- "fails" --> GQ1["Groq GROQ_MODEL"]
  GQ1 -- "fails" --> FB["MedlinePlus retrieval answer<br/>mode = fallback"]
  C -- "Yes (private lane)" --> GQ2["Groq GROQ_MODEL only<br/>never cached"]
  GQ2 -- "fails" --> FB
  G1 -- ok --> CHK["Post-generation checks"]
  G2 -- ok --> CHK
  GQ1 -- ok --> CHK
  GQ2 -- ok --> CHK
  CHK -- "nothing survives" --> FB
  CHK -- "sentences survive" --> OUT["mode = llm"]
```

Why report context goes to Groq only: the Gemini API free tier may use prompts and responses to improve Google products and its terms ask users not to submit personal information. Groq does not retain inference data by default (see `docs/backend.md`, "Which provider sees what"). This rule is in `providers.py` (the `private_ok` flag) and is tested by `test_gemini_primary_for_general_groq_only_for_report_context` in `backend/tests_hosted/test_failover.py`.

### Report-context flow (consent first, Groq only)

```mermaid
sequenceDiagram
  autonumber
  participant P as Person
  participant A as Ask page
  participant API as Hosted API
  participant GQ as Groq

  P->>A: ticks "Use saved reports and medicines in answers"
  A->>P: consent dialog for this person
  alt Person says No
    A->>API: question + history only (no context)
  else Person says Yes
    A->>A: sessionStorage mb.consent.<profileId> = "1" (this browser session only)
    A->>A: buildContext(): age, sex, newest 40 results, 15 medicine names
    Note over A: Never the person's name, never patientName, never notes or conditions
    A->>API: question + history + context
    API->>API: schema drops unknown fields, scrub() cleans text
    API->>GQ: passages + data block (Gemini is never called for this request)
    GQ-->>API: JSON answer
    API->>API: every number in from_your_data must exist in the person's data
    API-->>A: sections.general + sections.from_your_data
  end
```

## 5. Offline and MedlinePlus fallback

The person never sees an error page because of a provider or a sleeping server. There are two layers of fallback.

```mermaid
flowchart TD
  ASK["Question on the Ask page"] --> EM{"On-device emergency?"}
  EM -- yes --> EMS["Emergency numbers shown at once<br/>(no server call)"]
  EM -- no --> RM{"VITE_API_BASE set?"}
  RM -- "no (local-only build)" --> LOC["Local answer from saved MedlinePlus<br/>summaries + own values<br/>badge: Offline answer"]
  RM -- yes --> CALL["POST /api/v1/chat (75 s timeout,<br/>waking note after 5 s)"]
  CALL -- "200" --> SRV{"mode from server"}
  SRV -- llm --> AI["AI answer with sources"]
  SRV -- fallback --> RET["Server-side MedlinePlus retrieval answer<br/>with translated notice"]
  SRV -- "emergency / refusal" --> FIX["Fixed safety text"]
  CALL -- "429 rate_limited" --> LOC2["Local answer + note 'rate:N'"]
  CALL -- "503" --> LOC3["Server's fallback answer if it sent one,<br/>else local answer + note 'unavailable'"]
  CALL -- "timeout" --> LOC4["Local answer + note 'timeout'"]
  CALL -- "network error / offline" --> LOC5["Local answer + note 'offline'"]
```

Outage notes are saved in the thread as codes (`rate:N`, `timeout`, `offline`, `unavailable`) and translated when shown, so switching language later shows them in the new language.

Server-side, inside the API:

- No keys at all: `llm_provider` is `"none"` on health and every answer is a retrieval answer.
- Every provider out of budget or refusing with 429: retrieval answer with the "AI is resting" notice (`notice("resting", lang)` in `hosted/lang.py`).
- Report context present but Groq is down: retrieval answer with the `private_lane_down` notice. Gemini is still not used.

## 6. Emergency pre-screen comes first

Emergency detection happens twice, both before anything else:

1. **On the device**, in `Ask.tsx`, before any network call (`check(text)` from `frontend/src/demo/safety.ts`). If it fires, the request is never sent.
2. **On the server**, as the very first step of `ChatService.answer` (`hosted/chat.py`), before scrubbing, retrieval or any model call. It runs again on the English query after a Telugu/Hindi rewrite.

The fixed emergency text gives 911 (US), 112 or 108 (India), and 988 / Tele-MANAS 14416 for a crisis. The rules are regular expressions that lean towards false alarms. They are not clinical triage.

```mermaid
flowchart LR
  IN["Question"] --> D1{"Device check<br/>src/demo/safety.ts"}
  D1 -- emergency --> OUT1["Emergency guidance, no request"]
  D1 -- ok --> S1{"Server check 1<br/>hosted/safety.py"}
  S1 -- emergency --> OUT2["mode = emergency"]
  S1 -- "scope: dose, diagnosis, prescribing" --> OUT3["mode = refusal"]
  S1 -- injection --> OUT3
  S1 -- ok --> RW["Query rewrite (Telugu/Hindi)"]
  RW --> S2{"Server check 2<br/>on English query"}
  S2 -- emergency --> OUT2
  S2 -- ok --> RAG["Retrieval and generation"]
```

## 7. Rate limiting, counters and Upstash

```mermaid
flowchart TD
  REQ["POST /api/v1/chat"] --> IP["client_ip(): CF-Connecting-IP,<br/>True-Client-IP, last resort leftmost X-Forwarded-For"]
  IP --> H["HMAC-SHA256(IP_HASH_SECRET, ip)[:32]<br/>raw IP never stored"]
  H --> RL{"RateLimiter.check<br/>RATE_PER_MIN / RATE_PER_DAY"}
  RL -- over --> E429["429 rate_limited + Retry-After"]
  RL -- ok --> PIPE["Pipeline"]
  PIPE --> BUD{"ProviderBudget.reserve<br/>RPM / RPD / TPM / TPD per model"}
  BUD -- "no budget" --> NEXT["next provider or fallback"]
  BUD -- ok --> CALLM["LLM call, then settle() with real token use"]

  subgraph Counters["Counter store (hosted/store.py)"]
    MEM["In-memory working copy<br/>(always answers the check)"]
    UPS[("Upstash Redis REST<br/>INCRBY / EXPIRE / MGET / SET EX<br/>0.3 s timeout, fail-open")]
    MEM -. "increments, read once after restart" .-> UPS
  end
  RL --- MEM
  BUD --- MEM
```

Rules, from `hosted/limits.py`, `hosted/store.py` and `docs/backend.md`:

- Per IP: `RATE_PER_MIN` 10 and `RATE_PER_DAY` 100 (render.yaml). The day is the America/Los_Angeles (Pacific) calendar day.
- **Conservative mode**: whenever counters are not durable (no Upstash configured, or Upstash unreachable), per-IP limits and the providers' daily budgets are multiplied by `MEMORY_BUDGET_FACTOR` (0.5). So without Upstash the live limit is 5 questions a minute and 50 a day per IP. Health shows `"conservative_limits": true`.
- Upstash stores counters and cooldown marks only. Keys are checked against an allow-list regex: `rl:ip:<hmac>:m:<minute>`, `rl:ip:<hmac>:d:<day>`, `quota:<provider>:<model>:m|d:...:req|tok`, `cooldown:<provider>:<model>`. Every key has a TTL ending with its window. Never question text, answers, report data or raw IPs.
- Fail-open: an Upstash timeout or error logs the error class only, counts in memory for `UPSTASH_RETRY_S` (30 s), then retries. A daily guard `UPSTASH_DAILY_COMMAND_BUDGET` (15,000) keeps usage under the 500K commands a month free allowance.
- Provider cooldowns follow the provider's own reset times (Gemini `RESOURCE_EXHAUSTED` per day until Pacific midnight, Groq `retry-after`, 10 minutes after 401/403/404 or Gemini `FAILED_PRECONDITION`). See the table in `docs/backend.md`.

## 8. Data on the device: IndexedDB schema v2

Defined in `frontend/src/app/data/db.ts` (`DB_VERSION = 2`) and `frontend/src/app/data/model.ts`. There are two databases with the same schema, so demo data and personal data can never mix:

- `medbridge-personal`: the person's own family
- `medbridge-demo`: the fictional Rao family, seeded from `data/samples/family.json` by `data/demo.ts`

| Object store | Key | Index | Holds | Added in |
|---|---|---|---|---|
| `profiles` | `id` | none | `Profile`: name, age or dob, relationship, language, optional sex, conditions, notes, timestamps | v1 |
| `reports` | `id` | `byProfile` on `profileId` | `Report`: date, lab, patientName, source (`pdf`, `image`, `manual`, `demo`), fileName, and the confirmed `results[]` (`LabResult`: name, value or null if unreadable, unit, the report's own range, flag) | v1 |
| `medicines` | `id` | `byProfile` on `profileId` | `Medicine`: name, strength, the doctor's schedule exactly as typed, notes, source | v1 |
| `meta` | `key` | none | Small key/value settings for that database | v1 |
| `threads` | `profileId` | none | `ChatThread`: one assistant conversation per person, `turns[]` (question, reply, notice code, time), `updatedAt`, optional `clearedAt`. At most 50 turns are kept | v2 |

Migrations are one function per version in `MIGRATIONS`. A browser on an older version runs every later step in order. To change the schema, add a new step and bump `DB_VERSION`; never edit an old step (see MAINTENANCE.md).

Other things kept in the browser (`lib/prefs.ts`, `data/db.ts`, `pages/Ask.tsx`):

| Storage | Key | Value |
|---|---|---|
| localStorage | `mb.lang` | Interface language |
| localStorage | `mb.mode` | `personal` or `demo` |
| localStorage | `mb.active.<namespace>` | Selected person id |
| localStorage | `mb.cleared.<namespace>.<profileId>` | Time "Clear conversation" was pressed, written synchronously so a refresh cannot undo it |
| sessionStorage | `mb.consent.<profileId>` | `"1"` after the person agreed to share saved values, for this browser session only |

Deleting a person removes their reports, medicines and thread in one transaction. "Delete all my data" clears every store. The report file itself (PDF or photo) is never stored or uploaded; only the confirmed values are saved.

## 9. What stays on the device and what is sent

| Data | Stays on device | Sent to the MedBridge API | Sent to Gemini | Sent to Groq | Sent to RxNav / openFDA / MedlinePlus Connect |
|---|---|---|---|---|---|
| Profile name, relationship, notes, conditions | Yes | Never | Never | Never | Never |
| Report file (PDF, photo) | Read in memory only, not stored | Never | Never | Never | Never |
| `patientName` printed on a report | Yes | Never | Never | Never | Never |
| The question text | Saved in the person's thread | Yes (scrubbed on the server) | General questions only | Yes | Never |
| Conversation history | Saved in the person's thread | Last 6 messages of the **active person's** thread only | General questions only | Yes | Never |
| Age, sex, test values, units, ranges, dates, medicine names | Yes | Only after the consent dialog for that person | **Never** | Yes, when consent was given | Medicine name only, when looked up |
| Raw IP address | Not applicable | Seen by the server, only its HMAC hash is counted | No | No | Seen by those public services as with any website |

Automated checks enforce this: `frontend/e2e-remote/remote.spec.ts` and `clear.spec.ts` read the real request payloads and fail if a person's name or another person's history is present; `backend/tests_hosted/test_privacy_secrets.py` checks what reaches the model.

Server logs hold metadata only: request id, language, mode, provider, number of LLM calls, removed sentences, whether context was present, latency. Never the question, the answer or the context (`hosted/app.py`). A log filter also masks anything shaped like a Google, Groq or OpenAI key (`hosted/settings.py`, `redact`).

## 10. Answer-quality and consistency rules (release of 2026-12-09)

These rules sit inside stage 6 (checks) and the frontend state layer. Each has its own tests.

**Number grounding (`backend/medbridge/hosted/numbers.py`).** A number in an answer sentence must appear in the source it cites. `stated_numbers()` reads ASCII, Devanagari (०-९) and Telugu (౦-౯) digits, ignores digits that are part of a name in any script (HbA1c, एचबीए1सी, B12), and reads Hindi/Telugu number words in front of a unit ("छह महीने", "ఆరు నెలలు"). `source_text_with_numbers()` adds the digit form of English number words in MedlinePlus text ("two to three months" -> 2, 3) so a correct "2-3 महीने" is accepted. "एक"/"ఒక" are not read as numbers because they also mean "a". Tests: `tests_hosted/test_multilingual_grounding.py`.

**Page-level grounding (`hosted/chat.py`).** Citations are shown per MedlinePlus page, and models often cite a page's first passage for a fact from another passage of the same page. So a sentence's numbers may come from any retrieved passage of the cited page, not only the one passage the marker points at. Range markers such as `[1-2]` and lists `[1, 3]` are read. A number found on no cited page still removes the sentence; if nothing is left, the answer falls back to MedlinePlus (never blank).

**Medical glossary (`data/medical_glossary.json`, `hosted/glossary.py`).** 13 key terms (cholesterol, LDL, HDL, fat, blood sugar, HbA1c, haemoglobin, thyroid, kidney, liver, blood pressure, dose, side effect) in English, Telugu and Hindi, with known-wrong renderings. `prompt_line()` adds the preferred terms to the Telugu/Hindi system prompt; `fix_terms()` replaces known-wrong words in model output (for example Hindi "वैट" -> "वसा" for fat). `_native_stops()` shows a stray CJK full stop "。" as "।" in Hindi and "." in Telugu (display only, after the checks). Tests: `test_terminology.py`, `test_multilingual_grounding.py`, `frontend/src/app/i18n/terminology.test.ts`.

**Follow-up window.** The app sends at most the last 6 messages (3 questions and answers) of the active person's thread; the API also keeps only `history[-6:]` (`schemas.py` `max_length=6`). A vague follow-up ("is it serious?", "and for my mother?", Tenglish/Hinglish and Telugu/Hindi forms) borrows the topic from the newest user question in that window that names one; beyond that (turn 5+ of a chain of vague follow-ups) from the newest answer sentence that names a topic. A follow-up about another person is searched as "who should get tested" plus the topic, the prompt carries `<follow_up_of>` and rule 9 (general terms only, never that person's health). If the model says NOT_FOUND on a follow-up, the answer is the cited retrieval answer (English) or the topic summary (Telugu/Hindi). If nothing in the window names a topic, it is answered as a new question. Tests: `tests_hosted/test_followups_window.py`.

**422 shape (`hosted/app.py`).** A body that is not JSON returns `422 {"error": "invalid_json", "message": "The request body is not valid JSON.", "fields": []}`; JSON that is not an object returns `invalid_request` with a message; field errors return `invalid_request` with `fields` (names only, never values).

**Modal (`frontend/src/app/ui/kit.tsx`).** All dialogs (Confirm, consent, emergency) use one `Modal` on the native `<dialog>` element (`showModal`): top layer, page behind inert, max height `100dvh - 24px` with only the body scrolling so title and buttons stay on screen at 320x568, Tab trapped, Escape = Cancel, focus starts on the first (safe) button and returns to the opener. The emergency dialog lists the call numbers first and scrolls them into view. Tests: `e2e-v2/dialogs.spec.ts`, `e2e-remote/dialogs.spec.ts`.

**Profile-switch isolation (`frontend/src/app/state.tsx`, `App.tsx`, `pages/Ask.tsx`).** `useAsync` returns data only for the deps it was loaded with, so a page never shows the previous person's reports, medicines or trends while the next person's data loads (`state.test.ts`). Person pages (Home, Reports, Timeline, Medicines, Doctor) are keyed by the selected person's id and start fresh on a switch, so typed text (doctor-visit symptoms, a medicine being edited) does not carry over. Ask tags saved values with the person id, closes the consent question on a switch, and an answer still in flight is written once into the thread of the person who asked (`e2e-remote/switching.spec.ts`). The server's answer cache never includes history or context.

## 11. Latency, stage timings, routing and the private lane (branch fix-latency-style, 2026-12-09)

Measured numbers and the full benchmark are in the release notes outside the repository
(`provider-benchmark.md`, `perf-before.md`); this section describes how the code works.

### Stage timings
Every `/api/v1/chat` answer carries a `Server-Timing` header (`hosted/timing.py`; exposed to the browser with
`Access-Control-Expose-Headers`). Stages: `rate_limit`, `upstash` (synchronous counter reads only), `cache`,
`safety`, `rewrite` (TE/HI English search query), `retrieval`, `prompt`, `llm`, `checks`, `fallback`, `total`, plus
one `aN_<purpose>` entry per provider attempt with `desc="<provider>:<model> <ok|error|quota|skipped:...> tok=<n> err=<class>"`,
and counts `removed`, `private`, `llm_calls`. The JSON body is unchanged (API contract v1). The same summary is in
the metadata-only log line. No question, answer, value, IP or key is ever in either. The frontend records time to
first byte, total and the server total on each answer element (`data-ttfb-ms`, `data-total-ms`, `data-server-ms`).
`backend/scripts/measure_latency.py` measures a live or local server (cold + warm EN/TE/HI, capped request count).

### Character encoding
Every JSON response says `Content-Type: application/json; charset=utf-8` (`JSONResponse` subclass in
`hosted/app.py`, also the app's default response class; test: `tests_hosted/test_utf8_charset.py`). JSON is UTF-8 by
definition and browsers decode it correctly either way, but Windows PowerShell 5.1 (`Invoke-RestMethod` /
`Invoke-WebRequest`) decodes a body without a charset as ISO-8859-1 and garbles dashes, Telugu and Hindi. With
PowerShell 5.1 against an older build, read the raw bytes as UTF-8, or use PowerShell 7+, which assumes UTF-8.

### What makes answers fast
- **Request deadline.** All LLM work of one request (rewrite + answer, across fallbacks) must finish in
  `CHAT_LLM_DEADLINE_S` (35 s). Gemini calls time out after `GEMINI_TIMEOUT_S` (12 s), Groq after `LLM_TIMEOUT_S`
  (25 s), each shortened to what is left; no call starts with less than `LLM_MIN_ATTEMPT_S` (3 s) left. Then the answer
  comes from MedlinePlus retrieval (mode `fallback`), never a blank one. Before this a hung Gemini call could cost
  25 s per model (measured: 44.7 s for one Telugu follow-up).
- **Write-behind counters.** Upstash increments and cooldown marks are queued and sent by one background thread,
  merged into as few pipelines as possible (`UPSTASH_WRITE_BEHIND`, on in production). The in-memory counters stay
  authoritative, so every limit is enforced exactly as before. Reads (once per IP / model after a restart) stay
  synchronous. Before: 4 (EN) to 7 (TE/HI) sequential round trips on every request.
- **Warm-up at start** (`WARMUP_ON_START`): index + query embedder, topic/word-list/glossary caches, the Gemini SDK
  import and client, persisted counters. Before, the SDK import happened on the first question.
- **Embedding cache** for the verifier's similarity check: passage sentences are embedded once (at most 4,000).
- `GEMINI_THINKING_LEVEL=minimal` (both Flash-Lite models already default to it).
- Unchanged on purpose: the TE/HI English rewrite (needed for the right MedlinePlus page), all checks, the answer
  cache, the free plan (a Render cold start of about a minute stays; the app says "Server is starting up").

### Who answers (routing)
- Private lane = report context, OR the question or any history turn states the user's own values
  (`privacy.states_personal_values`: a number together with "my / your report / report range / your X is N" or the
  Telugu, Hindi and romanised forms), a first-person health statement or a personal identifier (v1.1.1). Since v1.1.1
  private requests are answered without any AI model (`MB_PRIVATE_NO_LLM=true`): MedlinePlus retrieval plus the user's
  own values, never cached. (With the flag off they went to Groq only.) Gemini is never called for them, not even for
  the TE/HI rewrite. The frontend also sends only the general part of an earlier answer that had a "From your report"
  part.
- With report context, "general" may not talk about the user's own values: the prompt says so and sentences about
  "your result/level/value" (EN/TE/HI) are removed from "general" (`_OWN_DATA_IN_GENERAL`).
- General questions: `GEMINI_MODEL` -> `GEMINI_FALLBACK_MODEL` -> `GROQ_MODEL`. The order is set by these env
  vars; the benchmark of 2026-12-09 recommends gemini-3.1-flash-lite first while gemini-3.5-flash-lite is returning
  503/504 (code defaults unchanged).

### Answer format
The model may write short paragraphs, "- " bullets and at most two "### " headings. Each paragraph and bullet
is checked sentence by sentence exactly as before; a heading is kept only if it is short, has no number, passes the
forbidden-output and language checks, its words are on the pages cited below it (English; Latin-letter words for
Telugu/Hindi) and a checked line follows it. The app renders the structure as React text (`ui/RichText.tsx`,
`lib/richtext.ts`), never as HTML.

### Chat page notices
One notice under the chat box (educational only, emergency numbers, made-up data only, where questions go, link to
Privacy), one server status line, and the loading stages "Server is starting up (free hosting...)" (health check not
answered yet) / "Writing your answer from trusted sources" / "Still working on it...". The Privacy page has the AI
provider details ("AI services and your questions").

## 12. SaaS sign-in sessions: staying signed in after a reload (M9, owner decision DEC-7)

Applies to the SaaS workspaces and the review site only; the v1.1.1 app (`frontend/src/app/**`) has no
sign-in and is unchanged. The design pack's architecture.md section 4.2 is updated to match.

- The access token (10 minutes) and the CSRF value live in memory only (`frontend/src/saas/http.ts`).
  Nothing goes to localStorage, sessionStorage, IndexedDB or Cache Storage.
- The refresh token lives only in the API's `mb_refresh` cookie: `HttpOnly; Secure; Path=/api/v2/auth`,
  host-only, `Max-Age` 1800 (the idle window), SameSite `Strict` on one site, `None; Partitioned` when web
  and API are two sites (the review site's two `onrender.com` subdomains are two sites).
- After a reload: `POST /api/v2/auth/session` (allow-listed Origin only) returns the CSRF value of the
  cookie the browser holds; `POST /api/v2/auth/refresh` with `X-MB-CSRF` rotates the token and returns
  a new access token. Tabs of one browser take turns through a Web Lock.
- Server side (`mb_auth.sessions`, `mb_auth.refresh_tokens`): rotation with reuse detection, idle
  timeout 30 minutes, absolute limit 12 hours, server-side logout, "sign out everywhere else", and the
  5-minute fresh identity check for security changes. MFA, roles and workspaces come from the server on
  every request, so a reload never skips the authenticator step or widens access.

Details, cookie table, threats and tests: [../security/session-persistence.md](../security/session-persistence.md).

Note (2026-12-19): the review site now runs on **one site** through the static site's `/api/*` rewrite (`render.review.yaml`: `VITE_API_BASE=/`, `SAAS_COOKIE_SAMESITE=strict`), so its refresh cookie is first-party `SameSite=Strict`. The `None; Partitioned` form above applies only to a two-site layout (the "undo" path described in `render.review.yaml`).

## 13. The SaaS as built for M10 (integrated batch build `e9c6b0e`)

Synthetic data only. Nothing in this section is deployed to production. Every integration named here is behind a flag that is **off by default** (13.8). The code is the source of truth: `backend/medbridge/saas/*`, `db/migrations/*`, `frontend/src/saas/*`.

### 13.1 Components

```mermaid
flowchart LR
  subgraph Browser["Browser (one site)"]
    Root["Site root: common sign-in<br/>+ public prescription check page"]
    WS["Workspace pages<br/>patient.html, family.html,<br/>doctor.html, admin.html"]
    SW["App-shell service worker<br/>(offline gate, no API data cached)"]
    V1DB[("v1.1.1 IndexedDB<br/>medbridge-personal<br/>(read only)")]
    PDF["Prescription PDF + QR<br/>(rxPdf.ts, in the browser)"]
  end
  subgraph Static["Render static site"]
    Pages["Built pages and assets<br/>(CSP meta + headers)"]
    Rewrite["/api/* rewrite"]
  end
  subgraph API["SaaS API (FastAPI, backend/medbridge/saas)"]
    Auth["Sign-in and sessions<br/>accounts.py, auth.py, oidc.py,<br/>passkeys.py, stepup.py, prod_guard.py"]
    Clin["Clinical<br/>clinical.py, clinical_ai.py, rxnotify.py"]
    Pat["Patient and family<br/>patient.py, restore.py"]
    Adm["Clinic and platform admin<br/>admin.py"]
    Sched["Scheduling, Calendar, video<br/>scheduling.py, integrations/gcal.py"]
    Crypt["fieldcrypt.py (AES-256-GCM fields)<br/>secretbox.py (TOTP, tokens)"]
    Flags["flags.py (env flags, fail at start-up)"]
  end
  subgraph DB["PostgreSQL 16 (Render review DB / Neon production)"]
    MB[("schema mb: tenant data,<br/>FORCE RLS per request")]
    MBA[("schema mb_auth: sessions, factors,<br/>tokens (mb_app has no access)")]
    Audit[("audit log, hash chain")]
  end
  Google["Google<br/>OIDC sign-in, Calendar, Meet"]
  Resend["Resend<br/>email + delivery webhooks"]
  Root --> Pages
  WS --> Pages
  WS -->|"fetch /api/v2"| Rewrite --> API
  Root -->|"GET /api/v2/verify/rx/{code}"| Rewrite
  WS -.-> V1DB
  WS --> PDF
  Auth -->|"top-level redirect + code exchange"| Google
  Sched -->|"events, free/busy, Meet link"| Google
  Clin -->|"neutral email"| Resend
  Resend -->|"POST /api/v2/webhooks/resend (Svix)"| Clin
  API -->|"SET LOCAL ROLE + app.* settings"| MB
  Auth --> MBA
  API --> Audit
```

The review site and the production design both serve the pages and the API on **one site**: the static site rewrites `/api/*` to the API service, so the refresh cookie is first-party (`render.review.yaml`, `render.production.yaml`). On production the static site is `medbridge-web` and the API `medbridge-saas-api`; neither name is the v1.1.1 `medbridge-api` (`backend/tests_render/test_render_production_yaml.py` checks this).

### 13.2 Tenancy and row level security

- Every request runs in its own transaction (`db.py`). It switches to a fixed database role with `SET LOCAL ROLE` (`mb_app` for normal requests; NOLOGIN roles `mb_app`, `mb_ai`, `mb_job` from migration 0001) and sets the request context with `set_config(..., true)`: `app.user_id`, `app.tenant_id`, `app.roles`, `app.aal`, `app.break_glass`, `app.signup`, `app.step_up`. Row level security policies read those values, so one tenant's rows never reach another tenant's request, even if a query in Python forgets a filter.
- `mb_definer` (migration 0010) is a NOLOGIN role that owns the SECURITY DEFINER functions, so the migration owner can be a **non-superuser** (Render's default user on review, `mb_owner` without BYPASSRLS on Neon, `scripts/prod/neon-owner.sql`). Migrations that add definer functions end with `mb_meta.apply_definer_exemptions()`.
- Sign-in secrets live in schema `mb_auth`, which `mb_app` cannot read (`scripts/prod/rls-check.sql` and `tests_saas/test_schema_rls.py` check it).
- Synthetic and real data are kept apart (migration 0009): outside production only synthetic tenants and `@example.test` accounts exist; production refuses a database holding synthetic seed users (`app.py`, `prod_guard.py` C8). The optional D5 Verification Clinic is the one labelled exception ([PRODUCTION-VERIFICATION-ACCOUNTS.md](PRODUCTION-VERIFICATION-ACCOUNTS.md)).
- Emergency access ("break glass") is time-limited, needs a second platform admin and a fresh code, and is audited. A patient can refuse it (`POST /api/v2/patient/emergency-access/{bid}/refuse`, migration 0035), which also ends access already open.
- The audit log is append-only with a hash chain; `python -m medbridge.saas.audit_verify` recomputes it outside the database (it cannot detect a rewritten tail without an external anchor; see its docstring).

### 13.3 Sign-in: first-party, with optional Google and passkeys

`AUTH_PROVIDER=local` is MedBridge's own sign-in. On production it starts only when every safeguard C1 to C9 in `prod_guard.py` holds (cookies, host, keys, rate limits, password policy, step-up window, no dev paths, no seed, sign-up off unless approved); otherwise the API refuses to start and names what is missing.

| Way in | Routes | When it exists |
|---|---|---|
| Email + password, then authenticator code (staff always) | `/api/v2/auth/password/login`, `/auth/mfa/verify`, register, forgot and reset, recovery, change | `SAAS_FLAG_PUBLIC_REGISTRATION` is `invite` or `public` (`flags.py` property `accounts`) |
| Review sign-in: email + password + authenticator in one step | `/api/v2/auth/review/login`, enrolment `/review/enrol` | `SAAS_ENV=review` only |
| Email code | `/api/v2/auth/otp/start`, `/auth/otp/verify` | answers 404 on review and production |
| Continue with Google (redirect, OpenID Connect code flow) | `/api/v2/auth/google/start`, `/auth/google/callback`, `/auth/google/link` | `SAAS_FLAG_GOOGLE_SIGNIN=on` **and** `SAAS_GOOGLE_SIGNIN_REDIRECT_URI` set (start and callback); link needs the sign-in flag |
| Google script mode (older) | `/api/v2/auth/google/nonce`, `/auth/google/signin` | `SAAS_FLAG_GOOGLE_SIGNIN=on` |
| Passkeys (WebAuthn) | `/api/v2/auth/passkeys/*` | `SAAS_FLAG_PASSKEYS=on` with `SAAS_WEBAUTHN_RP_ID` and `SAAS_WEBAUTHN_ORIGINS` |
| D5 verification accounts (read only) | `/api/v2/auth/verification/login` | production with `PROD_VERIFICATION_ACCOUNTS=on` only |

`GET /api/v2/auth/options` tells the sign-in page which of these exist (`flags.py` `public_view`, no secrets; `google.mode` is `redirect`, `script` or null).

**Google redirect flow** (`oidc.py`):

```mermaid
sequenceDiagram
  participant B as Browser (patient.html)
  participant A as MedBridge API
  participant G as accounts.google.com
  B->>A: POST /api/v2/auth/google/start {accept_terms, invite}
  A-->>B: {auth_url} + httpOnly binding cookie mb_goidc (10 min)
  Note over A: stores only hashes of state and nonce,<br/>PKCE verifier sealed (secretbox)
  B->>G: top-level navigation (no Google script, no CSP change)
  G-->>B: redirect to /patient.html ?code&state (SAAS_GOOGLE_SIGNIN_REDIRECT_URI)
  B->>B: history.replaceState removes code and state
  B->>A: POST /api/v2/auth/google/callback {code, state}
  A->>G: token exchange with PKCE verifier + client secret
  G-->>A: ID token
  A->>A: verify ID token (RS256, iss, aud, azp, exp, email_verified), nonce, scopes
  A-->>B: signed in, or link_required, or neutral google_invalid
  B->>B: not a patient: open their own page (pageAfterGoogle, allowlisted)
```

Google comes back to ONE fixed SaaS page, `/patient.html` (review `https://medbridge-review-web.onrender.com/patient.html`, production `https://medbridge.rsprsai.com/patient.html`), never the site root: on production the root is the MedBridge landing page (owner decision D1 of 2026-12-20; the frozen v1.1.1 app is at `/records/`), which never reads `?code&state` (`flags.py` refuses the root, and any non-workspace page, on prod). The workspace page's sign-in (`WorkspaceSignIn` in `WorkspaceApp.tsx`, also on the review build when the page opens with Google's return) takes the code out of the address first; once signed in, `signinRoutes.pageAfterGoogle` sends a person whose roles do not include the patient page to the first of their own pages (`/doctor.html`, `/admin.html#clinic` ...), from the server's `/me` only, never from the URL; the session continues there on the refresh cookie.

Rules: scopes `openid email profile` only; roles never come from Google; an existing address links only after that account's own password sign-in (and second step) within 5 minutes; staff still need an authenticator or passkey; every refusal answers the same neutral `google_invalid` and is audited with its reason.

**Passkeys** (`passkeys.py`): discoverable credentials, user verification required on every ceremony, ES256 and RS256 only, signature counter checked, single-use 5-minute challenges. The RP ID is the final web host and can never change without everyone adding passkeys again (review `medbridge-review-web.onrender.com`, production `medbridge.rsprsai.com`). A passkey is never the only way back in: recovery is the email path with its delay (`SAAS_RECOVERY_DELAY_S`).

**Step-up** (`stepup.py`): a sensitive action needs a fresh identity check for this session within 5 minutes (`step_up_window_s`): an authenticator code or passkey, a re-check (`/api/v2/auth/reauth/*` or `/auth/passkeys/reauth/*`), or a sign-in that itself verified a code or passkey. Password-only or Google-only sign-in does not count. It guards whole-record export, consent changes, family sharing changes, revoking a doctor's access, email change, factor changes and linking Google. Deletion has its own stricter check (`restore.py`), and staff actions require `aal2` plus an authenticator (`app.step_up`). A refused request answers `403 step_up_required` and the page asks for the code.

**Sessions**: unchanged from section 12 (10-minute access token in memory, rotating refresh token in an httpOnly cookie, 30-minute idle and 12-hour absolute limits).

### 13.4 Google Calendar, Meet and the $0 video fallback

`scheduling.py` and `integrations/gcal.py`. With `SAAS_FLAG_GOOGLE_CALENDAR=on`, a doctor can connect a Google Calendar (scopes `calendar.freebusy` and `calendar.app.created`, PKCE, refresh token sealed). Every booking, rebooking and cancel then writes a **neutral** event (no patient name, no reason, no attendees, `sendUpdates=none`) into a calendar MedBridge created, and busy times hide slots. With `SAAS_FLAG_GOOGLE_MEET=on` (needs the calendar flag) a video visit's event asks Google for a Meet link, sealed in `appointments.video_ref_enc` and shown only in the join window. When there is no Meet link, `SAAS_VIDEO_FALLBACK=doctor_link` (migration 0041) uses the doctor's own saved room link (Google Meet, Zoom, Microsoft Teams or Whereby; public meet.jit.si refused), sealed in `mb_auth.doctor_video_links`. With the calendar flag off, the calendar routes are not mounted and nothing calls Google. Closing an account or "Delete all my personal data" revokes the stored Google grant (RFC 7009) and deletes the token whatever Google answers. A Google outage never fails a booking.

### 13.5 Prescriptions: notice, email link, PDF with QR check, withdraw and replace

`clinical.py`, `rxnotify.py`, migrations 0004, 0031, 0043; screens in `frontend/src/saas/clinical`.

1. The doctor signs a prescription (fresh authenticator code, `POST /api/v2/prescriptions/{rid}/approve`). The signature is a demo hash (`method: demo_hash`), not a legal electronic signature, and a demo prescription is never legally valid. It is in the patient's records at once (RLS).
2. With `SAAS_FLAG_RX_PATIENT_NOTIFY=on`, the in-app "A new prescription is ready" notice (no medicine names) is written in the signing transaction and can never undo the signature. After that, `rxnotify.py` records what the patient was told (`mb_auth.rx_notifications`): the in-app notice and one email row whose status says why no email went, if none did. An email is sent only when `SAAS_FLAG_EMAIL_NOTIFICATIONS=on`, a sender is configured, the patient gave the `email_updates` consent and did not opt out or bounce. The email is neutral (no doctor, clinic, medicine or diagnosis) and carries a 72-hour sign-in link `/patient.html#rx=<token>` (only its SHA-256 is stored). The signature never waits for or fails on email.
3. The PDF is built in the browser by one generator (`rxPdf.ts`) for patient and doctor, with a printed check code and a QR code. With `SAAS_FLAG_RX_PUBLIC_VERIFY=on`, anyone can open `/#v=<code>` (the production root, the landing page entry `landing-entry.tsx`, lazy-loads `verifyEntry.tsx`; `main.tsx` does the same in builds with a backend) which calls `GET /api/v2/verify/rx/{code}`: valid, withdrawn, replaced or invalid, with date, doctor and clinic, never the patient or a medicine. Codes are signed with `SAAS_RX_VERIFY_KEY` (default derived from `SAAS_FIELD_KEY`; changing either invalidates printed codes).
4. With `SAAS_FLAG_RESEND_WEBHOOKS=on`, `POST /api/v2/webhooks/resend` (Svix signature with `RESEND_WEBHOOK_SECRET`) moves the doctor's email status to delivered or bounced.
5. Withdraw and replace (0043): `POST /api/v2/prescriptions/{rid}/withdraw {reason}` (fixed reasons `entered_in_error`, `wrong_patient`, `wrong_medicine_or_dose`, `no_longer_needed`) and `POST /api/v2/prescriptions/{rid}/replace` (a new draft; when it is signed, the old one becomes superseded with `replaced_by_id`). Both need the signing doctor and a fresh step-up, are checked in the database too (`aal2`), and are audited.

### 13.6 Legacy v1.1.1 records on the device

The SaaS will run on the v1.1.1 address, where browsers may hold v1.1.1 records in IndexedDB (`medbridge-personal`). `frontend/src/saas/legacy/` (`v1Device.ts`, `DeviceRecords.tsx`) detects them read-only and shows "Records on this device" in the patient workspace: first save the v1.1.1 backup file, then, with explicit consent, add chosen people's reports and medicines through the same checked import as a backup file (`POST /api/v2/patient/{pid}/import`). Each item keeps its device id (`v1:<id>`), so an interrupted or repeated add never duplicates. Nothing writes to, upgrades or deletes the v1.1.1 database. `scripts/rollback/sw-retire.js` retires the SaaS service worker if production rolls back to v1.1.1 ([PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md) section 6).

### 13.7 Field encryption and lenient reads

- `fieldcrypt.py`: every `*_enc` column (names, appointment reasons, diagnoses, notes, prescriptions, transcripts, and others) is AES-256-GCM encrypted in the API with `SAAS_FIELD_KEY`. The associated data binds each value to its column and its patient (`mb-field|<table.column>|<patient id>`), so a value copied to another column or another patient no longer decrypts. The database sees only ciphertext; seeds write `mb_seal(...)` calls that `migrate.py` turns into ciphertext.
- `secretbox.py`: AES-256-GCM for small secrets (TOTP seeds with `SAAS_TOTP_KEY`; Google tokens, PKCE verifiers and room links are sealed with associated data bound to their owner).
- **Lenient reads** (`fieldcrypt.open_lenient`): a stored value an older build left unreadable (wrong format, another key, another patient, not UTF-8) reads as blank and is flagged, so one bad row never breaks a whole screen. The log names only the column, row and error class. Screens say the part "could not be opened" (`RowGuard.tsx`, profile notice). Editing a profile whose name or notes are unreadable is refused with `409 unreadable` unless the person ticks that they replace them (`replace_unreadable: true`); replacing an unreadable signed prescription is refused.
- There is no key id or re-encryption tool yet, so `SAAS_FIELD_KEY` and `SAAS_TOTP_KEY` cannot be rotated on a database you keep (finding PROD-G2). Keep the owner's offline copies.

### 13.8 Flags and switches

Three kinds, all off or mock by default:

| Kind | Where | How it changes | Effect when off |
|---|---|---|---|
| Environment flags (`SAAS_FLAG_*`, `SAAS_EMAIL_SENDER`, `SAAS_VIDEO_FALLBACK`, `PROD_VERIFICATION_ACCOUNTS`) | `flags.py` `load()` | Render environment, then a restart. A wrong or incomplete value stops the API at start-up | The routes are not mounted (404) and no outside service is called |
| Adapters (`SAAS_*_ADAPTER`, AI chain) | `adapters.py`, `integrations/__init__.py`, `integrations/ai.py`, `clinical_ai.py` | Render environment | mock or built-in; in production a mock email or payment adapter fails closed |
| Database feature flags (Platform settings) | table `feature_flags`, `GET/PUT/DELETE /api/v2/admin/flags` | A platform admin in the Platform admin workspace, with a fresh code | Seeded keys such as `scribe.enabled`, `ai.ask.personal`, `family.nri`, `abdm.enabled` |

The complete table of environment variables is [SAAS-ENV.md](SAAS-ENV.md).

### 13.9 Where it runs

| Environment | API | Web | Database | Data |
|---|---|---|---|---|
| Local | `uvicorn medbridge.saas.app:create_app --factory` | Vite preview of a build | your PostgreSQL 16 | synthetic |
| CI | the same, started by the suites | builds per suite | `postgres:16` service, superuser and non-superuser jobs | synthetic |
| Review | Render `medbridge-review-api` (free, Singapore); start command runs `migrate --seed` and `review bootstrap` | Render `medbridge-review-web` with the `/api/*` rewrite | Render free PostgreSQL (30-day renewal) | synthetic `@example.test` |
| Production (live since 2026-12-22; `2559d13` since 2026-12-23) | Render `medbridge-saas-api`; `migrate` without seed; no HTTP health check (lets Neon sleep) | Render `medbridge-web`, custom domain `medbridge.rsprsai.com` | Neon Free, Postgres 16, `verify-full` TLS | synthetic and staff accounts only; real patient onboarding off |
