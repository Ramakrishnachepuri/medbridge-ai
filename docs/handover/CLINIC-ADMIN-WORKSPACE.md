# Clinic admin workspace

> Synthetic data only. Billing is not active: no card, UPI or bank details are collected anywhere; refunds are test-mode only. Nothing here is a claim of HIPAA, DPDP, ABDM or clinical compliance.

Page: `admin.html` (the clinic view; the review build also serves `clinic-admin.html`, which forwards to `admin.html#clinic`). Code: `frontend/src/saas/admin/` (`AdminWorkspace.tsx`, `ClinicInsights.tsx`, `http.ts`, `adText.ts`, `actionWords.ts`), `backend/medbridge/saas/admin.py`, migrations 0013 (clinic and admin workspace), 0016, 0022, 0027, 0028, 0035. Internals (data model, permission matrix, adapters): [ADMIN-WORKSPACE.md](ADMIN-WORKSPACE.md). Synthetic review account: `clinic.admin@example.test`.

## 1. Who uses it

| Role (membership) | Sees |
|---|---|
| Clinic admin (`tenant_admin`) | Everything below |
| Front desk (`front_desk`), doctor's assistant (`doctor_assistant`) | Home, Appointments, Doctors, Schedules, Clinic details |
| Billing admin (`billing_admin`) | Home, Appointments, Doctors, Clinic details, Payments and plan, Reports |
| Clinic auditor (`auditor` in a clinic) | Home, Appointments, Doctors, Activity log |

From `frontend/src/saas/shell/navConfig.ts` (`NAV_DEFS.clinic_admin`, the `roles` lists). This only decides what the screen offers; the server checks every call against `role_permissions` and row level security. Staff always need a second factor (`aal2`). Nobody in this workspace sees a patient's name, reason for visit or notes: front desk lists show time, doctor, mode, status and token only, and report counts from 1 to 4 show as `<5`.

## 2. Navigation (level 1)

`NAV_LEVEL1.clinic_admin`: **Home**, **Appointments**, **Team** (Doctors | Staff), **Schedules**, **Settings** (Clinic details, Payments and plan, Reports, Activity log). A group whose tabs are all hidden by role disappears; a group with one visible tab shows that tab itself.

| Screen | What you do there | API |
|---|---|---|
| Home | Today's numbers and Needs attention; since M10 also no-shows today and open times left today | `GET /api/v2/admin/overview` (`no_show_today`, `open_today`) |
| Appointments | Day chips, doctor filter; Check in (token), No-show, Cancel with a reason | `GET /api/v2/admin/queue`, `GET /api/v2/admin/appointments`, `POST /api/v2/admin/appointments/{aid}/check-in`, `POST .../status` |
| Team > Doctors | Doctor profiles (council, registration), Send for checks, Pause or resume at this clinic | `GET /api/v2/admin/doctors`, `PUT .../profile`, `POST .../submit`, `POST .../pause` |
| Team > Staff | Invite staff, pause or reactivate, withdraw an invitation, reset a staff member's sign-in | `GET /api/v2/admin/members`, `POST /api/v2/admin/members/invite`, `POST .../members/{mid}/status`, `POST .../invitations/{iid}/revoke`, `POST /api/v2/admin/staff/{uid}/reset-sign-in` (with registration on) |
| Schedules | Doctor chips, weekly hours, days off, generate open times for 4 weeks, block a slot | `GET`/`POST /api/v2/admin/schedules`, `PUT .../{sid}`, `POST .../exceptions`, `DELETE .../exceptions/{eid}`, `POST .../generate`, `POST /api/v2/admin/slots/{sid}/block` |
| Settings > Clinic details | Address, hours, fee, modes, token prefix | `GET`/`POST /api/v2/admin/clinics`, `PUT .../{cid}` |
| Settings > Payments and plan | Plan, limits, payments (provider references only), test-mode refund with a fresh code | `GET /api/v2/admin/subscription`, `GET /api/v2/admin/billing/payments`, `POST /api/v2/admin/payments/{pid}/refund` |
| Settings > Reports | Visit and consultation counts over time, no patient names | `GET /api/v2/admin/analytics` |
| Settings > Activity log | Who did what and when; check the chain is intact; download | `GET /api/v2/admin/audit`, `.../audit/verify`, `.../audit/export` |
| Request a feature | Ask the platform team for a feature | `GET`/`POST /api/v2/admin/feature-requests` |

## 3. M10 changes

- **Cancel with a reason**: a clinic cancel needs one of five fixed reasons (`doctor_unavailable`, `clinic_closed`, `patient_asked`, `emergency`, `other`; `admin.py` `CANCEL_REASONS`). It is audited and the patient sees the reason in plain words.
- **No-show and open counts** on Home (migration 0035, `adm_overview`).
- **Pause a doctor at this clinic** (clinic admin only, never from the platform tenant; `adm_doctor_pause`): a paused doctor is not listed or bookable at that clinic (`pt_listed` checks `paused_at`). Resume undoes it. Audited.
- **Layout**: the eight old tabs became five level-1 items; shared buttons wrap long labels instead of cutting them (44 px minimum kept); 14 px minimum text; the activity log words are in English, Telugu and Hindi (`admin/actionWords.ts`).

## 4. Rules worth knowing before you change anything

- The organisation for every call comes from the `X-MB-Tenant` header; a group admin with `subtree` scope picks the clinic in the Organisation menu.
- Refunds and staff sign-in resets need a fresh authenticator code (`app.step_up`), as do other sensitive staff actions.
- Strings: `admin/adText.ts` and `admin/i18n.ts`; EN, TE and HI for every new string, no dashes (`src/saas/i18nParity.test.ts`).
- Adapters: staff invitation email uses `SAAS_EMAIL_ADAPTER` (`mock` outside production; production fails closed), refunds `SAAS_PAYMENT_ADAPTER` (`mock` only). See [ADMIN-WORKSPACE.md](ADMIN-WORKSPACE.md) section 5.

## 5. Tests

| Layer | Files |
|---|---|
| Backend | `backend/tests_saas/test_admin.py`, `test_admin_security.py`, `test_m10_final_gaps.py` (cancel reason, counts, pause) |
| Frontend | `frontend/src/saas/admin/*.test.ts` (`admin.test.ts`, `admin2b.test.ts`, `clinicForm.test.ts`, `actionWords.test.ts`), `src/saas/gaps.test.ts` |
| Playwright | `frontend/e2e-saas/saas-m4-admin.spec.ts`, `saas-m10-p2-admin.spec.ts`, `saas-m10-final-gaps.spec.ts`, `saas-m10-p2-phone-audit.spec.ts` |

## 6. Known limits

- No live payment provider; refunds are test mode only.
- The record retention API exists (`PUT /api/v2/clinic/retention`, `POST /api/v2/clinic/records/{kind}/{rid}/keep` in `restore.py`) but no screen calls it yet.
- Registration invites (`POST /api/v2/admin/registration-invites`, with `SAAS_FLAG_PUBLIC_REGISTRATION=invite`) have no screen in this workspace yet.
- Telugu and Hindi texts are AI-written and need a human review before real patients.
