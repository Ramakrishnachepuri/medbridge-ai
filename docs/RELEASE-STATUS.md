# MedBridge release status

Last updated 2026-12-27 (CST). Overview of MedBridge: [README](../README.md).

## Current production release: M17

| Item | Value |
|---|---|
| Release | M17, fixes from the owner's testing of M16 (UAT-06 to UAT-09) |
| Commit | `fc95271` on branch `saas-production` |
| Live since | 2026-12-27: API Live 11:47 CST, web Live 11:51 CST |
| Previous release | M16, `86c4b9e` (rollback target, code only) |
| Database | Migrations up to `0056`, 92 tables. M17 adds no migration |
| Mode | Invite-only pilot, sample information only, real patient onboarding off |

Release page with deploy and rollback steps: [handover/M17-RELEASE.md](handover/M17-RELEASE.md).

## What M17 fixed

| Id | Problem | Fix |
|---|---|---|
| UAT-06 | Pilot accounts Revoke and the Platform team invitation signed the admin out when a fresh authenticator check was needed | The authenticator code popup opens and the action goes ahead after the code. No sign-out. The check stays fresh for 5 minutes after a code, so within 5 minutes no popup is shown (by design) |
| UAT-07 | Browser Back from a workspace to a public page left the person signed in | Back (or Forward) from any of the five workspaces to a public page signs the person out. Normal navigation inside the workspace is unchanged |
| UAT-08 | Work with Us and Partner with Us had no sign-in link for people who already have an account | An "Already registered? Sign in" link, using the existing sign-in |
| UAT-09 | Platform settings showed an obsolete "Test mode, nothing is sent" email row | The row is removed. A read-only Email sending status shows the real sender (On, sent through Resend, sender domain shown). It cannot be changed in the screen |

Owner decision: break-glass End now and member Pause access keep their existing behaviour (authorisation check and audit, no authenticator code).

## Tests before release

Three CI runs on GitHub Actions (`workflow_dispatch`) on `fc95271`, each with **27 of 27 jobs and 8,413 tests passed, 0 failed, 0 flaky, 0 skipped**:

| Run | Id |
|---|---|
| #285 | 51838763163 |
| #286 | 51841448183 |
| #287 | 51844450282 |

Links: `https://github.com/Ramakrishnachepuri/medbridge-ai/actions/runs/<id>`.

## Production steps

| Step | Status |
|---|---|
| Encrypted backup before the deploy (92 tables) | Done 2026-12-27 |
| Neon snapshot | Done 2026-12-27 |
| `saas-production` moved to `fc95271` | Done |
| API deploy | Done, Live 2026-12-27 11:47 CST |
| Web deploy | Done, Live 2026-12-27 11:51 CST |
| Health check | Done: 200 directly and through `/api` |
| Post-production checks | Done: 140 passed, 0 failed, 2026-12-27 |
| Owner retest of UAT-06, UAT-07, UAT-08 and UAT-09 in production | Done 2026-12-27, all pass. UAT-06: code popup shown after the 5-minute window; a Revoke 254.6 seconds after sign-in went through without a popup, as designed ([details](handover/M17-RELEASE.md)) |
| Encrypted backup after the deploy | Done 2026-12-27, 92 tables, ledger and HMAC OK. M17 closed |

## Next release: M18 (not started)

M18 has not started. The owner is first working on business strategy. Any release goes to production only after three green CI runs and the owner's written approval of the exact commit and time window.

## Previous release: M16 (`86c4b9e`, live 2026-12-25 to 2026-12-27)

M16 brought the consolidated fixes from the first round of owner testing: age filled from the date of birth (UAT-01), emergency numbers by the person's confirmed country (UAT-02), Apply with email makes an applicant with no role (UAT-03), "Send the code again" works on Create account (UAT-04), and Back and Next are off while a visit step saves (UAT-05). Three CI runs (#280, #281, #282) each passed 27 of 27 jobs and 8,319 tests; 140 of 140 production checks passed on 2026-12-25. Owner testing of M16 found UAT-06 to UAT-09, which M17 fixes. M16 is now the code-only rollback target.

## Working, off and partly done in M17

**Working:** email sign-in with authenticator for staff, Google sign-in, Resend emails, the five workspaces, booking to follow-up, medicines and reminders, family sharing and consents, two-admin approval of doctors and clinics, invitations.

**Off on purpose:** real patient data, public registration, real patient onboarding, Google Calendar and Meet (waits for owner Google steps), passkeys, prescription emails to patients, public prescription check.

**Partly done:** AI help only for sample accounts; English, Telugu and Hindi screens work, but Telugu and Hindi text needs human review; country is a suggestion from the time zone that the person confirms; a consultation fee can be shown, but payments are a test-only mock and nothing is charged.

**Not built yet:** real patient onboarding with signed legal terms, online payments through a real payment provider, a reviewed medical translation of Telugu and Hindi.

Full list: [product/USER-GUIDE.md](product/USER-GUIDE.md#what-works-what-is-off-what-is-partly-done).

## Release pages

Current: [M17](handover/M17-RELEASE.md). Earlier: [M15](handover/M15-RELEASE.md), [M14](handover/M14-RELEASE.md), [M13](handover/M13-RELEASE.md), [M10](handover/RELEASE-NOTES-M10.md), and [CHANGELOG.md](https://github.com/Ramakrishnachepuri/medbridge-ai/blob/fc952714be9803b3200751c8867b427cae61ed6b/CHANGELOG.md).
