# M13 remaining tasks (consolidated release after 2027-01-13)

Status 2026-12-23: development paused until 2027-01-13 (usage reset). Production stays on 2559d13; nothing on this branch is deployed. Phase A landing redesign approved by the owner on 2026-12-23 and committed on saas-m13 (c438e9a). One consolidated release, flags off for anything not separately approved, $0 only.

## Landing (approved design, refinements)
- Slightly reduce the mobile page length.
- Remove repeated content (for example repeated sign-in and language lines, repeated "made up" notes).
- Check every healthcare and security claim against what production actually does today; reword or remove any that are not operational. Review the About band line on made-up records once real accounts exist.
- Rename the demo screenshot still called "dashboard-preview"; run the demo spec.
- Telugu and Hindi text needs review by a human translator before real patients.

## Patient onboarding (built, switched off)
- Google and email account creation, no invitation needed once public onboarding is approved, duplicate handling.
- Working forgot password and account recovery.
- Stay OFF in production: SAAS_FLAG_PUBLIC_REGISTRATION and SAAS_FLAG_REAL_PATIENT_ONBOARDING until separately approved.

## Doctor and clinic onboarding (needs development)
- Google-first applicant account with no clinical role; Google never grants a role and never bypasses the authenticator.
- Dedicated onboarding workspace with application status timeline.
- Doctor profile: registration number, qualifications, specialization, experience, consultation fees, availability, supporting documents.
- Clinic profile: details, registration information, address, services, doctors, supporting documents.
- Encrypted document uploads with strict file types and size caps.
- Safe dashboard exploration with sample data before approval; real clinical operations only after verification and mandatory MFA.
- Platform admin approval and application tracking.

## Security fixes
- Keep mandatory two-admin doctor verification; fix the approval path from migration 0052 that can mark a doctor verified on one admin's decision (insert trigger bypasses the 0013 two-reviewer update check). New migration 0053 with tests.
- Permanently fix the Blueprint issue: render.production.yaml must not pin SAAS_FLAG_GOOGLE_SIGNIN off while production has it on; add a Blueprint guard test.
- Post-production checks: add a "Google on" expectation mode.

## Email
- Configure Resend free plan (owner: account, DNS for mail.rsprsai.com, API key in Render, Save only); test on review first; verify real delivery. Confirm free limits at signup.

## Preserve
- All existing accounts, records, workspaces (patient, family, doctor, clinic admin, platform admin) and security controls. Common sign-in with automatic role-based redirect. frontend/src/app unchanged.

## Release gate
- Full regression: three consecutive green CI runs (27/27 jobs, six browsers, 0 flaky), end-to-end demo with screenshots, report every failed attempt.
- Update the handover documentation, including outdated production commit references.
- Owner written approval of the final SHA and window before any deploy; pre-deploy backup and Neon snapshot; no Blueprint sync.
