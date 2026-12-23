# MedBridge roadmap: future development and scaling

Written 2026-12-22, after the M12 release (`daed64f`), and updated 2026-12-23 (production `2559d13`, Continue with Google on). Grounded in
[SCALING.md](SCALING.md) (growth steps), [SELF-SERVICE-READINESS.md](SELF-SERVICE-READINESS.md) (switches),
[PRODUCTION-LIMITS.md](PRODUCTION-LIMITS.md) (free-tier limits) and the v1.1.1 next-release backlog recorded on
2026-12-13. Nothing here is a commitment or a date promise. Every step that costs money needs the owner's written
approval first; the standing rule is $0 extra spend. MedBridge makes no HIPAA, DPDP, ABDM or clinical compliance
claim at any phase.

## 1. Where MedBridge stands today

* Production: the MedBridge platform at https://medbridge.rsprsai.com on Render free (static site + one free API
  instance) and Neon Free, $0. v1.1.1 stays available at `/records/`.
* Continue with Google is on since 2026-12-23 for existing accounts only (Google app in Testing). Every
  self-service switch is off: public registration, real patient onboarding, doctor and clinic applications. Email (Resend) is off. Google Calendar and Meet, passkeys and the public prescription
  check are built and off.
* Synthetic data only. Real patient onboarding stays off until the gates in Phase 2 are met.

## 2. Open owner items (must close before the phase that needs them)

| Item | Why it matters | Needed before |
|---|---|---|
| Legal review of the Terms of Use and Privacy Notice (`docs/legal/`, drafts not reviewed by a lawyer) | Real people would agree to them | Any real patient, doctor or clinic account (Phase 2) |
| Human review of Telugu (TE) and Hindi (HI) text, including consent notices (migration 0012 marks them for review) | The text was AI-written and is not medically or legally reviewed | Real patients using TE or HI (Phase 2) |
| Real-device UAT: Safari macOS, iPhone and iPad Safari, Android Chrome (session persistence UAT-S01 to S09, legacy v1.1.1 device data on real devices) | Sandbox browsers are not real devices; live browser coverage is owner UAT | Phase 1 public sign-up |
| Groq zero data retention (ZDR) and commercial terms verified in writing | No personal health information may reach any LLM until then; personal questions stay AI-free | Any feature that sends personal health information to an AI (Phase 3) |
| Rate-limit residual risk (client-IP fix `ca2f48f`): a Render-hosted caller sending ten times the per-IP limit in one window can fill the shared rewrite bucket, so sign-ins through the rewrite get 429 until the window passes | Accepted and documented; visible as a `<kind>:rewrite` bucket at its maximum | Review before public registration (Phase 1); fully addressed when a paid edge or WAF is in place (Phase 3) |
| Owner follow-ups (2026-12-23): post-deploy encrypted backup (in progress), P2 DNS TTL back to a normal value, P3 usage review about 2026-12-29, C9 log watch, K3 offline key copy (declined for now) | Normal running safety | Now |
| Field and authenticator key rotation (`SAAS_FIELD_KEY`, `SAAS_TOTP_KEY`): no re-encryption tool yet | Losing or leaking a key has no recovery path today | Phase 2 |

## 3. Small fixes carried from the v1.1.1 backlog (next appropriate release)

1. The CHANGELOG heading in tagged v1.1.1 still says "(unreleased, privacy patch)".
2. Canada gets a redundant US-source note (server and browser).
3. Remove em dashes from model-generated answers with a post-filter.
4. Hide `/openapi.json` in review and production on the v1 API (the SaaS API already does not serve it).
5. Test-only: `tests_hosted/test_store_restart.py` line 101 can false-fail when a TTL contains "150"; fixed on
   `saas-review`, to be ported to `main` (needs owner approval to touch `main`).

Known v1.1.1 limitations that stay documented: TE/HI/Hinglish private questions can answer "not in my sources";
Groq budgets run at half rate without Upstash; phone-like digit sequences are treated as private (safe side).

## 4. Phases

### Phase 0: stable soft launch (now, $0)

* Weekly backup and checks ([FOUNDER-GUIDE.md](FOUNDER-GUIDE.md) section 6), monthly restore drill.
* Navigation fixes: **done**, live as `2559d13` since 2026-12-23.
* Next release (requirements captured from the owner's feedback of 2026-12-23, not built): those requirements;
  `render.production.yaml` no longer pins `SAAS_FLAG_GOOGLE_SIGNIN` (`sync: false`) plus a Blueprint guard test;
  a "Google on" expectation mode in `scripts/prod/post-production-checks.sh`.
* Close the owner follow-ups P1 to P3.
* Cost: $0. Free tiers are enough at synthetic scale (the seeded synthetic database is about 13 MB).

### Phase 1: invited doctors and clinics ($0 first)

* Turn on email (Resend Free, 100 a day, 3,000 a month), then `SAAS_FLAG_PUBLIC_REGISTRATION=invite` and the doctor
  and clinic application forms, one switch at a time, each with its checklist
  ([SELF-SERVICE-READINESS.md](SELF-SERVICE-READINESS.md)).
* Continue with Google: on since 2026-12-23 for existing accounts; publish the Google app (leave Testing) before others use it.
* Real-device UAT done and recorded; rate-limit residual reviewed.
* Still no real patient records: staff accounts and synthetic demo data only.
* $0 choices: Render free, Neon Free, Resend Free, Google Cloud without billing.
* When paid becomes necessary: a one-minute wake-up becomes unacceptable for clinic demos (Render paid instance,
  or an always-free VM after checking its sign-up does not ask for a card; [PROVIDER-SWITCH.md](PROVIDER-SWITCH.md));
  more than about 100 emails a day; Render bandwidth regularly passing 60% before the 20th.

### Phase 2: pilot with real data (paid, approval needed)

Gates (all written down first): legal review, TE/HI human review, data processing agreements with every
provider, an independent security test (VAPT), restore-tested backups, key rotation tooling, clinical and privacy
sign-off. Then:

* Managed PostgreSQL in India with point-in-time recovery and encryption at rest (Neon Free has a 6-hour restore
  window, 1 GB, no scheduled backups, no SLA).
* A separate production environment with secrets in a key manager, error monitoring, and an always-on API.
* `SAAS_FLAG_REAL_PATIENT_ONBOARDING=on` only after every gate; patient self sign-up last.
* Paid tiers become necessary here: no free tier offers the uptime, backups, region and agreements a pilot with
  real people needs.

### Phase 3: several clinics and AI on personal data (paid)

* Two or more API instances behind the host's load balancer (the API is stateless; rate limits are already in the
  database); a transaction-mode connection pooler (safe with `SET LOCAL`).
* A paid edge or WAF in front of the API to remove the shared rewrite bucket residual.
* AI on personal health information only after Groq (or another provider) ZDR and terms are verified in writing;
  until then the scribe and Ask MedBridge stay on non-personal paths.
* Google OAuth verification before more than 100 doctors connect Google Calendar.

### Phase 4: heavy AI, files and large scale (paid)

* Audio and documents in object storage (S3-compatible, India region) with signed URLs.
* A background worker for transcription and PDF jobs (the `mb_job` role exists); queue in PostgreSQL first
  (`SKIP LOCKED`), Redis only if needed.
* Read replica for reporting; monthly partitions for `audit_log` with per-partition hash chains and anchors;
  per-region deployments for data residency.

## 5. Things that already scale and must be kept

Row level security with `SET LOCAL` per transaction; `tenant_id` and FORCE RLS on every tenant table; the
`mb_definer` pattern for definer functions; plain Docker images and plain `pg_dump`, so any step can change host
without code changes ([DATABASE.md](DATABASE.md), [SCALING.md](SCALING.md)).
