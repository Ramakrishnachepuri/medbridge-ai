# MedBridge technical guide (release M17)

For developers and technical reviewers. What MedBridge is and what is live are on the [README](../../README.md); this page covers only how it is built. It describes the code at commit `fc95271` (production since 2026-12-27). Deeper pages live in [../handover/](../handover/README.md) and are linked where useful. If this page and the code disagree, the code is right.

## Words used here

| Word | Meaning |
|---|---|
| Frontend | The pages that run in the browser |
| Backend or API | The server program the pages talk to, at `/api/v2` |
| Tenant | One organisation (a clinic, a solo practice, or a patient's own space). Data is kept apart per tenant |
| Row level security (RLS) | A PostgreSQL rule that hides every row a tenant is not allowed to see, even if the code forgets to filter |
| Migration | A numbered SQL file that changes the database shape. M17 uses migrations up to `0056` |
| Flag | An on or off switch read from an environment value, for example `SAAS_FLAG_GOOGLE_CALENDAR` |

## 1. Folder structure

| Folder | What it holds |
|---|---|
| `frontend/` | The web pages (React 19, TypeScript, Vite). SaaS code is in `frontend/src/saas/`; `frontend/src/app/` is the frozen v1.1.1 app |
| `frontend/e2e-*` | Playwright browser tests (`e2e-saas`, `e2e-review`, `e2e-demo` and others) |
| `backend/medbridge/saas/` | The SaaS API (FastAPI): sign-in, workspaces, scheduling, clinical, onboarding, emergency numbers |
| `backend/tests_saas/`, `tests_render/` | pytest tests for the API and for the Render Blueprint files |
| `db/migrations/` | SQL migrations `0001` to `0056` |
| `db/seed/` | Sample (synthetic) data for local and review use |
| `data/` | Reviewed reference data, for example `data/emergency.json` (emergency numbers by country) |
| `scripts/` | Helper scripts: `scripts/demo/` (try it locally), `scripts/prod/` (backups, checks) |
| `render.production.yaml` | Render Blueprint for production (`medbridge-saas-api`, `medbridge-web`) |
| `.github/workflows/ci.yml` | The CI test pipeline |
| `docs/` | This documentation |

File by file detail: [../handover/FILES.md](../handover/FILES.md).

## 2. How the parts fit

```mermaid
flowchart TB
    subgraph Browser
      P[patient.html, family.html, doctor.html,<br/>admin.html, sign-in page]
    end
    subgraph Render
      WEB[medbridge-web<br/>static site + /api/* rewrite]
      API[medbridge-saas-api<br/>FastAPI, Singapore region]
    end
    DB[(Neon PostgreSQL 16<br/>AWS Singapore)]
    P --> WEB
    WEB -->|same-site /api/v2| API
    API -->|TLS, role mb_owner, RLS| DB
    API --> GS[Google sign-in]
    API --> RS[Resend email]
    API -.-> GQ[Groq, sample accounts only]
```

- **Frontend.** One Vite project builds several pages. Each page opens the workspaces the server lists for the account (`frontend/src/saas/shell/workspaces.ts`). Text lives in English, Telugu and Hindi string tables (`frontend/src/saas/strings.tsx`).
- **Backend.** `uvicorn medbridge.saas.app:create_app --factory`. Routes are grouped by area in `backend/medbridge/saas/` (for example `auth.py`, `scheduling.py`, `clinical.py`, `onboarding.py`, `emergency.py`, `admin.py`).
- **API.** All calls go to `https://medbridge.rsprsai.com/api/v2/...`. The web site forwards them to the API service, so cookies stay on one site. Route list: [../handover/API.md](../handover/API.md). The old v1 API address belongs only to the frozen v1.1.1 app and is not used by the SaaS.
- **Database.** PostgreSQL 16. Every request sets the tenant and user, and RLS limits the rows.

## 3. Database

92 tables in three schemas, created by migrations `0001` to `0056`.

| Group | Tables |
|---|---|
| Organisations and people (18) | tenants, users, memberships, roles, permissions, role_permissions, member_invitations, clinics, clinic_settings, clinic_doctors, doctors, doctor_verifications, user_devices, plans, plan_features, tenant_subscriptions, feature_flags, flag_overrides |
| Patients, family and consent (11) | patients, patient_allergies, patient_medications, patient_problems, patient_vitals, family_links, access_grants, consents, consent_notices, recording_consents, reminders |
| Scheduling (5) | schedules, schedule_exceptions, slots, appointments, appointment_checkins |
| Clinical (10) | encounters, encounter_attachments, clinical_notes, care_plan_items, prescriptions, prescription_items, scribe_transcripts, ai_runs, medicine_catalog, medicine_interactions |
| Reports and documents (4) | reports, report_values, documents, ocr_results |
| Doctor and clinic onboarding (4) | onboarding_applications, onboarding_application_approvals, onboarding_documents, onboarding_drafts |
| Privacy, audit and safety (7) | audit_log, break_glass_sessions, deletion_requests, deletion_tombstones, revocation_records, record_keep_marks, clinic_record_retention |
| Messages and payments (4) | notification_outbox, webhook_events, payments, payment_refunds |
| Sign-in, schema `mb_auth` (28) | attempts, doctor_video_links, email_quota, email_tokens, gcal_connections, gcal_events, gcal_states, google_identities, google_link_tickets, google_nonces, google_oidc_states, known_devices, login_flows, otp_challenges, passwords, pilot_accounts, recoveries, refresh_tokens, review_accounts, rx_email_settings, rx_links, rx_notifications, rx_verifications, rx_webhook_events, sessions, totp_factors, webauthn_challenges, webauthn_credentials |
| Restore guard, schema `mb_gate` (1) | restore_seal |

The payments tables exist, but no payment provider is connected. Most tables also carry `tenant_id`, which RLS uses.

### Core tables and how they link

```mermaid
erDiagram
    tenants ||--o{ memberships : has
    users ||--o{ memberships : holds
    roles ||--o{ memberships : grants
    tenants ||--o{ clinics : runs
    users ||--o| doctors : "can be"
    clinics ||--o{ clinic_doctors : lists
    doctors ||--o{ clinic_doctors : "works at"
    users ||--o| patients : "can be"
    patients ||--o{ consents : gives
    patients ||--o{ family_links : shares
    consents ||--o{ access_grants : allows
    doctors ||--o{ schedules : sets
    schedules ||--o{ slots : creates
    slots ||--o| appointments : "booked as"
    patients ||--o{ appointments : books
    appointments ||--o| encounters : "becomes"
    encounters ||--o{ clinical_notes : has
    encounters ||--o{ prescriptions : has
    prescriptions ||--o{ prescription_items : lists
    patients ||--o{ reports : uploads
    reports ||--o{ report_values : contains
```

## 4. Sign-in, security and privacy

- **Passwords and authenticator.** Staff sign in with password plus a time-based one-time code (TOTP) from an authenticator app (`backend/medbridge/saas/totp.py`). Approving a doctor or clinic needs a fresh code.
- **Google sign-in.** OpenID Connect (`oidc.py`, `idtoken.py`). Doctor and clinic applicants start with no role.
- **Cookies.** The long-lived sign-in token sits in `mb_refresh` (httpOnly, Secure, SameSite strict, path `/api/v2/auth`). A second cookie `mb_csrf` guards against cross-site requests. No token is kept in browser storage (`cookies.py`; test `noTokenStorage.test.ts`).
- **Back from a workspace signs out** (M17, `frontend/src/saas/shell/historyGuard.ts`). A workspace page sets a per-tab `sessionStorage` mark `mb.ws.visited` with the value `1` (a yes or no only, never a token or any data). When a public page is reached through the browser's Back or Forward after a workspace in that tab, it runs the existing sign-out before it draws. Pages restored from the back/forward cache load again. Moving inside a workspace never signs out. The offline storage check allows only this key and value besides language and country.
- **Fresh authenticator check (step-up).** Sensitive admin actions such as Pilot accounts Revoke and Platform team invitations ask for a fresh authenticator code. Since M17 the page opens the code popup on `step_up_required` and retries, instead of signing out. A check stays fresh for 5 minutes after a code.
- **Web headers** (set in `render.production.yaml`): HSTS for one year, a Content Security Policy (main policy in the page, plus `frame-ancestors 'none'`), `X-Frame-Options`, `X-Content-Type-Options`, a strict `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`.
- **Tenant isolation.** RLS on every tenant table. The production database owner role `mb_owner` cannot bypass RLS (checked by `scripts/prod/rls-check.sql`).
- **Consent.** A family member or doctor sees a patient's data only through a consent and access grant, which the patient can withdraw.
- **Audit.** Sign-ins, approvals, emergency access and record views go to `audit_log`. Emergency access (`break_glass_sessions`) is reviewed afterwards by platform admins.
- **Emergency numbers.** Only numbers from the reviewed file `data/emergency.json` are shown. The device stores only the chosen country code.
- **AI.** Only sample accounts reach Groq. No real health information is sent to any AI service.

More: [../security/](../security/), [../handover/RECOVERY.md](../handover/RECOVERY.md).

## 5. Integrations

| Service | What MedBridge uses it for | State in M17 |
|---|---|---|
| Google sign-in | Continue with Google, Apply with Google | On |
| Resend | Sign-in codes, invitations, recovery emails | On (free plan) |
| Groq | Ask MedBridge and scribe drafts | Sample accounts only |
| Neon | The PostgreSQL database | On (free plan) |
| Render | Hosts the web site and the API | On (free plans) |
| Cloudflare | Sits in front of Render; its country header is only a suggestion and is ignored on the web rewrite | Used through Render |
| Google Calendar and Meet | Visit invites and video links | Off, waits for owner Google steps |

Provider switching: [../handover/PROVIDERS.md](../handover/PROVIDERS.md). Every environment value: [../handover/SAAS-ENV.md](../handover/SAAS-ENV.md).

## 6. Run it and test it on your computer

1. **Try every journey with sample people (one command).** Follow [../handover/TRY-IT-LOCALLY.md](../handover/TRY-IT-LOCALLY.md), which runs `scripts/demo/try-it-locally.sh`. You should see a local MedBridge with sample patients, doctors and clinics.
2. **Full setup** (Python, Node, PostgreSQL, VS Code): [../handover/SETUP-VSCODE.md](../handover/SETUP-VSCODE.md); Windows notes in [../handover/SETUP-WINDOWS.md](../handover/SETUP-WINDOWS.md).
3. **Unit tests for the pages:** `cd frontend && npm ci && npm run test:unit` (Vitest). Also `npm run lint` and `npm run typecheck`.
4. **API tests:** from `backend/`, `SAAS_TEST_ADMIN_URL=postgresql://postgres:<password>@127.0.0.1:55432/postgres python -m pytest tests_saas -p no:cacheprovider`. Blueprint checks: `python -m pytest tests_render -p no:cacheprovider`.
5. **Browser tests:** `cd frontend && npm run test:e2e:saas` (Playwright). Review stack suites: `npm run test:e2e:review`.
6. **CI.** GitHub > Actions > CI > Run workflow, pick the branch, press Run workflow (this is the `workflow_dispatch` trigger). The M17 release ran it three times (runs #285, #286 and #287): 27 of 27 jobs, 8,413 tests passed each time, with none failed, flaky or skipped.

Never use real names or health data in tests. Outside production the API accepts only `@example.test` addresses.
