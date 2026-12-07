# MedBridge AI hosted backend (API v1)

The hosted backend gives the GitHub Pages frontend real AI conversations in English, Telugu and
Hindi, for $0, on Render's free plan. It lives in `backend/medbridge/hosted/` and is separate from
the older local backend (`backend/medbridge/main.py`, which keeps OCR, Chroma and LangGraph for
local and Docker use). The hosted API is built to fit in 512 MB and does no OCR: reports are read
in the browser and only the extracted values are sent, and only after the user agrees.

> Educational information only. Not medical advice. For adults (18+). The hosted demo is meant
> for synthetic (made-up) data. It is not HIPAA compliant and has not been clinically validated.

## Architecture

```
GitHub Pages (React)  --HTTPS, CORS-->  Render free web service (1 instance, 1 worker)
                                         FastAPI  medbridge.hosted.app:app
                                           ├─ safety.py      emergency + scope + injection pre-screen (EN/TE/HI, Tenglish, Hinglish)
                                           ├─ privacy.py     identifier scrubbing, context allow-list
                                           ├─ limits.py      per-IP rate limit, per-provider free-tier budgets, answer cache
                                           ├─ rag.py         LangChain retriever over a prebuilt FAISS index + fastembed (ONNX) query embedder
                                           ├─ providers.py   Gemini (google-genai) -> Gemini fallback model -> Groq (OpenAI-compatible HTTP)
                                           ├─ prompts.py     system prompt and message layout
                                           └─ chat.py        the pipeline and post-generation checks
```

Reused from the existing backend: the MedlinePlus corpus (`data/corpus/medlineplus.jsonl`, 52 pages,
376 passages), the passage splitter, the English/Telugu/Hindi emergency and scope rules
(`medbridge/safety.py`), the safety and refusal texts in three languages (`data/i18n.json`), the
citation verifier (`medbridge/agent/verify.py`), the extractive writer used for the no-AI answer,
and the Telugu/Hindi topic summaries and aliases (`data/topics.json`, machine translated, not
reviewed by a medical translator).

### Data flow for `POST /api/v1/chat`

1. **Size and rate checks.** Question at most 1,000 characters (413 otherwise), history at most
   6 turns. Per IP: 10 requests per minute and 100 per day, otherwise
   `429 {"error": "rate_limited", "retry_after": seconds}` with a `Retry-After` header.
2. **Safety pre-screen, before any model call.** Emergency signs (chest pain, trouble breathing,
   stroke signs, suicidal thoughts, overdose, heavy bleeding, seizures, unresponsiveness,
   anaphylaxis) in English, Telugu script, Hindi script, Tenglish and Hinglish return the fixed
   emergency message (911 in the US, 112 or 108 in India, 988 / Tele-MANAS 14416 for a crisis) with
   `mode="emergency"`. Questions asking for a dose, a diagnosis, a prescription or whether to
   start/stop/change a medicine return a fixed refusal with `mode="refusal"`. Text that tries to
   change the rules ("ignore previous instructions", "reveal your system prompt", fake tags) is
   also refused without calling a model.
3. **Privacy.** `context` keeps only `profile.age`, `profile.sex`, `results[]` (test, value, unit,
   range, date) and `medicines[]`; any other field (name, email, IDs) is dropped by the schema.
   Emails, phone numbers, Aadhaar/SSN/PAN-like numbers, record numbers and "my name is ..." phrases
   are replaced with placeholders in the question, history and context text.
4. **English search query.** Telugu/Hindi questions (script or romanised) are rewritten into a short
   English query by the LLM. Without a model, small word lists map them instead
   (glossary, topic aliases, romanised words).
5. **Retrieval.** fastembed embeds the query with ONNX all-MiniLM-L6-v2. FAISS (inner product on
   normalised vectors) returns 16 candidates, re-ranked with a keyword score (0.65 vector + 0.35
   keyword), top 4 kept. Best score below 0.33 means "not in my sources".
6. **Generation.** The model gets the numbered passages, the user's data block (if any) and the
   question in tags, and must reply with JSON
   `{"general", "from_your_data", "needs_clarification"}`. The system prompt fixes the rules:
   sources only, a citation after every sentence, no diagnosis, no dosing, no medicine changes,
   emergency advice, plain conversational Telugu/Hindi with medical terms in English, and
   understanding of Tenglish/Hinglish.
7. **Post-generation checks.**
   * every citation must point to a retrieved passage; sentences with no valid citation are
     removed (advice to see a doctor or call an emergency number is allowed without one);
   * every number in a `general` sentence must appear in the cited passage;
   * English sentences must also pass the existing support check (word overlap or embedding
     similarity with the cited passage, unknown-word check);
   * sentences that tell someone to start/stop/change a medicine, give a dose, or state a diagnosis
     are removed;
   * every number in `from_your_data` must appear in the user's data; it is `null` without context;
   * citations are renumbered to one per MedlinePlus page and returned as `{title, url}`.
   If nothing survives, the answer falls back (step 8) with a notice saying the AI answer failed
   the source check.
8. **Fallback (`mode="fallback"`)** when there is no key, every provider is out of budget, every
   provider failed, or the checks removed everything. English answers are sentences taken from
   the retrieved MedlinePlus passages (or the page summary for "what is" questions); Telugu/Hindi
   answers use the page's pre-translated summary, labelled as machine translated. With context,
   `from_your_data` lists the user's matching values and whether each is above, below or within
   the report's own range. The `notice` field explains why, in the user's language. The user never
   gets an error page for a provider problem.

### Which provider sees what

| Request | Order tried |
|---|---|
| No personal data (`context` absent) | Gemini `GEMINI_MODEL` → Gemini `GEMINI_FALLBACK_MODEL` → Groq `GROQ_MODEL` → fallback |
| With personal data (`context` present, sent only after consent in the frontend) | Groq only → fallback. Gemini is never used. |

Reason: the Gemini API free tier may use prompts and responses to improve Google products and
human reviewers may read them, and its terms ask users not to submit personal information. Groq
does not retain inference data by default and Zero Data Retention can be switched on.

## API contract v1

`GET /api/v1/health`

```json
{"status": "ok", "llm_provider": "gemini", "llm_available": true, "rag_ready": true,
 "version": "1.0.0-v1", "notice": "Educational information only, not medical advice. For adults (18+). ...",
 "min_age": 18, "passages": 376, "pages": 52,
 "budgets": [{"provider": "gemini", "model": "gemini-3.5-flash-lite", "used_for_personal_data": false,
              "cooling_down": false, "requests_per_minute_left": 12, "requests_per_day_left": 450,
              "tokens_per_minute_left": 200000, "tokens_per_day_left": null, "day": "2026-12-07"}],
 "counters_note": "Budgets and rate limits are counted in memory and reset when the server restarts."}
```

`POST /api/v1/chat`

```json
{"question": "Is my LDL high?", "language": "en",
 "history": [{"role": "user", "content": "..."}],
 "context": {"profile": {"age": 58, "sex": "female"},
             "results": [{"test": "LDL Cholesterol", "value": 162, "unit": "mg/dL", "range": "0-100", "date": "2026-11-01"}],
             "medicines": ["atorvastatin"]}}
```

Response:

```json
{"answer": "general text [1]\n\nfrom-your-data text",
 "sections": {"general": "... [1]", "from_your_data": "Your report shows LDL Cholesterol 162 mg/dL (the report's range is 0-100), which is above that range. ..."},
 "citations": [{"title": "LDL: The \"Bad\" Cholesterol", "url": "https://medlineplus.gov/ldlthebadcholesterol.html"}],
 "emergency": false, "emergency_message": null, "language": "en",
 "mode": "llm", "provider": "groq:openai/gpt-oss-120b", "notice": "Written by an AI model ..."}
```

`mode` is `llm`, `fallback`, `emergency` or `refusal`. `provider` is `name:model`,
`medlineplus-retrieval` for fallback answers, or `null` for fixed safety replies.

Errors: `413 {"error": "too_long"}`, `422 {"error": "invalid_request", "fields": [...]}` (the
submitted values are never echoed), `429 {"error": "rate_limited", "retry_after": n}`,
`503 {"error": "llm_unavailable"}` only if the knowledge index itself failed to load.
`/api/v1/translate` is not implemented.

CORS allows `https://ramakrishnachepuri.github.io` (override with `ALLOWED_ORIGINS`) and
`http://localhost:<port>` / `http://127.0.0.1:<port>` for development. Interactive docs:
`/api/v1/docs`.

## Free-tier limits and budgets

Budgets are set below each provider's free limits and counted for **every** call, including the
Telugu/Hindi query rewrite. Each Gemini model has its own counters. Daily counters reset at
midnight America/Los_Angeles. A provider that answers 429 is skipped for `PROVIDER_COOLDOWN_S`
(90 s) and its minute is treated as used up; 401/403 and 5xx also trigger the cooldown.

| Provider / model | Free limit (as given for this project) | Budget used by the API (env var) |
|---|---|---|
| Gemini `gemini-3.5-flash-lite` | 15 RPM, 250,000 TPM, 500 RPD | `GEMINI_RPM_BUDGET=12`, `GEMINI_TPM_BUDGET=200000`, `GEMINI_RPD_BUDGET=450` |
| Gemini `gemini-3.1-flash-lite` (backup) | not checked for this project | same budget values, separate counters |
| Groq `openai/gpt-oss-120b` | 30 RPM, 1,000 RPD, 8,000 TPM, 200,000 TPD | `GROQ_RPM_BUDGET=25`, `GROQ_RPD_BUDGET=900`, `GROQ_TPM_BUDGET=7000`, `GROQ_TPD_BUDGET=180000` |

Token use is estimated before a call (prompt characters / 3 + the output cap) and corrected with
the provider's reported usage afterwards. One English question uses one Gemini request; a Telugu
or Hindi question uses two (rewrite + answer). Identical questions without history or context
are cached for 10 minutes (`CACHE_TTL_S`).

**All counters (per-IP limits, budgets, cache) live in memory.** They reset when Render restarts
or spins the service down. That is acceptable for a free demo: the provider's own limits still
apply, and a 429 from the provider moves the request to the next provider or to the fallback.

Render free: 0.1 CPU, 512 MB RAM, sleeps after 15 minutes without traffic, about a minute to wake,
750 instance hours a month, ephemeral disk, one instance. The frontend should call
`/api/v1/health` on load and show "waking up the server" while it waits.

## Memory (measured)

Measured locally on 7 Dec 2026 with Python 3.12, uvicorn, one worker, by sampling the process RSS
with psutil while sending 16 mixed English/Telugu/Hindi requests (`/tmp`-style smoke script and
`tests_hosted/test_memory.py`):

| State | RSS |
|---|---|
| Just started (health answering, embedder not loaded yet) | 89 MB |
| After the background warm-up loaded the ONNX embedder | 261 MB |
| Peak, no keys (retrieval fallback) | 263 MB |
| Peak, with (invalid) keys so the Gemini SDK loads and real Gemini/Groq calls fail over | 296 MB |

The test fails above 450 MB. Render's own Metrics page is the final word; check it after deploy.
Startup to first healthy response was about 2 s locally (Render adds its own wake-up time).

## Environment variables

| Name | Default | Notes |
|---|---|---|
| `GEMINI_API_KEY` | empty | secret, Render Dashboard only (`sync: false`) |
| `GROQ_API_KEY` | empty | secret, Render Dashboard only (`sync: false`) |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | primary |
| `GEMINI_FALLBACK_MODEL` | `gemini-3.1-flash-lite` | second Gemini model |
| `GEMINI_THINKING_LEVEL` | empty | passed to Gemini only when set |
| `GROQ_MODEL` | `openai/gpt-oss-120b` | |
| `GROQ_REASONING_EFFORT` | `low` | gpt-oss only |
| `GEMINI_*_BUDGET`, `GROQ_*_BUDGET` | see table above | 0 = no limit |
| `RATE_PER_MIN` / `RATE_PER_DAY` | 10 / 100 | per IP |
| `CACHE_TTL_S` | 600 | 0 turns the cache off |
| `ALLOWED_ORIGINS` | `https://ramakrishnachepuri.github.io` | comma separated, no trailing slash |
| `PROVIDER_COOLDOWN_S` | 90 | |
| `LLM_TIMEOUT_S` | 25 | |
| `EMBEDDER` | `fastembed` | `keyword` disables the vector search (no model) |
| `WARMUP_ON_START` | true | load the embedder in the background after start |
| `TRUST_PROXY_HEADERS` | true | use `X-Forwarded-For` (Render's proxy) for the client IP |

Keys are read only from the environment, kept as `SecretStr`, never logged (a log filter also
masks anything shaped like a Google/Groq/OpenAI key) and never returned. `backend/.env.example`
has placeholders only. `tests_hosted/test_privacy_secrets.py` scans every tracked file for
key-shaped strings and checks that `render.yaml` declares the keys with `sync: false` and no value.
Logs record only metadata (request id, language, mode, provider, call count, latency), never the
question, the answer or the context.

## Deploy on Render (step by step)

1. Get the keys first (see the account steps in the hosting plan): a Gemini API key from
   Google AI Studio restricted to the Gemini API with billing off, and a Groq key on the Free plan
   with Zero Data Retention switched on. Keep them in a password manager.
2. Merge `backend-v2` into `main` (the Blueprint deploys `main`).
3. Sign in at https://dashboard.render.com with GitHub, Hobby workspace, no payment method.
4. **New → Blueprint**, give Render access to only the `medbridge-ai` repository, select it.
   Render reads `render.yaml`: one free Python web service `medbridge-api`.
5. Render asks for `GEMINI_API_KEY` and `GROQ_API_KEY` (they are `sync: false`). Paste them there
   and nowhere else. Leaving one empty is fine: that provider is simply not used.
6. Deploy. The build runs `pip install -r backend/requirements-hosted.txt` and downloads the ONNX
   query model into `backend/.fastembed_cache` (about 90 MB, kept with the build, so wake-ups do
   not download it again). Start command:
   `uvicorn --app-dir backend medbridge.hosted.app:app --host 0.0.0.0 --port $PORT --workers 1 --proxy-headers --forwarded-allow-ips "*"`.
   Python is pinned with `PYTHON_VERSION=3.12.8`. Health check path: `/api/v1/health`.
7. Open `https://<service>.onrender.com/api/v1/health`. Expect `"rag_ready": true` and
   `"llm_available": true`.
8. Set the frontend's `VITE_API_BASE` to that URL (a public value, not a secret) and rebuild Pages.
9. Run the live evaluation once: `cd backend && python scripts/eval_live.py --base https://<service>.onrender.com`.
   It writes `docs/eval/live-<date>.json`.
10. Watch **Metrics → Memory** in Render while asking a few questions; it should stay far below 512 MB.

Changing a key later: **Service → Environment**. Blueprint syncs ignore `sync: false` values after
the first creation.

## Run locally

```bash
cd backend
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-hosted-dev.txt
python -m medbridge.hosted.build_index --fetch-model   # downloads the query model once
cp .env.example .env                                     # optional: add keys locally, never commit
uvicorn medbridge.hosted.app:app --port 8000
python -m pytest tests_hosted -v                         # no keys needed; providers are mocked
```

Rebuild the committed index only when `data/corpus/medlineplus.jsonl` changes:
`python -m medbridge.hosted.build_index` (a test fails if the index is out of date).

## Tests

`backend/tests_hosted/` (run in CI job "Hosted API"): API contract shape, health, validation,
emergencies in English/Telugu/Hindi including Tenglish and Hinglish (none may reach a model),
refusals in all three languages, prompt-injection attempts, the output guard, provider failover
with mocked providers (quota, 5xx, timeouts, private lane), free-tier budgets (RPM/RPD/TPM/TPD,
Pacific-day reset, rewrite counted, translated notice when all are used up), post-generation
citation and number checks, identifier scrubbing and what reaches the model, per-IP rate limits,
cache, CORS, secret scan, retrieval quality on six lab questions, no-key mode in all three
languages, and the memory budget with a real uvicorn process.

**Live LLM evaluation: pending.** No API keys existed when this was built, so no live model
answers have been run or measured. `backend/scripts/eval_live.py` runs 30 synthetic cases and
records real numbers once keys exist.

## Privacy and limitations

* The hosted demo is for synthetic data. The frontend must keep showing: educational only, not
  medical advice, 18+, do not enter names, ID numbers or real records.
* General questions may be sent to the Gemini API free tier, where Google may use them to improve
  its products and human reviewers may read them. Report values go to Groq only.
* Nothing is stored on the server. Counters and the cache are in memory only.
* The safety rules are regular expressions. They catch common phrasings, lean towards false
  alarms, and are not clinical triage.
* Telugu and Hindi answers from the model are checked for valid citations and numbers, not for
  meaning (the support check needs English). Telugu/Hindi texts written for this project are
  machine translated or self-written and have not been reviewed by a medical translator.
* Rate limiting is per process and per IP, so it resets on restart and can be bypassed by
  changing IP. The provider-side limits still protect the free quota.
