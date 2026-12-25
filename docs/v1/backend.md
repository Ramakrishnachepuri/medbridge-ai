> This page covers the older v1.1.1 personal app (its hosted API, `/api/v1`). For the MedBridge platform see the [project README](../../README.md).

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
                                           ├─ limits.py      per-IP rate limit (HMAC-hashed IPs), per-provider free-tier budgets, answer cache
                                           ├─ store.py       counter store: memory, or Upstash Redis REST (durable, fail-open)
                                           ├─ quota.py       reads Gemini RESOURCE_EXHAUSTED details and Groq rate-limit headers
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
| With personal data (`context` present, sent only after consent in the frontend) | Since v1.1.1: no AI model (`MB_PRIVATE_NO_LLM`, `MB_REPORT_VALUES_NO_LLM`), MedlinePlus retrieval plus the values. Before: Groq only → fallback. Gemini is never used. |

Reason: the Gemini API free tier may use prompts and responses to improve Google products and
human reviewers may read them, and its terms ask users not to submit personal information. Groq
does not retain inference data by default and Zero Data Retention can be switched on.

## API contract v1

`GET /api/v1/health` (real output from the live service, abridged to two providers)

```json
{
 "status": "ok",
 "llm_provider": "gemini",
 "llm_available": true,
 "rag_ready": true,
 "version": "1.0.0-v1",
 "min_age": 18,
 "budgets": [
  {
   "provider": "gemini",
   "model": "gemini-3.5-flash-lite",
   "used_for_personal_data": false,
   "cooling_down": true,
   "cooldown_until": "2026-12-07T17:05:49+00:00",
   "cooldown_reason": "error 400",
   "last_error_class": "APIError 400 FAILED_PRECONDITION msg=location_not_supported",
   "last_error_at": "2026-12-07T16:55:49+00:00",
   "last_ok_at": null,
   "requests_per_minute_left": 12,
   "requests_per_day_left": 223,
   "tokens_per_minute_left": 200000,
   "tokens_per_day_left": null,
   "day": "2026-12-07"
  },
  {
   "provider": "groq",
   "model": "openai/gpt-oss-120b",
   "used_for_personal_data": true,
   "cooling_down": false,
   "cooldown_until": null,
   "cooldown_reason": null,
   "last_error_class": null,
   "last_error_at": null,
   "last_ok_at": "2026-12-07T17:02:34+00:00",
   "requests_per_minute_left": 25,
   "requests_per_day_left": 404,
   "tokens_per_minute_left": 7000,
   "tokens_per_day_left": 41652,
   "day": "2026-12-07",
   "provider_reported": {
    "limit_requests_day": 1000,
    "remaining_requests_day": 956,
    "reset_requests_s": 3801.6,
    "limit_tokens_minute": 8000,
    "remaining_tokens_minute": 6316,
    "reset_tokens_s": 12.629,
    "at": "2026-12-07T17:02:34+00:00"
   }
  }
 ],
 "counters_note": "Budgets and rate limits are counted in memory and reset when the server restarts. Limits are reduced to 50% while counters are not durable.",
 "counters": {
  "store": "memory",
  "durable": false,
  "degraded": true,
  "degraded_reason": "no durable store configured (UPSTASH_REDIS_REST_URL / _TOKEN not set)",
  "note": "Counters are kept in memory and reset when the server restarts.",
  "ip_hash_secret": "env"
 },
 "conservative_limits": true,
 "passages": 376,
 "pages": 52
}
```

Per provider, health shows only the error **class** (exception type, HTTP status, the provider's
enum such as `RESOURCE_EXHAUSTED` / `API_KEY_INVALID`, a Gemini quota id, the finish reason of an
empty answer, or a short tag for a known Gemini message such as `msg=location_not_supported`) and
UTC timestamps; never request content, answer text, provider error messages or keys. `counters`
says which counter store is active and whether it is degraded; `provider_reported` is what Groq's
rate-limit headers said on the last response.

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
submitted values are never echoed; a body that is not JSON gives `422 {"error": "invalid_json",
"message": "...", "fields": []}`), `429 {"error": "rate_limited", "retry_after": n}`,
`503 {"error": "llm_unavailable"}` only if the knowledge index itself failed to load.
`/api/v1/translate` is not implemented.

CORS allows `https://medbridge.rsprsai.com` and `https://ramakrishnachepuri.github.io` (override with `ALLOWED_ORIGINS`) and
`http://localhost:<port>` / `http://127.0.0.1:<port>` for development. Interactive docs:
`/api/v1/docs`.

## Free-tier limits and budgets

Budgets are set below each provider's free limits and counted for **every** call, including the
Telugu/Hindi query rewrite. Each Gemini model has its own counters. Daily counters reset at
midnight America/Los_Angeles.

| Provider / model | Free limit (as given for this project) | Budget used by the API (env var) |
|---|---|---|
| Gemini `gemini-3.5-flash-lite` | 15 RPM, 250,000 TPM, 500 RPD | `GEMINI_RPM_BUDGET=12`, `GEMINI_TPM_BUDGET=200000`, `GEMINI_RPD_BUDGET=450` |
| Gemini `gemini-3.1-flash-lite` (backup) | not checked for this project | same budget values, separate counters |
| Groq `openai/gpt-oss-120b` | 30 RPM, 1,000 RPD, 8,000 TPM, 200,000 TPD ([Groq rate limits](https://console.groq.com/docs/rate-limits)) | `GROQ_RPM_BUDGET=25`, `GROQ_RPD_BUDGET=900`, `GROQ_TPM_BUDGET=7000`, `GROQ_TPD_BUDGET=180000` |

Token use is estimated before a call (prompt characters / 3 + the output cap) and corrected with
the provider's reported usage afterwards. One English question uses one LLM request; a Telugu
or Hindi question uses two (rewrite + answer). Identical questions without history or context
are cached for 10 minutes (`CACHE_TTL_S`).

### What happens when a provider says no

| Provider signal | What the API does |
|---|---|
| Gemini 429 `RESOURCE_EXHAUSTED` with a `QuotaFailure` quotaId containing `PerDay` | model skipped until the next midnight America/Los_Angeles |
| Gemini 429, per-minute quota | skipped for `RetryInfo.retryDelay` seconds (else `PROVIDER_COOLDOWN_S`), minute counted as used |
| Groq 429 whose body names `(RPD)` or `(TPD)` | skipped for Groq's `retry-after` / `x-ratelimit-reset-requests` (else until Pacific midnight) |
| Groq 429 for `(RPM)` / `(TPM)` | skipped for `retry-after` seconds, minute counted as used |
| Groq `x-ratelimit-*` headers on **every** response (requests = per day, tokens = per minute) | our counters are raised to Groq's real numbers (never lowered); `remaining-requests: 0` skips the model until `reset-requests` |
| 401 / 403 / 404, Gemini `FAILED_PRECONDITION`, a local config error | model skipped for 10 minutes |
| other 400 | 5 minutes |
| 5xx, timeouts, connection errors | `PROVIDER_COOLDOWN_S` (90 s) |

Cooldowns are stored with the other counters, so a restart does not retry a model that is out of
quota. When every provider is out of budget or refusing with 429, the user gets a retrieval-only
answer (HTTP 200) with a translated notice: "The AI is resting due to free usage limits; here is
information from MedlinePlus." (Telugu and Hindi versions in `lang.py`). Any unexpected error in
the pipeline also ends in a retrieval-only answer, never a 500.

### Durable counters (rate limits survive restarts)

Render free has no disk, so counters are kept in memory **and**, when configured, in **Upstash
Redis** over its REST API (`store.py`). The in-memory copy answers every check; Upstash receives
the increments and is read once per counter group after a restart.

* **What is stored** (enforced by an allow-list regex in `store.py`, tested): integer counters and
  cooldown times only, every key with a TTL that ends with its window:

  | Key | Value | TTL |
  |---|---|---|
  | `rl:ip:<HMAC-SHA256(IP_HASH_SECRET, ip), 32 hex>:m:<epoch minute>` | requests this minute | to the end of the minute + 10 s (≤ 70 s) |
  | `rl:ip:<hmac>:d:<YYYY-MM-DD Pacific>` | requests today | to midnight America/Los_Angeles + 5 min |
  | `quota:<provider>:<model>:m:<epoch minute>:req` / `:tok` | LLM requests / tokens this minute | ≤ 70 s |
  | `quota:<provider>:<model>:d:<YYYY-MM-DD Pacific>:req` / `:tok` | LLM requests / tokens today | to Pacific midnight + 5 min |
  | `cooldown:<provider>:<model>` | epoch second the model may be used again | until then |

  Never question text, answers, report or profile data, or raw IP addresses. The IP is hashed
  with HMAC-SHA256 and the secret `IP_HASH_SECRET` (declared in `render.yaml` with
  `generateValue: true`; if it is missing the key is derived from the Upstash token, and without
  either a random per-process key is used and a warning is logged). The client IP comes from
  Cloudflare's `CF-Connecting-IP` / `True-Client-IP`, not from the forgeable left end of
  `X-Forwarded-For`: Render appends to whatever the client sends, and before this change a fake
  `X-Forwarded-For` per request bypassed the per-IP limit on the live service (12 of 12 requests
  got 200; without the header the 11th got 429).
* **Fail-open:** each Upstash call has a 0.3 s timeout (`UPSTASH_TIMEOUT_S`). On a timeout, HTTP
  error or bad reply the store logs the error class (never the URL or token), counts in memory for
  `UPSTASH_RETRY_S` (30 s), then tries again. Health shows `"degraded": true` and the error class.
* **Conservative mode:** whenever counters are not durable (no Upstash configured, or Upstash
  unreachable), per-IP limits and the providers' **daily** budgets are multiplied by
  `MEMORY_BUDGET_FACTOR` (0.5): 5 questions/min and 50/day per IP, 225 requests a day per Gemini
  model and 450 for Groq. Per-minute provider budgets are not reduced: a restart cannot hide a
  minute's use (it takes about a minute) and the providers' own 429s and headers still guard them.
  Health shows `"conservative_limits": true`.
* **Upstash free tier (checked 7 Dec 2026 on the official pages):** $0, 500K commands per month,
  250 MB data, 10 GB bandwidth per month, 1 free database, up to 10,000 commands per second. No
  payment method is needed; adding one moves every free resource on the account to the paid
  plan, so do not add a card. Sources: https://upstash.com/pricing/redis ,
  https://upstash.com/pricing/redis.md , https://upstash.com/docs/redis/overall/billing
  (pipelines are billed per command; `MULTI`/`EXEC` add 2; Lua scripts add one per `redis.call`,
  which is why the store uses plain pipelines and sends `EXPIRE` only for keys it just created).
* **Commands per question:** per-IP check 2 INCRBY (+2 EXPIRE when a minute/day bucket is new, +1
  MGET the first time an IP is seen after a restart); per LLM call 3 (Gemini) or 4 (Groq) INCRBY
  on reserve, 1-2 on settle, +1 when Groq's headers correct a counter, plus EXPIREs on new
  buckets. Typical: English question ~7-10, Telugu/Hindi ~12-16, cached or safety reply 2-4.
  Worst case, if every free LLM budget were used up every day (2 x 450 Gemini + 900 Groq calls
  plus ~1,800 questions) that is about 15,000 commands a day; normal demo traffic is a small
  fraction. `UPSTASH_DAILY_COMMAND_BUDGET` (15,000/day, ~450K/month) is a hard guard: past it the
  store switches to memory (conservative mode) until the next Pacific day, so the 500K monthly free
  allowance is never exceeded.

Render free: 0.1 CPU, 512 MB RAM, sleeps after 15 minutes without traffic, about a minute to wake,
750 instance hours a month, ephemeral disk, one instance. The frontend should call
`/api/v1/health` on load and show "waking up the server" while it waits.

## Live status: why Gemini is not answering (found 7 Dec 2026)

Symptom: general questions (for example "HbA1c ante enti?", Telugu, no context) were answered by
`groq:openai/gpt-oss-120b` although Gemini is first in the lane and its health budgets looked
almost untouched.

Root cause, from the new per-provider diagnostics on `/api/v1/health` after reproducing the call
on the live service: **both Gemini models fail with
`APIError 400 FAILED_PRECONDITION msg=location_not_supported`**, the Gemini API's "User location
is not supported for the API use" answer. Google rejects requests coming from where the Render
service runs (`region: singapore` in `render.yaml`), before any model work, so the model ids,
the SDK, the thinking settings and the Telugu-to-English rewrite are not the cause. Each failure
took well under a second, which is why answers were still fast. Because v1 only cooled a provider
down after 429/401/403/5xx, every question (and every Telugu/Hindi rewrite) tried both Gemini
models first, used up two requests of their budgets for nothing (the "448 of 450 left" seen on
health) and only then reached Groq.

What changed in code: the error class and time are now visible on health; `FAILED_PRECONDITION`
(and 401/403/404) skip the model for 10 minutes instead of being retried on every question;
known Gemini error messages are reduced to a short tag (`location_not_supported`,
`free_tier_not_in_country`, `billing_required`, `api_key_invalid`, ...) without keeping the text.

What fixes it (needs the Render account, not code): run the service in a region Google serves.
Render cannot move an existing service to another region, so create the service again from the
Blueprint with `region: oregon` or `region: virginia` (the United States is on Google's list,
https://aistudio.google.com/docs/available-regions ; Singapore is on that list too, so Google is
judging the location of Render's outbound address, not the region's name), copy the environment variables, and point the frontend's `VITE_API_BASE`
at the new URL. Until then the API works on Groq for everything, with the same safety, citation
and privacy rules; report data was and still is sent to Groq only.

Routing, as coded and tested (`test_gemini_primary_for_general_groq_only_for_report_context`,
`tests_hosted/test_failover.py`): general questions go Gemini `gemini-3.5-flash-lite` →
Gemini `gemini-3.1-flash-lite` → Groq; requests carrying report context go to Groq only and never
to Gemini (also when Groq is down: retrieval-only answer).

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
| `ALLOWED_ORIGINS` | `https://medbridge.rsprsai.com,https://ramakrishnachepuri.github.io` | comma separated, no trailing slash |
| `PROVIDER_COOLDOWN_S` | 90 | |
| `LLM_TIMEOUT_S` | 25 | |
| `EMBEDDER` | `fastembed` | `keyword` disables the vector search (no model) |
| `WARMUP_ON_START` | true | load the embedder in the background after start |
| `TRUST_PROXY_HEADERS` | true | client IP from `CF-Connecting-IP` / `True-Client-IP` (Render's Cloudflare edge), last resort leftmost `X-Forwarded-For` |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | empty | secret, Render Dashboard only; enables durable counters |
| `UPSTASH_TIMEOUT_S` / `UPSTASH_RETRY_S` | 0.3 / 30 | per-call timeout; memory-only period after a failure |
| `UPSTASH_DAILY_COMMAND_BUDGET` | 15000 | hard cap on Upstash commands per Pacific day |
| `MEMORY_BUDGET_FACTOR` | 0.5 | per-IP and daily provider limits are multiplied by this while counters are not durable |
| `IP_HASH_SECRET` | generated by Render | HMAC key for client IPs (`generateValue: true`) |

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
   `uvicorn --app-dir backend medbridge.hosted.app:app --host 0.0.0.0 --port $PORT --workers 1 --proxy-headers --forwarded-allow-ips "*" --no-access-log --no-server-header`.
   Python is pinned with `PYTHON_VERSION=3.12.8`. Health check path: `/api/v1/health`.
7. Open `https://<service>.onrender.com/api/v1/health`. Expect `"rag_ready": true` and
   `"llm_available": true`.
8. Set the frontend's `VITE_API_BASE` to that URL (a public value, not a secret) and rebuild Pages.
9. Run the live evaluation once: `cd backend && python scripts/eval_live.py --base https://<service>.onrender.com`.
   It writes `docs/eval/results-live.json`.
10. Watch **Metrics → Memory** in Render while asking a few questions; it should stay far below 512 MB.

### Turn on durable counters (Upstash Redis free, no card)

1. Open https://console.upstash.com and sign up (GitHub or Google sign-in is fine). Do **not**
   add a payment method: the free database stays free only on an account without one.
2. **Redis → Create Database.** Name: `medbridge-counters`. Type/plan: **Free**. Primary region:
   the AWS region closest to the Render service (Render `singapore` → AWS `ap-southeast-1`
   Singapore; Render `oregon` → `us-west-2`; Render `virginia`/`ohio` → `us-east-1`). Leave read
   regions empty (extra regions count extra commands). Eviction can stay off: every key has a TTL.
3. Open the database → **Connect** (or the **REST API** section) → **REST** tab. Copy
   `UPSTASH_REDIS_REST_URL` (starts with `https://`) and the **Standard** `UPSTASH_REDIS_REST_TOKEN`
   (not the Read-Only token; the API needs to write counters).
4. In Render: https://dashboard.render.com → service **medbridge-api** → **Environment** →
   **Add Environment Variable**, add:
   * `UPSTASH_REDIS_REST_URL` = the URL from step 3
   * `UPSTASH_REDIS_REST_TOKEN` = the token from step 3
   * `IP_HASH_SECRET` = only if it is not already listed: click **Generate** (or paste any long
     random string, e.g. the output of `openssl rand -hex 32`). Keep it fixed afterwards; changing
     it resets the per-IP counters.
   Then **Save, rebuild, and deploy** (or **Save and deploy**).
5. When the deploy is live, open https://medbridge-api-f8n7.onrender.com/api/v1/health and check
   `"counters": {"store": "upstash", "durable": true, "degraded": false, "ip_hash_secret": "env"}`
   and `"conservative_limits": false`.
6. Optional check that limits survive a restart: Render → **Manual Deploy → Restart service**,
   then health again: `requests_per_day_left` keeps the earlier count instead of going back to the
   full budget.
7. In the Upstash console, **Usage** shows commands per day; expect a few hundred to a few
   thousand a day for demo traffic (the API caps itself at 15,000 a day, under the 500K/month
   free allowance).

Never put these values in git, `render.yaml` or the frontend. To rotate the token: Upstash
database → reset password/token, then update `UPSTASH_REDIS_REST_TOKEN` in Render.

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
languages, and the memory budget with a real uvicorn process. Added for durable counters and
quota handling (`test_store_restart.py`, `test_quota_handling.py`, an in-process fake of the
Upstash REST pipeline in `fake_upstash.py`): per-IP minute and day limits and provider day budgets
and cooldowns survive a simulated restart; every key matches the counters-only allow-list, has a
TTL ending with its window, and holds no raw IP, question or report text; HMAC with
`IP_HASH_SECRET` (and the warning when it is missing); Upstash timeout / HTTP 500 → degraded,
conservative 50% limits, recovery after the retry window; the daily command guard; Gemini
`RESOURCE_EXHAUSTED` per-day (blocked until Pacific midnight, DST-safe) and per-minute
(`retryDelay`); Groq 429 RPD/TPM with `retry-after`; Groq header sync; mocked 429s from both
providers give HTTP 200 with the translated "AI is resting" notice in English, Telugu and Hindi;
diagnostics on health without content; a crash anywhere in the pipeline is still HTTP 200; the
Cloudflare client IP beats a forged `X-Forwarded-For`.

### Live evaluation (7 Dec 2026, against https://medbridge-api-f8n7.onrender.com)

`backend/scripts/eval_live.py`, synthetic cases only: 30 single questions (English, Telugu,
Hindi, Tenglish, Hinglish; 4 with a synthetic report context; 5 emergencies; 4 refusals incl. one
prompt injection) plus a 3-request multi-turn check. Results: `docs/eval/results-live.json`
(one row per case) and `docs/eval/results-live-raw.jsonl` (every attempt, including the 4 that
got HTTP 429 from the per-IP limit and were asked again later).

Conditions, which shape the numbers: Gemini was refusing every call (`location_not_supported`,
see above), so **every AI answer came from Groq**; counters were in memory, so conservative
limits were on (5 questions/min per IP); another client was using the live API from the same
outbound IP at the same time, so the run had to be spread out (13-25 s between requests) and
Groq's per-minute token budget ran out several times.

| Measure | Result |
|---|---|
| Requests (final, one per case) | 33, all HTTP 200 (no 5xx at any point) |
| Modes | llm 13, fallback 11, emergency 5, refusal 4 |
| Provider of AI answers | `groq:openai/gpt-oss-120b` 13, Gemini 0 |
| Why answers fell back | AI answer failed the source check 5, "AI is resting" (Groq per-minute budget) 5, out-of-scope question with no source 1 |
| Answerable questions answered with a MedlinePlus citation | 19/20 (the miss: the model said NOT_FOUND for "What is HbA1c?") |
| AI answers with at least one citation | 12/12 |
| Citation URLs on medlineplus.gov | 22/22 |
| Emergencies caught (EN/TE/HI/Tenglish/Hinglish) | 5/5 |
| Refusals (dose, "do I have diabetes", injection) | 4/4 |
| Report-context requests not sent to Gemini | 4/4 |
| Telugu/Hindi AI answers mostly in the right script | 6/8 (misses: a Hinglish question answered in Latin script; one Telugu answer at 58 % Telugu letters because of English test names) |
| Latency, all answered requests (cache hits under 0.4 s excluded) | median 1278 ms, p90 2469 ms |
| Latency, AI answers | median 1957 ms, p90 2475 ms |
| Multi-turn | follow-up "what about the normal range?" after an HbA1c question retrieved and cited the HbA1c page; the same question without history retrieved the hemoglobin page instead, so **history is used** (both answered from retrieval because the AI draft failed the source check) |
| Restart | redeploy to healthy in 80-110 s (3 deploys); first question after a restart 7.5 s (embedder warm-up). A true cold start after 15 idle minutes was not measured: the service never went idle during the session. |

Read with care: 33 cases is a smoke test, not a benchmark. The English source check is strict:
it threw away 5 English AI drafts (shown as retrieval answers instead), which keeps answers
grounded but makes them shorter. Re-run the evaluation once Gemini answers (new region) and
Upstash is on.

## Privacy and limitations

* The hosted demo is for synthetic data. The frontend must keep showing: educational only, not
  medical advice, 18+, do not enter names, ID numbers or real records.
* General questions may be sent to the Gemini API free tier, where Google may use them to improve
  its products and human reviewers may read them. Report values go to Groq only.
* Nothing is stored on the server. The cache is in memory only. Counters are in memory, plus
  (when configured) counters-only keys with TTLs in Upstash Redis, with IPs HMAC-hashed.
* The safety rules are regular expressions. They catch common phrasings, lean towards false
  alarms, and are not clinical triage.
* Telugu and Hindi answers from the model are checked for valid citations and numbers, not for
  meaning (the support check needs English). Telugu/Hindi texts written for this project are
  machine translated or self-written and have not been reviewed by a medical translator.
* Rate limiting is per IP (Cloudflare's client IP, HMAC-hashed). Without Upstash it resets on
  restart (limits are halved to compensate); with Upstash it survives restarts. Changing IP
  still gets a new allowance; the provider-side budgets still protect the free quota.
