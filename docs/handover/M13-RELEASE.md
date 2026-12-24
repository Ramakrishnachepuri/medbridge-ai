# M13 release: prepared, not deployed

Status on 2026-12-23 (CST): M13 is **prepared on branch `saas-m13` and not deployed**. Production still runs
`2559d13` (branch `saas-production`, the M12 nav fix release). Nothing in this page has been done in production.
Every step below waits for the owner's written approval of the release candidate SHA and a window.

- **Release candidate SHA: `14f479f`** (branch `saas-m13`). Three consecutive green CI runs on this commit:
  CI #260 (run 51459187630), #261 (run 51462722703), #262 (run 51466468622), each 27/27 jobs (six browsers), 8155 tests passed from the job logs, 0 failed, flaky or
  skipped (baseline 8035 on `2559d13`). Branch `saas-m13-docs` (parent `14f479f`) adds only `docs/handover/` and the
  local demo harness (`frontend/e2e-demo`, `scripts/demo`; neither runs in CI nor ships) and is merged into the
  release after approval.
- Full local end-to-end demo (2026-12-23): 14 of 14 journeys passed, 77 screenshots, M13-END-TO-END-DEMO.pdf
  (89 pages) in the release package.
- Base: production `2559d13`. `frontend/src/app/**` (the v1.1.1 records app) is identical to `2559d13`.
- One consolidated release, $0 only (free plans, no paid services or credits).

## 1. What M13 adds

| Item | What | Where |
|---|---|---|
| Two-admin doctor verification fix | Approving a Work with Us application no longer verifies the doctor on one admin's decision: the doctor starts under review; two different platform admins verify through the existing checks (one records the checks, a different one verifies). New insert guard refuses a verified doctor row from any request | migration 0053 |
| Blueprint fix | `render.production.yaml` no longer pins `SAAS_FLAG_GOOGLE_SIGNIN` off: the flag, redirect URI, client id and secret are `sync: false` (owner-set together). Guard test in `backend/tests_render` | `render.production.yaml` |
| Post-production checks | `scripts/prod/post-production-checks.sh` has `EXPECT_GOOGLE=off` (default) or `EXPECT_GOOGLE=on` | `scripts/prod/` |
| Email preparation | Resend adapter proved end to end against a local fake; owner steps in [EMAIL-RESEND-SETUP.md](EMAIL-RESEND-SETUP.md). Production keeps `SAAS_EMAIL_SENDER=none` | backend |
| Google-first doctor and clinic onboarding | "Apply with Google" on Work with Us / Partner with Us creates an applicant account with no role; onboarding workspace (draft, send, status timeline) in English, Telugu and Hindi; sending stores the ordinary pending application | migration 0054, flag `SAAS_FLAG_PROFESSIONAL_ONBOARDING` |
| Supporting documents | PDF, JPEG or PNG (checked by their own first bytes), 2 MB each, 5 per kind, encrypted with the field key (AES-256-GCM), fixed after sending; a platform admin with the authenticator opens them, each opening audited | migration 0055 |
| Sample-data preview | Read-only look at a doctor's day or a clinic's queue with made-up people, before approval; no server call | frontend |
| Landing refinements | Claims match what production does today; shorter phone page | frontend |
| Gate fixes (2026-12-23) | 0053/0055 replace definer functions as `mb_definer` (non-superuser owner); file upload sends the file's bytes (WebKit); Applications card shows onboarding lists in words; availability times no longer cut off | see the regression report |

Migrations 0053, 0054, 0055 are **additive**: new functions, one new trigger on `doctors`, two new tables
(`onboarding_drafts`, `onboarding_documents`), two new nullable columns (`mb_auth.google_oidc_states.intent`,
`onboarding_applications.user_id`). No existing row is updated or deleted.

## 2. Switches (flags) and their production values

| Switch | Production value | Notes |
|---|---|---|
| `SAAS_FLAG_PROFESSIONAL_ONBOARDING` (new) | `off` (pinned in `render.production.yaml`) | On only by a separate written owner decision |
| `SAAS_FLAG_GOOGLE_SIGNIN` | owner-set, `sync: false` (on in production since the M12 owner test) | Google never gives a role and never skips the authenticator |
| `SAAS_GOOGLE_SIGNIN_REDIRECT_URI`, `SAAS_GOOGLE_CLIENT_ID`, `SAAS_GOOGLE_CLIENT_SECRET` | owner-set, `sync: false` | Set or empty together with the flag |
| `SAAS_FLAG_DOCTOR_APPLICATIONS`, `SAAS_FLAG_CLINIC_APPLICATIONS` | `off` | unchanged |
| `SAAS_FLAG_PUBLIC_REGISTRATION`, `SAAS_FLAG_REAL_PATIENT_ONBOARDING` | `off` | unchanged; stay off until separately approved |
| `SAAS_EMAIL_SENDER` | `none` | Resend only after the owner steps and approval |
| Passkeys, Google Calendar, Google Meet, Rx notify, email notifications, Rx public verify, Resend webhooks | `off` | unchanged |

## 3. Resend (owner, when approved)

Follow [EMAIL-RESEND-SETUP.md](EMAIL-RESEND-SETUP.md): account on the free plan, DNS for `mail.rsprsai.com`,
a sending-only API key, review first, then production Environment values with **Save only**. Never a Blueprint
sync (the Blueprint pins `SAAS_EMAIL_SENDER` to `none`). Confirm the free limits at signup.

## 4. Blueprint rule

Never run a Blueprint sync on the production workspace as part of this release. The code deploy needs none.
With M13 a sync no longer resets Google (all four Google keys are `sync: false`), but it would still reset any
switch the owner changed by hand that the Blueprint pins (for example `SAAS_EMAIL_SENDER`).

## 5. Deploy order (only after written approval of the release SHA and a window)

1. **Backup**: one encrypted backup with the backup role ([PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md));
   note the table count.
2. **Neon snapshot** of the production database; note its time.
3. **Branch**: `saas-production` fast-forward from `2559d13` to the approved release commit (code `14f479f`;
   main, tags and DNS untouched).
4. **API** (`medbridge-saas-api`): Manual Deploy of the latest commit. The start command runs
   `python -m medbridge.saas.migrate`, which applies **0053, then 0054, then 0055** (each once, in one transaction
   each). Wait for Live.
5. **Web** (`medbridge-web`): Manual Deploy, clear build cache. Wait for Live.
6. **Checks**: `EXPECT_GOOGLE=on bash scripts/prod/post-production-checks.sh` (Google is on in production), plus
   `/api/v2/auth/options`: registration off, patient onboarding off, `professional_onboarding` false.
7. **Owner check**: platform admin sign-in with the authenticator; Doctor checks still require two different
   admins.

The owner's step-by-step plan for that day is kept outside the repository (LIVE-VERIFY-M13.md in the release
package), one step per message, with every new switch off.

## 6. Rollback

- **Code**: Render rollback of both services to `2559d13` (API first, then web), or move `saas-production` back to
  `2559d13` and deploy. `frontend/src/app` is the same in both, so device records are unaffected.
- **Database**: migrations 0053 to 0055 are additive and stay in place on a code rollback. Confirmed on a local
  copy (section 6a): no down script is needed. Never drop the M13 tables or restore the backup over live data
  without the owner's written decision.
- If the API refuses to start after a deploy, roll back the code first, then investigate from the logs.

## 6a. Rollback check (done 2026-12-23, local copy, synthetic data)

Code-only rollback from 14f479f to 2559d13 after 0053 to 0055 is safe; no down script. Fresh PostgreSQL 16
cluster, owner NOSUPERUSER NOBYPASSRLS; 2559d13 migrated to 0052, 14f479f to 0055, M13 rows added (a draft, two
sealed documents, an approved application with an under_review doctor).

- 2559d13 migrate over 0055: no-op. 2559d13 API in production mode: starts (prod_guard role guard, no synthetic
  users, restore gate, local sign-in safeguards); `/api/v2/health` 200 database ok; `/auth/options` same as at
  0052. `scripts/prod/rls-check.sql`: all PASS. `review-backup-role.sql` covers the new tables (run it once after
  the M13 migrations).
- 2559d13 tests_saas subset (auth, admin, verification, applications, patient, clinical records, cross-tenant,
  RLS, role guard, bootstrap) on a 0055 schema: 242 tests, 232 passed, 10 failed; roles, production sign-in,
  backup coverage and restore data rights: 55 of 55 passed. All 10 are test pins that
  14f479f already updated (cross-tenant x8 for onboarding_documents with no API grant, patient directory set-up
  under a request context, and the old "approval verifies" assertion); no runtime path fails.
- 0053 guard: the 2559d13 single-admin approval (flag off in production) still completes; the doctor starts
  under_review and 2559d13's two-admin verification verifies it (1 extra test passed).
- While on 2559d13: M13 drafts and documents stay sealed and unused; nothing is lost; rolling forward again needs
  no migration step. If a doctor was approved during the M13 window, verify them through the two-admin flow.

## 7. Known limitations

- Telugu and Hindi texts (landing and onboarding) need a human translator's review before real applicants.
- Documents are kept as ciphertext in PostgreSQL (no object storage): fine for a small pilot on the Neon free
  tier (2 MB x 5 per kind); revisit before volume grows.
- WebKit and iPhone cannot run in the development sandbox; their proof is CI.
- The local end-to-end demo (`scripts/demo/capture.sh`) is not part of CI.
