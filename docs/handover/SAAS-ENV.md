# SaaS API (v2): every environment variable and flag

> Synthetic data only. Nothing here is deployed to production. This page covers the SaaS API in `backend/medbridge/saas` (FastAPI + PostgreSQL 16) and the SaaS web builds, not the v1.1.1 hosted API in `render.yaml` (that one is in [DEPLOYMENT.md](DEPLOYMENT.md)).

Checked against the code at `e9c6b0e` on 2026-12-19: `settings.py`, `flags.py`, `adapters.py`, `integrations/*.py`, `clinical_ai.py`, `rxnotify.py`, `oidc.py`, `mailer.py`, `review.py`, `review_farah.py`, `restore.py`, `migrate.py`, `medbridge/config.py`, `render.review.yaml`, `render.production.yaml`, `frontend/vite.config.ts`.

## How to read the tables

- **Default**: what the code uses when the variable is not set.
- **Review** and **Prod**: the value in `render.review.yaml` and `render.production.yaml`. "not set" means the Blueprint does not list it, so the code default applies. Production is prepared, not deployed.
- **Who sets it**:
  - **Hark**: a value written in a Blueprint or in code. It changes only through a reviewed commit (by Hark or the developer who takes over), never by hand in the dashboard, or the next Blueprint sync puts it back.
  - **Render**: `generateValue: true`; Render creates a random value once. The owner copies it to their offline password manager on the day it is created.
  - **Owner**: the owner types it in the Render dashboard (Environment). Secrets are always owner-set and never appear in the repository, in chat or in a log. Turning a flag on is an owner decision, environment by environment, after approval.
- A wrong or incomplete value stops the API at start-up with a message naming the variable (`flags.py`, `adapters.py`, `integrations/ai.py`, `prod_guard.py`). Nothing half-starts.

Generate a key on any machine: `python -c "import os,base64;print(base64.b64encode(os.urandom(32)).decode())"`. Run it once per key; every key must be different.

## 1. Core: environment, database, keys, sessions, network

| Variable | Default | Review | Prod | Who sets it | Notes |
|---|---|---|---|---|---|
| `SAAS_ENV` | `dev` | `review` | `prod` | Hark | `dev`, `test`, `demo`, `review` or `prod`. Simulated AI only in `demo` and `test`; dev mailbox only in `dev` and `test`. |
| `AUTH_PROVIDER` | `local` | `local` | `local` | Hark | MedBridge's own sign-in. In `prod` it starts only when `prod_guard.py` checks C1 to C9 pass. `supabase` is a stub. |
| `SAAS_DATABASE_URL` | `postgresql://postgres@127.0.0.1:55432/medbridge_saas` | from the Render database `medbridge-review-db` (internal URL) | not set in the file (`sync: false`) | Hark (review), Owner (prod: Neon direct URL of role `mb_owner`, database `medbridge`, PRODUCTION-CUTOVER.md N4; on prod the API and every command refuse a superuser, a BYPASSRLS role, a member of one (Neon's `neon_superuser`) and a role that does not own the database, prod_guard C10) | The migration owner. May be a superuser locally and in CI, or a non-superuser `CREATEROLE` owner (migration 0010). |
| `SAAS_DB_POOL_MAX` | `5` | not set | not set | nobody (default) | Login latency (2026-12-27, `db.py`): every HTTP request uses one database connection for all its transactions (each still its own transaction with its own role and RLS settings). At the end of a request at most this many idle connections (0 to 5) are kept for the next requests; `0` keeps none. Every new connection has `connect_timeout=10`. |
| `SAAS_DB_POOL_IDLE_S` | `60` | not set | not set | nobody (default) | Seconds (1 to 60) an idle pooled connection is kept before a local timer closes it. Nothing pings the database, so Neon free still suspends its compute after its 5 idle minutes. |
| `SAAS_DB_SSLMODE` | unset | `require` | `verify-full` | Hark | Added to the URL when it has no `sslmode`; `disable`, `allow` and `prefer` are refused. Render's internal TLS is self-signed, hence `require` on review. |
| `SSL_CERT_FILE` | unset | not set | `/etc/ssl/certs/ca-certificates.crt` | Hark | Read by OpenSSL, not by MedBridge. psycopg[binary] bundles its own OpenSSL, whose default CA file (`/usr/lib/psycopg-openssl/cert.pem`) does not exist on Render, so with `sslrootcert=system` (the production URL) nothing was trusted and the first production start failed with `certificate verify failed` (2026-12-20). This points it at the image's CA bundle (`backend/tests_saas/test_prod_sslrootcert_system.py`). Review needs none: `require` encrypts without checking a certificate. Owner commands on a computer set it too (PRODUCTION-VERIFICATION-ACCOUNTS.md, PRODUCTION-BACKUPS.md). |
| `SAAS_JWT_SECRET` | a labelled dev-only value | generated | generated | Render | HMAC key for access tokens and CSRF values; 32+ characters; the dev value is refused outside dev and test. Rotating it signs everyone out. |
| `SAAS_TOTP_KEY` | dev and test use a fixed labelled key | generated | generated | Render | AES-256-GCM key for authenticator secrets (`secretbox.py`). No re-encryption tool yet: losing or changing it means everyone enrols again. |
| `SAAS_FIELD_KEY` | dev and test use a fixed labelled key | generated | generated | Render | AES-256-GCM key for every `*_enc` column (`fieldcrypt.py`). Must differ from `SAAS_TOTP_KEY`. **Losing it makes the encrypted columns unreadable; there is no recovery.** No rotation tool yet (PROD-G2). |
| `SAAS_SESSION_IDLE_S` | `1800` | not set | not set | Hark | Idle sign-out in seconds, allowed 300 to 43200; production check C6 allows at most 60 idle minutes. Absolute limit 12 hours. |
| `SAAS_COOKIE_SAMESITE` | `strict` | `strict` | `strict` | Hark | `strict`, `lax` or `none`. Review and production are one site (the `/api/*` rewrite), so `strict`. `none` only for a two-site layout; production refuses `none` (C1). |
| `SAAS_ALLOWED_ORIGINS` | empty (no CORS headers) | not in the file (`sync: false`): the web origin, for example `https://medbridge-review-web.onrender.com` | `https://medbridge.rsprsai.com` | Owner (review), Hark (prod) | Comma-separated exact origins. `*`, trailing slashes and plain `http://` (except localhost) are refused. Production needs an https DNS name (C2). |
| `SAAS_ROBOTS` | unset | `noindex` (also forced by `SAAS_ENV=review`) | `noindex` | Hark | Adds `X-Robots-Tag: noindex, nofollow`. Production decision D2: noindex until launch. |
| `SAAS_TRUSTED_PROXIES` | empty | `10.0.0.0/8,127.0.0.1/32` | `10.0.0.0/8,127.0.0.1/32` | Hark | TCP peers whose headers are trusted for the client IP (per-IP sign-in limits). Never `0.0.0.0/0` (C4). |
| `SAAS_CLIENT_IP_HEADER` | empty | `true-client-ip` | `true-client-ip` | Hark | Header read for the client IP from a trusted peer. |
| `SAAS_TRUSTED_PROXY_HOPS` | `0` | `3` | `3` | Hark | Fallback: the n-th `X-Forwarded-For` entry from the right. |
| `SAAS_REWRITE_PROXIES` | empty | `74.220.48.0/20` | `74.220.48.0/20` | Hark (owner confirms in Render > `medbridge-saas-api` > Connect > Outbound that the listed ranges are inside it) | Render's outbound CIDRs (2026-12-21 finding: the static-site `/api/*` rewrite reaches the API from a Render egress address, so every browser shared one per-IP bucket). When `True-Client-IP` is inside these ranges the visitor is read from `X-Forwarded-For` right to left past Render, Cloudflare and private hops, and every per-IP limit also counts in `<kind>:rewrite` (10 times the per-IP max). `*`, `/0`, private ranges and zone ids are refused at start; C4 refuses wider than /16 (IPv4) or /32 (IPv6), an overlap with `SAAS_TRUSTED_PROXIES`, and the setting without `SAAS_CLIENT_IP_HEADER`. Empty: the old behaviour (browsers through the rewrite share the egress bucket). docs/security/client-ip.md. |
| `SAAS_MEDICINE_LIVE` | live on review and prod, saved copies elsewhere | not set | not set | Hark | `1` or `0` forces live NIH/FDA lookups on or off. |
| `SAAS_SERVICE_COUNTRY` | `IN` | `IN` | `IN` | Hark | The country MedBridge serves (UAT 2026-12-19, owner item 5). `GET /api/v2/emergency/service` answers its emergency numbers from `data/emergency.json`, and the doctor, clinic admin and platform admin footers show them (India: 112 or 108). Patient and family footers use the patient's confirmed country first. Never taken from the language, the browser or the device. A code not in the table falls back to `IN`. |
| `GEMINI_API_KEY` | must be unset | not set | not set | nobody | If it is set, the SaaS API refuses to start (Gemini is removed from the SaaS). |
| `PYTHON_VERSION` | | `3.12.8` | `3.12.8` | Hark | Render build. |

## 2. Review and production only

| Variable | Default | Review | Prod | Who sets it | Notes |
|---|---|---|---|---|---|
| `REVIEW_BOOTSTRAP_TOKEN` | unset | `sync: false`, only while enrolling | refused (C7) | Owner | 40+ random characters; opens `/review/enrol` to issue each invited account's password and authenticator. **Delete it after enrolling**; the page then answers 404. |
| `REVIEW_ENROL_FARAH` | unset | only for the 30 minutes of setting up Dr Farah | refused | Owner | `mbfe1.<expiry>.<sha256>` made by `scripts/review-enrol-farah-value.py` on the owner's computer; opens `/review/enrol-farah` once. Holds only a hash. |
| `PROD_VERIFICATION_ACCOUNTS` | `off` | refused | `off` | Hark (file), Owner (turns on only after decision D5) | Lets the six read-only Verification Clinic accounts sign in on production ([PRODUCTION-VERIFICATION-ACCOUNTS.md](PRODUCTION-VERIFICATION-ACCOUNTS.md)). Refused in every other environment. |
| `SAAS_FLAG_REAL_PATIENT_ONBOARDING` | `off` | not set (review keeps its synthetic patients) | `off` | Hark (file), Owner (turns on only after the clinical, legal, privacy and security approvals) | `off`, `on`. Read by `flags.py` (`Flags.patient_accounts`) on production only. While off, **no patient or family account can be created on production by any path**: public or invited registration, Google sign-up, a patient invitation (the API refuses and `GET /api/v2/auth/options` returns `patient_onboarding: false`, so the screens hide those choices). Staff invitations (clinic admins, doctors) still work. Dev, test and review ignore it. |
| `SAAS_FLAG_DOCTOR_APPLICATIONS` | `off` | not set | `off` | Hark (file), Owner (turns on only after the checks in [SELF-SERVICE-READINESS.md](SELF-SERVICE-READINESS.md)) | `off`, `on`. M12: the landing page's Work with Us form (`POST /api/v2/applications/doctor`). It stores a pending application only; a platform admin approves it (`/api/v2/admin/applications`), and only then the doctor gets their own practice and the doctor role (verified with the council and registration number checked), behind the authenticator. |
| `SAAS_FLAG_CLINIC_APPLICATIONS` | `off` | not set | `off` | Hark (file), Owner (same) | `off`, `on`. M12: the Partner with Us form (`POST /api/v2/applications/clinic`), the same rules: a platform admin approves, then the clinic and the clinic admin role, behind the authenticator. |
| `SAAS_FLAG_PROFESSIONAL_ONBOARDING` | `off` | not set | `off` | Hark (file), Owner (same) | `off`, `on`. M13: Google-first doctor and clinic onboarding (`onboarding.py`, migration 0054). Continue with Google from `signin.html?join=doctor` or `?join=clinic` makes an account with no role; its onboarding workspace (on the page it lands on) saves a draft and sends it to the platform admin's Applications list. Registration and patient onboarding stay off. Approval rules unchanged: two different platform admins verify a doctor (0053), every clinical role needs the authenticator. |
| `SAAS_ONBOARDING_ALLOWED_EMAILS` | not set | not set | not set (owner sets it only for a window) | Owner (dashboard, `sync: false`) | M14. Comma list of the exact Google account emails that may start a doctor or clinic application. Production with `SAAS_FLAG_PROFESSIONAL_ONBOARDING=on`: required and non-empty, or the API refuses to start. Any other Google account gets the applicant answer "Online applications are not open for this account right now." (code `applications_closed`, which never says why) and no account is made. Never shown in `auth/options`, a log or an error. Outside production an empty list lets any synthetic `@example.test` address apply (local demo). |
| `SAAS_ONBOARDING_UNTIL` | not set | not set | not set (owner sets it only for a window) | Owner (dashboard, `sync: false`) | M14. End of the onboarding window: ISO time with a zone (for example `2026-12-24T22:00:00-06:00`), in the future and at most 24 hours away. Production with the flag on: required. After it the running API treats onboarding as off (applicant routes 404, `auth/options` `professional_onboarding: false`, no new applicant; platform admins still review Applications), and a restart with the flag still on is refused, like `PROD_VERIFICATION_WRITES_UNTIL`. |
| `SAAS_FLAG_PATIENT_SIGNUP_TEST` | `off` | not set (refused outside production) | `off` (pinned in `render.production.yaml`) | Owner, only by written approval | M14. Production only. With `SAAS_ONBOARDING_ALLOWED_EMAILS` and `SAAS_ONBOARDING_UNTIL` (both required, same rules) only the listed addresses can create a patient account (email code by Resend, or Continue with Google), marked as test accounts, while `SAAS_FLAG_REAL_PATIENT_ONBOARDING` stays off. Refused with real patient onboarding on or with `SAAS_EMAIL_SENDER=none`. `auth/options` `patient_signup_window` true only inside the window. |
| `SAAS_FLAG_INVITE_PILOT` | `off` | not set (refused outside production) | `off` (pinned in `render.production.yaml`) | Owner, only by written approval | M15. Production only. The invite-only pilot: only the addresses on `SAAS_PILOT_ALLOWED_EMAILS` can create an account (patient or family member by email code or Google, doctor or clinic applicant by Apply with Google, member invited by a clinic admin). Others get the same neutral answer and no email. Pilot accounts are real (not synthetic), accept the pilot notice (version `pilot-2026-12-24`, sample information only) before any workspace opens, and get no AI features. Needs an email sender; refused with `SAAS_FLAG_REAL_PATIENT_ONBOARDING`, `SAAS_FLAG_PATIENT_SIGNUP_TEST` or `SAAS_FLAG_PROFESSIONAL_ONBOARDING` on. `auth/options` `invite_pilot` (never the list). |
| `SAAS_PILOT_ALLOWED_EMAILS` | not set | not set | not set (owner, `sync: false`) | Owner (dashboard) | M15. Comma list of exact addresses; required and non-empty with the pilot on. Never shown in `auth/options`, a log or an error. Removing an address stops new sign-ups only; revoke the account in Pilot accounts. |
| `SAAS_PILOT_UNTIL` | not set | not set | not set (owner, optional, `sync: false`) | Owner (dashboard) | M15. Optional pilot end (required with the open pilot, at most 30 days away when the API starts): ISO time with a zone, no 24-hour limit. After it no new pilot account is made and the open pilot and open sign-up close (open_pilot_closed, audited); existing accounts keep working until revoked. A passed date never stops the API from starting (a free Render restart after the end keeps the service up). |

## 3. Sign-in, registration and email flags (`flags.py`, all off by default)

| Variable | Default | Review | Prod | Who sets it | Notes |
|---|---|---|---|---|---|
| `SAAS_FLAG_PUBLIC_REGISTRATION` | `off` | not set | `off` | Owner (after approval) | `off`, `invite`, `public`. Controls **creating** an account only. `invite` or `public` mounts registration; both need an email sender and `SAAS_APP_BASE_URL`; `public` also needs the approval reference below. **Signing in to an existing account is separate** (`Flags.sign_in`): on production password sign-in (then the authenticator) is always mounted, even with this flag `off`, so the owner, clinic admins and doctors can sign in; dev and test mount it only when this flag is `invite` or `public`. Routes that mail a code or link (forgot password, lost-authenticator recovery, email change, staff reset) also need an email sender. |
| `SAAS_PUBLIC_REGISTRATION_APPROVAL` | empty | not set | not set | Owner | The owner's written approval reference; required for `public` (C9). |
| `SAAS_EMAIL_SENDER` | `none` | not set | `none` | Owner (after approval) | `none`, `resend`, `capture` (dev and test only). Decision D3: no account email on production until Resend is approved. |
| `SAAS_EMAIL_FROM` | empty | not set | not set | Owner | `MedBridge <no-reply@your sending domain>`; required with `resend`. |
| `RESEND_API_KEY` | empty | not set | not set | Owner (secret) | Sending key for one verified domain. Read at send time, never logged. |
| `SAAS_APP_BASE_URL` | empty | not set | not set | Owner | https origin of the web app, used for links in email and calendar events. |
| `SAAS_EMAIL_DAILY_CAP` | `100` | not set | not set | Hark | Stops before Resend Free's 100 a day (UTC). |
| `SAAS_EMAIL_MONTHLY_CAP` | `3000` | not set | not set | Hark | Stops before Resend Free's 3,000 a month. |
| `SAAS_EMAIL_AUTH_RESERVE` | `20` | not set | not set | Hark | Sends a day kept for sign-in mail; notices stop earlier. |
| `SAAS_RECOVERY_DELAY_S` | `86400` | not set | not set | Hark | Wait before a lost-authenticator recovery completes; at least 3600 outside dev and test, at most 7 days. |
| `SAAS_FLAG_GOOGLE_SIGNIN` | `off` | not set | `off` | Owner (after approval) | `on` needs `SAAS_GOOGLE_CLIENT_ID`. Without a redirect URI it is the older script mode. M13: in `render.production.yaml` this key and `SAAS_GOOGLE_SIGNIN_REDIRECT_URI`, `SAAS_GOOGLE_CLIENT_ID`, `SAAS_GOOGLE_CLIENT_SECRET` are `sync: false` (owner-set, never pinned), so a Blueprint sync keeps them together. |
| `SAAS_GOOGLE_SIGNIN_REDIRECT_URI` | unset | not set | not set | Owner | With the flag on, turns on the redirect flow (`oidc.py`): the SaaS patient page, where Google sends the person back with `?code&state` (the page's sign-in takes them out of the address at once, the server checks state, nonce and PKCE, then a person who is not a patient opens their own page by role). Exactly: review `https://medbridge-review-web.onrender.com/patient.html`, production `https://medbridge.rsprsai.com/patient.html`, registered exactly the same in Google Cloud (no trailing slash). https, no query. On production start-up refuses the site root (`/`, `/index.html`: the landing page, which cannot finish Google sign-in) and any page other than `/patient.html`, `/family.html`, `/doctor.html`, `/admin.html`; review still accepts its root (the common sign-in page) but uses the patient page so it tests what production ships. Needs `SAAS_GOOGLE_CLIENT_SECRET`. No CSP change is needed. |
| `SAAS_GOOGLE_CLIENT_ID` | empty | not set | not set | Owner | Public OAuth client id of the right Google Cloud project (review and production are separate projects). |
| `SAAS_GOOGLE_CLIENT_SECRET` | empty | not set | not set | Owner (secret) | Needed by the redirect flow and by Calendar. Read when the code is exchanged, never stored or logged. |
| `SAAS_GOOGLE_ISSUER`, `SAAS_GOOGLE_JWKS_URL` | Google | not set | not set | tests only | Fake issuer for dev and test; refused elsewhere. |
| `SAAS_GOOGLE_AUTH_URL`, `SAAS_GOOGLE_TOKEN_URL` | Google | not set | not set | tests only | Fake Google endpoints for dev and test; refused elsewhere. |
| `SAAS_FLAG_PASSKEYS` | `off` | not set | `off` | Owner (after approval) | `on` needs the two settings below. |
| `SAAS_WEBAUTHN_RP_ID` | empty | not set | not set | Owner | The final web host: review `medbridge-review-web.onrender.com`, production `medbridge.rsprsai.com`. Set it once; changing it makes every passkey useless. |
| `SAAS_WEBAUTHN_ORIGINS` | empty | not set | not set | Owner | Exact https origins of the web site (not the API host). |

## 4. Calendar, Meet and video flags

| Variable | Default | Review | Prod | Who sets it | Notes |
|---|---|---|---|---|---|
| `SAAS_FLAG_GOOGLE_CALENDAR` | `off` | not set | `off` | Owner (after approval) | `on` needs `SAAS_GOOGLE_CLIENT_ID`, `SAAS_GOOGLE_CLIENT_SECRET`, `SAAS_GCAL_REDIRECT_URI`, `SAAS_APP_BASE_URL`. Off: the calendar routes are not mounted and nothing calls Google. |
| `SAAS_GCAL_REDIRECT_URI` | empty | not set | not set | Owner | The web site's `/gcal/callback/` address, registered exactly in Google Cloud. |
| `SAAS_GCAL_ADAPTER` | `google` | not set | not set | tests only | `fake` only in dev and test. |
| `SAAS_FLAG_GOOGLE_MEET` | `off` | not set | `off` (pinned in `render.production.yaml`) | Owner (after approval) | Needs `SAAS_FLAG_GOOGLE_CALENDAR=on` (start-up refuses otherwise). Video visits ask Google for a Meet link. |
| `SAAS_VIDEO_FALLBACK` | `none` | not set | `none` (pinned in `render.production.yaml`) | Owner | `none` or `doctor_link` ($0): the doctor's own saved room link when there is no Meet link (migration 0041). |

## 5. Prescription notice, email and public check flags

| Variable | Default | Review | Prod | Who sets it | Notes |
|---|---|---|---|---|---|
| `SAAS_FLAG_RX_PATIENT_NOTIFY` | `off` | not set | `off` (pinned in `render.production.yaml`) | Owner (after approval) | In-app "A new prescription is ready" notice at signing (no medicine names). |
| `SAAS_FLAG_EMAIL_NOTIFICATIONS` | `off` | not set | `off` (pinned in `render.production.yaml`) | Owner (after approval) | Neutral prescription email with a 72-hour sign-in link `/patient.html#rx=<token>`, only with the patient's `email_updates` consent and no opt-out or bounce. Needs an email sender. |
| `SAAS_RX_EMAIL_DAILY_CAP` | `30` | not set | not set | Hark | Prescription emails a day, inside the shared email caps. 0 to 1000. |
| `SAAS_FLAG_RX_PUBLIC_VERIFY` | `off` | not set | `off` (pinned in `render.production.yaml`) | Owner (after approval) | Public check `GET /api/v2/verify/rx/{code}` and the page at `/#v=<code>` (QR on the PDF). |
| `SAAS_RX_VERIFY_KEY` | derived from `SAAS_FIELD_KEY` | not set | not set | Owner (optional secret) | base64 of 32 bytes. Changing it (or `SAAS_FIELD_KEY` while this is unset) invalidates every printed check code. |
| `SAAS_FLAG_RESEND_WEBHOOKS` | `off` | not set | `off` (pinned in `render.production.yaml`) | Owner (after approval) | `POST /api/v2/webhooks/resend` (Svix signature) updates the doctor's email status. Needs the secret below. |
| `RESEND_WEBHOOK_SECRET` | empty | not set | not set | Owner (secret) | The endpoint's signing secret from Resend (starts `whsec_`). Review and production have different endpoints and different secrets. |
| `SAAS_RESEND_API_URL` | unset | not set | refused | tests only | Loopback fake Resend for local e2e (`scripts/fake-resend.mjs`); refused for any other host and in prod. |

## 6. Adapters and the AI chain

Adapters are chosen per environment (`integrations/__init__.py`, `adapters.py`). Production defaults that are empty fail closed: the feature answers 503 rather than pretending.

| Variable | Default (not prod) | Default in prod | Values | Review | Prod |
|---|---|---|---|---|---|
| `SAAS_EMAIL_ADAPTER` | `mock` | none (fails closed) | `mock`, `outbox`, `smtp` | not set | not set |
| `SAAS_PAYMENT_ADAPTER` | `mock` | none (fails closed) | `mock` | not set | not set |
| `SAAS_NOTIFY_ADAPTER` | `outbox` | `outbox` | `mock`, `outbox` | not set | not set |
| `SAAS_MESSAGING_ADAPTER` | `mock` | none | `mock` | not set | not set |
| `SAAS_CALENDAR_ADAPTER` | `ics` | `ics` | `mock`, `ics` | not set | not set |
| `SAAS_PDF_ADAPTER` | `builtin` | `builtin` | `mock`, `builtin` | not set | not set |
| `SAAS_HEALTH_INFO_ADAPTER` | `medlineplus_local` | `medlineplus_local` | `mock`, `medlineplus_local`, `medlineplus_ws` | not set | not set |
| `SAAS_FHIR_ADAPTER` | `r4_json` | `r4_json` | `mock`, `r4_json` | not set | not set |
| `SAAS_VIDEO_ADAPTER` (+ `SAAS_VIDEO_BASE_URL`) | `mock` | none | `mock`, `jitsi_self_hosted` | not set | not set |
| `SAAS_MAPS_ADAPTER` | `osm_link` | `osm_link` | `mock`, `osm_link` | not set | not set |
| `SAAS_ESIGN_ADAPTER` (+ `SAAS_ESIGN_KEY`, base64, 32+ bytes) | `mock` | none | `mock`, `hmac_seal` (a tamper-evident seal, not a legal e-signature) | not set | not set |

SMTP (only with `SAAS_EMAIL_ADAPTER=smtp`; Render free web services block SMTP ports): `SAAS_SMTP_HOST`, `SAAS_SMTP_FROM` (both required), `SAAS_SMTP_PORT` (`587`), `SAAS_SMTP_TIMEOUT_S` (`10`), `SAAS_SMTP_STARTTLS` (`true`), `SAAS_SMTP_USERNAME`, `SAAS_SMTP_PASSWORD` (owner secret).

AI (`integrations/ai.py`, `clinical_ai.py`, `medbridge/config.py`). Personal data may go only to self-hosted providers.

| Variable | Default | Review | Prod | Notes |
|---|---|---|---|---|
| `SAAS_TRANSCRIBER` | `mock` | `mock` | `mock` | `mock` or `whisper_self` (with `WHISPER_MODEL`, default `small`). |
| `SAAS_NOTE_PROVIDER` / `SAAS_AI_PRIMARY` | `mock` | `mock` | `mock` | `mock`, `local` (Ollama), `groq`. `SAAS_AI_PRIMARY` wins when both are set. Groq is allowed only in `dev` and `demo` (synthetic data); start-up refuses it elsewhere. Gemini and other Google model ids are refused everywhere. |
| `SAAS_NOTE_FALLBACK` / `SAAS_AI_FALLBACK` | empty (none) | `none` | `none` | Same values. |
| `SAAS_AI_PHI_ALLOWED_PROVIDERS` | `local` | not set | not set | Only self-hosted providers are accepted. |
| `SAAS_AI_DEID_ALLOWED_PROVIDERS` | empty | not set | not set | Checked only for banned (Google) names at start-up; no other code reads its value today. |
| `SAAS_AI_SIMULATION_ENABLED` | on in `demo` and `test`, off elsewhere | not set | not set | `true` is refused outside `demo` and `test`. |
| `SAAS_ASSISTANT_RETRIEVER` | `faiss` | `faiss` | `faiss` | `faiss` or `keyword` (the local review script uses `keyword`). |
| `OLLAMA_BASE_URL`, `OLLAMA_MODEL` | `http://127.0.0.1:11434`, `qwen3:4b` | not set | not set | For `local`. Never ship `qwen2.5:3b`, Ministral 8B 2410 or `sarvam-1` (licences). |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_MODEL` | `https://api.openai.com/v1`, empty, `gpt-4o-mini` | not set | not set | The OpenAI-compatible client the `groq` note provider uses (dev and demo only). |

## 7. Web build variables (set at build time, baked into the pages)

| Variable | Default | Review (`medbridge-review-web`) | Prod (`medbridge-web`) | Notes |
|---|---|---|---|---|
| `NODE_VERSION` | | `22` | `22` | Render build. |
| `VITE_API_BASE` | unset (no API) | `/` (same site, `/api/*` rewrite) | `/` | Read when Vite starts or builds. The production fast rollback to v1.1.1 must set it back to the v1 API host (PROD-G4). |
| `VITE_REVIEW_ENV` | unset | `1` (via `npm run build:review`) | not set | Review banner and the review sign-in. `scripts/check-bundle.mjs` fails a production build that carries review code. |
| `VITE_DEMO` | unset | `1` (inside `build:review`) | `1` (inside `build:demo`) | Static build with the demo data files. |
| `VITE_DEMO_ENV` | unset | | | `1` builds the in-browser PGlite demo environment (`build:demo-env`, `build:preview`). |
| `VITE_SINGLEFILE` | unset | | | `1` makes the one-file offline preview (`build:preview`). |
| `VITE_DEMO_BASE` | `<base>/demo-data` | | | Where the v1 demo data files are served from. |

## 8. Tests and local runs only (never set on Render)

| Variable | Used by | Notes |
|---|---|---|
| `SAAS_TEST_ADMIN_URL` | `backend/tests_saas/conftest.py` | Admin URL of a throwaway server; default `postgresql://postgres@127.0.0.1:55432/postgres`. A superuser, or a `LOGIN CREATEROLE CREATEDB NOSUPERUSER NOBYPASSRLS` role (the CI non-superuser job). |
| `MB_SEED_NOW` | `migrate.py`, `playwright.review.config.ts` | The one moment the synthetic seed takes relative times from. Refused in prod (C8). |
| `REVIEW_E2E_ADMIN_URL` | review e2e harness (`scripts/review-e2e-db.py`) | A login that can create and drop databases on the throwaway server. |
| `REVIEW_E2E_RESET`, `REVIEW_E2E_FARAH`, `REVIEW_E2E_RX`, `REVIEW_E2E_RX_EMAIL`, `REVIEW_E2E_SAME_ORIGIN`, `REVIEW_E2E_CROSS_SITE`, `REVIEW_E2E_TLS` | `frontend/playwright.review.config.ts` | Select the layout and the specs; set by the npm scripts. |
| `E2E_REVIEW_PORT` (4180), `E2E_REVIEW_API_PORT` (8766), `E2E_PORT`, `E2E_DEMOENV_PORT`, `E2E_FAKE_RESEND_PORT`, `E2E_REVIEW_DIST` | Playwright configs | Ports and folders. |
| `PW_BROWSERS`, `PW_OUTPUT_DIR` | every Playwright config | Projects to run (default `chromium`) and where traces go. |
| `MB_PROD_DB`, `MB_DUMP_PREFIX` | `scripts/review-dburl.sh`, `scripts/review-export.sh` | Owner-run backup scripts; see [PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md). |

## 9. Sign-in and sessions (what the variables control)

- Token responses return `access_token` and `csrf_token`. The refresh token is **only** in the `mb_refresh` cookie (httpOnly, Secure, SameSite from `SAAS_COOKIE_SAMESITE`, `Path=/api/v2/auth`, host-only). `mb_csrf` (Secure, readable by the page) carries the CSRF value too.
- `POST /api/v2/auth/refresh` takes no body: it needs the cookie **and** `X-MB-CSRF`. The value is an HMAC of the refresh token under `SAAS_JWT_SECRET`, so it changes on every rotation.
- `POST /api/v2/auth/session` returns the CSRF value for the cookie the browser holds, only to an Origin on `SAAS_ALLOWED_ORIGINS` (or the API's own origin when the list is empty). Refusals: `origin_not_allowed`, `no_session`, `session_expired` (idle or 12-hour limit), `session_ended`, `refresh_reused` (a rotated token presented again ends the whole session).
- Production sign-in with registration off (M10 final access fix for PROD-B1): existing accounts sign in with their password and then the authenticator (staff always). The first platform admin is made once with `python -m medbridge.saas.bootstrap create-owner` (runbook step R6b); it prints a one-time 24-hour setup link (`admin.html#/setup?t=`). A clinic admin's staff reset mails a link to the staff member's own workspace page (`doctor.html#/staff/reset?t=` for doctors, `admin.html#/staff/reset?t=` for other staff), which opens "Set your password". A weak password is refused without using up the link. The other account email links also open a SaaS page, never the site root (M10 final links track): email confirmation on `patient.html` (or `admin.html` after a staff invitation), forgot password and recovery cancel on the account's own page (`patient.html` or `family.html`), booking notices on the booker's page and the doctor's calendar event on `doctor.html`.
- Full design: [../security/session-persistence.md](../security/session-persistence.md) and [ARCHITECTURE.md](ARCHITECTURE.md) sections 12 and 13.3.

## 10. Review environment (`SAAS_ENV=review`)

Deploy guide: [REVIEW-DEPLOY.md](REVIEW-DEPLOY.md). The Blueprint generates the three keys, sets `SAAS_COOKIE_SAMESITE=strict` (one site through the `/api/*` rewrite) and asks the owner for `SAAS_ALLOWED_ORIGINS` and `REVIEW_BOOTSTRAP_TOKEN`. The API start command runs `python -m medbridge.saas.migrate --seed`, then `python -m medbridge.saas.review bootstrap` (refuses to start if any user is not synthetic `@example.test`; prints counts only), then uvicorn.

- Sign-in is **email + password + 6-digit authenticator code** in one step (`POST /api/v2/auth/review/login`). Both factors are checked every time and a failure never says which one was wrong. Email codes (`/auth/otp/*`) answer 404 on review.
- Enrolment: open `https://<api>/review/enrol` privately and paste `REVIEW_BOOTSTRAP_TOKEN`. Each invited account gets a random 24-character password and an authenticator secret (QR and key), shown once. Only a scrypt hash and the sealed secret are stored.
- `GET /api/v2/health` returns `{"status","env","database"}` with 200, or 503 when the database cannot be read. It writes nothing and needs no sign-in.

## 11. Rotating keys

- `SAAS_JWT_SECRET`: any time; everyone signs in again.
- `SAAS_TOTP_KEY`: no re-encryption tool yet; rotating it means every user enrols their authenticator again.
- `SAAS_FIELD_KEY`: no re-encryption tool yet. Do not rotate it on a database you want to keep. For the synthetic review database the alternative is a fresh database with migrate and seed.
- `SAAS_RX_VERIFY_KEY`: rotating it invalidates every printed prescription check code.
- Owner secrets (`RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `SAAS_GOOGLE_CLIENT_SECRET`): create the new one at the provider, paste it in Render, deploy, then delete the old one at the provider. Steps: [MAINTENANCE.md](MAINTENANCE.md) section 12.

## 12. Databases built before a seed change

The seed files write `mb_seal(...)` calls that `migrate.py` encrypts, and an applied file that changed is refused (checksum drift). Rebuild a local database (dev and test only): `python -m medbridge.saas.migrate --reset --seed`.

## 13. Variables added after 2026-12-19 (release candidate check, 2026-12-29)

Checked against the code on branch `saas-rc-cleanup` on 2026-12-29. These names are read by the code but were not in the tables above. The column **Prod** is the class of value in `render.production.yaml` (never a secret value). The complete, regenerated list of every variable is kept with the release candidate notes.

The 14 names the release candidate audit found in no document were: `SAAS_ALERT_DENIED_PER_DAY` (200), `SAAS_ALERT_QUARANTINE_PER_DAY` (5), `SAAS_ALERT_SIGNIN_LIMITER_PER_DAY` (500), `SAAS_ALERT_ANCHOR_MAX_AGE_HOURS` (26), `SAAS_AUDIT_ANCHOR_FILE`, `SAAS_BACKUP_DIR`, `SAAS_OPENAI_BASE_URL`, `SAAS_OPENAI_PRICE_OUT_PER_M`, `SAAS_FLAG_AI_HYBRID_TRIAGE` (API), and the script-only `AUDIT_LANGS`, `AUDIT_URL`, `SHOT_URL`, `SKIP_STATIC`, `SMOKE_STATE` (section 13.2).

### 13.1 SaaS API

| Variable | Group | Purpose | Required | Default | Flag / switch | Prod |
|---|---|---|---|---|---|---|
| `SAAS_OPENAI_API_KEY` | AI (OpenAI adapter) | OpenAI API key, host secret store only. In production a key without SAAS_FLAG_AI_OPENAI=on refuses start-up. | optional (needed when SAAS_FLAG_AI_OPENAI=on) | unset | SAAS_FLAG_AI_OPENAI | not set (code default) |
| `SAAS_OPENAI_BASE_URL` | AI (OpenAI adapter) | Base URL of the OpenAI API for the OpenAI model adapter. Only the OpenAI API URL is accepted (anything else stops start-up). | optional | https://api.openai.com/v1 (the adapter's BASE_URL) | SAAS_FLAG_AI_OPENAI | not set (code default) |
| `SAAS_OPENAI_MAX_INPUT_CHARS` | AI (OpenAI adapter) | Largest input sent to the model, in characters (500 to 60000). | optional | 12000 | SAAS_FLAG_AI_OPENAI | not set (code default) |
| `SAAS_OPENAI_MAX_OUTPUT_TOKENS` | AI (OpenAI adapter) | Largest model answer, in tokens (16 to 2000). | optional | 700 | SAAS_FLAG_AI_OPENAI | not set (code default) |
| `SAAS_OPENAI_MODEL` | AI (OpenAI adapter) | Model name; must be on the adapter's evaluated list (PRICES). | optional | the adapter's DEFAULT_MODEL | SAAS_FLAG_AI_OPENAI | not set (code default) |
| `SAAS_OPENAI_PRICE_IN_PER_M` | AI (OpenAI adapter) | Override of the input price per million tokens used for budget accounting (re-read prices before activation). | optional | the adapter's price table | SAAS_FLAG_AI_OPENAI | not set (code default) |
| `SAAS_OPENAI_PRICE_OUT_PER_M` | AI (OpenAI adapter) | Override of the output price per million tokens used for budget accounting. | optional | the adapter's price table | SAAS_FLAG_AI_OPENAI | not set (code default) |
| `SAAS_OPENAI_TIMEOUT_S` | AI (OpenAI adapter) | Request timeout in seconds (1 to 60). | optional | 20 | SAAS_FLAG_AI_OPENAI | not set (code default) |
| `GROQ_API_KEY` | AI (evaluation harness) | Key for the Groq adapter of the ai4 hybrid triage evaluation harness (synthetic data, evaluation path only). Not read by the API request path. | optional | unset | none | not set (code default) |
| `OPENROUTER_API_KEY` | AI (evaluation harness) | Key for the OpenRouter adapter of the ai4 evaluation harness (synthetic data only). | optional | unset | none | not set (code default) |
| `WHISPER_MODEL` | AI (transcription) | Model size for the self-hosted Whisper transcriber (SAAS_TRANSCRIBER=whisper_self). | optional | small | SAAS_TRANSCRIBER=whisper_self | not set (code default) |
| `SAAS_PROTECTED_ADMIN_IDS` | Admin protection | The owner's protected platform admin user ids (UUIDs, comma separated, at most 2). The API refuses every change to them, as the database lock does; bootstrap protect protects exactly these. | optional | empty | none | not set (code default) |
| `SAAS_AUDIT_ANCHOR_FILE` | Audit | Path of the owner-held file the audit anchor job appends signed anchors to (python -m medbridge.saas.jobs). The anchor job is skipped unless this and SAAS_AUDIT_ANCHOR_KEY are both set. | optional (needed for audit anchoring) | unset (anchor job skipped) | none | not set (code default) |
| `SAAS_AUDIT_ANCHOR_KEY` | Audit | HMAC-SHA256 key that signs audit anchors; held by the owner, never by the database or the API service. Also used by audit_verify to check anchors. | optional (needed for audit anchoring) | unset | none | not set (code default) |
| `SAAS_BACKUP_DIR` | Backup | Folder the owner_local backup target lists and checks encrypted dumps in (providers/ops.py BackupTarget). | optional | ~/medbridge-backups | none | not set (code default) |
| `SAAS_FLAG_ACCOUNT_DELETION` | Flag | Platform Admin deletion of a real user's account with a grace period, cancel during it, and a notice email (GAPS d). | optional | off | is a switch | pinned `off` |
| `SAAS_FLAG_ADMIN_DELETION` | Flag | Platform Admin Delete test data (verified test accounts only) and Run retention sweep (P4.3). | optional | off | is a switch | pinned `off` |
| `SAAS_FLAG_AI_OPENAI` | Flag | OpenAI model adapter: ready but disabled, synthetic data only; needs owner approval, signed data terms, a key and a budget. | optional | off | is a switch | pinned `off` |
| `SAAS_FLAG_CONNECTED_HISTORY` | Flag | Connected medical history: one read-only timeline of reports, prescriptions, medicines and visits, with value trends (P5.5). | optional | off | is a switch | pinned `off` |
| `SAAS_FLAG_CREDITS` | Flag | AI usage credits: balance, history, free plans, promo codes (P5.C). No real money. | optional | off | is a switch | pinned `off` |
| `SAAS_FLAG_EMAIL_CODE_SIGNIN` | Flag | Pilot email code sign-in: every sign-in needs a code emailed to the account (authenticator or passkey optional), with the email budget settings. | optional | off | is a switch | pinned `off` |
| `SAAS_FLAG_JOB_SCHEDULER` | Flag | Retention job runner (python -m medbridge.saas.jobs run-due). Refused on production whatever it says. | optional | off | is a switch | pinned `off` |
| `SAAS_FLAG_MEDICINE_READS` | Flag | Reading prescriptions and medicine packs into items the person confirms (P5.4). On only after pharmacist review of the medicine information. | optional | off | is a switch | pinned `off` |
| `SAAS_FLAG_MESSAGING_EMAIL` | Flag | One email copy with fixed neutral words for a new message. | optional | off | is a switch | pinned `off` |
| `SAAS_FLAG_MESSAGING` | Flag | Message a Doctor: patients message verified doctors who take messages. | optional | off | is a switch | pinned `off` |
| `SAAS_FLAG_OPEN_PILOT` | Flag | Open pilot (production only, needs the invite pilot): anyone may create a patient account and doctors and clinics may apply, within the open pilot limits. | optional | off | is a switch | pinned `off` |
| `SAAS_FLAG_REAL_PAYMENTS` | Flag | Real payments and paid plans. Start-up refuses it until paid activation. | optional | off | is a switch | pinned `off` |
| `SAAS_FLAG_RECORDS_LIBRARY` | Flag | My Health Records library: upload, folders, search, download (P5.L). | optional | off | is a switch | pinned `off` |
| `SAAS_FLAG_REFERRALS` | Flag | Referral rewards (framework only). Start-up refuses it. | optional | off | is a switch | pinned `off` |
| `SAAS_FLAG_VOICE_ASSISTANT` | Flag | Voice Health Assistant: the Which Doctor rules one spoken turn at a time (P5.V). Rules await clinician review. | optional | off | is a switch | pinned `off` |
| `SAAS_FLAG_WHICH_DOCTOR` | Flag | Which Doctor to Consult?: rules only, red flags first (P5.2). While its rules await clinician review it answers only synthetic accounts; a real account gets the emergency check and nothing else. | optional | off | is a switch | pinned `off` |
| `SAAS_FLAG_AI_HYBRID_TRIAGE` | Flag (AI) | Reserved name for the ai4 hybrid emergency detection. Read by no code path today: ACTIVATION_ALLOWED is False in medical/ai_hybrid.py, so real requests always get the rules card. Pinned off in render.production.yaml (RC, 2026-12-29). | optional | off (no effect) | none | pinned `off` |
| `PROD_VERIFICATION_WRITES` | Flag (production verification) | D5 extension: lets verification sessions write, only in the Verification Clinic, only on the allow-list, and only until PROD_VERIFICATION_WRITES_UNTIL (at most 24 hours away). | optional | off | PROD_VERIFICATION_ACCOUNTS | pinned `off` |
| `SAAS_ACCOUNT_DELETION_GRACE_DAYS` | Flag setting (deletion) | Grace period in days before a platform admin deletion of a real user's account executes (7 to 90). | optional | 30 | SAAS_FLAG_ACCOUNT_DELETION | not set (code default) |
| `SAAS_EMAIL_DAILY_BUDGET` | Flag setting (email code sign-in) | Emails a day in total while email code sign-in is on (1 to 100). | optional | 90 | SAAS_FLAG_EMAIL_CODE_SIGNIN | owner-set in dashboard |
| `SAAS_EMAIL_MONTHLY_GUARD` | Flag setting (email code sign-in) | Every other email stops at this many in a calendar month (1 to 3000; at most SAAS_EMAIL_MONTHLY_CAP). | optional | 2700 | SAAS_FLAG_EMAIL_CODE_SIGNIN | owner-set in dashboard |
| `SAAS_EMAIL_STAFF_RESERVE` | Flag setting (email code sign-in) | Of the daily budget, sends kept for staff and platform admin sign-in and step-up codes (0 to 50; must be below the daily budget). | optional | 15 | SAAS_FLAG_EMAIL_CODE_SIGNIN | owner-set in dashboard |
| `SAAS_MESSAGING_DOCTOR_PER_DAY` | Flag setting (messaging) | Messages one doctor may send in a day (1 to 2000). | optional | 200 | SAAS_FLAG_MESSAGING | not set (code default) |
| `SAAS_MESSAGING_PER_DAY` | Flag setting (messaging) | Messages one person may send in a day (1 to 500). | optional | 20 | SAAS_FLAG_MESSAGING | not set (code default) |
| `SAAS_MESSAGING_PRICE_CENTS` | Flag setting (messaging) | Paid-messaging hook; 0 in the pilot. Any other value needs paid activation and is refused at start-up. | optional | 0 | SAAS_FLAG_MESSAGING | not set (code default) |
| `SAAS_MESSAGING_THREADS_PER_DAY` | Flag setting (messaging) | New conversations one person may start in a day (1 to 100). | optional | 5 | SAAS_FLAG_MESSAGING | not set (code default) |
| `SAAS_OPEN_PILOT_DAILY_MAX` | Flag setting (open pilot) | New open sign-ups per calendar day in India (Asia/Kolkata), patients and applicants together (1 to 100). | optional | 20 | SAAS_FLAG_OPEN_PILOT | owner-set in dashboard |
| `SAAS_OPEN_PILOT_MAX_ACCOUNTS` | Flag setting (open pilot) | Open sign-ups in total, patients and applicants together (1 to 1000). | optional | 100 | SAAS_FLAG_OPEN_PILOT | owner-set in dashboard |
| `SAAS_TURNSTILE_SECRET` | Flag setting (open pilot) | Cloudflare Turnstile secret for the step that can start an open sign-up. Unset: no Turnstile check. Pairs with the web build's VITE_TURNSTILE_SITE_KEY. | optional | unset | SAAS_FLAG_OPEN_PILOT | owner-set in dashboard (secret) |
| `PROD_VERIFICATION_WRITES_UNTIL` | Flag setting (production verification) | End of the verification write window (ISO time with a zone, at most 24 hours away). A restart with writes on after it is refused. | required when PROD_VERIFICATION_WRITES=on | unset | PROD_VERIFICATION_WRITES | not set (code default) |
| `SAAS_RECORDS_UPLOADS_PER_HOUR` | Flag setting (records library) | Files one account may add in an hour (1 to 1000). | optional | 60 | SAAS_FLAG_RECORDS_LIBRARY | not set (code default) |
| `SAAS_ALERT_ANCHOR_MAX_AGE_HOURS` | Monitoring | Daily security check: alert when the newest audit anchor is older than this many hours, or there is none. | optional | 26 | none | not set (code default) |
| `SAAS_ALERT_DENIED_PER_DAY` | Monitoring | Daily security check: alert when refused actions in the audit log in the window exceed this (probing, IDOR attempts). Scaled to the window length. | optional | 200 | none | not set (code default) |
| `SAAS_ALERT_QUARANTINE_PER_DAY` | Monitoring | Daily security check: alert when uploads held for a safety check in the window exceed this. | optional | 5 | none | not set (code default) |
| `SAAS_ALERT_SIGNIN_LIMITER_PER_DAY` | Monitoring | Daily security check: alert when rows written by the sign-in limiter in the window exceed this (brute force signal). | optional | 500 | none | not set (code default) |
| `RENDER_GIT_COMMIT` | Platform | Set by Render. The hosted v1.1.1 API reports its first 12 characters as the deployed commit; anything else gives unknown. | optional | unset (commit unknown) | none | not set (code default) |
| `SAAS_PROVIDER_PHI_REGISTER` | Provider guard | Comma-separated register of slot:adapter pairs approved to receive personal health data, after the five conditions (terms read, retention, region, evaluation, written approval). Unknown entries stop start-up. | optional | empty (no external provider receives personal data) | none | not set (code default) |
| `SAAS_BACKUP_TARGET` | Provider slot | Backup and disaster recovery slot (service 11). owner_local is the owner's encrypted dumps; object-lock targets need paid activation. | optional | owner_local | none | not set (code default) |
| `SAAS_BLOB_ADAPTER` | Provider slot | Medical document storage slot (service 5). postgres_sealed keeps encrypted blobs in PostgreSQL; device_only keeps files on the device. | optional | postgres_sealed (device_only in prod) | SAAS_FLAG_RECORDS_LIBRARY needs postgres_sealed set explicitly in prod | not set (code default) |
| `SAAS_DATABASE_PROFILE` | Provider slot | Database slot (service 4): neon_free or local_postgres; paid profiles need paid activation. | optional | local_postgres (neon_free in prod) | none | not set (code default) |
| `SAAS_DRUG_KNOWLEDGE_ADAPTER` | Provider slot | Medicines information slot: openfda_rxnorm or india_curated (free); licensed sources need activation. | optional | openfda_rxnorm | none | not set (code default) |
| `SAAS_HOSTING_PROFILE` | Provider slot | Cloud hosting slot (service 8): render_free or local_docker; paid profiles need paid activation. | optional | local_docker (render_free in prod) | none | not set (code default) |
| `SAAS_HUMAN_CHECK_ADAPTER` | Provider slot | Human check slot (service 7): turnstile (Cloudflare Turnstile, free) or mock. | optional | turnstile | none | not set (code default) |
| `SAAS_IDP_ADAPTER` | Provider slot | Identity provider slot (service 7): google (the OIDC redirect with PKCE); Microsoft, Apple and SAML need paid activation. | optional | google | none | not set (code default) |
| `SAAS_KEY_MANAGER` | Provider slot | Key manager slot (service 7): env_key (keys from the host environment); cloud KMS needs paid activation. | optional | env_key | none | not set (code default) |
| `SAAS_MONITORING_ADAPTER` | Provider slot | Security monitoring slot (service 10): noop sends nothing, log writes one log line per alert; Sentry needs paid activation. | optional | noop | none | not set (code default) |
| `SAAS_OCR_ADAPTER` | Provider slot | OCR and handwriting slot (service 2): tesseract_device (in the browser) or pdf_text; cloud OCR needs paid activation. | optional | tesseract_device | none | not set (code default) |
| `SAAS_RATE_LIMIT_ADAPTER` | Provider slot | Caching and rate limiting slot (service 9): postgres (default) or memory (tests); Redis needs paid activation. | optional | postgres | none | not set (code default) |
| `SAAS_SCAN_ADAPTER` | Provider slot | Upload safety scan slot: static (first-byte allow-list, images re-encoded); ClamAV and scan APIs need activation. | optional | static | none | not set (code default) |
| `SAAS_STT_ADAPTER` | Provider slot | Speech to text slot (service 3): browser (on-device speech in the browser) or mock. | optional | browser | SAAS_FLAG_VOICE_ASSISTANT | not set (code default) |
| `SAAS_TTS_ADAPTER` | Provider slot | Text to speech slot (service 3): browser or mock. | optional | browser | SAAS_FLAG_VOICE_ASSISTANT | not set (code default) |
| `SAAS_SMTP_FROM` | Staff email (SMTP adapter) | From address for the SMTP adapter. | required with SAAS_EMAIL_ADAPTER=smtp | unset | SAAS_EMAIL_ADAPTER=smtp | not set (code default) |
| `SAAS_SMTP_HOST` | Staff email (SMTP adapter) | SMTP server for the staff email adapter (Render free web services block SMTP ports). | required with SAAS_EMAIL_ADAPTER=smtp | unset | SAAS_EMAIL_ADAPTER=smtp | not set (code default) |
| `SAAS_SMTP_PASSWORD` | Staff email (SMTP adapter) | SMTP password (secret, owner-set). | optional | unset | SAAS_EMAIL_ADAPTER=smtp | not set (code default) |
| `SAAS_SMTP_PORT` | Staff email (SMTP adapter) | SMTP port. | optional | 587 | SAAS_EMAIL_ADAPTER=smtp | not set (code default) |
| `SAAS_SMTP_STARTTLS` | Staff email (SMTP adapter) | Use STARTTLS. | optional | true | SAAS_EMAIL_ADAPTER=smtp | not set (code default) |
| `SAAS_SMTP_TIMEOUT_S` | Staff email (SMTP adapter) | SMTP timeout in seconds. | optional | 10 | SAAS_EMAIL_ADAPTER=smtp | not set (code default) |
| `SAAS_SMTP_USERNAME` | Staff email (SMTP adapter) | SMTP user name. | optional | unset | SAAS_EMAIL_ADAPTER=smtp | not set (code default) |
| `SAAS_BLOB_ALERT_MB` | Storage limits | Platform storage level in MB that raises the daily security check alert. | optional | 300 | SAAS_FLAG_RECORDS_LIBRARY | not set (code default) |
| `SAAS_BLOB_MAX_FILE_MB` | Storage limits | Largest single upload in MB (also read by the static malware scanner). | optional | 5 | SAAS_FLAG_RECORDS_LIBRARY | not set (code default) |
| `SAAS_BLOB_MAX_PERSON_MB` | Storage limits | Storage per person in MB. | optional | 25 | SAAS_FLAG_RECORDS_LIBRARY | not set (code default) |
| `SAAS_BLOB_PLATFORM_CAP_MB` | Storage limits | Platform storage cap in MB (Neon Free headroom). | optional | 400 | SAAS_FLAG_RECORDS_LIBRARY | not set (code default) |

### 13.2 Script-only (never set on Render)

| Variable | Read by | Purpose | Default |
|---|---|---|---|
| `AUDIT_LANGS` | `frontend/scripts/ux-audit.mjs` | Languages the UX audit visits. | `en,te,hi` |
| `AUDIT_URL` | `frontend/scripts/ux-audit.mjs` | Site the UX audit opens. | `http://127.0.0.1:4175/` |
| `SHOT_URL` | `frontend/scripts/screenshots.mjs` | Site the screenshot script opens. | `http://127.0.0.1:4180/` |
| `SKIP_STATIC` | `scripts/review-smoke.py` | Set to skip the static page checks. | unset |
| `SMOKE_STATE` | `scripts/review-smoke.py` | File the smoke saves issued synthetic credentials to (mode 600, CI only). | unset |
| `MB_TOOLS_DIR`, `MB_LOCK_FILE` | `scripts/demo/capture.sh`, `scripts/prod/rehearse-local.sh`, `scripts/rollback/rehearse-local.sh`, `scripts/model_eval/bench.py` | Local toolchain folder and shared lock file (added 2026-12-29). | `/workspace/.tools`, `/workspace/work/mbsaas/pw.lock` |
| `MB_EVAL_HELDOUT4`, `MB_EVAL_VOICE`, `MB_EVAL_P50_DOCS`, `MB_EVAL_TERMS` | `scripts/model_eval/build_sets.py` | Synthetic benchmark input files (added 2026-12-29). | the original sandbox paths |

