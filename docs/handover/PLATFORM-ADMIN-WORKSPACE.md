# Platform admin workspace

> Synthetic data only. Nothing here is a claim of HIPAA, DPDP, ABDM or clinical compliance. Doctor checks in MedBridge are a record of checks two admins made; they are not an official registration service.

Page: `admin.html` (the platform view; the review build also serves `platform-admin.html`, which forwards to `admin.html#platform`). Code: `frontend/src/saas/admin/AdminWorkspace.tsx` and `http.ts`, `backend/medbridge/saas/admin.py`, `app.py` (emergency access requests), migrations 0001, 0003, 0008, 0013, 0016, 0035. Internals: [ADMIN-WORKSPACE.md](ADMIN-WORKSPACE.md). Synthetic review account: `platform.admin1@example.test` (the seed also has `platform.admin2@example.test` for two-person rules).

## 1. Who uses it

| Role (membership in the platform tenant) | Sees |
|---|---|
| Platform admin (`platform_admin`) | Everything below |
| Platform support (`platform_support`) | Home and Doctor checks |
| Platform auditor (`auditor` in the platform tenant) | Home, Doctor checks, Activity log |

From `NAV_DEFS.platform_admin` in `frontend/src/saas/shell/navConfig.ts`. The server checks every call. Platform staff always need a second factor, and every change asks for a fresh code.

## 2. Navigation (level 1)

`NAV_LEVEL1.platform_admin`: **Home**, **Organisations**, **Doctor checks**, **Emergency access**, **Settings** (Platform settings, Platform team, Activity log).

| Screen | What you do there | API |
|---|---|---|
| Home | Numbers across clinics, Needs you | `GET /api/v2/admin/overview` |
| Organisations | List clinics, groups and solo practices; add one (a solo practice asks whether the doctor manages it); suspend or reactivate | `GET`/`POST /api/v2/admin/tenants`, `POST /api/v2/admin/tenants/{tid}/status` |
| Doctor checks | Waiting and Done lists; record checks; a **second, different** admin approves with a code; suspend or reject | `GET /api/v2/admin/doctors?stage=waiting` or `stage=done`, `GET /api/v2/admin/doctors/{did}/checks`, `POST .../verification-checks`, `POST .../verify`, `POST .../status` |
| Emergency access | Requests with reason and time limit; approve as the second admin with a code; end; review afterwards and tell the patient; see a patient's refusal | `POST /api/v2/break-glass`, `POST /api/v2/break-glass/{bid}/approve`, `GET /api/v2/admin/break-glass`, `POST .../{bid}/end`, `POST .../{bid}/review` |
| Settings > Platform settings | Database feature flags, each change with a fresh code | `GET /api/v2/admin/flags`, `PUT /api/v2/admin/flags/{key}`, `DELETE /api/v2/admin/flags/{key}` |
| Settings > Platform team | Platform admins, support and auditors | `GET /api/v2/admin/members`, invitations as in the clinic workspace |
| Settings > Activity log | Every action on the platform; chain check; download | `GET /api/v2/admin/audit`, `.../audit/verify`, `.../audit/export` |
| Feature requests | What clinics asked for | `GET /api/v2/admin/feature-requests` |

## 3. M10 changes

- **Doctor checks split into Waiting and Done** (`stage` filter in `admin.py`, `DOCTOR_STAGE`).
- **Patients can refuse emergency access** (`POST /api/v2/patient/emergency-access/{bid}/refuse`, migration 0035). Refusal also ends access already open; it is audited and shown here.
- **Emergency access** is the new name of "Break glass"; Platform team moved into Settings; six old tabs became five level-1 items.

## 4. Platform settings: two kinds of switch

1. **Database feature flags** (this screen): rows of table `feature_flags`, changed here with a fresh code and audited. Seeded keys include `scribe.enabled`, `ai.ask.personal`, `family.nri`, `abdm.enabled`, `demo.role_switcher` and `adapter.*` entries (`db/migrations/0001_core_schema.sql`, 0013, 0016).
2. **Environment flags** (`SAAS_FLAG_*` and friends): set only in the Render environment by the owner, never from this screen. They decide whether whole features (Google sign-in, passkeys, Calendar, Meet, prescription email, public check) exist at all. See [SAAS-ENV.md](SAAS-ENV.md).

## 5. Rules worth knowing before you change anything

- Two-person rules (doctor verification, emergency access approval) are enforced in the database functions, not only on the screen: the same admin cannot be both people.
- Emergency access is time-limited (at most 60 minutes after approval, a CHECK in `break_glass_sessions`), the approver must differ from the requester (row level security policy `bg_approve` and a CHECK), it is audited and reviewed afterwards, and the patient can refuse it.
- The activity log is append-only with a hash chain; "check intact" recomputes it. A rewritten tail is only detectable with an anchor kept outside the database (`python -m medbridge.saas.audit_verify --anchor ID:HEX`).
- Production has a D5 option for a read-only "MedBridge Verification Clinic" used by post-production checks; it is off unless the owner approves ([PRODUCTION-VERIFICATION-ACCOUNTS.md](PRODUCTION-VERIFICATION-ACCOUNTS.md)).

## 6. Tests

| Layer | Files |
|---|---|
| Backend | `backend/tests_saas/test_admin.py`, `test_admin_security.py`, `test_m10_final_gaps.py` (Waiting and Done, refusal), `test_audit_immutability.py` |
| Frontend | `frontend/src/saas/admin/*.test.ts`, `src/saas/emergencyAudit.test.ts`, `src/saas/gaps.test.ts` |
| Playwright | `frontend/e2e-saas/saas-m4-admin.spec.ts`, `saas-m10-p2-admin.spec.ts`, `saas-m10-final-gaps.spec.ts` |

## 7. Known limits

- No real registration-body lookup for doctor checks; admins record what they checked.
- Telugu and Hindi texts are AI-written and need a human review before real patients.
