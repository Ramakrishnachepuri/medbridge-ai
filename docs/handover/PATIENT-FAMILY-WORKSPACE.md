# Patient and Family workspace (SaaS milestone M5)

> Synthetic data only. Nothing here is a claim of HIPAA, DPDP, ABDM or clinical compliance. Billing is not active: a booking shows the fee but nothing is charged, and no card, UPI or bank details are collected anywhere.

This page explains how the Patient and Family workspace works, so you can change it on your own: what it does, the architecture, the data rules, the API, how to add an action, and the tests.

## 1. What it does

| Who | What they can do |
|---|---|
| Patient (or a guardian of a dependant) | Home with the next visit and counts; **My records**: reports with each value, the range printed on the report and a flag (unreadable values stay empty and are marked, never guessed), add a report by typing the confirmed values, add a medicine as written, see signed prescriptions only; **Bookings**: the doctor directory, open times, book with the online consultation consent, cancel, rebook a visit the clinic cancelled, or change the time of a confirmed visit; **Ask MedBridge**; **Sharing**: invite a family member or caregiver with exactly the things they may see or do, change it, remove them; see and stop every doctor's access; **Consents**: give and withdraw; **Access history**: who looked at or changed the records, and every emergency (break-glass) review with its reason; Health Passport and My Care Journey (M2) |
| Family member or caregiver | People I care for: accept or decline an invitation, see only what each person shares (a part that is not shared says so), add reports or medicines only with that scope, book a doctor for them with `book_appointments` (their own consent is recorded), stop helping at any time |

Every screen shows India time for visits and, when the viewer's clock is different (family abroad), their own time too. Avatars are initials, never photos. English is the reference; Telugu and Hindi labels are marked "AI-written, not medically or legally reviewed".

## 2. Architecture

```mermaid
flowchart LR
  UI["PatientWorkspace.tsx (WorkspaceView hosts it)"] -->|PatientApi| H[HttpPatient] --> API["FastAPI /api/v2/patient, /family, /directory (patient.py)"] --> F["pt_* and fam_* functions in PostgreSQL (0014)"]
  UI -->|PatientApi| P["PglitePatient (demo only)"] --> F2["same functions in PGlite"]
  F --> T[(existing tables, forced RLS)]
  F --> A[(audit_log, append-only, hash chain)]
```

Two walls on every call:

1. **API wall** (`backend/medbridge/saas/patient.py`, `wall`): signed in, member of the platform tenant, and a patient or family member there. Doctors, clinic staff and platform admins get `403 no_workspace_access` (they have their own workspaces).
2. **Database wall** (`db/migrations/0014_patient_family_workspace.sql`): one `SECURITY DEFINER` function per action. `pt_need(patient, what)` decides who the caller is to the patient with `pt_rel`: `owner` (the person or their guardian) or `family` (an active link, a live `family_sharing` consent, not expired). `pt_can` maps each area to the family scope it needs. A stranger gets `not_found` (a patient you have no relation to looks like one that does not exist). Every function writes its own audit row; refusals are audited with outcome `denied` by the route.

The functions are owned by `mb_definer` (migration 0010) and only `mb_app` may call them, so they behave the same on a superuser and on a Render-like non-superuser owner. **No new table**: M5 works on the existing tables, which keep their forced RLS, so the backup login's coverage (`scripts/review-backup-role.sql`, 61 tables at M5, 87 at migration 0044) is unchanged by M5; `tests_saas/test_backup_coverage.py` still checks every RLS table.

Names (`patients.display_name_enc`) and booking reasons (`appointments.reason_enc`) are encrypted columns: the functions never decrypt. The API decrypts names with `fieldcrypt` only where RLS lets the caller read the patient row (owner, or family with `view_summary`) and seals a reason before it reaches the function. The demo stores those synthetic values as UTF-8.

Refusal prefixes (same as M4, plus one):

| Prefix in the database message | HTTP | `error` |
|---|---|---|
| `forbidden:` | 403 | `forbidden` |
| `not_found:` | 404 | `not_found` |
| `consent_required:` | 403 | `consent_required` |
| `refused:` or anything else | 409 | `refused` |

## 3. Where each part lives (file map)

| File | What it holds |
|---|---|
| `db/migrations/0014_patient_family_workspace.sql` | one live appointment per slot (index), `appointments.rebooked_from` and `cancelled_at`, the replaced `adm_set_appointment_status` (a clinic cancellation now frees a future slot), and every `pt_*` / `fam_*` function with its privilege block |
| `db/seed/0004_patient_family.sql` | values on Asha's seeded report (one unreadable) and open slots for Dr Farah (City Clinic, 15:00 to 16:00 India time, next 5 days) and Dr Kiran (online, 18:00 and 18:30, days 2 to 4). Emergency reviews and new invitations are created by the tests and demo flows, so earlier milestones' row counts stay as they were |
| `data/doctors/draft-profiles.json` | the six draft profiles of the v2 prototype, exactly as in `frontend/src/app/proto/doctors.ts` (a unit test keeps them equal); demo only |
| `backend/medbridge/saas/patient.py` | the routes, the API wall, `run` (one function call, refusal to status code), the public directory, Ask MedBridge with the privacy guard |
| `frontend/src/saas/patient/types.ts` | the `PatientApi` interface shared by both adapters, the tab list |
| `frontend/src/saas/patient/http.ts` | `HttpPatient`, the real API adapter |
| `frontend/src/demo-env/pglitePatient.ts` | `PglitePatient`, the demo adapter: the same functions in PGlite, and Ask in the browser with the same guard |
| `frontend/src/saas/patient/PatientWorkspace.tsx` | every patient and family screen |
| `frontend/src/saas/patient/logic.ts` | the privacy guard port, flag rule, India time and local time, booking keys |
| `frontend/src/saas/patient/i18n.ts` | labels in English, Telugu and Hindi; the fixed Ask answers (equal to `patient.py`, unit-tested) |
| `frontend/src/saas/WorkspaceView.tsx` | the shell: the M5 tabs appear only when the server offers the patient API (`profiles()` or `people()` answers) |

## 4. Rules that hold for every database role

- **E1** An invitation stays `invited` until the member accepts; it becomes `active` only with the patient's live `family_sharing` consent covering exactly its scopes (`family_link_guard`, 0003).
- **E2** A part that is not shared comes back as `null`, and the write actions refuse with 403 (`forbidden`). The M1 area routes agree.
- **E3** Changing scopes writes a new consent with exactly the new scopes and withdraws the old one; removing (patient) or leaving (member) revokes the link. The member's next request is refused. A member can never widen their own scopes.
- **E4** A caregiver's booking records their own `telemedicine_consult` consent (`given_by_user_id` is the caregiver). A patient who is not in India (`patients.in_india = false`) cannot be booked for an online consult.
- **E5** Withdrawing a consent ends what depends on it at once (`consent_withdraw_cascade`): links and doctor grants.
- **J1** Exactly one of two people booking the same slot wins: the slot row is locked and must still be `open`, and `appointments_one_live_per_slot` allows one live appointment per slot.
- **J2** `Idempotency-Key` is required. The same key with the same patient, slot and booker returns the same appointment (`replayed: true`); anything else with that key is refused (409).
- **K4** The directory lists only `verified` doctors of active organisations. In `prod`: only real (non-synthetic, non-demo) doctors and organisations. Elsewhere: only synthetic ones, labelled "Verified synthetic test doctor". In `demo` the six draft profiles are added, labelled "Draft profile, pending verification", with no booking button. A doctor under review (Dr Gopal) is never listed and his times are 404.
- Booking creates a doctor grant for the visit (profile, visits, notes, prescriptions, plus reports and medicines unless unticked), valid until 3 days after the visit. Cancelling (patient or clinic) revokes it.
- A clinic cancellation frees a future slot (M4 kept it blocked). The patient can rebook once with the same clinic; the new visit points back at the cancelled one. A confirmed future visit can be moved: it is cancelled and booked again in one step.
- **K5 notice / M3** Access history lists everyone else's reads and changes with plain words (doctor and clinic by name, family by relationship, clinic staff by role, platform admins as the MedBridge platform team), never the person's own actions and never another patient's. Every approved emergency session is listed with its reason, the number of audited reads, and whether another admin reviewed it; the review writes `break_glass.patient_notified`, which shows as "Told you about an emergency review". Email or push delivery of the notice is an adapter for later.

## 5. Ask MedBridge and the privacy guard

`POST /api/v2/patient/ask {question, language}` runs in this order and never sends personal health information to any AI:

1. Emergency phrases (the shared safety check, English, Telugu, Hindi): a fixed "call 108 or 112" answer, no AI.
2. Doses, medicine changes, diagnosis, prescribing: a fixed "ask your doctor or pharmacist" answer, no AI.
3. **Privacy guard** (`patient.is_private`, the same rule as the hosted Ask): a number together with a personal reference (my, I have, your report, నా, मेरा ...), or any identifier the hosted scrubber removes (name, phone, email, ID numbers). Such a question gets a fixed "we kept it private: no AI saw it" answer. No provider is called, no `ai_runs` row is written, and the audit row stores only `{"kind": "private", "ai_used": false}`, never the question.
4. Otherwise: a cited answer from the local MedlinePlus library (FAISS or keyword retrieval on our own server, no external model), labelled "AI, not reviewed by a doctor", with one `ai_runs` row in the `non_personal` lane.

The demo does the same in the browser with the TypeScript port (`logic.isPrivateQuestion`, `askKeyword`).

## 6. API

All patient and family routes need `Authorization: Bearer <access token>`; no `X-MB-Tenant` (the platform tenant is the default).

| Method and path | Who | Notes |
|---|---|---|
| `GET /api/v2/directory/doctors?specialty=&language=` | anyone, no sign-in | `{items, drafts, environment, synthetic_only}`; drafts only in demo |
| `GET /api/v2/directory/doctors/{id}/slots?days=` | anyone | open times from 15 minutes ahead, up to 60 days; 404 for a doctor not listed |
| `GET /api/v2/patient/profiles` | patient | own profiles and dependants, with names |
| `GET /api/v2/patient/{pid}/home` | owner, family | counts and next visit; parts not shared are `null` |
| `GET /api/v2/patient/{pid}/records` | owner, family | reports with values, medicines, signed prescriptions |
| `POST /api/v2/patient/{pid}/reports` | owner, family `manage_records` | `{report_date, lab_name, values: [{name, value_text, unit, ref_low, ref_high, unreadable}]}` |
| `POST /api/v2/patient/{pid}/medicines` | owner, family `manage_medicines` | `{name, schedule}` as written |
| `GET /api/v2/patient/{pid}/consents`, `POST .../consents` | owner | give `health_record_storage` with the newest notice in the chosen language; other purposes are given by booking or inviting |
| `POST /api/v2/patient/consents/{cid}/withdraw` | owner | |
| `GET /api/v2/patient/{pid}/grants`, `POST /api/v2/patient/grants/{gid}/revoke` | owner | doctors with access |
| `GET /api/v2/patient/{pid}/family`, `POST .../family/invite` | owner | `{email, relationship, scopes, is_nri, language}`; the member needs an account |
| `POST /api/v2/patient/family/{lid}/scopes`, `POST .../revoke` | owner (revoke also the member) | |
| `GET /api/v2/patient/{pid}/access-history` | owner | `{events, emergency}` |
| `GET /api/v2/family/people`, `POST /api/v2/family/links/{lid}/accept` | family member | names only once active with `view_summary` |
| `GET /api/v2/patient/{pid}/appointments` | owner, family `view_appointments` | with `can_cancel`, `can_rebook` |
| `POST /api/v2/patient/{pid}/appointments` | owner, family `book_appointments` | `Idempotency-Key` header; `{slot_id, consent, language, reason, share_reports, share_medicines}` |
| `POST /api/v2/patient/appointments/{aid}/cancel` | owner, family `book_appointments` | |
| `POST /api/v2/patient/appointments/{aid}/rebook` | same | `Idempotency-Key`; same body as booking |
| `POST /api/v2/patient/ask` | patient, family | see section 5 |

The M1 routes (`/api/v2/consents`, `/api/v2/family-links`, `/api/v2/grants/{id}/revoke`, `/api/v2/patients/{pid}/...`) still work unchanged.

## 7. How to add or change a patient action

1. Write a new migration (never edit 0014): a `pt_*` function that starts with `pt_need(p, '<area>')`, validates, changes, and ends with `adm_audit(platform_tenant(), '<action>', ...)`. Finish with the privilege block (REVOKE from PUBLIC, GRANT to `mb_app, mb_definer`) and `SELECT mb_meta.apply_definer_exemptions();`. To replace a function another migration created, wrap it in `SET LOCAL ROLE mb_definer; ... RESET ROLE;` (it is owned by `mb_definer`).
2. A new family scope also needs the `family_links.scopes` check and `pt_can`.
3. Add the route in `patient.py`, the method in `types.ts`, `http.ts` and `pglitePatient.ts`, and the screen.
4. Add tests: `backend/tests_saas/test_patient.py` (runs on both owners), `frontend/src/demo-env/pglitePatient.test.ts`, and the e2e spec.
5. A new table needs forced RLS, a `tenant_id`, `apply_definer_exemptions()`, and the backup coverage update (`scripts/review-backup-role.sql` self-check count, `tests_saas/test_backup_coverage.py`, `REVIEW-BACKUPS.md`).

## 8. Tests

| Suite | What it proves |
|---|---|
| `backend/tests_saas/test_patient.py` (29 tests) | walls (definer owners, only `mb_app`, stranger and staff see nothing), records and the unreadable rule, consents and the E5 cascade, access history and emergency notices, F4 revoke, K4 directory in test and prod, the six drafts, booking with consent and a time-bound grant, J1 race, J2 replay, E4 caregiver consent and the India rule, cancel and rebook (including a clinic cancellation), E1 to E3, private questions reach no AI (5 languages and identifier cases), library answers, emergencies |
| `backend/tests_saas/test_admin.py` | M4, with one changed line: a clinic-cancelled future slot is now `open` |
| `frontend/src/saas/patient/logic.test.ts` | privacy guard parity, flags, India and local time across a US DST change, fixed texts equal to Python, drafts equal to the prototype, no em dash |
| `frontend/src/demo-env/pglitePatient.test.ts` | the demo adapter on the real migrations and seed |
| `frontend/src/demo-env/workerDb.test.ts` | the demo database worker protocol (commit, roll back, error messages, concurrent transactions, the demo client on top, a failed start) with a real PGlite |
| `frontend/e2e-saas/saas-m5-patient.spec.ts` | the patient, clinic cancellation and rebooking, Ask, sharing and family view, emergency review, narrow screens; chromium and mobile |

In CI the e2e-saas specs run in their own job, `e2e-saas` (six browsers), since M5: inside the v2 job they pushed it past its 30-minute limit.

Run locally (two PostgreSQL 16 servers, one superuser and one non-superuser owner):

```bash
cd backend
SAAS_TEST_ADMIN_URL=postgresql://postgres@127.0.0.1:55480/postgres python -m pytest tests_saas -p no:cacheprovider
SAAS_TEST_ADMIN_URL=postgresql://owner_t:ci-only-owner@127.0.0.1:55481/postgres python -m pytest tests_saas -p no:cacheprovider
cd ../frontend && npm run build:demo-env && CI=1 npx playwright test -c playwright.saas.config.ts e2e-saas/saas-m5-patient.spec.ts
```

## 9. Demo and preview

Open the demo environment build, press Start demo, then `#/w/patient` (Asha or Ravi) or `#/w/family` (Meena). The single-file preview (`npm run build:preview`) runs the same screens from `file://` with no network.

The demo database (PGlite) runs in a Web Worker (`frontend/src/demo-env/pglite.worker.ts`, protocol in `workerProtocol.ts`, page side `WorkerDb` in `workerDb.ts`). Starting PGlite (initdb, about 2 s) and applying the 14 migrations and 4 seeds (about 1 s) is synchronous WebAssembly; on the main thread it froze the page for several seconds on phones (found as an M2 e2e timeout on the mobile profile in M5). The worker is inlined as a classic `blob:` worker, because Chrome refuses a `blob:` module worker from `file://`. The demo adapters take a `DemoDb` (`db.ts`): a PGlite instance in the unit tests, `WorkerDb` in the browser.

## 10. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| The patient tabs are only Home, Consents, Access history | The server does not offer the patient API (an older API, or `/api/v2/patient/profiles` failed). Check the API version and its log. |
| `must be owner of function ...` while migrating on Render | A later migration replaced a definer-owned function without `SET LOCAL ROLE mb_definer`. See section 7. |
| A booking says the time was just taken | Someone else booked it first (J1), or it starts within 15 minutes. Pick another time. |
| The directory is empty in production | Only verified doctors of real organisations are listed; verify a doctor in the Admin workspace (two platform admins, six checks). |
| A family member sees "not shared with you" | Expected: the patient has not ticked that scope. The patient changes it in Sharing. |
| The demo says "The demo database could not start: the demo database worker failed" | The worker script did not load. In the preview this happens if the worker is built as an ES module (`worker.format` in `vite.config.ts` must stay `iife`). On a site, check the CSP allows `worker-src blob:` (`src/build/csp.ts`). |

## 11. Limitations

- Billing is not active: the fee is shown, nothing is charged; payment orders and real payment adapters are M6.
- The emergency notice is in Access history only (no email or push yet).
- Rebooking keeps the same clinic; a different clinic is a new booking.
- A family member can accept, decline or leave, but not reduce their own scopes (the patient does that).
- Reports read from a PDF or photo stay in the device health tools (on-device OCR, v1.1); only typed, confirmed values are sent to the account here.

## 12. M10 update (2026-12-19, batch build `e9c6b0e`)

**Navigation** (`frontend/src/saas/shell/navConfig.ts`, `NAV_LEVEL1`):

- Patient: **Home**, **Visits**, **Ask AI**, **Records**, **Profile**. Profile holds the account, Family and sharing, and Privacy as rows (no level-2 switch).
- Family: **People**, **Visits**, **Updates**, **Profile**.

**New for the patient**

| What | Where | API |
|---|---|---|
| Prescription PDF with a printed check code and QR (view, download, print); "Withdrawn by the doctor" with the reason, or "Replaced by a newer version" | Records | `GET /api/v2/prescriptions/{rid}/verification` |
| In-app notice "A new prescription is ready" (flag `SAAS_FLAG_RX_PATIENT_NOTIFY`) and a neutral email with a 72-hour sign-in link `/patient.html#rx=<token>` (flag `SAAS_FLAG_EMAIL_NOTIFICATIONS`, only with the `email_updates` consent) | Bell; email | `POST /api/v2/rx-links/redeem` |
| Prescription email setting | Profile > Privacy > Consents | `GET`/`PUT /api/v2/patient/{pid}/rx-email`; stop link `/api/v2/rx-email/optout` |
| Refuse emergency access to my record (also ends access already open) | Profile > Privacy > Who opened my records | `POST /api/v2/patient/emergency-access/{bid}/refuse` |
| The clinic's cancel reason in plain words | Visits | (in the appointment rows) |
| A profile part that could not be opened is named; saving needs the tick "Replace the details that could not be opened with what I type now" | Profile > Edit details, Family tab form | `GET`/`PUT /api/v2/patient/{pid}/profile` (`name_unreadable`, `notes_unreadable`, `replace_unreadable`) |
| Records on this device (v1.1.1 records found in this browser): save the v1.1.1 backup first, then add chosen items with consent, never twice | Privacy > Records on this device, and a notice on Home | `POST /api/v2/patient/{pid}/import` |
| Terms of Use and Privacy Notice (drafts) in EN, TE, HI | Profile, sign-in, landing footer (`welcome.html#terms`, `#privacy`) | none (static) |
| Fresh identity check (step-up) before export, consent changes, family sharing changes and revoking a doctor's access | as before | `403 step_up_required`, then `/api/v2/auth/reauth/*` or passkey reauth |
| Optional passkeys and Continue with Google (only when the owner turns the flags on) | Sign-in, account area "Sign-in and calendar" | [ARCHITECTURE.md](ARCHITECTURE.md) section 13.3 |

**For family members**: prescription email goes to the patient only, never to family members; they see prescriptions in Records only with the `view_prescriptions` scope.

**Tests added in M10** (besides those in section 8): `backend/tests_saas/test_m10_final_profile_unreadable.py`, `test_m10_final_legacy_audit.py`, `test_m10_legacy_import.py`, `test_m10_rx_notify.py`, `test_m10_stepup.py`; `frontend/src/saas/patient/profileUnreadable.test.ts`, `src/saas/legacy/v1Device.test.ts`, `src/saas/clinical/rxNotify.test.ts`; Playwright `frontend/e2e-saas/saas-m10-p2-patient.spec.ts`, `saas-m10-legacy.spec.ts`, `saas-m10-final-ui.spec.ts`, review `frontend/e2e-review/rx-notify.spec.ts`, `legacy-audit.spec.ts`.

**Still true from section 11**, with one update: emergency access notices are no longer only in Access history; the patient can now refuse a request from there.
