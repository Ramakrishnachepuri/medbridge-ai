# M15 release: invite-only pilot (prepared, not deployed)

Status on 2026-12-24 (CST): M15 is **prepared on branch `saas-m15` and not deployed**. Production still runs `14f479f`
(`saas-production`). M15 is built on the M14 candidate `ab2e503` (never deployed on its own), so deploying M15 also
deploys every M14 change ([M14-RELEASE.md](M14-RELEASE.md)). Every production step waits for the owner's written
approval of the release SHA and a window.

Goal (owner, 2026-12-24): open the full existing app to a small INVITE-ONLY pilot (the owner's family, friends and
family doctor). Not a commercial launch. Owner decision 12:08 CST: the pilot starts with SAMPLE medical records
only; real health information is a later decision (the outstanding requirements are kept in the release package,
REAL-DATA-REQUIREMENTS.md). MedBridge does not claim HIPAA, DPDP, ABDM or clinical compliance.

- `frontend/src/app/**` (the v1.1.1 records app) is identical to `2559d13`.
- **One migration: `0056_m15_pilot_and_two_admin_clinic.sql`** (section 4). Rollback stays code only (section 5).
- $0 only (free plans).

## 1. What M15 changes

| Item | What | Where |
|---|---|---|
| Invite-only pilot | `SAAS_FLAG_INVITE_PILOT` (production only, off, pinned off) with `SAAS_PILOT_ALLOWED_EMAILS` and an optional `SAAS_PILOT_UNTIL` (no 24-hour limit). Only listed addresses can create an account: patient or family member (email and password with the emailed 6-digit code, or Continue with Google), doctor or clinic applicant (Apply as a doctor / clinic with Google; the professional onboarding workspace opens for the list only), or a member invited by a clinic admin. An address not on the list gets the same 202 answer as a listed one and no email (the answer never tells whether an address is listed); a Google account not on the list gets the existing "not open" answer. After the end date no new account is made. Public registration and real patient onboarding stay OFF | `flags.py`, `accounts.py` |
| Pilot accounts are real | A pilot account is not synthetic and is marked in `mb_auth.pilot_accounts` (kind patient, staff or applicant) | `accounts.py`, 0056 |
| Pilot notice | Before any workspace opens, a pilot account reads and accepts the notice (English, Telugu, Hindi): invite-only pilot; please use sample information only, not your real medical records, for now; not a medical service, do not rely on it for emergencies; AI features are off; data can be exported or deleted on request. The version (`pilot-2026-12-24`) and time are recorded, audit `pilot.notice_accept`. Until then every workspace route answers 403 `pilot_notice_required` | `pilot.py`, `app.py` (context), `frontend/src/saas/shell/PilotNotice.tsx`, `pilotText.ts` |
| AI off for real accounts | For any non-synthetic account the scribe (transcript, audio transcript, note draft), the prescription suggestion and the doctor's reference assistant answer 403 `ai_pilot_off` ("AI features are not available during the pilot"); the patient's Ask MedBridge answers `kind: pilot_unavailable` in the person's language (emergency guidance still answers). Nothing is read for AI, no `ai_runs` row is written and no provider is called (test patches the providers to fail) | `pilot.py`, `clinical.py`, `patient.py`, `DoctorWorkspace.tsx` |
| Revoke a pilot account | Platform admin, Pilot accounts, Revoke (fresh authenticator code): status suspended, sessions, known browsers and open sign-in flows ended, audit `pilot.revoke`. Records stay (export or deletion on request through the data rights routes) | `pilot.py`, `admin/Applications.tsx` (PilotAccounts) |
| Test-window patient cleanup (M14 pending) | The same list shows M14 sign-up test-window patients (synthetic accounts on production that are not verification accounts) as Test account; Revoke closes them. `cleanup-onboarding-test.sql` still handles applicants and now also removes a clinic first approval (0056) | `pilot.py`, `scripts/prod/cleanup-onboarding-test.sql` |
| Staff invitations through Resend (M14 pending) | On production, Members, Invite sends through the Resend sender (no `SAAS_EMAIL_ADAPTER`), in English, Telugu or Hindi (`lang` in the request; default English). A person with no account gets a single-use link (expires with the invitation, at most 7 days) that creates a roleless account even with public registration off; they then accept the invitation for the role. A person with an account is told to sign in and open Invitations. With the pilot on, an address not on the list is refused (422 `pilot_not_listed`) and the invitation is withdrawn | `admin.py`, `accounts.py` (`member_invite`), `mailer.py` (`member_invite*`) |
| Two-admin clinic approval (M14 pending) | A clinic application needs two different platform admins: the first Approve records a first approval (`application.first_approve`, no clinic and no role yet; the list shows it), the same admin cannot give the second, a different admin approves. The database refuses a one-admin clinic approval. Doctor applications are unchanged (two admins verify the doctor, 0053) | 0056, `applications.py`, `admin/Applications.tsx` |
| Google Calendar and Meet | No code change: built and off. Enable-able at $0 with the owner steps (release package OWNER-STEPS-M15.md, section C) | `integrations/gcal.py`, `scheduling.py` |

`/api/v2/auth/options` gains `invite_pilot` (true only while the pilot is open; never the list). New routes:
`GET /api/v2/me/pilot`, `POST /api/v2/me/pilot/accept`, `GET /api/v2/admin/pilot/accounts`,
`POST /api/v2/admin/pilot/accounts/{uid}/revoke`. `POST /api/v2/admin/members/invite` takes an optional `lang`.

## 2. New environment values (API service only)

| Key | Production value | Notes |
|---|---|---|
| `SAAS_FLAG_INVITE_PILOT` | `off` (pinned in `render.production.yaml`) | owner sets `on` in the dashboard, Save only, never a Blueprint sync |
| `SAAS_PILOT_ALLOWED_EMAILS` | not set (`sync: false`) | required and non-empty with the pilot on |
| `SAAS_PILOT_UNTIL` | not set (`sync: false`) | optional end date, ISO time with a zone |

Details in [SAAS-ENV.md](SAAS-ENV.md). Everything else is unchanged.

## 3. Deploy order (only after written approval of the release SHA and a window)

1. Backup with the backup role ([PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md)); note the table count (90).
2. Neon snapshot of the production database; note its time.
3. `saas-production` fast-forward from `14f479f` to the approved commit.
4. API: Manual Deploy. `migrate` applies 0056 (two new tables: 92). Wait for Live.
5. Web: Manual Deploy, clear build cache. Wait for Live.
6. Checks: `EXPECT_GOOGLE=on EXPECT_EMAIL=on bash scripts/prod/post-production-checks.sh`.
7. Pilot flags only after the owner's decision (release package OWNER-STEPS-M15.md).

## 4. Migration 0056

- `mb_auth.pilot_accounts` (user, kind, added, notice version, accepted, revoked); grants to `mb_auth` only.
- `mb.onboarding_application_approvals` (`tenant_id` = the platform tenant like `onboarding_applications`, RLS on and forced, no API grant; read and written only through
  `application_first_approve()` and `application_first_approvals()`, both platform admin + aal2, the first also step-up).
- `application_approve()` replaced (as `mb_definer`, like 0053): a clinic needs a first approval by a different admin;
  doctor path unchanged. Additive only: no existing row is changed or removed.

## 5. Rollback

- **Code only** (no database step is needed for safety): Render rollback of both services to `14f479f` (API first,
  then web), or `saas-production` back to `14f479f` and deploy. Set `SAAS_FLAG_INVITE_PILOT=off` first
  (`14f479f` ignores it; pilot accounts keep signing in, so revoke them if the pilot must stop).
- With 0056 in place, `14f479f` (and `ab2e503`) call `application_approve()` with the same signature: doctor
  applications behave as before; a **clinic application cannot be approved** (the database refuses it with a clear
  message) until M15 is deployed again. No clinic is ever approved by one admin.
- The old code ignores the two new tables. Pilot notice and AI blocks are code: on `14f479f` a pilot account sees no
  notice, the scribe stays unavailable on production (no simulation, no provider), and the patient Ask library (local
  search over cached MedlinePlus text, no external provider) answers again.
- A full schema rollback (dropping the tables, restoring 0052's `application_approve`) is not needed and is not
  scripted; the Neon snapshot from step 2 is the last resort.

## 6. Known limitations

- Telugu and Hindi texts (pilot notice, invitation email, AI message) need a human translator review.
- The admin's Reset sign-in screen still has no language choice (the API accepts `lang`; the email follows the
  account language). Documented, not built in M15 (owner, deploy today).
- The pilot notice is enforced on workspace routes; the applicant onboarding pages show it in the web app.
- The doctor's reference assistant shows the API's English "not available during the pilot" message.
- A Google OAuth app in Testing status expires Calendar refresh tokens after 7 days (doctors reconnect weekly).

## 7. Release candidate

The head of `saas-m15` that contains this section; SHA and its three CI runs are reported with the approval request
(release package LIVE-VERIFY-M15.md and PILOT-STATUS.md).
