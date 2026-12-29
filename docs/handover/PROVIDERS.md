# Provider adapters: how to switch each integration (M6)

Updated 13 December 2026 (M6, branch `saas-m6`). Every external integration of the SaaS API sits
behind a small adapter chosen by **one environment variable**. Nothing here needs a sign-up, a paid
plan or an API key to run or to test. Payments stay mock only.

Code: `backend/medbridge/saas/integrations/` (one module per kind), `backend/medbridge/saas/adapters.py`
(M4 email and payments), routes in `backend/medbridge/saas/integrations_api.py`, outbox table in
`db/migrations/0015_integration_outbox.sql`. Contract tests: `backend/tests_saas/test_integrations.py`
(no network, no database) and `backend/tests_saas/test_integrations_api.py` (PostgreSQL 16).

F0 (2026-12-28): the twelve platform services (AI models, OCR, speech, database, document storage, email and OTP,
authentication, hosting, rate limiting, monitoring, backup, payments) plus malware scanning and drug knowledge now
sit in the provider registry v2 with a gateway, contract suites, and activation and rollback sheets:
[PROVIDERS-F0.md](PROVIDERS-F0.md). The kinds below are unchanged.

## 1. Rules that hold for every adapter

| Rule | What happens |
|---|---|
| Unknown name | start of the call fails closed: `AdapterConfigError`, the API answers **503 `adapter_unavailable`** |
| Empty name (`SAAS_X_ADAPTER=`) | the integration is switched off; calls answer 503 |
| `mock` in prod | refused (503); mocks run in dev, test, demo and review only and say so in their output (`[MOCK]`, `mock` ids, a "MOCK" watermark) |
| Non-synthetic recipients outside prod | refused: email only to `@example.test`, SMS only to the synthetic range `+9199999xxxxx` |
| Clinical detail in messages | impossible by design: notices and messages come from fixed templates (`integrations/notify.py`) with no medicine, diagnosis, value or visit reason |
| Secrets | read from env only, never returned by `GET /api/v2/integrations` (names and modes only), never logged |

`GET /api/v2/integrations` (signed in, two-step sign-in done) lists what each kind runs on here and
the AI chain.

## 2. Adapter matrix

| Kind | Variable | Mock (demo/test only) | Free functional implementation ($0, no sign-up) | Default outside prod | Default in prod | Where used |
|---|---|---|---|---|---|---|
| Email | `SAAS_EMAIL_ADAPTER` | `mock` (in memory, `GET /api/v2/dev/outbox` in dev/test) | `outbox` (kept in `mb.notification_outbox`, read in the app); `smtp` (your own SMTP server, env config) | `mock` | none (503) | staff invitations (M4) |
| Payments | `SAAS_PAYMENT_ADAPTER` | `mock` (deterministic test refunds) | **none: mock only by decision** (no live payment provider) | `mock` | none (503) | refunds (M4) |
| In-app notices | `SAAS_NOTIFY_ADAPTER` | `mock` (in memory) | `outbox` (transactional: written in the same database transaction as the action) | `outbox` | `outbox` | prescription issued (M6); `GET /api/v2/me/notifications` |
| SMS / WhatsApp | `SAAS_MESSAGING_ADAPTER` | `mock` (synthetic numbers only) | none (every SMS gateway bills; WhatsApp Cloud API needs a Meta sign-up) | `mock` | none (503) | not wired; in-app notices instead |
| Calendar | `SAAS_CALENDAR_ADAPTER` | `mock` (`[MOCK]` title) | `ics` (RFC 5545 file built on the server) | `ics` | `ics` | `GET /api/v2/appointments/{id}/calendar.ics` |
| PDF | `SAAS_PDF_ADAPTER` | `mock` (says "MOCK PDF" only) | `builtin` (pure-Python PDF 1.4 writer, deterministic, watermark) | `builtin` | `builtin` | `GET /api/v2/prescriptions/{id}/pdf` |
| Health information | `SAAS_HEALTH_INFO_ADAPTER` | `mock` (one fixed topic) | `medlineplus_local` (cached MedlinePlus corpus in the repo, no network); `medlineplus_ws` (public NLM web service, opt-in) | `medlineplus_local` | `medlineplus_local` | `GET /api/v2/health-info?q=` |
| FHIR | `SAAS_FHIR_ADAPTER` | `mock` (fixed one-Patient Bundle) | `r4_json` (R4 Bundle export + import check, plain JSON) | `r4_json` | `r4_json` | `GET /api/v2/patients/{id}/fhir`, `POST /api/v2/fhir/import-check` |
| Video | `SAAS_VIDEO_ADAPTER` | `mock` (`https://video.example.test/...`) | `jitsi_self_hosted` (room links on **your own** Jitsi Meet server) | `mock` | none (503) | adapter only (booking flow is M5) |
| Maps | `SAAS_MAPS_ADAPTER` | `mock` | `osm_link` (openstreetmap.org link for stored coordinates, no geocoding) | `osm_link` | `osm_link` | adapter only (clinic coordinates are not in the schema yet) |
| Document seal | `SAAS_ESIGN_ADAPTER` | `mock` (plain SHA-256 "demo_hash") | `hmac_seal` (HMAC-SHA256 with a server key; tamper-evident, **not** a legal e-signature) | `mock` | none (503) | adapter only (M2 signing flow unchanged) |
| AI | `SAAS_AI_PRIMARY`, `SAAS_AI_FALLBACK` | `mock` = labelled simulation, demo/test only, always last | `local` (self-hosted Ollama, default `qwen3:4b`, Apache-2.0) | `mock` | `mock` (= off in prod: "AI unavailable") | scribe SOAP drafts (`clinical_ai.draft_note`) |

## 3. How to switch each one

### Email
```
SAAS_EMAIL_ADAPTER=outbox          # no mail server: the person reads it in the app (review, demo)
SAAS_EMAIL_ADAPTER=smtp            # your own SMTP server
SAAS_SMTP_HOST=mail.your-clinic.example   SAAS_SMTP_PORT=587   SAAS_SMTP_FROM=noreply@your-clinic.example
SAAS_SMTP_USERNAME=...  SAAS_SMTP_PASSWORD=...   # only if your server needs them
SAAS_SMTP_STARTTLS=true            # false is allowed only for a server on localhost
SAAS_SMTP_TIMEOUT_S=10
```
No vendor is assumed and MedBridge creates no account. Render's free tier blocks outbound SMTP ports,
so `smtp` is for a self-hosted API host (for example Postfix on the same VM). An HTTP email service
(for example Brevo's free plan) would need a user sign-up: future only, see section 5.

### In-app notices
`SAAS_NOTIFY_ADAPTER=outbox` (default). Rows live in `mb.notification_outbox`; patients read them at
`GET /api/v2/me/notifications` and mark them read at `POST /api/v2/me/notifications/{id}/read`.
A notice that cannot be sent (adapter off or refused) never undoes the action; the audit row of the
action records `notify: {adapter, sent, reason}`.

### Calendar, PDF, FHIR, maps
Nothing to configure: `ics`, `builtin`, `r4_json` and `osm_link` are the defaults everywhere.
PDF limit: the standard PDF fonts are Latin only, so Telugu and Hindi characters print as `?` and the
PDF says so. FHIR: drafts and simulated (demo-only) prescriptions are never exported; the import check
writes nothing.

### Health information
```
SAAS_HEALTH_INFO_ADAPTER=medlineplus_local   # default: offline, nothing leaves the server
SAAS_HEALTH_INFO_ADAPTER=medlineplus_ws      # public NLM web service, no key, no registration
```
`medlineplus_ws` limits (https://medlineplus.gov/about/developers/webservices/, read 13 Dec 2026):
at most 85 requests per minute per IP (the client keeps to 60), cache 12 to 24 hours (the client caches
12 hours), English and Spanish only, results must say they come from MedlinePlus.gov without using the
MedlinePlus logo (the API returns that attribution). Only the search words are sent: no user id, no
email parameter, no cookie; words are limited to letters, spaces and hyphens.

### Video
```
SAAS_VIDEO_ADAPTER=jitsi_self_hosted
SAAS_VIDEO_BASE_URL=https://video.your-clinic.example     # your own Jitsi Meet server, https only
```
The public `meet.jit.si` and `8x8.vc` are refused (third party; moderators must sign in). A Jitsi
server needs roughly 4 to 8 GB RAM and UDP 10000, so it cannot run on Render free.

### Document seal
```
SAAS_ESIGN_ADAPTER=hmac_seal
SAAS_ESIGN_KEY=<base64 of 32+ random bytes, different from SAAS_FIELD_KEY and SAAS_TOTP_KEY>
```
Keep the key outside the database. Losing it means old seals can no longer be checked. It is not an
Aadhaar eSign or DSC signature.

### AI
```
SAAS_AI_PRIMARY=local                     # self-hosted Ollama (OLLAMA_BASE_URL, OLLAMA_MODEL, default qwen3:4b)
SAAS_AI_FALLBACK=none                     # comma list tried in order, e.g. "groq" in dev/demo for synthetic data
SAAS_AI_SIMULATION_ENABLED=               # empty = default (on in demo and test, off elsewhere)
SAAS_AI_PHI_ALLOWED_PROVIDERS=local       # only self-hosted ids; anything else refuses start-up
```
The M2 names `SAAS_NOTE_PROVIDER` / `SAAS_NOTE_FALLBACK` are still read when the new ones are unset.
Start-up refuses (the API does not start): any Gemini / Google / Vertex id in any AI key, a set
`GEMINI_API_KEY`, Groq in the chain outside `dev` and `demo`, `SAAS_AI_SIMULATION_ENABLED=true` outside
`demo` and `test`, an unknown id. Per call: the privacy guard sends to Groq only synthetic data in dev
or demo; real data goes only to self-hosted providers; after every provider fails, prod answers
503 `ai_unavailable` and demo/test return the labelled simulation. Every AI output stores provider,
model and model version in `mb.ai_runs` and the audit details (with `tried` and `data_class`).
Models refused by licence: Qwen2.5, Ministral, sarvam (non-commercial).

## 4. Adding a real provider later

1. Write one class with the same methods as the kind's mock (`send`, `notify_patient`, `event_ics`,
   `render`, `search`, `export`/`import_check`, `create_room`, `link`, `seal`/`verify`).
2. Add its name to `KINDS[...].impls` in `integrations/__init__.py` as `"functional"` and to the
   kind's `make()`.
3. Add it to the parametrised contract test of that kind in `tests_saas/test_integrations.py`, with
   a fake transport (httpx `MockTransport` or a local fake server) so CI never needs a key.
4. Document its variables here and in [SAAS-ENV.md](SAAS-ENV.md).

## 5. Future only (needs a user sign-up or spend; nothing was signed up for)

| Integration | Option | Why not now |
|---|---|---|
| Real email over HTTP | Brevo free (300/day, no card) or similar | user sign-up; Render free blocks SMTP |
| SMS / phone OTP | any SMS gateway, Firebase Phone Auth | billed per message / needs a billing account |
| WhatsApp | Meta WhatsApp Cloud API test number | Meta developer + business sign-up; sends to real phones |
| Payments | Razorpay Test Mode, then live | sign-up (test), KYC and real money (live); payments stay mock |
| Video for every network | TURN relay, hosted Jitsi (JaaS) | bandwidth costs / paid product |
| Legal e-signature | Aadhaar eSign ASP, DSC | contract and per-signature fees |
| Indic PDF text | embed Noto Sans Telugu / Devanagari (SIL OFL) | free, but font embedding and shaping is not built yet |
| Web Push | VAPID keys + browser push services | free and no sign-up, but not built in M6 (browser push services are third parties; payload must be encrypted and health-free) |
| Hosted AI with real data | any third-party LLM | not allowed for personal data (ai-eval RECOMMENDATION); self-hosted only |
