# Clinic and Admin workspace (SaaS milestone M4)

> Synthetic data only. Nothing here is a claim of HIPAA, DPDP, ABDM or clinical compliance. Billing is not active: no card, UPI or bank details are collected anywhere.

This page explains how the Clinic and Admin workspace works, so you can change it on your own. It covers the architecture, the data model, the API, how to add or change an admin action, and the tests.

## 1. What it does

| Who | What they can do |
|---|---|
| Clinic admin (`tenant_admin`) | Overview, invite staff (doctor, assistant, front desk, admin, billing), suspend or reactivate staff, clinics with opening hours, fee, modes and token prefix, doctor profiles (council and registration before review) and "Send for review", schedules and days off, open slots, front desk queue, plan and payments (read only), analytics (counts only), audit log of their organisation, flags (read only) |
| Group admin (`tenant_admin` with `subtree` scope on an organisation) | The same for each clinic of the group (pick the clinic in the Organisation menu) |
| Front desk / doctor's assistant | Front desk queue (check in with a token, no-show, cancel), schedules, days off, open slots |
| Billing admin | Plan, payments (provider references only), refunds in test mode with a fresh authenticator code |
| Platform admin (MedBridge platform team) | Organisations (create, suspend), doctor verification (record checks, verify as second reviewer, suspend, reject), break-glass oversight (approve as second admin, end, review and tell the patient), feature flags, platform-wide counts, the whole audit log and the chain check |
| Auditor | The whole audit log and the chain check, nothing else |

Nobody in this workspace sees a patient's name, reason for visit or notes. Front desk lists show time, doctor, mode, status and token only (acceptance D4). Analytics are counts, and any count from 1 to 4 is shown as `<5`.

## 2. Architecture

```mermaid
flowchart LR
  UI[AdminWorkspace.tsx] -->|AdminApi| H[HttpAdmin] --> API["FastAPI /api/v2/admin (admin.py)"] --> F["adm_* functions in PostgreSQL (0013)"]
  UI -->|AdminApi| P["PgliteAdmin (demo only)"] --> F2["same adm_* functions in PGlite"]
  F --> T[(tables with forced RLS)]
  F --> A[(audit_log, append-only, hash chain)]
```

Two walls on every call, as in the rest of the SaaS API:

1. **API wall** (`backend/medbridge/saas/admin.py`): signed in, member of the organisation in `X-MB-Tenant`, organisation not suspended, two-step sign-in done, and for sensitive actions a fresh authenticator code (step-up, 5 minutes).
2. **Database wall** (`db/migrations/0013_clinic_admin_workspace.sql`): one `SECURITY DEFINER` function per action (`adm_invite`, `adm_check_in`, `adm_verify_doctor` ...). Each one checks the caller's roles in `role_permissions` (`adm_need`), `aal2`, `app.step_up` for sensitive actions (`adm_step_up`), validates the input, makes the change and writes its own audit row (`adm_audit`).

The functions are owned by `mb_definer` (migration 0010), so they behave the same on a superuser and on a Render-like non-superuser owner. Only `mb_app` may call them (`REVOKE ALL ... FROM PUBLIC`). Triggers refuse direct writes by `mb_app` to the tables these functions own (`memberships`, `doctors`, `doctor_verifications`, `flag_overrides`, `tenant_subscriptions`, `schedules`, `clinic_doctors`), so a buggy route cannot skip a rule. The new tables are read-only to `mb_app` (no INSERT, UPDATE or DELETE grant at all).

Refusals are plain sentences with a prefix that the API (and the demo adapter) turns into a status code:

| Prefix in the database message | HTTP | `error` |
|---|---|---|
| `forbidden:` | 403 | `forbidden` |
| `not_found:` | 404 | `not_found` |
| `step_up_required:` | 403 | `step_up_required` |
| `entitlement_missing:` | 403 | `entitlement_missing` |
| `refused:` or anything else | 409 | `refused` |

Every refusal is also written to the audit log with outcome `denied`.

## 2a. Where each part lives (file map)

| File | What it holds |
|---|---|
| `db/migrations/0013_clinic_admin_workspace.sql` | the five new tables, their RLS policies, the guards (triggers), the stronger helpers (`has_role`, `has_grant`), and every `adm_*` function with its privilege block |
| `db/migrations/0003_rbac_consent_guards.sql` | the permission matrix `role_permissions` that `adm_need` reads (see 2b) |
| `db/seed/0003_admin.sql` | M4 synthetic seed: plans, clinic settings, weekly schedules, Dr Gopal part-way through verification, two test-mode payments, one open invitation, the billing admin persona |
| `backend/medbridge/saas/admin.py` | the FastAPI router `/api/v2/admin/*` and `/api/v2/me/invitations*`: request models, the API wall, `call(...)` that runs one `adm_*` function and maps the refusal prefix to a status code |
| `backend/medbridge/saas/adapters.py` | email and payment adapters, chosen by `SAAS_EMAIL_ADAPTER` (`mock`; M6 adds `outbox` and `smtp`) and `SAAS_PAYMENT_ADAPTER` (mock only); see [PROVIDERS.md](PROVIDERS.md) |
| `backend/medbridge/saas/settings.py` | reads the two adapter variables (and, from M3, `SAAS_DB_SSLMODE`) |
| `frontend/src/saas/admin/types.ts` | the `AdminApi` interface: one method per action, shared by both adapters |
| `frontend/src/saas/admin/http.ts` | `HttpAdmin`, the real API adapter |
| `frontend/src/demo-env/pgliteAdmin.ts` | `PgliteAdmin`, the demo adapter: the same `adm_*` functions running in PGlite in the browser, with the real migrations and RLS |
| `frontend/src/saas/admin/AdminWorkspace.tsx` | every admin screen, the step-up dialog and the action helper `useAction` |
| `frontend/src/saas/admin/nav.ts` | which section each role sees |
| `frontend/src/saas/admin/i18n.ts` | labels in English, Telugu and Hindi |
| `frontend/src/saas/WorkspaceView.tsx` | the workspace shell (MedBridge header, burgundy role chip, initials avatar; since M10 BRAND-01 no "Powered by" line) that hosts the admin workspace |

## 2b. Who may do what (the permission matrix)

`adm_need('<permission>')` looks up the caller's roles in the current tenant in `role_permissions` (migration 0003) and refuses with `forbidden:` when none of them has the permission. The qualifier says how far it reaches: `Y` all of the tenant, `M` limited (metadata only, no clinical data), `own` own records only, `aggregates` counts only, `step_up` allowed only with a fresh authenticator code. The admin permissions:

| Permission | Roles (qualifier) |
|---|---|
| `workspace.admin` | tenant_admin (Y), platform_admin (Y), front_desk, doctor_assistant, billing_admin, platform_support, auditor (M) |
| `tenant.manage` | tenant_admin (Y), platform_admin (Y) |
| `schedule.manage` | tenant_admin, front_desk, doctor_assistant (Y), doctor (own) |
| `appointment.read` | tenant_admin, front_desk, doctor_assistant, billing_admin, platform_admin, platform_support (M) |
| `plan.manage` | tenant_admin, billing_admin, platform_admin (Y) |
| `payment.refund` | billing_admin, platform_admin (step_up) |
| `analytics.read` | tenant_admin, billing_admin, platform_admin (aggregates), doctor (own) |
| `audit.read` | platform_admin, auditor (Y), tenant_admin and everyone else (own) |
| `doctor.verify` | platform_admin (Y) |
| `flags.manage` | platform_admin (step_up), tenant_admin (own: read only) |
| `break_glass.request` | platform_admin (step_up) |

To change who may do something, write a new migration that inserts or deletes rows of `role_permissions` (never edit 0003), then update the allowed roles of that endpoint in `ENDPOINTS` of `backend/tests_saas/test_admin_security.py` and the section rule in `frontend/src/saas/admin/nav.ts`. The fuzz test fails if the API and the matrix disagree.

## 3. Data model (new in 0013)

| Table | Holds | Who reads (RLS) | Who writes |
|---|---|---|---|
| `member_invitations` | email, role, scope, status (`invited`, `accepted`, `revoked`, `expired`), 7-day expiry | clinic admin of that tenant, platform admin, the invited person (same email) | `adm_invite`, `adm_invite_revoke`, `accept_invitation` |
| `clinic_settings` | opening hours (JSON, ISO weekday 1 = Monday), default fee in paise, modes, front desk phone, token prefix | members of the tenant | `adm_clinic_save` |
| `schedule_exceptions` | days off (whole clinic or one doctor) | members of the tenant | `adm_exception_add`, `adm_exception_remove` |
| `appointment_checkins` | token per appointment (`C-1`, `C-2` ... per tenant per India day, unique) | front desk, assistant, clinic admin, the treating doctor | `adm_check_in` |
| `payment_refunds` | amount, Idempotency-Key (unique per tenant), provider refund id, status | billing admin, clinic admin, platform admin | `adm_refund_begin`, `adm_refund_finish` |

Also new: `doctor_verifications.note`, placeholder `plan_features` for `clinic_std`, `doctor_solo`, `org_ent` (limits are for testing, not product decisions).

Rules that hold for every database role, seeds included:

- **K1**: a doctor becomes `verified` only when each of the six required checks (`nmr_search`, `smc_certificate`, `govt_id`, `degree`, `telemedicine_course`, `blacklist_check`) has a latest result `pass` with a second reviewer who is not the checker (`doctor_verify_guard`).
- **K2**: `adm_verify_doctor` refuses a platform admin who recorded any of the latest required checks. Recorded checks are never changed or deleted; only the second reviewer is set, once (`dv_immutable`).
- **C9**: a doctor's grant works only while that doctor is verified in that tenant (`has_grant` now checks it), so an invited or suspended doctor sees no patient.
- Platform roles live only in the platform tenant; patients and family members only in the platform (or a demo) tenant; `subtree` only for an organisation admin (`membership_shape_guard`).
- A suspended organisation gives its members no role (`has_role`), and the API answers `tenant_suspended`.
- **L1**: the AI scribe runs only where the tenant's live plan includes `scribe` (`scribe_entitlement_guard`); with no plan it fails closed.
- **L5**: adapter flags take only known names, live adapters only in `prod`, and the demo environment only mock adapters (`flag_value_check`, used by a trigger and by `adm_flag_set`).
- Appointments: clinic staff change them only through `adm_check_in` and `adm_set_appointment_status`. A clinic cancellation ends the doctor's appointment grant at once.

Synthetic organisations must use the council `SYNTH` for doctor registrations, and real organisations must not, so no real doctor's registration ends up in test data.

## 4. API

All routes need `Authorization: Bearer <access token>` and `X-MB-Tenant: <tenant uuid>`. "Step-up" means a fresh authenticator code (`POST /api/v2/auth/mfa/verify`) within the last 5 minutes.

| Method and path | Roles | Notes |
|---|---|---|
| `GET /api/v2/admin/overview` | any admin role | counts only |
| `GET /api/v2/admin/members` | clinic admin, platform admin | staff only, never patients |
| `POST /api/v2/admin/members/invite` | clinic admin (platform admin in the platform tenant, step-up) | `{email, role, scope}`; email through the email adapter; doctor seats from the plan |
| `POST /api/v2/admin/invitations/{id}/revoke` | clinic admin | |
| `POST /api/v2/admin/members/{membership_id}/status` | clinic admin, platform admin | `{status: active or suspended}`; not yourself; keeps one admin |
| `GET /api/v2/me/invitations`, `POST /api/v2/me/invitations/{id}/accept` | the invited person | email must match the signed-in account; a doctor starts as `applied` |
| `GET/POST /api/v2/admin/clinics`, `PUT /api/v2/admin/clinics/{id}` | read: any admin; write: clinic admin | India only (`Asia/Kolkata`) |
| `GET /api/v2/admin/doctors?status=` | any admin (platform admin sees all tenants) | checks passed of 6 |
| `PUT /api/v2/admin/doctors/{id}/profile`, `POST .../submit` | clinic admin | council and number only before review |
| `GET /api/v2/admin/doctors/{id}/checks` | platform admin, clinic admin of that doctor | |
| `POST /api/v2/admin/doctors/{id}/verification-checks` | platform admin | `{check_kind, result, source_url (https), note}` |
| `POST /api/v2/admin/doctors/{id}/verify` | platform admin, step-up, not a checker | 409 if checks are incomplete |
| `POST /api/v2/admin/doctors/{id}/status` | platform admin, step-up | `{status: suspended, rejected or under_review, reason}` |
| `GET/POST /api/v2/admin/schedules`, `PUT .../{id}` | front desk, assistant, clinic admin | no overlap per doctor and day |
| `POST/DELETE /api/v2/admin/schedules/exceptions[/{id}]` | same | |
| `POST /api/v2/admin/schedules/generate` | same | `{weeks: 1-8, schedule_id?}`; skips days off and unverified doctors; idempotent |
| `POST /api/v2/admin/slots/{id}/block` | same | `{blocked}` |
| `GET /api/v2/admin/queue?day=YYYY-MM-DD` | front desk, assistant, clinic admin | no patient data |
| `POST /api/v2/admin/appointments/{id}/check-in` | same | window: 12 hours either side of the start |
| `POST /api/v2/admin/appointments/{id}/status` | same | `{status: no_show or cancelled_by_clinic}` |
| `GET /api/v2/admin/subscription` | clinic admin, billing admin, platform admin | `billing_active: false`, `checkout: null` |
| `GET /api/v2/admin/billing/payments` | billing admin, clinic admin | provider references and amounts only |
| `POST /api/v2/admin/payments/{id}/refund` | billing admin, step-up, `Idempotency-Key` header | same key and body: same refund; different body: 409 |
| `GET /api/v2/admin/analytics?days=` | clinic admin, billing admin, platform admin | counts 1 to 4 shown as `<5`; median needs 5 notes |
| `GET /api/v2/admin/audit?action=&outcome=&from=&to=&actor=&patient=&limit=` | clinic admin (own tenant), auditor, platform admin, anyone for their own actions | the database function is SECURITY INVOKER, so the audit RLS policy decides |
| `GET /api/v2/admin/audit/export` | same | CSV, at most 500 rows, formulas neutralised |
| `GET /api/v2/admin/audit/verify` | platform admin, auditor | the Python chain verifier over the whole log |
| `GET /api/v2/admin/break-glass`, `POST .../{id}/end`, `POST .../{id}/review` | platform admin (review: step-up, not the requester, after the session ended) | review tells the patient in Access history |
| `GET /api/v2/admin/flags`, `PUT/DELETE /api/v2/admin/flags/{key}` | read: clinic admin, platform admin; write: platform admin, step-up | `{value, tenant_id?}`; read only on the review site |
| `GET/POST /api/v2/admin/tenants`, `POST .../{id}/status` | platform admin, step-up for changes | new clinics start on `pilot_free` (trial) |

Requesting and approving break-glass use the existing `POST /api/v2/break-glass` and `POST /api/v2/break-glass/{id}/approve`.

## 5. Adapters (email and refunds)

`backend/medbridge/saas/adapters.py`, chosen by environment variables:

| Variable | Values now | Default |
|---|---|---|
| `SAAS_EMAIL_ADAPTER` | `mock` | `mock` outside prod, none in prod |
| `SAAS_PAYMENT_ADAPTER` | `mock` | `mock` outside prod, none in prod |

The mock email adapter keeps messages in memory (dev and test read them at `GET /api/v2/dev/outbox?email=`) and outside prod accepts only `@example.test` addresses. The mock payment adapter gives a deterministic refund id from the idempotency key. In prod an unset, unknown or mock adapter fails closed with 503 `adapter_unavailable` (L5). To add a real provider later (M6): write one class with the same methods, add it to `EMAIL_ADAPTERS` or `PAYMENT_ADAPTERS`, and add it to the parametrised lists in `backend/tests_saas/test_adapters.py` so it must pass the same contract.

## 6. How to change it

**Add an admin action**

1. Write `adm_<name>(...) RETURNS JSONB` in a **new** migration (`db/migrations/0014_<name>.sql`; never edit an applied migration, the checksum check refuses it). Start with `PERFORM adm_need('<permission>');`, add `PERFORM adm_step_up();` for anything sensitive, validate every input with a plain-English `RAISE EXCEPTION 'refused: ...'`, and finish with `PERFORM adm_audit(...)`.
2. End the migration with the same privilege block as 0013 (revoke from PUBLIC, grant EXECUTE to `mb_app, mb_definer`) and `SELECT mb_meta.apply_definer_exemptions();`. If you replace a function that already exists and is owned by `mb_definer`, wrap it in `SET LOCAL ROLE mb_definer; ... RESET ROLE;` as 0013 does for `has_role`.
3. Add a route in `admin.py` that calls it with `call(...)` (pass `sensitive=True` for step-up).
4. Add the method to `AdminApi` (`frontend/src/saas/admin/types.ts`), `HttpAdmin` and `PgliteAdmin`, then the screen in `AdminWorkspace.tsx` and, if it is a new section, the role rule in `nav.ts`.
5. Tests: a happy path and the refusals in `backend/tests_saas/test_admin.py`, the endpoint and its allowed roles in `ENDPOINTS` of `test_admin_security.py` (the fuzz test), and a PGlite check in `frontend/src/demo-env/pgliteAdmin.test.ts` if the demo uses it.

**Add a new table**: give it `tenant_id`, enable and force RLS, grant only SELECT to `mb_app`, write through `adm_*` functions. `test_every_tenant_table_has_forced_rls_and_tenant_id` fails if you forget. On the review site, run `scripts/review-backup-role.sql` again as the owner after deploying the migration (REVIEW-BACKUPS.md, section 2, step 4): it adds the backup login's read policy (`zz_backup_read`) to the new table, and the export refuses until you do. Add the table to `M4_TABLES` (or a new list) in `backend/tests_saas/test_backup_coverage.py` if it is admin data.

**Change a label**: `frontend/src/saas/admin/i18n.ts` (English, Telugu, Hindi). Telugu and Hindi are AI-written and not reviewed; keep the note shown on screen. Never use an em dash.

## 6a. Deploying M4 to the review site, and backups

1. Migrations run at API start, so deploying the branch applies 0013 (and the synthetic seed 0003 where the environment loads seeds). Nothing else to run for the API.
2. **Backups**: 0013 adds five tables, so the export refuses until the backup login can read them. Run `scripts/review-backup-role.sql` again as the owner, exactly as in [REVIEW-BACKUPS.md](REVIEW-BACKUPS.md) section 2 step 4 (the password of `mb_backup` stays as it is). Expected last line at the time of M4: `mb_backup ready: read-only on 61 tables` (87 tables at migration 0044; [REVIEW-BACKUPS.md](REVIEW-BACKUPS.md) section 2 step 4 says how to read the real number). The script now stops with the table names if any table is still not fully readable.
3. Close the database door again afterwards (section 2 step 8 there).

## 6b. Trying it without a server (demo and preview)

- `cd frontend && npm run build:demo-env && npx vite preview --outDir dist-demoenv`, open `#/w/admin`, and pick a persona in the "As" menu of the "Demo sign-in (simulated)" bar (clinic admin, group admin, front desk, billing admin, platform admin, platform admin 2, auditor). The demo runs the real migrations in PGlite in your browser, so RLS and every guard behave as on PostgreSQL. The authenticator code in the demo step-up dialog is `246810`.
- `npm run build:preview` makes one self-contained `dist-preview/index.html` that opens from a file with no network.

## 6c. When something goes wrong

| What you see | Usually means | What to do |
|---|---|---|
| `403 step_up_required` | the authenticator code is older than 5 minutes | the UI asks for a fresh code and repeats the action; in scripts call `POST /api/v2/auth/mfa/verify` first |
| `403 forbidden` with the role in the message | the caller's role in `X-MB-Tenant` lacks the permission (2b) | check the membership and the tenant header; the refusal is in the audit log with outcome `denied` |
| `409 refused: ...` | a rule in the function said no (overlap, last admin, checks incomplete, same reviewer) | the sentence says which rule; it is by design |
| `403 tenant_suspended` | the organisation is suspended | a platform admin reactivates it under Organisations |
| `503 adapter_unavailable` | prod with no real email or payment adapter | expected until M6; do not set `mock` in prod (it is refused) |
| Migration runner refuses with a checksum message | an applied migration file was edited | put the change in a new migration and restore the old file |
| Review export refuses with exit 4 and table names | the backup login does not cover a new table | run `scripts/review-backup-role.sql` again (6a) |
| `test_admin_security.py` fails after adding a route | the route is missing from `ENDPOINTS` or its roles differ from the matrix | add it with the roles the matrix allows |

## 7. Tests

| Suite | What it proves |
|---|---|
| `backend/tests_saas/test_admin.py` (39 tests) | every action above, the refusals, K1 K2 K3, C3, C9, D4, L1 to L5, tenant isolation, concurrent check-ins, audit scoping and CSV safety |
| `backend/tests_saas/test_admin_security.py` | authorisation fuzzing: 10 personas x 80 random calls over all admin endpoints; never a 5xx, a 2xx only for an allowed role in a tenant where it is held, no patient name in any response |
| `backend/tests_saas/test_adapters.py` | adapter contract and fail-closed rules |
| `backend/tests_saas/test_backup_coverage.py` | the M3 backup login still covers everything after 0013: `scripts/review-backup-role.sql` gives every RLS table (the five M4 ones included) only the `zz_backup_read` policy, the export guard of `review-export.sh` finds nothing missing and names a new uncovered table, `mb_backup` reads every M4 row but cannot write them or call any `adm_*` function, and `mb_app` gains nothing |
| `frontend/src/demo-env/pgliteAdmin.test.ts` | the demo adapter on the real migrations in PGlite |
| `frontend/src/saas/admin/admin.test.ts` | navigation by role, helpers, the three languages |
| `frontend/e2e-saas/saas-m4-admin.spec.ts` | the screens on six browsers in CI: clinic admin, front desk, billing, two platform admins, languages |

All `tests_saas` files also run in CI as a non-superuser owner (job `saas-backend-nonsuperuser`). Run locally:

```bash
cd backend
SAAS_TEST_ADMIN_URL=postgresql://postgres@127.0.0.1:55432/postgres python -m pytest tests_saas -p no:cacheprovider -rfE
cd ../frontend && npx vitest run && npm run build:demo-env && npm run build:demo && npx playwright test -c playwright.saas.config.ts
```

## 8. Known limits (M4)

- Email and refunds use mock adapters only; no real email is sent and no money moves.
- The patient is told about a reviewed break-glass session in Access history; email or push delivery comes with the notification adapter later.
- A slot cancelled by the clinic is held (blocked), not reopened; rebooking belongs to the patient booking flow (M5).
- Flags: clinic admins read their effective values; only platform admins change them. **Update (M7, migration 0016, still current in the M10 batch build `1a35c3e`):** the per-tenant change request is now covered by feature requests. A clinic admin opens "Features on your plan" > "Request a change" (`POST /api/v2/admin/feature-requests`: a known setting key, on or off, a note of at most 300 characters, at most 5 requests per organisation per 24 hours). Each request is one row in the append-only audit log (action `feature.change_requested`), so there is no new table and it is covered by the existing backup and audit checks. The clinic's admins see their own requests and platform admins see all of them in platform Settings (`GET /api/v2/admin/feature-requests`). A request changes nothing by itself: a platform admin still makes the change with step-up, audited. Tests: `backend/tests_saas/test_m7_roles.py`.
- Analytics are simple aggregates from the live tables (no materialised views); fine for the review scale.
- Tenant admins see patient ids (not names) in their organisation's audit rows, as audit rows record which record was touched.

## 9. M10 update (2026-12-19, batch build `e9c6b0e`)

This page stays the reference for the internals of both admin workspaces (data model 0013, permission matrix, adapters). The screens, navigation and the M10 additions are now in two guides:

- [CLINIC-ADMIN-WORKSPACE.md](CLINIC-ADMIN-WORKSPACE.md): five level-1 items (Home, Appointments, Team, Schedules, Settings), cancel with one of five fixed reasons, no-show and open counts on Home, pause a doctor at one clinic (migration 0035).
- [PLATFORM-ADMIN-WORKSPACE.md](PLATFORM-ADMIN-WORKSPACE.md): five level-1 items (Home, Organisations, Doctor checks, Emergency access, Settings), Doctor checks split into Waiting and Done, a patient's refusal of emergency access shown here.

What changed against sections 1 to 8 above: "Break glass" is called **Emergency access** on screen; Platform team and the Activity log moved into Settings; staff sign-in reset (`POST /api/v2/admin/staff/{uid}/reset-sign-in`) exists when registration is on; feature requests (migration 0016, `GET`/`POST /api/v2/admin/feature-requests`) are the clinic's way to ask for a change. The tests named in section 7 still apply; M10 adds `backend/tests_saas/test_m10_final_gaps.py`, `frontend/src/saas/gaps.test.ts` and `frontend/e2e-saas/saas-m10-final-gaps.spec.ts`.
