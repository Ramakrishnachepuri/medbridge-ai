# M13 remaining tasks (consolidated release after 2027-01-13)

Status 2026-12-23 (evening, CST): M13 development items 1 to 6 are built and committed on saas-m13 (local tests only; nothing deployed, no CI run). Production stays on 2559d13. Every new switch is off by default and pinned off in render.production.yaml (Google keys are owner-set, sync: false). One consolidated release, $0 only.

## Done on saas-m13 (2026-12-23)
| Item | Commit | What | Local tests (from logs) |
|---|---|---|---|
| 1 Two-admin doctor approval fix | 0437148 | migration 0053: approving a doctor application leaves the doctor under review; verification only by two different platform admins; insert guard | pytest 105 passed (m13, m12_applications, m7_roles, admin, m12_google_prod, access) |
| 2 Blueprint fix | 988e466 | Google flag and keys sync: false in render.production.yaml; post-production-checks EXPECT_GOOGLE=off/on | tests_render yaml+scripts 71 passed |
| 3 Email preparation | 44176a3 | Resend adapter checked end to end against a fake; docs/handover/EMAIL-RESEND-SETUP.md | test_m13_email_resend 8 passed |
| 4/5 Google-first doctor and clinic onboarding | 959883e | SAAS_FLAG_PROFESSIONAL_ONBOARDING (off); migration 0054; role-less applicant account; onboarding workspace with status timeline | pytest 37 passed; vitest 122 passed; Playwright chromium+mobile 100 passed |
| Regression after 4/5 | (no code) | full vitest, tests_render, tests_saas touched areas | vitest 130 files, 1349 passed; tests_render 131 passed; tests_saas 13 files 179 passed |
| Supporting documents + Telugu and Hindi | a9195c7 | migration 0055: encrypted files (field key, AES-256-GCM), PDF/JPEG/PNG by first bytes, 2 MB, 5 a kind, owner-only, fixed after submit, platform admin (authenticator) views them in Applications, audited; onboarding workspace in en/te/hi (no AI notice) | test_m13_onboarding_documents 8 passed; regress 128 passed; vitest 43 passed; Playwright 8 passed |
| Landing refinements | 8bec587 | claims match production (no video, no scribe, no document claim), repeats removed, shorter phone page (EN 4224 to 3804 px); 6 shots re-taken | vitest 16 passed; Playwright 106 passed |
| Final local check after items 3 to 6 | (no code) | tsc, eslint, full vitest | tsc 0; eslint 0 errors (63 warnings); vitest 131 files, 1359 passed |
| Sample-data preview | d1f0d4d | read-only preview inside the onboarding workspace with the synthetic seed people (Asha, Ravi, Meena), no server call, not offered after approval | vitest onboarding 20 passed; Playwright chromium+mobile m13-onboarding + m1 28 passed |


## Landing (approved design, refinements)
- Done (8bec587): slightly shorter mobile page; repeated content removed; claims checked against production.
- Still open: the sign-in buttons stay three (header, hero, For patients) because every testid and link is kept.
- Check every healthcare and security claim against what production actually does today; reword or remove any that are not operational. Review the About band line on made-up records once real accounts exist.
- Still open: rename the demo screenshot still called "dashboard-preview"; run the demo spec.
- Telugu and Hindi text needs review by a human translator before real patients.

## Patient onboarding (built, switched off)
- Google and email account creation, no invitation needed once public onboarding is approved, duplicate handling.
- Working forgot password and account recovery.
- Stay OFF in production: SAAS_FLAG_PUBLIC_REGISTRATION and SAAS_FLAG_REAL_PATIENT_ONBOARDING until separately approved.

## Doctor and clinic onboarding (built on saas-m13, switched off)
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

## What remains for after 2027-01-13
- CI: three consecutive green runs (27/27 jobs, six browsers, 0 flaky) on the final SHA; report every failed attempt.
- End-to-end demo with screenshots (landing, Google-first applicant, documents, preview, platform admin approval, two-admin verification, authenticator).
- Handover docs: update outdated production commit references (production 2559d13; release SHA once chosen).
- Owner: Resend setup (account, DNS for mail.rsprsai.com, Render env, Save only) per EMAIL-RESEND-SETUP.md; verify real delivery on review first.
- Owner: written approval of the final SHA and deploy window; pre-deploy backup and Neon snapshot; no Blueprint sync.
- Human translator review of Telugu and Hindi (landing and onboarding) before real applicants or patients.
- Flags that stay off until separately approved: SAAS_FLAG_PUBLIC_REGISTRATION, SAAS_FLAG_REAL_PATIENT_ONBOARDING, SAAS_FLAG_PROFESSIONAL_ONBOARDING, doctor and clinic applications, email sender.
- Storage note: documents are kept as ciphertext in Postgres (no object storage); 2 MB x 5 per kind keeps the Neon free tier safe for a small pilot. Revisit before volume grows.
