# M17 release: fixes from owner testing of M16 (live)

Status on 2026-12-27 (CST): M17 is **live in production**. Branch `saas-production` is at `fc95271`
(`fc952714be9803b3200751c8867b427cae61ed6b`). API Live 11:47 CST, web Live 11:51 CST. The previous release,
M16 `86c4b9e` (`86c4b9ee5b576bfda73076700a497f8102206fe2`), is the code-only rollback target. M17 closed on 2026-12-27.

MedBridge stays an invite-only pilot with sample information only. Real patient onboarding is off. MedBridge does
not claim HIPAA, DPDP, ABDM or clinical compliance.

- **No migration.** Schema up to `0056`, 92 tables, the same as M16.
- **No new environment values.** The Email sending status reads the existing `SAAS_EMAIL_SENDER`.
- $0 only (free plans).

## 1. What M17 changes

| Id | What | Where |
|---|---|---|
| UAT-06 | Platform admin, Pilot accounts, Revoke and the Platform team invitation open the authenticator code popup when the API answers `step_up_required`, then retry. No sign-out. A check stays fresh for 5 minutes after a code, so within 5 minutes no popup is shown; this is by design. The pilot list also shows a line when it cannot load | `frontend/src/saas/admin/Applications.tsx`, `AccountInvites.tsx`, `uat06.test.ts` |
| UAT-07 | Browser Back (or Forward) from any of the five workspaces to a public page (landing page, Work with Us, Partner with Us, sign-in) signs the person out with the existing sign-out, before the page draws. Pages the browser restores from its back/forward cache load again, so no earlier workspace page stays shown. Moving inside a workspace, or between workspaces of the same person, never signs out. The only value kept is a per-tab `sessionStorage` mark `mb.ws.visited` with the value `1`; never a token or any data. The offline storage check allows this key and value only | `frontend/src/saas/shell/historyGuard.ts`, `signin-entry.tsx`, unit and Playwright tests per workspace |
| UAT-08 | "Already registered? Sign in" below Apply with Google and Apply with email on Work with Us and Partner with Us (English, Telugu, Hindi). It uses the existing sign-in and role routing | `frontend/src/saas/landing/ApplyForm.tsx`, `applyText.ts`, `uat08.test.ts` |
| UAT-09 | Platform settings: the obsolete "Test mode, nothing is sent" email row is removed (the old `adapter.email` setting is left out of the list and refused). A read-only Email sending status shows the real sender: On, sent through Resend, sender domain shown. It cannot be changed in the screen | `backend/medbridge/saas/admin.py`, `admin/AdminWorkspace.tsx`, `adText.ts`, `uat09.test.ts` |

Owner decision: break-glass End now and member Pause access keep their existing behaviour (authorisation check and
audit record, no authenticator code).

## 2. Tests

Three CI runs on GitHub Actions (`workflow_dispatch`) on `fc95271`, each **27 of 27 jobs, 8,413 tests passed,
0 failed, 0 flaky, 0 skipped**: #285 (51838763163), #286 (51841448183), #287 (51844450282).

## 3. Deploy steps (done 2026-12-27)

| Step | Result |
|---|---|
| 1. Encrypted backup with the backup role ([PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md)) | Done, 92 tables |
| 2. Neon snapshot of the production database | Done |
| 3. `saas-production` fast-forward from `86c4b9e` to `fc95271` | Done |
| 4. API: Manual Deploy (no migration to apply). Wait for Live | Live 11:47 CST |
| 5. Web: Manual Deploy, clear build cache. Wait for Live | Live 11:51 CST |
| 6. Health: 200 directly and through `/api` | Done |
| 7. `scripts/prod/post-production-checks.sh` | 140 passed, 0 failed |
| 8. Owner retest of UAT-06, UAT-07, UAT-08 and UAT-09 in production | All pass |
| 9. Encrypted backup after the deploy | Done, 92 tables, ledger and HMAC OK |

Never press Blueprint Sync (Manual Sync) in Render; see [FOUNDER-GUIDE.md](FOUNDER-GUIDE.md).

## 4. Rollback

- **Code only.** No database step is needed. Render rollback of both services to `86c4b9e` (API first, then web),
  or move `saas-production` back to `86c4b9e` and deploy. Then run the post-production checks again.
- What people notice after a rollback to M16:
  - Pilot accounts Revoke (and the Platform team invitation) no longer open the authenticator code popup when a fresh
    check is needed.
  - Browser Back from a workspace to a public page no longer signs the person out.
  - The "Already registered? Sign in" link is gone from Work with Us and Partner with Us.
  - The read-only Email sending status row is gone from Platform settings and the old "Test mode, nothing is sent"
    label returns. The label was already obsolete in M16; it does not change how email is sent.
- The leftover `mb.ws.visited` mark in a tab is ignored by M16 and holds no data.

## 5. Known limitations

- Telugu and Hindi texts still need a human translator review.
- The 5-minute fresh check means a second sensitive action soon after a code shows no popup. This is intended.

## 6. Next

M18 has not started. The owner is first working on business strategy.
