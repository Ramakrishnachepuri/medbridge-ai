# MedBridge release status

Last updated 2026-12-25 (CST). Overview of MedBridge: [README](../README.md).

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
| Correct the owner's doctor pilot account made before the UAT-03 fix (no data deleted) | Done 2026-12-25: old pilot account suspended, a new one applied with email and was approved by two admins |
| Owner testing on production | Partly done 2026-12-25: emergency numbers, doctor apply with email, application and approval passed. Doctor sign-in, authenticator setup and clinic testing resume after M17. New findings UAT-06 to UAT-09 go to M17 |
| Encrypted backup after the deploy | Done 2026-12-25, 92 tables. M16 closed |

## Next release: M17 (candidate, not live)

M17 gathers the fixes for UAT-06 to UAT-09 from owner testing of M16. It is in testing and is **not live**. It goes to production only after three green CI runs and the owner's written approval of the exact commit and time window.

## Working, off and partly done in M16

**Working:** email sign-in with authenticator for staff, Google sign-in, Resend emails, the five workspaces, booking to follow-up, medicines and reminders, family sharing and consents, two-admin approval of doctors and clinics, invitations.

**Off on purpose:** real patient data, public registration, real patient onboarding, Google Calendar and Meet (waits for owner Google steps), passkeys, prescription emails to patients, public prescription check.

**Partly done:** AI help only for sample accounts; English, Telugu and Hindi screens work, but Telugu and Hindi text needs human review; country is a suggestion from the time zone that the person confirms; a consultation fee can be shown, but payments are a test-only mock and nothing is charged.

**Not built yet:** real patient onboarding with signed legal terms, online payments through a real payment provider, a reviewed medical translation of Telugu and Hindi.

Full list: [product/USER-GUIDE.md](product/USER-GUIDE.md#what-works-what-is-off-what-is-partly-done).

## Earlier releases

[M15](handover/M15-RELEASE.md), [M14](handover/M14-RELEASE.md), [M13](handover/M13-RELEASE.md), [M10](handover/RELEASE-NOTES-M10.md), and [CHANGELOG.md](https://github.com/Ramakrishnachepuri/medbridge-ai/blob/86c4b9ee5b576bfda73076700a497f8102206fe2/CHANGELOG.md).
