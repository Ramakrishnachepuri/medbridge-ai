# SaaS API (v2): environment variables and secrets

> Synthetic data only. Nothing here is deployed to production. This page covers the SaaS API in
> `backend/medbridge/saas` (FastAPI + PostgreSQL 16), not the v1.1 hosted API in `render.yaml`.

Last changed by the pre-M3 security-hardening pass (branch `saas-hardening`, 13 December 2026).

## Variables

| Variable | Needed in | What it is | Notes |
|---|---|---|---|
| `SAAS_ENV` | always | `dev`, `test`, `demo`, `review` or `prod` | `review` (new) is the invite-only Render review environment. Simulated AI runs only in `demo` and `test`. |
| `SAAS_DATABASE_URL` | always | PostgreSQL 16 URL of the migration owner | May be a superuser (local, CI) or a non-superuser `CREATEROLE` owner such as Render's default user (migration 0010). |
| `SAAS_JWT_SECRET` | demo, review, prod | HMAC key for access JWTs and the CSRF token | at least 32 characters; the `dev-only...` default is refused outside dev/test. |
| `SAAS_TOTP_KEY` | demo, review, prod | base64 of 32 random bytes | AES-256-GCM key for TOTP secrets at rest. |
| `SAAS_FIELD_KEY` | demo, review, prod (**new**) | base64 of 32 random bytes | AES-256-GCM key for every `*_enc` column (names, appointment reasons, diagnoses, notes, prescriptions, transcripts). Must differ from `SAAS_TOTP_KEY`. dev/test use a fixed, labelled dev key. **Losing it makes the encrypted columns unreadable; there is no recovery.** |
| `SAAS_COOKIE_SAMESITE` | optional (**new**) | `strict` (default), `lax` or `none` | SameSite of the refresh-token cookie. Use `none` only when the web app and the API are on different sites (for example two `onrender.com` subdomains, which are different sites); the cookie stays httpOnly + Secure and the CSRF header is still required. |
| `SAAS_SESSION_IDLE_S` | optional (**new**, M9 DEC-7) | seconds, default `1800` (30 minutes), allowed 300 to 43200 | Idle sign-out: a session whose refresh token was not used for this long ends at its next refresh (a reload or an expired 10-minute access token). The absolute limit stays 12 hours from sign-in. Leave it unset on Render. |
| `SAAS_ALLOWED_ORIGINS` | review; any split-origin deploy (**new**) | comma-separated exact origins, e.g. `https://medbridge-review.onrender.com` | CORS allow-list with credentials. `*`, plain `http://` (except localhost) and trailing slashes are refused. Empty = no CORS headers at all. A refresh call from an origin not on the list is refused (`origin_not_allowed`). |
| `SAAS_DB_SSLMODE` | optional (**new**, review: `require`) | `require`, `verify-ca` or `verify-full` | added to `SAAS_DATABASE_URL` when it has no `sslmode`; the API refuses to start when the URL asks for `disable`, `allow` or `prefer`. Render internal connections use self-signed certificates, so review uses `require`. |
| `SAAS_ROBOTS` | optional (**new**) | `noindex` | adds `X-Robots-Tag: noindex, nofollow` to every response. Always on when `SAAS_ENV=review`. |
| `REVIEW_BOOTSTRAP_TOKEN` | review, only while enrolling (**new**) | 40+ random characters | opens `/review/enrol` once to issue each invited account's password and authenticator secret. **Delete it in Render after enrolling**; the page then returns 404. |
| `REVIEW_ENROL_FARAH` | review, only for the 30 minutes of setting up Dr Farah (**new**) | `mbfe1.<expiry>.<sha256>` made by `scripts/review-enrol-farah-value.py` on your computer | opens `/review/enrol-farah` once, for the one doctor-only account `farah.doctor@example.test` only. Holds only a hash of the enrolment code. Closes by itself on first use, after 5 wrong codes or at the expiry; **delete it in Render afterwards**. See [REVIEW-DEPLOY.md](REVIEW-DEPLOY.md), section 6a. |
| `AUTH_PROVIDER` | optional | `local` (default) or `supabase` (stub) | `local` is MedBridge's own sign-in. In `prod` it starts only when every production safeguard holds (`medbridge/saas/prod_guard.py`, C1 to C9: SameSite strict or lax, an https production origin on a DNS name, strong distinct non-default keys, rate limits, password policy, step-up window, no review or dev settings, no synthetic seed, registration off unless approved); otherwise start-up is refused and the message names each missing safeguard. The email-code sign-in (`/api/v2/auth/otp/*`) is closed in `prod`. |
| `PROD_VERIFICATION_ACCOUNTS` | prod only (D5) | `off` (default) or `on` | Lets the six read-only MedBridge Verification Clinic accounts sign in for the authenticated post-production checks. Refused on every other environment. See [PRODUCTION-VERIFICATION-ACCOUNTS.md](PRODUCTION-VERIFICATION-ACCOUNTS.md). |
| `SAAS_TRANSCRIBER`, `SAAS_NOTE_PROVIDER`, `SAAS_NOTE_FALLBACK`, `SAAS_ASSISTANT_RETRIEVER`, `OLLAMA_*`, `OPENAI_*` | optional | AI adapters | unchanged, see `docs/providers.md`. |
| `SAAS_EMAIL_ADAPTER`, `SAAS_PAYMENT_ADAPTER` | optional (M4) | `mock` | Clinic and Admin workspace: staff invitation emails and test-mode refunds. Default `mock` outside prod (email only to `@example.test`); in prod unset or `mock` fails closed with 503. See [ADMIN-WORKSPACE.md](ADMIN-WORKSPACE.md). |
| `SAAS_ENV` and the doctor directory | always (M5) | no new variable | The public directory (`GET /api/v2/directory/doctors`) and booking follow `SAAS_ENV`: in `prod` only verified doctors of active, real organisations; everywhere else only verified synthetic doctors, labelled; `demo` also lists the six draft profiles labelled "Draft profile, pending verification", never bookable. Ask MedBridge for patients needs no AI key: private questions use no AI, others use the local MedlinePlus retriever (`SAAS_ASSISTANT_RETRIEVER`). See [PATIENT-FAMILY-WORKSPACE.md](PATIENT-FAMILY-WORKSPACE.md). |
| `SAAS_NOTIFY_ADAPTER`, `SAAS_MESSAGING_ADAPTER`, `SAAS_CALENDAR_ADAPTER`, `SAAS_PDF_ADAPTER`, `SAAS_HEALTH_INFO_ADAPTER`, `SAAS_FHIR_ADAPTER`, `SAAS_VIDEO_ADAPTER` (+ `SAAS_VIDEO_BASE_URL`), `SAAS_MAPS_ADAPTER`, `SAAS_ESIGN_ADAPTER` (+ `SAAS_ESIGN_KEY`), `SAAS_SMTP_*`, `SAAS_AI_PRIMARY`, `SAAS_AI_FALLBACK`, `SAAS_AI_SIMULATION_ENABLED`, `SAAS_AI_PHI_ALLOWED_PROVIDERS` | optional (M6) | see PROVIDERS.md | Provider adapters: free functional defaults (`outbox`, `ics`, `builtin`, `medlineplus_local`, `r4_json`, `osm_link`), mocks only outside prod, unknown or mock-in-prod fails closed with 503; email also takes `outbox` and `smtp`. Start-up refuses Gemini, a set `GEMINI_API_KEY`, Groq outside dev/demo and simulation outside demo/test. See [PROVIDERS.md](PROVIDERS.md). |
| `SAAS_TEST_ADMIN_URL` | tests only | admin URL of a throwaway server | a superuser, or a `LOGIN CREATEROLE CREATEDB NOSUPERUSER NOBYPASSRLS` role (the CI non-superuser job). |

Generate keys (any machine): `python -c "import os,base64;print(base64.b64encode(os.urandom(32)).decode())"`
(run twice: one value for `SAAS_TOTP_KEY`, a different one for `SAAS_FIELD_KEY`).

## M10 Phase 3 feature flags (all OFF by default; branch `saas-m10-auth`)

With none of these set, the API behaves exactly as in M9 and the review sign-in is unchanged. A wrong value
stops the API at start-up (`medbridge/saas/flags.py`). Owner steps: `mbsaas/m10/auth/OWNER-SETUP-CHECKLIST.md`.

| Variable | Values | Notes |
|---|---|---|
| `SAAS_FLAG_PUBLIC_REGISTRATION` | `off` (default), `invite`, `public` | `public` needs `SAAS_PUBLIC_REGISTRATION_APPROVAL` (the owner's approval reference); both need an email sender and `SAAS_APP_BASE_URL`. |
| `SAAS_EMAIL_SENDER` | `none` (default), `resend`, `capture` | `resend` needs `RESEND_API_KEY` (secret) and `SAAS_EMAIL_FROM` (`MedBridge <no-reply@...>`); `capture` dev/test only. Caps: `SAAS_EMAIL_DAILY_CAP` 100, `SAAS_EMAIL_MONTHLY_CAP` 3000, `SAAS_EMAIL_AUTH_RESERVE` 20. |
| `SAAS_APP_BASE_URL` | https origin of the web app | links in emails and calendar events. |
| `SAAS_RECOVERY_DELAY_S` | default 86400 | wait before a lost-authenticator recovery completes (at least 3600 outside dev/test). |
| `SAAS_FLAG_GOOGLE_SIGNIN` | `off` (default), `on` | needs `SAAS_GOOGLE_CLIENT_ID`. `SAAS_GOOGLE_ISSUER` / `SAAS_GOOGLE_JWKS_URL` (fake issuer) only in dev/test. |
| `SAAS_FLAG_PASSKEYS` | `off` (default), `on` | needs `SAAS_WEBAUTHN_RP_ID` (the final domain) and `SAAS_WEBAUTHN_ORIGINS` (exact https origins). |
| `SAAS_FLAG_GOOGLE_CALENDAR` | `off` (default), `on` | needs `SAAS_GOOGLE_CLIENT_ID`, `SAAS_GOOGLE_CLIENT_SECRET` (secret), `SAAS_GCAL_REDIRECT_URI`, `SAAS_APP_BASE_URL`; `SAAS_GCAL_ADAPTER=fake` dev/test only. |
| `SAAS_GOOGLE_SIGNIN_REDIRECT_URI` | unset (default) | M10 INTEG. With `SAAS_FLAG_GOOGLE_SIGNIN=on`, Continue with Google uses the OpenID Connect redirect flow (code + PKCE S256 + state + nonce, `oidc.py`): the web site root, for example `https://medbridge-review-web.onrender.com/`, registered exactly as an Authorized redirect URI. Needs `SAAS_GOOGLE_CLIENT_SECRET`. No CSP change is needed (top-level navigation only). Unset: the Google script flow, which needs `https://accounts.google.com` in the page CSP. `SAAS_GOOGLE_AUTH_URL` / `SAAS_GOOGLE_TOKEN_URL` (fake Google) dev/test only. |
| `SAAS_FLAG_GOOGLE_MEET` | `off` (default), `on` | M10 INTEG. Needs `SAAS_FLAG_GOOGLE_CALENDAR=on`. A video visit's calendar event asks Google for a Meet link (`conferenceData.createRequest`); off: plain events only. |
| `SAAS_VIDEO_FALLBACK` | `none` (default), `doctor_link` | M10 INTEG, $0. When there is no Meet link (Meet off, the doctor not connected, or Google down), a video visit uses the doctor's own saved room link (Google Meet, Zoom, Microsoft Teams or Whereby; https; public meet.jit.si refused). Sealed in `mb_auth.doctor_video_links` (0041), shown only in the join window. |
| `SAAS_FLAG_RX_PATIENT_NOTIFY` | `off` (default), `on` | M10 track RX: in-app "A new prescription is ready" notice at signing (no medicine names). |
| `SAAS_FLAG_EMAIL_NOTIFICATIONS` | `off` (default), `on` | M10 track RX: neutral prescription email with a 72-hour sign-in link (`/patient.html#rx=<token>`), only with the patient's `email_updates` consent (Privacy > Consents) and no opt-out or bounce. Needs an email sender; with `resend` also `RESEND_API_KEY`. Own daily cap `SAAS_RX_EMAIL_DAILY_CAP` (default 30) inside the shared Resend cap. |
| `SAAS_FLAG_RX_PUBLIC_VERIFY` | `off` (default), `on` | M10 track RX: public check `GET /api/v2/verify/rx/{code}` and the page at `/#v=<code>` (QR on the PDF): valid / withdrawn / replaced / invalid, date, doctor, clinic; never the patient or a medicine. Codes are signed with `SAAS_RX_VERIFY_KEY` (base64 32 bytes, optional; default derived from `SAAS_FIELD_KEY`; changing either invalidates printed codes). |
| `SAAS_FLAG_RESEND_WEBHOOKS` | `off` (default), `on` | M10 track RX: `POST /api/v2/webhooks/resend` (Svix signature) moves the doctor's email status to delivered / bounced; needs `RESEND_WEBHOOK_SECRET` (secret, `whsec_...`). |
| `SAAS_RESEND_API_URL` | unset (default) | local e2e only: a loopback fake Resend (`http://127.0.0.1:<port>`, `scripts/fake-resend.mjs`); refused in prod and for any other host. |

## Sign-in and sessions (what changed)

- Token responses (`/auth/otp/verify`, `/auth/mfa/verify`, `/auth/refresh`, `/auth/review/login`)
  return `access_token` and `csrf_token`. The refresh token is **only** in the `mb_refresh` cookie
  (httpOnly, Secure, SameSite, `Path=/api/v2/auth`). `mb_csrf` (Secure, readable by same-origin
  JavaScript) carries the CSRF value too.
- `POST /api/v2/auth/refresh` takes no body: it needs the cookie **and** `X-MB-CSRF: <csrf_token>`.
  The value is an HMAC of the refresh token under `SAAS_JWT_SECRET`, so it changes on every
  rotation and a cross-site page cannot compute it. Logout clears both cookies.
- The web client sends credentials only on `/api/v2/auth/*` calls and refreshes once on a 401.
- M9 DEC-7 (stay signed in after a reload): `POST /api/v2/auth/session` (no body, credentialed)
  returns `{"csrf_token": ...}` for the refresh cookie the browser holds, only to an Origin on
  `SAAS_ALLOWED_ORIGINS` (or the API's own origin when the list is empty); a missing or foreign Origin
  gets 403 `origin_not_allowed`, no cookie 401 `no_session`. The page then refreshes with it. The
  refresh cookie's `Max-Age` is the idle window; with `SAAS_COOKIE_SAMESITE=none` both cookies are
  also `Partitioned`. `POST /api/v2/auth/logout` works with the access token or with the refresh
  cookie + `X-MB-CSRF` alone. `POST /api/v2/auth/sessions/revoke-others` signs out every other session
  (needs a code entered within 5 minutes, like device revoke). Refusals: `session_expired` (idle or
  12-hour limit), `session_ended` (revoked session or device, inactive account), `refresh_reused`
  (a rotated token was presented again: the whole session ends). Full design:
  [../security/session-persistence.md](../security/session-persistence.md).

## Review environment (`SAAS_ENV=review`)

Deploy guide: [REVIEW-DEPLOY.md](REVIEW-DEPLOY.md) (Blueprint `render.review.yaml`). The Blueprint
generates `SAAS_JWT_SECRET`, `SAAS_TOTP_KEY` and `SAAS_FIELD_KEY`, sets `SAAS_COOKIE_SAMESITE=none`
(web and API are different `onrender.com` sites) and asks for `SAAS_ALLOWED_ORIGINS`,
`REVIEW_BOOTSTRAP_TOKEN` and the web build's `VITE_API_BASE`. The web build is `npm run build:review`
(`VITE_REVIEW_ENV=1`): REVIEW banner and the email + password + authenticator sign-in screen.

- Migrations 0010 (non-superuser owner, `mb_definer`) and 0011 (invite list, password hash) run
  on any owner. Start command after migrations: `python -m medbridge.saas.review bootstrap`
  (refuses to start if any user is not synthetic `@example.test`; prints counts only).
- Sign-in is **email + password + 6-digit authenticator code** (`POST /api/v2/auth/review/login`).
  Both factors are checked on every attempt and a failure never says which one was wrong. Email
  codes (`/auth/otp/*`) return 404 on review (there is no mail delivery).
- Enrolment: open `https://<api>/review/enrol` privately, paste `REVIEW_BOOTSTRAP_TOKEN`. Each of the
  five invited accounts gets a random 24-character password and a TOTP secret (QR + key), shown
  once. Only a scrypt hash of the password and the AES-GCM sealed TOTP secret are stored. Re-issue
  one account by entering its email (rotates both).
- `GET /api/v2/health` returns `{"status","env","database"}` with 200, or 503 when the database
  cannot be read. It writes nothing and needs no sign-in.

## Rotating keys

- `SAAS_JWT_SECRET`: rotate any time; every session must sign in again (access and CSRF values
  stop verifying).
- `SAAS_TOTP_KEY`: needs a re-encryption job (not written yet); today rotating it means every user
  re-enrols their authenticator.
- `SAAS_FIELD_KEY`: needs a re-encryption job (not written yet). Until one exists, do not rotate it on
  a database you want to keep. For the synthetic review database the alternative is a fresh
  migrate + seed with the new key.

## Databases built before this pass

The seed files changed (they now write `mb_seal(...)` calls that migrate.py encrypts), so a local
database seeded before this pass reports checksum drift. Rebuild it (dev/test only):
`python -m medbridge.saas.migrate --reset --seed`.
