# M14 release: prepared, not deployed

Status on 2026-12-24 (CST): M14 is **prepared on branch `saas-m14` and not deployed**. Production still runs
`14f479f` (branch `saas-production`, the M13 release with Resend email). Nothing in this page has been done in
production. Every production step waits for the owner's written approval of the release candidate SHA and a window.

- **Release candidate SHA and CI**: see section 8 (filled in when three consecutive CI runs on one commit are green).
- Base: production `14f479f`. `frontend/src/app/**` (the v1.1.1 records app) is identical to `2559d13` and `14f479f`.
- **No database migration.** M14 changes code, templates, scripts and docs only; the schema stays at 0055.
  Rollback stays code only.
- One consolidated release, $0 only (free plans, no paid services or credits).

## 1. What M14 changes

| Item | What | Where |
|---|---|---|
| Forgot password, the right email per role | The owner's production platform admin got "ask your clinic admin". Now every `requires_mfa` role gets its own email with no code and no link: `reset_platform_admin` (ask another MedBridge platform admin; else the owner's documented recovery), `reset_clinic_admin` (another admin of the clinic or organisation; else the MedBridge team), `reset_platform_team` (auditor, support: a platform admin), `reset_staff` (doctor and other clinic staff: the clinic admin). Patients and family members keep the working 6-digit code (10 minutes) and link (15 minutes); a Google-linked account is told Google still works. Root cause and the full list in [RECOVERY.md](RECOVERY.md) | `backend/medbridge/saas/accounts.py`, `mailer.py` |
| Enumeration-safe screens and answer | Same JSON, status and message for every address ("If an account uses this email, we sent instructions to it."); the email is sent after the answer (background task) and every path does the same hashing work, so the response time no longer tells a known address from an unknown one. The screens promise no code, link or time; the code entry is "My email has a code" | `accounts.py`, `frontend/src/saas/auth/authText.ts`, `AuthScreens.tsx` |
| English, Telugu and Hindi recovery emails | Reset code, Google variant, the four staff variants, recovery requested, recovery code, account changed, and the admin-sent `staff_reset` link. The page language goes with the request; the admin-sent link uses the person's account language. Telugu and Hindi need a human translator review before real users | `mailer.py` |
| Platform admin break-glass | `python -m medbridge.saas.bootstrap recover-platform-admin` (owner terminal only, owner database URL, typed confirmation and reason): removes the password, authenticator and passkeys, ends every session, prints a single-use 24-hour setup link once, audit `platform.break_glass_reset`; the authenticator must be added again. Steps in [RECOVERY.md](RECOVERY.md) section 3 | `backend/medbridge/saas/bootstrap.py` |
| Onboarding allow-list and auto-off window | `SAAS_ONBOARDING_ALLOWED_EMAILS` and `SAAS_ONBOARDING_UNTIL` for `SAAS_FLAG_PROFESSIONAL_ONBOARDING` (section 2). An Apply with Google that is refused (not on the list, or the window is over) answers `applications_closed` and the screen says "Online applications are not open for this account right now." in English, Telugu or Hindi, never why and never the invitation line | `backend/medbridge/saas/flags.py`, `accounts.py` |
| Landing page | The health disclaimer banner and emergency line are removed from the public landing footer (owner decision). Health screens, Ask MedBridge answers and medical information keep theirs | `frontend/src/saas/landing/` |
| Cleanup after an onboarding test | `scripts/prod/cleanup-onboarding-test.sql`: dry run by default, removes only the listed test applicant accounts, their drafts, documents and applications; keeps every audit row | `scripts/prod/` |
| Post-production checks | `EXPECT_EMAIL=on` (password reset on with Resend), `EXPECT_ONBOARDING=on` (an open window must publish `professional_onboarding_until`), check 12b (no window published while off) | `scripts/prod/post-production-checks.sh` |
| Second platform admin (owner approved 2026-12-24) | `python -m medbridge.saas.bootstrap add-platform-admin --email ... --name ... --base-url https://medbridge.rsprsai.com [--lang en\|te\|hi] --confirm "add a second platform admin"` (owner terminal, owner database URL). Only while exactly one platform admin exists and the address has no account; no @example.test. Creates the account with the platform_admin role and no password, a single-use 24-hour setup link (SHA-256 hash only) sent through the Resend sender when the terminal has it set up and printed once either way, audit `platform.add_admin` (domain and whether emailed; never the link or address). The new admin must add an authenticator before any screen. Setup email in English, Telugu and Hindi. With two admins the two-admin doctor verification (0053) can finish on production | `backend/medbridge/saas/bootstrap.py`, `mailer.py` |
| Patient sign-up test window (gated) | `SAAS_FLAG_PATIENT_SIGNUP_TEST` (production only, off, pinned off). With `SAAS_ONBOARDING_ALLOWED_EMAILS` and `SAAS_ONBOARDING_UNTIL` (both required, at most 24 hours) ONLY the listed addresses can create a patient account: email and password with the emailed 6-digit code (Resend), or Continue with Google. Accounts are marked as test accounts (is_synthetic). Every other address gets the usual "not open" answer; a known address gets the neutral answer and an "already have an account" email; the existing sign-up rate limits apply; the routes close while running when the end time passes. Real patient onboarding stays OFF. `auth/options` gains `patient_signup_window` (true only inside the window, never the list); the sign-in page then offers Create an account | `flags.py`, `accounts.py`, `frontend/src/saas/auth/` |
| Crawl of the real app | `frontend/e2e-review/crawl.spec.ts`: patient, family, doctor, clinic admin and platform admin on the review build against the real API: every menu item and its viewing buttons, no console error, no page error, no 5xx, no blank or error screen, Skip to main content keeps the page | `frontend/e2e-review/` |
| Try it yourself | `scripts/demo/try-it-locally.sh` and [TRY-IT-LOCALLY.md](TRY-IT-LOCALLY.md): one command, every journey on your own computer with made-up people, a local mailbox and a local Google stand-in page | `scripts/demo/` |

`/api/v2/auth/options` gains two keys, `professional_onboarding_until` (null unless an onboarding window is open)
and `patient_signup_window` (false unless the patient sign-up test window is open).
`POST /api/v2/admin/staff/{uid}/reset-sign-in` takes an optional `lang` (`en`, `te`, `hi`).

## 2. New environment values (API service only)

| Key | Production value | Notes |
|---|---|---|
| `SAAS_ONBOARDING_ALLOWED_EMAILS` | not set (owner sets it only for a window, `sync: false`) | Comma list of the exact Google account emails that may start a doctor or clinic application. With the flag on in production it is required and non-empty, or the API refuses to start. Never shown in `auth/options`, a log or an error |
| `SAAS_ONBOARDING_UNTIL` | not set (owner, only for a window, `sync: false`) | ISO time with a zone, for example `2026-12-24T22:00:00-06:00`, in the future and at most 24 hours away. After it the running API treats onboarding as off; a restart with the flag still on is refused |
| `SAAS_FLAG_PATIENT_SIGNUP_TEST` | `off` (pinned in `render.production.yaml`) | production only; on only for an owner-approved patient sign-up test window, with the two keys above (refused with real patient onboarding on, or with no email sender) |
| `SAAS_FLAG_PROFESSIONAL_ONBOARDING` | `off` (pinned in `render.production.yaml`) | unchanged; on only for an owner-approved window, together with the two keys above |

Everything else is unchanged: registration and real patient onboarding stay off; Google sign-in stays owner-set;
`SAAS_EMAIL_SENDER=resend` stays as the owner set it in M13. Never run a Blueprint sync on production (the
Blueprint pins `SAAS_EMAIL_SENDER` to `none` and the Google keys are `sync: false`).

## 3. Deploy order (only after written approval of the release SHA and a window)

1. Backup with the backup role ([PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md)); note the table count (90).
2. Neon snapshot of the production database; note its time.
3. `saas-production` fast-forward from `14f479f` to the approved commit (main, tags and DNS untouched).
4. API (`medbridge-saas-api`): Manual Deploy of the latest commit. `migrate` finds nothing to apply (no new
   migration). Wait for Live.
5. Web (`medbridge-web`): Manual Deploy, clear build cache. Wait for Live.
6. Checks: `EXPECT_GOOGLE=on EXPECT_EMAIL=on bash scripts/prod/post-production-checks.sh`.
7. Recovery test on a synthetic account the owner controls (never the owner's production admin password).

The owner's step-by-step plan is kept outside the repository (LIVE-VERIFY-M14.md in the release package), one
step per message.

## 4. Rollback

- **Code only**: there is no M14 migration, so a rollback is a Render rollback of both services to `14f479f`
  (API first, then web), or `saas-production` back to `14f479f` and deploy. No database step.
- Remove `SAAS_ONBOARDING_ALLOWED_EMAILS` and `SAAS_ONBOARDING_UNTIL` and keep `SAAS_FLAG_PROFESSIONAL_ONBOARDING=off`
  before rolling back (`14f479f` ignores the two keys; with the flag on it would open onboarding to any Google
  account).
- Audit rows written by M14 (`platform.break_glass_reset`, `password.forgot` with its kind) stay; `14f479f` reads
  them as ordinary audit rows.

## 5. Known limitations

- Telugu and Hindi email and screen texts need a human translator's review before real users.
- The admin's Reset sign-in screen does not offer a language choice yet; the email follows the person's account
  language.
- A platform admin who is the only one left, without a second platform admin, recovers only through the
  break-glass command on the owner's own computer.
- Fixed in this release (`bootstrap add-platform-admin`, section 1). Background, as before M14: `bootstrap create-owner` refuses once one
  exists, and Settings, Platform team, Invite (`POST /api/v2/admin/members/invite`) sends through the invitation
  adapter `SAAS_EMAIL_ADAPTER`, not the Resend sender; it is not set on production, so the invite answers 503
  "Email is not set up on this server." The invited address would also need an existing account, and with
  registration off none can be made for a Gmail plus alias. So the two-admin doctor verification cannot finish
  on production without a second admin.
- A clinic application is approved by one platform admin (with a fresh authenticator code); doctors at that
  clinic still need two different platform admins to be verified before any patient access. A two-admin clinic
  approval needs a migration and is not in M14.
- Test patients from the sign-up window: `cleanup-onboarding-test.sql` refuses accounts that own patient
  records, so a platform admin closes them; a dedicated cleanup is not in M14.
- The public demo (branch `saas-m14-demo`, archived at `37c986c`) is dropped and never merged or deployed.
- WebKit and iPhone cannot run in the development sandbox; their proof is CI.
- The local end-to-end demo (`scripts/demo/capture.sh`) and `try-it-locally.sh` are not part of CI.

## 6. Checked in the sandbox (2026-12-23 and 2026-12-24, synthetic data only)

- Vitest 1361 of 1361, TypeScript and ESLint clean; the M14 and M10 recovery, accounts, bootstrap, onboarding
  window and flags pytest files; the cleanup script test on a non-superuser owner; the review auth screens spec
  (Chromium, 10 of 10); Playwright desktop Chromium and Pixel 7 for the touched specs (60 of 60).
- `try-it-locally.sh` started (4/4 ready) and a browser script walked TRY-IT-LOCALLY.md sections 3.2 to 3.6 and 4.1
  against it. Two demo-only defects were fixed on the way: the Google stand-in page refused every address and its
  form-action rule stopped the return to MedBridge, and the local build could not open the stand-in page (it is now
  a development-mode build in `frontend/dist-localtry`, never deployed).
- Review database compatibility: the review data at `1a35c3e` migrated to this branch on a non-superuser owner,
  review bootstrap, API start in review mode, `rls-check` all PASS (release package `m14/rb/`).

## 7. Files

`backend/medbridge/saas/{accounts,app,bootstrap,flags,mailer}.py`; tests `backend/tests_saas/test_m14_*.py`,
`test_m10_bootstrap.py`, `test_m10_accounts.py`, `test_m10_flags.py`, `backend/tests_render/test_prod_scripts.py`;
`frontend/src/saas/auth/*`, `frontend/src/saas/landing/*`; specs `frontend/e2e-saas/saas-m14-recovery.spec.ts`,
`saas-m10-p2-foundation.spec.ts`, `frontend/e2e-review/auth-screens.spec.ts`, `frontend/e2e-demo/demo.spec.ts`;
`render.production.yaml` (two `sync: false` keys); `scripts/prod/cleanup-onboarding-test.sql`,
`scripts/prod/post-production-checks.sh`; `scripts/demo/*`, `scripts/fake-resend.mjs`; docs `RECOVERY.md`,
`TRY-IT-LOCALLY.md`, `SAAS-ENV.md`, `EMAIL-RESEND-SETUP.md`, this page and the index.

## 8. Release candidate

- **Latest commit on `saas-m14`**: the head that contains this section (a commit cannot name its own SHA; the
  SHA and its CI run are reported with the owner's approval request and kept in the release package,
  m14/CI-M14.md). It adds, on top of code commit `d8f52cb`, the applicant wording fix (`applications_closed`),
  the docs of this page, README, HANDOVER-CHECKLIST and SAAS-ENV, and a generic demo PDF heading.
- **CI on `d8f52cb`**: run #264 (id 51512970770), success, 27 of 27 jobs, 8221 tests passed (the sum of the
  "N passed" lines in each job's own log), no failed, skipped or flaky tests. Baseline: 8155 per run on
  production `14f479f` (M13, runs #260 to #262).
- Earlier M14 run #263 (51510337361, on `9d321ba`) was cancelled after test pin failures (options keys, flags
  check arguments), fixed in `d8f52cb`.
- The public demo is dropped (owner 2026-12-24). The production gate stays three consecutive green CI runs
  (every job) on the final commit, run one at a time, before the owner's written approval. The product status
  audit is kept in the release package (m14/PRODUCT-STATUS.md).
