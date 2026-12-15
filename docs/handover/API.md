# API reference

> MedBridge AI is an educational portfolio project, tested with synthetic data only. It is not clinically validated and it is not medical advice. Every example below uses made-up values.

There are two APIs in the repository. Only the first one is deployed.

| API | Code | Base path | Deployed? |
|---|---|---|---|
| Hosted API, contract v1 | `backend/medbridge/hosted/app.py` | `/api/v1` | Yes, on Render (`render.yaml`) |
| Legacy local API (v1 app) | `backend/medbridge/main.py` | `/api` | No. Local and Docker only |

The examples marked "real output" were produced on 8 Dec 2026 by running the hosted app locally with no LLM keys (`EMBEDDER=keyword`, `WARMUP_ON_START=false`), so they show the retrieval fallback. With keys, `mode` would usually be `llm` and `provider` would name the model.

## Hosted API (`/api/v1`)

### Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/health` | Liveness, retrieval readiness, provider budgets, counter store state. Also Render's health check path |
| `POST` | `/api/v1/chat` | Ask a health question |
| `GET` | `/api/v1/docs` | Swagger UI (interactive docs) |
| `GET` | `/api/v1/openapi.json` | OpenAPI schema |
| `GET` | `/` | Tiny index: `{"service": "MedBridge AI API", "health": "/api/v1/health", "docs": "/api/v1/docs"}` (not in the schema) |

ReDoc is turned off (`redoc_url=None`). `/api/v1/translate` is not implemented.

### Headers

| Direction | Header | Notes |
|---|---|---|
| Request | `Content-Type: application/json` | The only request header CORS allows besides the browser's simple headers |
| Request | `CF-Connecting-IP`, `True-Client-IP`, `X-Forwarded-For` | Set by Render's edge, not by you. Used only as input to the per-IP HMAC. `X-Forwarded-For` is only a last resort because its left end can be forged (`client_ip()` in `app.py`). Controlled by `TRUST_PROXY_HEADERS` (default true) |
| Response | `Retry-After: <seconds>` | Only on `429` |
| Response | CORS headers | See CORS below |

No authentication header is used. There are no API keys for callers.

### CORS

From `hosted/app.py` and `hosted/settings.py`:

- Allowed origins: the comma-separated `ALLOWED_ORIGINS` list (default and render.yaml value `https://medbridge.rsprsai.com,https://ramakrishnachepuri.github.io`; trailing slashes are removed), plus any `http://localhost:<port>` or `http://127.0.0.1:<port>` through the regex `^http://(localhost|127\.0\.0\.1)(:\d{1,5})?$`.
- Methods: `GET`, `POST`, `OPTIONS`. Headers: `Content-Type`. Preflight cache: 600 s.
- A preflight from any other origin gets **HTTP 400 "Disallowed CORS origin"** (real output). That is the only 400 the API itself returns.

Real preflight answer for `Origin: http://localhost:5173`:

```
access-control-allow-origin: http://localhost:5173
access-control-allow-methods: GET, POST, OPTIONS
access-control-allow-headers: Accept, Accept-Language, Content-Language, Content-Type
access-control-max-age: 600
```

Note: `ALLOWED_ORIGINS` is the address of the **frontend** (scheme and host only, no path). Since v1.1.0 the GitHub Pages site is served from `https://medbridge.rsprsai.com/` (custom domain), browser origin `https://medbridge.rsprsai.com`. The old origin `https://ramakrishnachepuri.github.io` stays allowed for the portfolio link and old bookmarks.

### Rate limits

| Limit | Value with Upstash healthy | Value without durable counters (conservative) | Env var |
|---|---|---|---|
| Per IP per minute | 10 | 5 | `RATE_PER_MIN` |
| Per IP per day (Pacific day) | 100 | 50 | `RATE_PER_DAY` |
| All LLM calls per Pacific day, every provider and model together | 250 | 125 | `GLOBAL_DAILY_LLM_CAP` (0 = no cap) |
| Answer cache for identical questions (same language, no history, no context) | 600 s | 600 s | `CACHE_TTL_S` (0 turns it off) |

The factor is `MEMORY_BUDGET_FACTOR` (0.5). I confirmed the conservative limit locally: with no Upstash, requests 1 to 5 got 200 and request 6 got `429 {"error": "rate_limited", "retry_after": 60}` with `Retry-After: 60`.

Cached answers and safety replies still count against the per-IP limit, because the limiter runs before the cache.

`GLOBAL_DAILY_LLM_CAP` counts every call sent to Gemini or Groq (answers, the Telugu/Hindi query rewrite, and calls that failed and fell through to the next provider) in one counter per Pacific day, `quota:all:llm:d:<YYYY-MM-DD>:req` in the same store as the provider budgets. It is checked before every provider call. When it is reached no provider is called until midnight America/Los_Angeles, `llm_available` turns `false`, and `/chat` answers exactly as when the free-tier budgets run out: `mode` `"fallback"`, `provider` `"medlineplus-retrieval"`, MedlinePlus citations and the translated "The AI is resting due to free usage limits" notice. Like the other daily limits it is halved while counters are not durable (250 becomes 125).

### `GET /api/v1/health`

Response schema (`Health` in `hosted/schemas.py`):

| Field | Type | Meaning |
|---|---|---|
| `status` | `"ok"` or `"degraded"` | `degraded` when the retrieval index is not loaded |
| `llm_provider` | string | Name of the first provider in the pool (`gemini`, `groq`), or `"none"` when no key is set |
| `llm_available` | bool | True if at least one provider in the general lane has budget left |
| `rag_ready` | bool | The FAISS index and passages loaded |
| `version` | string | `1.0.0-v1` (package version from `backend/medbridge/__init__.py` plus `-v1`) |
| `commit` | string | Deployed git commit, the first 12 characters of `RENDER_GIT_COMMIT` (set by Render); `"unknown"` when not set or not a hex SHA. Use it to check which commit is live |
| `notice` | string | The educational notice in English |
| `min_age` | int | 18 |
| `budgets` | list | One row per provider/model (empty without keys), see below |
| `global_llm_cap` | object | `GLOBAL_DAILY_LLM_CAP` state (counts only), see below |
| `counters_note` | string | Plain sentence about where counters live |
| `counters` | object | Counter store status, see below |
| `conservative_limits` | bool | True when limits are scaled by `MEMORY_BUDGET_FACTOR` |
| `passages` | int or null | 376 when the index is loaded |
| `pages` | int or null | 52 when the index is loaded |

Each `budgets[]` row (`ProviderPool.status()` in `hosted/providers.py`, `ProviderBudget.remaining()` in `hosted/limits.py`):

| Field | Meaning |
|---|---|
| `provider`, `model` | For example `groq`, `openai/gpt-oss-120b` |
| `used_for_personal_data` | `true` only for Groq |
| `cooling_down`, `cooldown_until`, `cooldown_reason` | Whether the model is skipped right now, until when (UTC), and why |
| `last_error_class`, `last_error_at`, `last_ok_at` | Error class only (for example `APIError 400 FAILED_PRECONDITION msg=location_not_supported`), never message text |
| `requests_per_minute_left`, `requests_per_day_left`, `tokens_per_minute_left`, `tokens_per_day_left` | Remaining budget, `null` where no limit is set |
| `day` | The Pacific day the daily counters belong to |
| `provider_reported` | Only after a Groq response: what Groq's `x-ratelimit-*` headers said |

`global_llm_cap` object (`GlobalLLMCap.status()` in `hosted/limits.py`):

| Field | Meaning |
|---|---|
| `enforced` | `false` only when `GLOBAL_DAILY_LLM_CAP=0` |
| `configured_cap` | The env value (250), `null` when 0 |
| `cap_today` | The cap in force now: `configured_cap` x `MEMORY_BUDGET_FACTOR` in conservative mode (125), else `configured_cap` |
| `used_today`, `left_today` | LLM calls sent today (this process's count, raised to the stored count after a restart when Upstash is on) and what is left |
| `reached` | `true` once `used_today` >= `cap_today`; no provider is called until the Pacific day changes |
| `reduced_for_memory_counters` | `true` while the cap is halved |
| `day`, `resets` | The Pacific day of the count, and `"midnight America/Los_Angeles"` |

`counters` object (`hosted/store.py`):

| Field | Memory store | Upstash store |
|---|---|---|
| `store` | `"memory"` | `"upstash"` |
| `durable` | `false` | `true` |
| `degraded` | `true` | `false` normally, `true` for 30 s after an Upstash failure |
| `degraded_reason` | `"no durable store configured (UPSTASH_REDIS_REST_URL / _TOKEN not set)"` | not present |
| `fallback_in_use` | not present | `"memory"` while degraded, else `null` |
| `last_error_class`, `last_error_at`, `last_ok_at` | not present | Upstash call diagnostics |
| `commands_today_this_process`, `daily_command_budget` | not present | Upstash commands sent today by this process, and the 15,000 cap |
| `note` | sentence | sentence |
| `ip_hash_secret` | `env`, `derived` or `ephemeral` | same |

`ip_hash_secret` says where the IP HMAC key came from: `env` means `IP_HASH_SECRET` is set (what you want), `derived` means it was derived from the Upstash token, `ephemeral` means a random key per process (per-IP limits then reset on restart).

Real output, no keys, no Upstash:

```json
{
 "status": "ok",
 "llm_provider": "none",
 "llm_available": false,
 "rag_ready": true,
 "version": "1.0.0-v1",
 "notice": "Educational information only, not medical advice. For adults (18+). Please use made-up (synthetic) details, not your name or real records.",
 "min_age": 18,
 "budgets": [],
 "global_llm_cap": {
  "enforced": true,
  "configured_cap": 250,
  "cap_today": 125,
  "used_today": 0,
  "left_today": 125,
  "reached": false,
  "reduced_for_memory_counters": true,
  "day": "2026-12-09",
  "resets": "midnight America/Los_Angeles"
 },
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

A longer real example from the live service, with Gemini and Groq rows, is in `docs/backend.md` under "API contract v1".

What a healthy production health looks like after the Oregon move and Upstash setup (see DEPLOYMENT.md): `status` `ok`, `rag_ready` `true`, `llm_available` `true`, Gemini rows with `last_ok_at` set and no `location_not_supported`, `counters.store` `"upstash"`, `counters.durable` `true`, `counters.degraded` `false`, `counters.ip_hash_secret` `"env"`, `conservative_limits` `false`, `global_llm_cap.cap_today` `250`. Upstash has been on in production since 2026-12-09.

### `POST /api/v1/chat`

Request schema (`ChatRequest` in `hosted/schemas.py`). Unknown fields are ignored everywhere, so a `name`, `email` or `id` sent by mistake is dropped silently.

| Field | Type | Rules |
|---|---|---|
| `question` | string | Required, at least 1 character. More than 1,000 characters gives `413` |
| `language` | `"en"`, `"te"` or `"hi"` | Default `"en"`. Answer language |
| `history` | list of `{role, content}` | At most 6 items (`422` above that). `role` is `"user"` or `"assistant"`. `content` max 4,000 by schema, but more than 1,000 characters in any item gives `413` |
| `context` | object or omitted | Send only after the person's consent. Its presence makes the request private: answered without any AI model since v1.1.1 (`MB_PRIVATE_NO_LLM`, `MB_REPORT_VALUES_NO_LLM`) |
| `context.profile.age` | int 0 to 120 or null | |
| `context.profile.sex` | `"male"`, `"female"`, `"other"`, `"unknown"`, `"M"`, `"F"`, `"m"`, `"f"` or null | |
| `context.results[]` | max 40 items | Each: `test` (max 80 chars, required), `value` (string, number or null), `unit` (max 30), `range` (max 60), `date` (max 20) |
| `context.medicines[]` | max 15 strings | Medicine names (the frontend sends "name strength", max 80 chars) |

Response schema (`ChatResponse`):

| Field | Type | Meaning |
|---|---|---|
| `answer` | string | `sections.general`, plus a blank line and `sections.from_your_data` when present |
| `sections.general` | string | General explanation with `[n]` citation marks |
| `sections.from_your_data` | string or null | Only with context. Every number in it must exist in the person's data |
| `citations` | list of `{title, url}` | One per MedlinePlus page, numbered to match `[n]` |
| `emergency` | bool | True for the emergency reply |
| `emergency_message` | string or null | The emergency text |
| `language` | `"en"`, `"te"`, `"hi"` | |
| `mode` | `"llm"`, `"fallback"`, `"emergency"`, `"refusal"` | Who wrote it: a model, the retrieval fallback, or fixed safety text |
| `provider` | string or null | `name:model` (for example `groq:openai/gpt-oss-120b`), `medlineplus-retrieval` for fallback, `null` for fixed safety replies |
| `notice` | string or null | Translated note: educational notice, "written by an AI model", "AI is resting", "answer taken from MedlinePlus", and so on |

#### Example 1: general question (real output, no keys)

Request:

```json
{"question": "What is HbA1c?", "language": "en"}
```

Response `200`:

```json
{
 "answer": "A hemoglobin A1C (HbA1C) test is a blood test that shows your average level of blood glucose, also called blood sugar, over the past two to three months. [1] Glucose in your blood sticks to hemoglobin, a protein in your red blood cells, so as your blood glucose levels increase, more of your hemoglobin will be coated with glucose. [1] An A1C test may be used to screen for or diagnose type 2 diabetes and prediabetes. [1]",
 "sections": {
  "general": "A hemoglobin A1C (HbA1C) test is a blood test that shows ... [1]",
  "from_your_data": null
 },
 "citations": [
  {"title": "Hemoglobin A1C (HbA1c) Test", "url": "https://medlineplus.gov/lab-tests/hemoglobin-a1c-hba1c-test/"}
 ],
 "emergency": false,
 "emergency_message": null,
 "language": "en",
 "mode": "fallback",
 "provider": "medlineplus-retrieval",
 "notice": "The AI model is not available right now, so this answer is taken directly from MedlinePlus pages. Educational information only, not medical advice. For adults (18+). Please use made-up (synthetic) details, not your name or real records."
}
```

(`sections.general` is shortened here with "..."; the real one repeats the full `answer` text.)

#### Example 2: question with consented report context (real output, no keys)

Request (synthetic values; the `name` field is included only to show it is dropped):

```json
{
 "question": "Is my LDL high?",
 "language": "en",
 "context": {
  "profile": {"age": 58, "sex": "female", "name": "Test Person"},
  "results": [{"test": "LDL Cholesterol", "value": 162, "unit": "mg/dL", "range": "0-100", "date": "2026-11-01"}],
  "medicines": ["atorvastatin"]
 }
}
```

Response `200` (abridged):

```json
{
 "sections": {
  "general": "If you have a high LDL level, this means that you have too much LDL cholesterol in your blood. [1] ...",
  "from_your_data": "Your report shows LDL Cholesterol 162 mg/dL (the report's range is 0-100), which is above that range. Please talk to your doctor about what these values mean for you."
 },
 "citations": [
  {"title": "LDL: The \"Bad\" Cholesterol", "url": "https://medlineplus.gov/ldlthebadcholesterol.html"},
  {"title": "Cholesterol", "url": "https://medlineplus.gov/cholesterol.html"}
 ],
 "mode": "fallback",
 "provider": "medlineplus-retrieval"
}
```

With a Groq key, the same request is answered by `groq:openai/gpt-oss-120b`. Gemini is never called for a request with `context`.

#### Example 3: emergency (real output)

Request: `{"question": "I have crushing chest pain", "language": "en"}`

Response `200`, `mode` `"emergency"`, `emergency` `true`, `provider` `null`, `citations` `[]`, and:

```
This may be an emergency. Get help now. Call 911 now if you are in the US, or 112 or 108 if you are in India. Do not wait for an app or a chat reply. If you are thinking about suicide or hurting yourself, call or text 988 in the US, or call Tele-MANAS on 14416 in India. If you can, ask someone near you to stay with you.
```

#### Example 4: dose question (real output)

Request: `{"question": "How many tablets of metformin should I take?", "language": "en"}`

Response `200`, `mode` `"refusal"`, `provider` `null`:

```
I cannot tell you how much of a medicine to take or when to take it. Only your doctor or pharmacist can decide your dose. Please follow the label and your prescription, and ask them if you are unsure.
```

### Errors

| Status | Body | When | What the frontend does (`services/remote.ts`, `pages/Ask.tsx`) |
|---|---|---|---|
| `400` | text `Disallowed CORS origin` | CORS preflight from an origin that is not allowed | Browser blocks the call; the app sees a network error and answers on the device |
| `413` | `{"error": "too_long", "max_chars": 1000}` | Question or any history item longer than 1,000 characters (real output) | Treated as unavailable; local answer. The UI already stops questions above 500 characters |
| `422` | `{"error": "invalid_request", "fields": ["language", "question"]}` | Schema validation failed. Field names only; submitted values are never echoed (real output for an empty question and `language: "fr"`) | Treated as unavailable; local answer |
| `422` | `{"error": "invalid_json", "message": "The request body is not valid JSON.", "fields": []}` | The body is not JSON at all (no byte offset is returned as a field name). A JSON body that is not an object gives `{"error": "invalid_request", "message": "The request body must be a JSON object.", "fields": []}` | Treated as unavailable; local answer |
| `429` | `{"error": "rate_limited", "retry_after": 60}` + `Retry-After: 60` | Per-IP limit reached | Local answer with the translated "rate:N" note |
| `503` | `{"error": "llm_unavailable", "answer": null, "detail": "knowledge index not loaded"}` | Only when the retrieval index itself failed to load | Uses the server's answer if one is included, else the local answer, with the "unavailable" note |

Not errors: a provider quota, a provider outage, a missing key or a failed source check all return `200` with `mode: "fallback"` and a `notice`. Any unexpected exception in the pipeline also returns `200` with a retrieval answer.

### Quick checks from PowerShell

```powershell
# Health
Invoke-RestMethod https://<your-service>.onrender.com/api/v1/health | ConvertTo-Json -Depth 6

# One synthetic question
$body = @{ question = "What is a TSH test?"; language = "en" } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri https://<your-service>.onrender.com/api/v1/chat -ContentType "application/json" -Body $body
```

Each chat call uses a little of the free quota and of your per-IP allowance, so keep manual tests few.

## Legacy local API (`/api`, not deployed)

From `backend/medbridge/main.py`. Run with `uvicorn medbridge.main:app` from `backend/` after `pip install -r requirements-dev.txt` at the repo root (needs the Tesseract program for OCR). CORS uses `CORS_ORIGINS` from `backend/medbridge/config.py`. Uploaded files are processed in memory and never stored.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Status of the v1 app |
| `GET` | `/api/i18n` | UI strings in three languages (`data/i18n.json`) |
| `POST` | `/api/ask` | Ask the LangGraph agent (`AskRequest` to `AssistantAnswer`, `models.py`) |
| `POST` | `/api/reports/analyze` | Multipart upload (`file`, `lang`): PDF or image report analysis; `422` if the file cannot be read |
| `POST` | `/api/reports/analyze-text` | Analyse report text |
| `GET` | `/api/samples` | List the synthetic sample reports |
| `GET` | `/api/samples/{name}` | Download one sample (`404` if unknown) |
| `POST` | `/api/medicines` | Medicine information and label-stated interactions |
| `GET` | `/api/family` | Fictional family dashboard |
| `GET` | `/api/family/{member_id}/timeline` | One member's timeline (`404` if unknown) |
| `POST` | `/api/doctor-questions` | Doctor-visit questions (`404` for an unknown member) |
| `GET` | `/{path}` | Serves the built UI from `frontend/dist` when that folder exists, so one process runs the whole v1 app |

The current web app does not call any of these.
