# API reference

> MedBridge is an educational portfolio project, tested with synthetic data only. It is not clinically validated and it is not medical advice. Every example below uses made-up values.

There are three APIs in the repository. The first is deployed for v1.1.1 production; the third (SaaS) runs on the review environment only.

| API | Code | Base path | Deployed? |
|---|---|---|---|
| Hosted API, contract v1 | `backend/medbridge/hosted/app.py` | `/api/v1` | Yes, on Render (`render.yaml`) |
| Legacy local API (v1 app) | `backend/medbridge/main.py` | `/api` | No. Local and Docker only |
| SaaS API (M1 to M10) | `backend/medbridge/saas` | `/api/v2` | Review (`render.review.yaml`) and production (`render.production.yaml`, live since 2026-12-22, `2559d13` since 2026-12-23) |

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

## SaaS API (`/api/v2`, production at https://medbridge.rsprsai.com since 2026-12-22)

Production runs `saas-production` = `2559d13` (M12 with navigation fixes, same routes and migrations as `daed64f`) since 2026-12-23 13:04 CST, with Continue with Google on (redirect mode) and registration off, on the same site through the `/api/*` rewrite. The M12 routes are in the section "New in M12" below; the rest of this section was written against `e9c6b0e` and still applies.

From `backend/medbridge/saas` (`app.py` builds the app with `create_app()`, each module registers its routes). Written when it ran on the review environment only; production now runs it too (see above). Synthetic data only. The table below lists **every** route in the code at `e9c6b0e` (2026-12-19), found by reading the route decorators; the "Exists only when" column names the flag or environment without which the route is not mounted (404). Configuration: [SAAS-ENV.md](SAAS-ENV.md).

### Conventions

| Topic | Rule |
|---|---|
| Base path | `/api/v2`. On review and production the web site calls it on its own origin through the `/api/*` rewrite. |
| Authentication | `Authorization: Bearer <access_token>` (10 minutes, kept in memory by the page). The refresh token is only in the `mb_refresh` httpOnly cookie on `Path=/api/v2/auth`. |
| CSRF | `POST /api/v2/auth/refresh` and `POST /api/v2/auth/session` need the cookie and `X-MB-CSRF`; the Origin must be on `SAAS_ALLOWED_ORIGINS`. |
| Organisation | `X-MB-Tenant: <tenant uuid>` picks the organisation for staff calls (default: the platform tenant). No active membership there: `403 not_a_member`. |
| Emergency access | `X-MB-Break-Glass: <id>` on a doctor's read during an approved emergency access window. |
| Errors | JSON `{"error": "<code>", "message": "<plain words>"}` with the HTTP status. Common codes: `step_up_required` (403, ask for a fresh code), `not_found` (404, also for a flag that is off), `unreadable` (409, a stored value could not be opened), `forbidden`, `refused`, `origin_not_allowed`, `session_expired`, `session_ended`, `refresh_reused`. |
| Staff second factor | Staff roles need `aal2` (authenticator or passkey) on every call; sensitive staff actions also need a fresh code (`app.step_up`). |
| Restore gate | After a backup restore, every route except `GET /api/v2/health` answers as closed until the restore is checked and the gate opens (migration 0024, `app.py`). |
| No public schema | `/openapi.json`, `/api/v2/docs` and `/redoc` are not served on review or production. |
| Health | `GET /api/v2/health` returns `{"status","env","database"}` (200) or 503; it writes nothing. |

### New in M10 (batch build tracks GAPS, RX, INTEG, PROD, ACCESS and the integration stage)

| Track | Method and path | Who | What it does |
|---|---|---|---|
| GAPS | `GET /api/v2/admin/overview` (extended) | clinic admin | Clinic Home adds `no_show_today` and `open_today` (migration 0035, `adm_overview`). |
| GAPS | `POST /api/v2/admin/appointments/{aid}/status` (extended) | clinic staff | A clinic cancel carries one fixed reason: `doctor_unavailable`, `clinic_closed`, `patient_asked`, `emergency`, `other` (`admin.py` `CANCEL_REASONS`); audited and shown to the patient. |
| GAPS | `POST /api/v2/patient/emergency-access/{bid}/refuse` | patient | Refuses emergency access to their record; also ends access already open; audited; platform admins see it. |
| GAPS | `POST /api/v2/admin/doctors/{did}/pause` `{paused}` | clinic admin (`tenant_admin`, not the platform tenant) | Pauses or resumes a doctor at this clinic (migration 0035, `adm_doctor_pause`). |
| GAPS | `GET /api/v2/admin/doctors?stage=waiting` or `stage=done` | platform admin | Doctor checks split into Waiting (`applied`, `under_review`) and Done (`verified`, `suspended`, `rejected`); any other stage is `422 invalid`. |
| GAPS | `GET /api/v2/doctor/my-hours` | doctor | The doctor's own weekly hours, days off and open times. |
| GAPS | `GET /api/v2/doctor/dashboard` (extended) | doctor | Adds `today`: own visits today in the clinic's time zone with their status (ids and times only), for the Waiting and Done split. |
| GAPS | `GET`/`PUT /api/v2/patient/{pid}/profile` (extended) | patient | GET adds `name_unreadable`, `notes_unreadable`; PUT answers `409 unreadable` unless the body has `replace_unreadable: true`. |
| RX | `GET /api/v2/prescriptions/{rid}/verification` | a signed-in person who may see that prescription | The printed check code for the PDF and QR. |
| RX | `GET /api/v2/prescriptions/{rid}/notify-status` | doctor | What the patient was told (in-app notice, email status). |
| RX | `POST /api/v2/rx-links/redeem` | signed-in patient | Opens the prescription from an email link token (72 hours, single use, fresh check when needed). |
| RX | `GET`/`PUT /api/v2/patient/{pid}/rx-email` | patient | The patient's prescription email setting (`available` says whether email is on at all). |
| RX | `GET`/`POST /api/v2/rx-email/optout` | anyone with the link | The HTML page an email's stop link opens. |
| RX | `GET /api/v2/verify/rx/{code}` | public, rate limited | Valid, withdrawn, replaced or invalid, date, doctor, clinic; never the patient or a medicine. Needs `SAAS_FLAG_RX_PUBLIC_VERIFY`. |
| RX | `POST /api/v2/webhooks/resend` | Resend (Svix signature) | Delivery and bounce events. Needs `SAAS_FLAG_RESEND_WEBHOOKS`. |
| Integration | `POST /api/v2/prescriptions/{rid}/withdraw` `{reason}` | the signing doctor, fresh step-up | Reasons `entered_in_error`, `wrong_patient`, `wrong_medicine_or_dose`, `no_longer_needed`; audited `rx.withdraw` (migration 0043). |
| Integration | `POST /api/v2/prescriptions/{rid}/replace` (201) | the signing doctor, fresh step-up | Starts a newer version; when it is signed, the old one becomes superseded (`replaced_by_id`); refuses an unreadable signed prescription (`409 unreadable`); audited `rx.replace`. |
| INTEG | `POST /api/v2/auth/google/start` `{accept_terms, invite, device_label}` | anyone, same-site Origin | Starts the Google redirect flow; answers `{auth_url}` and sets the `mb_goidc` binding cookie. |
| INTEG | `POST /api/v2/auth/google/callback` `{code, state}` | the browser that started | Finishes it: signed in, `link_required` (200), or neutral `google_invalid`. |
| INTEG | `POST /api/v2/auth/google/link` | signed in with password (and second step) in the last 5 minutes | Links the Google account. |
| INTEG | `GET /api/v2/integrations/google-calendar`, `POST .../connect`, `POST .../callback`, `POST .../disconnect` | doctor | Connect, finish, show and disconnect Google Calendar (disconnect revokes at Google). Needs `SAAS_FLAG_GOOGLE_CALENDAR`. |
| INTEG | `GET`/`POST /api/v2/doctor/video-link`, `POST /api/v2/doctor/video-link/remove` | doctor, `aal2` + fresh step-up to change | The doctor's own room link for the $0 video fallback. Needs `SAAS_VIDEO_FALLBACK=doctor_link`. |
| INTEG | `GET /api/v2/auth/options` (extended) | public | Adds `google.mode` (`redirect`, `script` or null), `google_meet`, `video_fallback`. |
| PROD | `POST /api/v2/auth/verification/login` | the six D5 verification accounts | Email + password + authenticator, production only with `PROD_VERIFICATION_ACCOUNTS=on`; every non-GET call from such a session answers `403 verification_read_only`. |
| ACCESS | `POST /api/v2/auth/password/login`, `POST .../login/verify`, `POST .../login/email-code`, `POST .../password/change`, `POST .../mfa/remove` (mount changed) | existing accounts | Now mounted whenever existing-account sign-in is on (`Flags.sign_in`): always on production, even with registration off; dev and test only with registration `invite` or `public`. Creating an account still needs the registration flag. |
| ACCESS | `POST /api/v2/auth/staff-reset/complete` `{token, new_password}` (changed) | holder of a one-time setup or staff reset link | Mounted with `Flags.sign_in`. Checks the password first, so a weak password (`422 weak_password`) does not use up the link; `400 link_invalid` for a used or expired link. Also finishes the first platform admin's setup link from `python -m medbridge.saas.bootstrap create-owner`. |
| ACCESS | `POST /api/v2/admin/staff/{uid}/reset-sign-in` (changed) | clinic or platform admin, fresh step-up | Mounted when sign-in and an email sender are on. The emailed link opens the staff member's workspace page: `doctor.html#/staff/reset?t=` for a doctor, `admin.html#/staff/reset?t=` for other staff. |
| ACCESS | `POST /api/v2/admin/registration-invites` `{email, kind}` (extended) | platform admin, registration `invite` | `kind` is `staff` or `patient` (the API default is `patient`; the Account invitations screen sends `staff` while patient onboarding is off); a `patient` invitation is refused on production while `SAAS_FLAG_REAL_PATIENT_ONBOARDING` is off. The email link opens a SaaS page, never the site root (the MedBridge landing page on production, owner decision D1 of 2026-12-20; the frozen v1.1.1 app is at `/records/`): `{SAAS_APP_BASE_URL}/admin.html#/create?t=<token>` for `staff`, `/patient.html#/create?t=<token>` for `patient`; the page's sign-in reads the token from the fragment, clears it from the address bar and offers Create your account (CI #212). |
| ACCESS | `GET /api/v2/me/invitations`, `POST /api/v2/me/invitations/{iid}/accept` (changed) | signed in, including an account with no role yet | An account made from a staff invitation can see and accept its clinic's member invitation, which gives it the role. |
| LINKS | `POST /api/v2/auth/register/start`, `POST /api/v2/auth/password/forgot`, `POST /api/v2/auth/password/reset` (email links changed) | as before | Every account email link opens a SaaS page, never the site root (the MedBridge landing page on production, owner decision D1 of 2026-12-20; the frozen v1.1.1 app is at `/records/`); the token stays in the fragment (`links.py`, `link_for` needs a page). Email confirmation: `patient.html#/create/verify?t=` (`admin.html#/create/verify?t=` after a staff invitation). Forgot password: `<page>#/forgot/reset?t=`, and the recovery cancel link `<page>#/recovery/cancel?t=`, where `<page>` is the account's own page (`page_for_roles`: `family.html` for a family member who is not also a patient, else `patient.html`). "You already have an account": `<page>` with no token. The page reads the fragment once, clears it and sends the token only in the request body; the confirm and reset links still need the asking browser's flow id, which the opened page gets from the asking MedBridge tab over a same-origin BroadcastChannel (`emailLink.ts`), else it says to open the link in that browser or type the code. |
| LINKS | booking notice email, doctor's calendar event (changed) | as before | The notice links to the booker's page (`patient.html`, `family.html`, or `admin.html` for staff), the calendar event to `doctor.html`; no `/#/appointments/<id>` root link (nothing read it). |
| LINKS | `POST /api/v2/me/invitations/{iid}/accept` (page behaviour) | as before | After Accept on a page that is not the accepted role's workspace (a doctor invited as staff accepts on `admin.html`), the browser opens that role's page (`signinRoutes.pageAfterAccept`, allowlisted paths only) instead of reloading. |
| ACCESS | `GET /api/v2/auth/options` (extended) | public | `password_sign_in` follows `Flags.sign_in`; adds `patient_onboarding` (false on production while real patient onboarding is off). |
| ACCESS | `GET /api/v2/integrations/google-calendar` (extended) | doctor | Adds `needs_reconnect`: Google refused the stored grant (`invalid_grant`), `calendar_ready` turns false and the doctor sees "Reconnect Google Calendar" (migration 0044 `needs_reconnect_at`; audited `gcal.needs_reconnect` once). Connecting again clears it. |
| ACCESS | `POST /api/v2/prescriptions/{rid}/withdraw` (changed) | the signing doctor, fresh step-up, in the prescription's clinic | Works after the care grant has ended (migration 0044 `rx_withdraw` SECURITY DEFINER); the audit row adds `care_grant_active`. Replace still needs an active grant. |
Passkey routes (`/api/v2/auth/passkeys/*`) and the email + password account routes (register, password sign-in, forgot and reset, recovery, change) came with the M10 auth phase and are listed below with their flags.

### New in M12 (UI/UX release, `daed64f`, migration 0052)

From `backend/medbridge/saas/applications.py` (registered in `app.py`) and the M12 hook in `accounts.py`. Every
route below is **not mounted** (404) unless its flag is on; on production both flags are pinned off in
`render.production.yaml` and stay off until the owner turns them on ([SELF-SERVICE-READINESS.md](SELF-SERVICE-READINESS.md)).
The admin routes exist while either form flag is on (`Flags.applications`).

| Method and path | Who | Exists only when | What it does |
|---|---|---|---|
| `POST /api/v2/applications/doctor` (202) | anyone, no sign-in | `SAAS_FLAG_DOCTOR_APPLICATIONS` | "Work with Us". JSON body: `full_name`, `email`, `mobile`, `qualification`, `specialization`, `council`, `registration_number`, `years_experience` (0 to 70), `practice_name` (optional), `city`, `country`, `consultation_type` (`online`, `in_person`, `both`), `accept_terms` (must be true). Stores one pending row in `mb.onboarding_applications`; gives nobody an account or role |
| `POST /api/v2/applications/clinic` (202) | anyone, no sign-in | `SAAS_FLAG_CLINIC_APPLICATIONS` | "Partner with Us". JSON body: `clinic_name`, `contact_person`, `email`, `mobile`, `address` (optional), `city`, `country`, `doctors_count` (1 to 1000), `message` (optional, up to 500 characters), `accept_terms` (must be true) |
| `GET /api/v2/admin/applications?status=` | platform admin (platform tenant, `aal2`) | either flag | `status` is `pending` (default), `approved`, `rejected` or `all`; newest first, at most 200; answers `{items: [{id, kind, email, details, status, created_at, reviewed_at, review_note}]}`; audited `application.list` |
| `POST /api/v2/admin/applications/{id}/decision` | platform admin, `aal2` and a fresh authenticator code (step-up) | either flag | Body `{decision: "approve" or "reject", note}` (note up to 500 characters). Approve runs `mb.application_approve` in one transaction: creates the doctor's own practice (plan `doctor_solo`) or the clinic (plan `pilot_free`) and gives `doctor` or `tenant_admin` to that exact address only (an active membership when the account exists, else a clinic invitation); answers the function's result plus `next`: `membership_active` or `invitation_created`, with `_email_sent` added when the applicant was emailed (an existing account gets a sign-in link to `/signin.html`; a new person gets a single-use staff invitation link to `admin.html`). Reject answers `{id, kind, status, reviewed_at, next: null}`; audited `application.reject` |
| `GET /api/v2/auth/options` (extended) | public | always | Adds `applications: {doctor: <bool>, clinic: <bool>}`, which the landing page reads to show or hide the two forms |

Rules on the public forms (applications.py and migration 0052): JSON body only (`415 json_required` otherwise);
a foreign browser Origin is refused (`403 origin_not_allowed`); rate limited before anything is stored, per IP
(`application_ip`, 5 an hour) and per kind and address (`application_email`, 3 a day), `429` when exceeded;
outside production only `@example.test` addresses (`422 synthetic_only`); text fields are one plain line (no
control characters or angle brackets, `422 field_invalid`), `422 field_required`, `invalid_email`,
`invalid_mobile`, `terms_required`. The answer is always `{status: "received", message}` whether or not the
address already has an open application of that kind (one open application per address and kind, unique index;
no enumeration, no duplicate row). No applicant detail is logged; the audit row keeps the kind and whether it was
a repeat.

Decision errors: `403 forbidden` (not a platform admin), `403 step_up_required` (no fresh code), `404 not_found`
(unknown or malformed id), `409 already_decided`, `422 refused` (any other refusal from `application_approve`).
Doctors and clinic admins approved this way must set up an authenticator app before any clinic or clinical screen
opens; platform roles are never given through an application.

### Every route

#### Account (me)

| Method | Path | Code | Exists only when |
|---|---|---|---|
| `POST` | `/api/v2/account/close` | `restore.py` |  |
| `GET` | `/api/v2/devices` | `app.py` |  |
| `POST` | `/api/v2/devices/{device_id}/revoke` | `app.py` |  |
| `GET` | `/api/v2/me` | `app.py` |  |
| `GET` | `/api/v2/me/invitations` | `admin.py` |  |
| `POST` | `/api/v2/me/invitations/{iid}/accept` | `admin.py` |  |
| `GET` | `/api/v2/me/notifications` | `integrations_api.py` |  |
| `POST` | `/api/v2/me/notifications/{nid}/read` | `integrations_api.py` |  |
| `GET` | `/api/v2/workspaces/{ws}` | `app.py` |  |

#### Appointments

| Method | Path | Code | Exists only when |
|---|---|---|---|
| `GET` | `/api/v2/appointments/{aid}/calendar.ics` | `integrations_api.py` |  |
| `GET` | `/api/v2/appointments/{aid}/join` | `scheduling.py` |  |

#### Clinic and platform admin

| Method | Path | Code | Exists only when |
|---|---|---|---|
| `GET` | `/api/v2/admin/applications` | `applications.py` | SAAS_FLAG_DOCTOR_APPLICATIONS or SAAS_FLAG_CLINIC_APPLICATIONS |
| `POST` | `/api/v2/admin/applications/{aid}/decision` | `applications.py` | SAAS_FLAG_DOCTOR_APPLICATIONS or SAAS_FLAG_CLINIC_APPLICATIONS |
| `GET` | `/api/v2/admin/analytics` | `admin.py` |  |
| `GET` | `/api/v2/admin/appointments` | `app.py` |  |
| `POST` | `/api/v2/admin/appointments/{aid}/check-in` | `admin.py` |  |
| `POST` | `/api/v2/admin/appointments/{aid}/status` | `admin.py` |  |
| `GET` | `/api/v2/admin/audit` | `admin.py` |  |
| `GET` | `/api/v2/admin/audit/export` | `admin.py` |  |
| `GET` | `/api/v2/admin/audit/verify` | `admin.py` |  |
| `GET` | `/api/v2/admin/billing/payments` | `admin.py` |  |
| `GET` | `/api/v2/admin/break-glass` | `admin.py` |  |
| `POST` | `/api/v2/admin/break-glass/{bid}/end` | `admin.py` |  |
| `POST` | `/api/v2/admin/break-glass/{bid}/review` | `admin.py` |  |
| `GET` | `/api/v2/admin/clinics` | `admin.py` |  |
| `POST` | `/api/v2/admin/clinics` | `admin.py` |  |
| `PUT` | `/api/v2/admin/clinics/{cid}` | `admin.py` |  |
| `GET` | `/api/v2/admin/doctors` | `admin.py` |  |
| `GET` | `/api/v2/admin/doctors/{did}/checks` | `admin.py` |  |
| `POST` | `/api/v2/admin/doctors/{did}/pause` | `admin.py` |  |
| `PUT` | `/api/v2/admin/doctors/{did}/profile` | `admin.py` |  |
| `POST` | `/api/v2/admin/doctors/{did}/status` | `admin.py` |  |
| `POST` | `/api/v2/admin/doctors/{did}/submit` | `admin.py` |  |
| `POST` | `/api/v2/admin/doctors/{did}/verification-checks` | `admin.py` |  |
| `POST` | `/api/v2/admin/doctors/{did}/verify` | `admin.py` |  |
| `GET` | `/api/v2/admin/feature-requests` | `admin.py` |  |
| `POST` | `/api/v2/admin/feature-requests` | `admin.py` |  |
| `GET` | `/api/v2/admin/flags` | `admin.py` |  |
| `DELETE` | `/api/v2/admin/flags/{key}` | `admin.py` |  |
| `PUT` | `/api/v2/admin/flags/{key}` | `admin.py` |  |
| `POST` | `/api/v2/admin/invitations/{iid}/revoke` | `admin.py` |  |
| `GET` | `/api/v2/admin/members` | `admin.py` |  |
| `POST` | `/api/v2/admin/members/invite` | `admin.py` |  |
| `POST` | `/api/v2/admin/members/{mid}/status` | `admin.py` |  |
| `GET` | `/api/v2/admin/overview` | `admin.py` |  |
| `POST` | `/api/v2/admin/payments/{pid}/refund` | `admin.py` |  |
| `GET` | `/api/v2/admin/queue` | `admin.py` |  |
| `POST` | `/api/v2/admin/registration-invites` | `accounts.py` | registration invite |
| `GET` | `/api/v2/admin/schedules` | `admin.py` |  |
| `POST` | `/api/v2/admin/schedules` | `admin.py` |  |
| `POST` | `/api/v2/admin/schedules/exceptions` | `admin.py` |  |
| `DELETE` | `/api/v2/admin/schedules/exceptions/{eid}` | `admin.py` |  |
| `POST` | `/api/v2/admin/schedules/generate` | `admin.py` |  |
| `PUT` | `/api/v2/admin/schedules/{sid}` | `admin.py` |  |
| `POST` | `/api/v2/admin/schedules/{sid}/open-times` | `admin.py` | migration 0048 |
| `POST` | `/api/v2/admin/schedules/{sid}/remove` | `admin.py` | migration 0048 |
| `POST` | `/api/v2/admin/slots/{sid}/block` | `admin.py` |  |
| `POST` | `/api/v2/admin/staff/{uid}/reset-sign-in` | `accounts.py` | sign-in + email sender |
| `GET` | `/api/v2/admin/subscription` | `admin.py` |  |
| `GET` | `/api/v2/admin/tenants` | `admin.py` |  |
| `POST` | `/api/v2/admin/tenants` | `admin.py` |  |
| `POST` | `/api/v2/admin/tenants/{tid}/status` | `admin.py` |  |

#### Clinic records retention

| Method | Path | Code | Exists only when |
|---|---|---|---|
| `POST` | `/api/v2/clinic/records/{kind}/{rid}/keep` | `restore.py` |  |
| `PUT` | `/api/v2/clinic/retention` | `restore.py` |  |

#### Clinical reads of one patient (doctor, family with scope)

| Method | Path | Code | Exists only when |
|---|---|---|---|
| `GET` | `/api/v2/patients/{pid}` | `app.py` |  |
| `GET` | `/api/v2/patients/{pid}/access-history` | `app.py` |  |
| `GET` | `/api/v2/patients/{pid}/appointments` | `app.py` |  |
| `GET` | `/api/v2/patients/{pid}/clinical` | `clinical.py` |  |
| `GET` | `/api/v2/patients/{pid}/fhir` | `integrations_api.py` |  |
| `GET` | `/api/v2/patients/{pid}/medicines` | `app.py` |  |
| `GET` | `/api/v2/patients/{pid}/reports` | `app.py` |  |
| `GET` | `/api/v2/patients/{pid}/timeline` | `clinical.py` |  |
| `POST` | `/api/v2/patients/{pid}/vitals` | `clinical.py` |  |

#### Consents and grants

| Method | Path | Code | Exists only when |
|---|---|---|---|
| `GET` | `/api/v2/consent-notices` | `app.py` |  |
| `GET` | `/api/v2/consents` | `app.py` |  |
| `POST` | `/api/v2/consents` | `app.py` |  |
| `POST` | `/api/v2/consents/{cid}/withdraw` | `app.py` |  |
| `POST` | `/api/v2/grants/{gid}/revoke` | `app.py` |  |

#### Development only

| Method | Path | Code | Exists only when |
|---|---|---|---|
| `GET` | `/api/v2/dev/email-capture` | `accounts.py` | dev and test only |
| `GET` | `/api/v2/dev/mailbox` | `app.py` | dev and test only |
| `GET` | `/api/v2/dev/outbox` | `admin.py` | dev and test only |

#### Directory and booking

| Method | Path | Code | Exists only when |
|---|---|---|---|
| `GET` | `/api/v2/directory/doctors` | `patient.py` |  |
| `GET` | `/api/v2/emergency/service` | `app.py` | no sign-in; `SAAS_SERVICE_COUNTRY` |
| `GET` | `/api/v2/directory/doctors/{did}/slots` | `patient.py` |  |

#### Doctor

| Method | Path | Code | Exists only when |
|---|---|---|---|
| `GET` | `/api/v2/doctor/dashboard` | `clinical.py` |  |
| `GET` | `/api/v2/doctor/my-hours` | `clinical.py` |  |
| `GET` | `/api/v2/doctor/patients` | `clinical.py` |  |
| `GET` | `/api/v2/doctor/patients/{pid}/record` | `clinical.py` |  |
| `GET` | `/api/v2/doctor/video-link` | `scheduling.py` | SAAS_VIDEO_FALLBACK=doctor_link |
| `POST` | `/api/v2/doctor/video-link` | `scheduling.py` | SAAS_VIDEO_FALLBACK=doctor_link |
| `POST` | `/api/v2/doctor/video-link/remove` | `scheduling.py` | SAAS_VIDEO_FALLBACK=doctor_link |

#### Emergency access

| Method | Path | Code | Exists only when |
|---|---|---|---|
| `POST` | `/api/v2/break-glass` | `app.py` |  |
| `POST` | `/api/v2/break-glass/{bid}/approve` | `app.py` |  |

#### Family

| Method | Path | Code | Exists only when |
|---|---|---|---|
| `POST` | `/api/v2/family-links` | `app.py` |  |
| `POST` | `/api/v2/family-links/{lid}/accept` | `app.py` |  |
| `POST` | `/api/v2/family-links/{lid}/revoke` | `app.py` |  |
| `POST` | `/api/v2/family-links/{lid}/scopes` | `app.py` |  |
| `POST` | `/api/v2/family/links/{lid}/accept` | `patient.py` |  |
| `GET` | `/api/v2/family/people` | `patient.py` |  |

#### Health

| Method | Path | Code | Exists only when |
|---|---|---|---|
| `GET` | `/api/v2/health` | `app.py` |  |

#### Integrations

| Method | Path | Code | Exists only when |
|---|---|---|---|
| `POST` | `/api/v2/fhir/import-check` | `integrations_api.py` |  |
| `GET` | `/api/v2/health-info` | `integrations_api.py` |  |
| `GET` | `/api/v2/integrations` | `integrations_api.py` |  |
| `GET` | `/api/v2/integrations/google-calendar` | `scheduling.py` | SAAS_FLAG_GOOGLE_CALENDAR |
| `POST` | `/api/v2/integrations/google-calendar/callback` | `scheduling.py` | SAAS_FLAG_GOOGLE_CALENDAR |
| `POST` | `/api/v2/integrations/google-calendar/connect` | `scheduling.py` | SAAS_FLAG_GOOGLE_CALENDAR |
| `POST` | `/api/v2/integrations/google-calendar/disconnect` | `scheduling.py` | SAAS_FLAG_GOOGLE_CALENDAR |

#### Notes

| Method | Path | Code | Exists only when |
|---|---|---|---|
| `POST` | `/api/v2/care-plan/{cid}/status` | `clinical.py` |  |
| `PUT` | `/api/v2/notes/{nid}` | `clinical.py` |  |
| `POST` | `/api/v2/notes/{nid}/amend` | `clinical.py` |  |
| `POST` | `/api/v2/notes/{nid}/approve` | `clinical.py` |  |
| `PUT` | `/api/v2/problems/{rid}` | `clinical.py` |  |

#### Patient workspace

| Method | Path | Code | Exists only when |
|---|---|---|---|
| `POST` | `/api/v2/patient/appointments/{aid}/cancel` | `patient.py` |  |
| `POST` | `/api/v2/patient/appointments/{aid}/rebook` | `patient.py` |  |
| `POST` | `/api/v2/patient/ask` | `patient.py` |  |
| `POST` | `/api/v2/patient/consents/{cid}/withdraw` | `patient.py` |  |
| `GET` | `/api/v2/patient/data-rights` | `restore.py` |  |
| `GET` | `/api/v2/patient/data-rights/exceptions` | `scheduling.py` |  |
| `GET` | `/api/v2/patient/emergency` | `patient.py` |  |
| `POST` | `/api/v2/patient/emergency-access/{bid}/refuse` | `patient.py` |  |
| `POST` | `/api/v2/patient/erase-all` | `restore.py` |  |
| `POST` | `/api/v2/patient/family/{lid}/revoke` | `patient.py` |  |
| `POST` | `/api/v2/patient/family/{lid}/scopes` | `patient.py` |  |
| `POST` | `/api/v2/patient/grants/{gid}/revoke` | `patient.py` |  |
| `DELETE` | `/api/v2/patient/medicines/{mid}` | `restore.py` |  |
| `POST` | `/api/v2/patient/medicines/{mid}/reminder` | `restore.py` |  |
| `GET` | `/api/v2/patient/profiles` | `patient.py` |  |
| `POST` | `/api/v2/patient/profiles` | `restore.py` |  |
| `POST` | `/api/v2/patient/reports/{rid}/delete` | `patient.py` |  |
| `POST` | `/api/v2/patient/values/{vid}/correct` | `patient.py` |  |
| `GET` | `/api/v2/patient/{pid}/access-history` | `patient.py` |  |
| `GET` | `/api/v2/patient/{pid}/appointments` | `patient.py` |  |
| `POST` | `/api/v2/patient/{pid}/appointments` | `patient.py` |  |
| `GET` | `/api/v2/patient/{pid}/consents` | `patient.py` |  |
| `POST` | `/api/v2/patient/{pid}/consents` | `patient.py` |  |
| `POST` | `/api/v2/patient/{pid}/erase` | `restore.py` |  |
| `POST` | `/api/v2/patient/{pid}/erase-items` | `restore.py` |  |
| `GET` | `/api/v2/patient/{pid}/family` | `patient.py` |  |
| `POST` | `/api/v2/patient/{pid}/family/invite` | `patient.py` |  |
| `GET` | `/api/v2/patient/{pid}/grants` | `patient.py` |  |
| `GET` | `/api/v2/patient/{pid}/home` | `patient.py` |  |
| `POST` | `/api/v2/patient/{pid}/import` | `restore.py` |  |
| `GET` | `/api/v2/patient/{pid}/medicines` | `restore.py` |  |
| `POST` | `/api/v2/patient/{pid}/medicines` | `patient.py` |  |
| `POST` | `/api/v2/patient/{pid}/medicines/save` | `restore.py` |  |
| `GET` | `/api/v2/patient/{pid}/profile` | `restore.py` |  |
| `PUT` | `/api/v2/patient/{pid}/profile` | `restore.py` |  |
| `GET` | `/api/v2/patient/{pid}/records` | `patient.py` |  |
| `POST` | `/api/v2/patient/{pid}/reports` | `patient.py` |  |
| `GET` | `/api/v2/patient/{pid}/rx-email` | `rxnotify.py` |  |
| `PUT` | `/api/v2/patient/{pid}/rx-email` | `rxnotify.py` |  |

#### Prescriptions

| Method | Path | Code | Exists only when |
|---|---|---|---|
| `POST` | `/api/v2/prescriptions` | `clinical.py` |  |
| `PUT` | `/api/v2/prescriptions/{rid}` | `clinical.py` |  |
| `POST` | `/api/v2/prescriptions/{rid}/approve` | `clinical.py` |  |
| `GET` | `/api/v2/prescriptions/{rid}/checks` | `clinical.py` |  |
| `POST` | `/api/v2/prescriptions/{rid}/issue` | `clinical.py` |  |
| `POST` | `/api/v2/prescriptions/{rid}/items` | `clinical.py` |  |
| `DELETE` | `/api/v2/prescriptions/{rid}/items/{iid}` | `clinical.py` |  |
| `POST` | `/api/v2/prescriptions/{rid}/items/{iid}/review` | `clinical.py` |  |
| `GET` | `/api/v2/prescriptions/{rid}/notify-status` | `rxnotify.py` |  |
| `GET` | `/api/v2/prescriptions/{rid}/pdf` | `integrations_api.py` |  |
| `POST` | `/api/v2/prescriptions/{rid}/replace` | `clinical.py` |  |
| `POST` | `/api/v2/prescriptions/{rid}/review` | `clinical.py` |  |
| `GET` | `/api/v2/prescriptions/{rid}/verification` | `rxnotify.py` |  |
| `POST` | `/api/v2/prescriptions/{rid}/withdraw` | `clinical.py` |  |

#### Public checks and email links

| Method | Path | Code | Exists only when |
|---|---|---|---|
| `POST` | `/api/v2/applications/clinic` | `applications.py` | SAAS_FLAG_CLINIC_APPLICATIONS |
| `POST` | `/api/v2/applications/doctor` | `applications.py` | SAAS_FLAG_DOCTOR_APPLICATIONS |
| `GET` | `/api/v2/rx-email/optout` | `rxnotify.py` |  |
| `POST` | `/api/v2/rx-email/optout` | `rxnotify.py` |  |
| `POST` | `/api/v2/rx-links/redeem` | `rxnotify.py` |  |
| `GET` | `/api/v2/verify/prescription/{rid}` | `clinical.py` |  |
| `GET` | `/api/v2/verify/rx/{code}` | `rxnotify.py` | SAAS_FLAG_RX_PUBLIC_VERIFY |
| `POST` | `/api/v2/webhooks/resend` | `rxnotify.py` | SAAS_FLAG_RESEND_WEBHOOKS |

#### Reference

| Method | Path | Code | Exists only when |
|---|---|---|---|
| `POST` | `/api/v2/assistant/ask` | `clinical.py` |  |
| `GET` | `/api/v2/medicine-catalog` | `clinical.py` |  |
| `GET` | `/api/v2/medicine-info` | `restore.py` |  |

#### Review environment

| Method | Path | Code | Exists only when |
|---|---|---|---|
| `POST` | `/api/v2/auth/review/login` | `review.py` | SAAS_ENV=review |
| `POST` | `/api/v2/review/enrol` | `review.py` | SAAS_ENV=review |
| `POST` | `/api/v2/review/enrol-farah` | `review_farah.py` | SAAS_ENV=review |
| `GET` | `/review/enrol` | `review.py` | SAAS_ENV=review |
| `GET` | `/review/enrol-farah` | `review_farah.py` | SAAS_ENV=review |

#### Sign-in, sessions and factors

| Method | Path | Code | Exists only when |
|---|---|---|---|
| `POST` | `/api/v2/auth/email/change/start` | `accounts.py` | sign-in + email sender |
| `POST` | `/api/v2/auth/email/change/verify` | `accounts.py` | sign-in + email sender |
| `POST` | `/api/v2/auth/google/callback` | `accounts.py` | Google sign-in + redirect URI |
| `POST` | `/api/v2/auth/google/link` | `accounts.py` | SAAS_FLAG_GOOGLE_SIGNIN |
| `POST` | `/api/v2/auth/google/nonce` | `accounts.py` | SAAS_FLAG_GOOGLE_SIGNIN |
| `POST` | `/api/v2/auth/google/signin` | `accounts.py` | SAAS_FLAG_GOOGLE_SIGNIN |
| `POST` | `/api/v2/auth/google/start` | `accounts.py` | Google sign-in + redirect URI |
| `POST` | `/api/v2/auth/login/email-code` | `accounts.py` | sign-in on, or Google sign-in on |
| `POST` | `/api/v2/auth/login/verify` | `accounts.py` | sign-in on, or Google sign-in on |
| `POST` | `/api/v2/auth/logout` | `app.py` |  |
| `POST` | `/api/v2/auth/mfa/enrol` | `app.py` |  |
| `POST` | `/api/v2/auth/mfa/remove` | `accounts.py` | sign-in on, or passkeys on |
| `POST` | `/api/v2/auth/mfa/verify` | `app.py` |  |
| `GET` | `/api/v2/auth/options` | `accounts.py` |  |
| `POST` | `/api/v2/auth/otp/start` | `app.py` | 404 on review and prod |
| `POST` | `/api/v2/auth/otp/verify` | `app.py` | 404 on review and prod |
| `GET` | `/api/v2/auth/passkeys` | `accounts.py` | SAAS_FLAG_PASSKEYS |
| `POST` | `/api/v2/auth/passkeys/login/options` | `accounts.py` | SAAS_FLAG_PASSKEYS |
| `POST` | `/api/v2/auth/passkeys/login/verify` | `accounts.py` | SAAS_FLAG_PASSKEYS |
| `POST` | `/api/v2/auth/passkeys/reauth/options` | `accounts.py` | SAAS_FLAG_PASSKEYS |
| `POST` | `/api/v2/auth/passkeys/reauth/verify` | `accounts.py` | SAAS_FLAG_PASSKEYS |
| `POST` | `/api/v2/auth/passkeys/register/options` | `accounts.py` | SAAS_FLAG_PASSKEYS |
| `POST` | `/api/v2/auth/passkeys/register/verify` | `accounts.py` | SAAS_FLAG_PASSKEYS |
| `POST` | `/api/v2/auth/passkeys/{kid}/remove` | `accounts.py` | SAAS_FLAG_PASSKEYS |
| `POST` | `/api/v2/auth/password/change` | `accounts.py` | existing-account sign-in (always on prod; registration invite or public elsewhere) |
| `POST` | `/api/v2/auth/password/forgot` | `accounts.py` | sign-in + email sender |
| `POST` | `/api/v2/auth/password/login` | `accounts.py` | existing-account sign-in (always on prod; registration invite or public elsewhere) |
| `POST` | `/api/v2/auth/password/reset` | `accounts.py` | sign-in + email sender |
| `POST` | `/api/v2/auth/reauth/start` | `restore.py` |  |
| `POST` | `/api/v2/auth/reauth/verify` | `restore.py` |  |
| `POST` | `/api/v2/auth/recovery/cancel` | `accounts.py` | sign-in + email sender |
| `POST` | `/api/v2/auth/recovery/finish/start` | `accounts.py` | sign-in + email sender |
| `POST` | `/api/v2/auth/recovery/finish/verify` | `accounts.py` | sign-in + email sender |
| `POST` | `/api/v2/auth/refresh` | `app.py` |  |
| `POST` | `/api/v2/auth/register/start` | `accounts.py` | registration invite or public |
| `POST` | `/api/v2/auth/register/verify` | `accounts.py` | registration invite or public |
| `POST` | `/api/v2/auth/session` | `app.py` |  |
| `POST` | `/api/v2/auth/sessions/revoke-others` | `app.py` |  |
| `POST` | `/api/v2/auth/staff-reset/complete` | `accounts.py` | existing-account sign-in (always on prod; registration invite or public elsewhere) |
| `POST` | `/api/v2/auth/verification/login` | `verification.py` | prod + PROD_VERIFICATION_ACCOUNTS |

#### Visits (encounters)

| Method | Path | Code | Exists only when |
|---|---|---|---|
| `POST` | `/api/v2/encounters` | `clinical.py` |  |
| `GET` | `/api/v2/encounters/{eid}/attachments` | `clinical.py` |  |
| `POST` | `/api/v2/encounters/{eid}/attachments` | `clinical.py` |  |
| `POST` | `/api/v2/encounters/{eid}/care-plan` | `clinical.py` |  |
| `POST` | `/api/v2/encounters/{eid}/close` | `clinical.py` |  |
| `POST` | `/api/v2/encounters/{eid}/note-draft` | `clinical.py` |  |
| `POST` | `/api/v2/encounters/{eid}/notes` | `clinical.py` |  |
| `POST` | `/api/v2/encounters/{eid}/problems` | `clinical.py` |  |
| `POST` | `/api/v2/encounters/{eid}/recording-consent` | `clinical.py` |  |
| `POST` | `/api/v2/encounters/{eid}/recording-consent/withdraw` | `clinical.py` |  |
| `POST` | `/api/v2/encounters/{eid}/rx-draft` | `clinical.py` |  |
| `POST` | `/api/v2/encounters/{eid}/transcript` | `clinical.py` |  |
| `POST` | `/api/v2/encounters/{eid}/transcript-audio` | `clinical.py` |  |
| `POST` | `/api/v2/encounters/{eid}/vitals` | `clinical.py` |  |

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

## UAT fix 2026-12-19, track B (scheduling, emergency numbers, repeated presses)

| Route | Who | What |
|---|---|---|
| `POST /api/v2/admin/schedules/{sid}/open-times` `{weeks}` | clinic admin, front desk or doctor assistant of the clinic (`adm_has`; a doctor who runs a practice holds the clinic admin role there) | Migration 0048 `adm_schedule_open_times`. Called right after a weekly session is added or edited, so "Save and open times" is one step. Open, never booked times that no longer fit the session (other day, hours, visit length, mode, or turned off) are taken away, then the next `weeks` weeks are opened. Booked times are never touched. Answers `created`, `removed`, `open`, `first`, `last` and doctors skipped while MedBridge checks them. Audited `schedule.open_times`. |
| `POST /api/v2/admin/schedules/{sid}/remove` | same roles | Migration 0048 `adm_schedule_remove`. The session is turned off (the row stays for audit) and its open, never booked future times are taken away. Booked visits stay and are counted in `kept_booked` so the clinic can contact those patients. Audited `schedule.remove`. |
| `GET /api/v2/emergency/service` | anyone, no sign-in | `{country, numbers, source: "service"}` for the country in `SAAS_SERVICE_COUNTRY` (default `IN`: 112 or 108). The doctor, clinic admin and platform admin footers use it; it never follows the language or a country saved on the device. |

Repeated presses (`medbridge/saas/replay.py`). These creates had no database guard, so a double press or a retry could write twice: `POST /patient/{pid}/reports`, `POST /patient/{pid}/medicines`, `POST /patient/{pid}/medicines/save` (new medicine only) and `POST /patient/profiles`. For 8 seconds after a create succeeds, the same request from the same person gets the same answer again with `replayed: true`, and nothing is written twice; two at the same moment wait for each other. The key is the person, the route and the `Idempotency-Key` header when sent. Reports and medicines without a header are matched on the exact body (two identical rows within 8 seconds are never intended); a profile create is matched on the `Idempotency-Key` only, so a deliberate second create always reaches the database and gets its own answer (409 for a second own profile). A failed request is not remembered, and a report or medicine delete forgets that person's remembered answers. The memory is per API process (one uvicorn worker on review and production) and holds only hashes and answers already sent, for 8 seconds. In the browser, `src/saas/ui/pendingSubmit.ts` blocks a second press while one is in flight and `PendingLine.tsx` shows a "still working" line after 5 seconds (a sleeping review API can take longer to answer).

Write routes added here (for `verification.WRITE_PATHS` at integration): `POST /api/v2/admin/schedules/{sid}/open-times`, `POST /api/v2/admin/schedules/{sid}/remove`.
