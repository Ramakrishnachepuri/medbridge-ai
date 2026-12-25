# MedBridge release status

Last updated 2026-12-25 (CST).

## Current production release: M16

| Item | Value |
|---|---|
| Release | M16, consolidated fixes from owner testing (UAT) |
| Commit | `86c4b9e` on branch `saas-production` |
| Live since | 2026-12-25, about 11:28 CST |
| Previous release | M15, `cdcfc67` (rollback target, code only) |
| Database | Migrations up to `0056`, 92 tables. M16 adds no migration |
| Mode | Invite-only pilot, sample information only, real patient onboarding off |

## What M16 fixed

| Id | Problem | Fix |
|---|---|---|
| UAT-01 | Age stayed blank after entering a date of birth (patient and family profiles) | Age fills from the date of birth and locks; it can be typed when the date is unknown |
| UAT-02 | Emergency numbers did not follow the person's country | Each workspace asks for the country, suggests one from the device time zone, and shows only reviewed numbers. Only the country code is stored, on the device |
| UAT-03 | A doctor applying with an email address ended up in the Patient workspace | Apply with email now makes an applicant with no role, like Apply with Google |
| UAT-04 | "Send the code again" on the Create account screen always failed | The resend now carries the terms the person already accepted |
| UAT-05 | A double tap on New prescription could skip the prescription step on tablets | Back and Next are off while a visit step is saving |

## Tests before release

Three CI runs on GitHub Actions (`workflow_dispatch`) on `86c4b9e`, each with **27 of 27 jobs and 8,319 tests passed**:

| Run | Id |
|---|---|
| #280 | 51740788258 |
| #281 | 51743770115 |
| #282 | 51747051888 |

Links: `https://github.com/Ramakrishnachepuri/medbridge-ai/actions/runs/<id>`.

## Production steps

| Step | Status |
|---|---|
| Encrypted backup before the deploy (92 tables) | Done 2026-12-25 |
| Neon snapshot | Done 2026-12-25 17:12:13 UTC |
| `saas-production` moved to `86c4b9e` | Done |
| API and web deploys | Done |
| Post-production checks | Done: 140 of 140 passed, 2026-12-25 11:28 CST |
| Correct the owner's doctor pilot account made before the UAT-03 fix (no data deleted) | **Pending (owner)** |
| Owner retest in a private window | **Pending (owner)** |
| Encrypted backup after the deploy (92 tables expected) | **Pending (owner)** |

## Working, off and partly done in M16

**Working:** email sign-in with authenticator for staff, Google sign-in, Resend emails, the five workspaces, booking to follow-up, two-admin approval of doctors and clinics, invitations, English, Telugu and Hindi screens.

**Off on purpose:** public registration, real patient onboarding, Google Calendar and Meet (waits for owner Google steps), passkeys, prescription emails to patients, public prescription check.

**Partly done:** AI help only for sample accounts; Telugu and Hindi need human review; country is a suggestion from the time zone that the person confirms.

Full list: [product/USER-GUIDE.md](product/USER-GUIDE.md#what-works-what-is-off-what-is-partly-done).

## Earlier releases

[M15](handover/M15-RELEASE.md), [M14](handover/M14-RELEASE.md), [M13](handover/M13-RELEASE.md), [M10](handover/RELEASE-NOTES-M10.md), and [CHANGELOG.md](../CHANGELOG.md).
