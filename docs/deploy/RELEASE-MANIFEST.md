# MedBridge release manifest: coordinated deployment of the integrated release candidate

Prepared 2026-12-30 CST. Status: DRAFT. The final RC SHA is a placeholder until integration closes; every value marked PLACEHOLDER is filled, and this file re-checked, before the owner is asked for written approval.

## 1. Commits

| Item | Value |
|---|---|
| Final RC commit | PLACEHOLDER. Current candidate: saas-int head 431a5229c30b3ec2a878e3d83057faa4556ea96d (committed 2026-12-29 21:10 CST, "saas-int integration fix after round 5 merges"; origin saas-int = 431a522 at 2026-12-29 23:30 CST) |
| CI on the final RC | PLACEHOLDER: 3 green runs, 28/28 jobs each. For 431a522: #426 52672458075 cancelled (runner lost, not counted), #429 52678948802 dispatched 22:26 CST (run 1 of 3), per int/INTEGRATION-LOG.md |
| Not yet in the RC (integration still open) | saas-qa 09ee6f0 (QA defects D1 to D9 incl. D6 CORS PATCH), saas-acc-units 09f8921, saas-acc-r5 87ed94e, saas-acc-r6 (per-sex range and random glucose safety fixes, uncommitted at 22:21 CST). Each merge changes the RC SHA; any merge that adds a migration requires re-running deploy/rehearsal/run-all.sh |
| Production now | saas-production 4a3508594e51a2f557f3a827866e4b510c3e9bca |
| Ancestry | 4a35085 is an ancestor of 431a522 (264 commits): fast-forward possible |
| Rollback target | 4a35085 (code; runs on the 0070 schema); earlier b7e06a5 |
| Untouched branches | main b4cb2da, saas-review 1a35c3e |

## 2. Migrations 0057 to 0070 (sha256 of the file text, as recorded by medbridge.saas.migrate)

| # | File | Bytes | sha256 |
|---|---|---|---|
| 0057 | 0057_p4_1_platform_admin_lists.sql | 13019 | d228bf5b97972a8a2951ef7cce155ef456c5c0bd6083da2fe8e619b71e37953d |
| 0058 | 0058_p4_2_admin_lifecycle.sql | 35467 | 335fe4574fa6cbb097327c462ca08703da05752ca8ea8ac58a85a6df89f658b8 |
| 0059 | 0059_p4_3_test_data_deletion.sql | 37515 | 9a9759603d0f1948ac466c8506cf4c9e8e37143adc4cec65e47eb0c684e35492 |
| 0060 | 0060_p5l_records_library.sql | 49100 | db2df0657011f59ef9c8b13293cb9b6b8751d2bd056689b4723d204f25382a04 |
| 0061 | 0061_p51_document_analyses.sql | 12284 | 6883ff19e168b8c3060eec0fed2f23ba13c9df5ac37e9d28efee496b46c5f6c5 |
| 0062 | 0062_mad_message_a_doctor.sql | 34960 | 23fda68c113ac458154c3a540a0dc72c0ae58dcb99549fc4bd4b2e9356e1bf2f |
| 0063 | 0063_p52_guidance_sessions.sql | 10234 | eb6ebeb89a59d621e0fa64b4ae32859e17934bae4e0a5e4bec69f24a40ff79b3 |
| 0064 | 0064_p5c_credits_ledger.sql | 16510 | cbcf9b6f0a313806ea70c35ca8cc665965503842c77181c69f63104c5e6ccd3e |
| 0065 | 0065_p5c_plans_pricing_promos.sql | 46418 | f43156931bc099eae2aab82cf9ea9e113fb23607defad713a64dd1ae07529e7f |
| 0066 | 0066_p5c_payments_purpose.sql | 9804 | bd7db3ca280e7aabc18c04f7fd91374b0973a219e0435ee07c617fc7ddb167e4 |
| 0067 | 0067_p54_medicine_photo.sql | 4580 | f707bddc8a849a63cb43b2fd0df2fdcdc28a2dfcc6831248530abafed39788a7 |
| 0068 | 0068_p5s_audit_anchors.sql | 6797 | 13a208f621437a04afb1cc4ca3110c48cc6f101d4a644e00355438dee38d534a |
| 0069 | 0069_p5v_voice_summary.sql | 5049 | c4f63abf6d05835bd69cff22ed83002199a8786bb57db3618a4653aa932ad7f3 |
| 0070 | 0070_gaps_owner_lock_deletion_jobs.sql | 22396 | 3ff467fa71f56e693ba824f09d43aaf0a96814a2c9f6b371036a7ee0c0ba9d70 |

Down scripts and their sha256: data/down-sha256.txt (12 files in db/rollback and db/down; 0064 to 0066 share one). Migrations 0001 to 0056 unchanged against 4a35085 (git diff --name-status shows only additions under db/).

After the RC SHA is final: `cd <RC checkout> && sha256sum db/migrations/00{57..70}_*.sql` must match this table, or the table is regenerated and the rehearsal rerun.

## 3. Files changed against 4a35085 (431a522)

449 files, 79,655 insertions, 569 deletions (data/diff-stat-4a35085-431a522.txt has the full list).

| Area | Files | Insertions | Deletions |
|---|---|---|---|
| backend/medbridge (product code) | 84 | 18,441 | 107 |
| frontend/src (product code) | 152 | 14,245 | 357 |
| db (14 migrations, 12 down scripts) | 26 | 4,697 | 0 |
| scripts | 28 | 2,727 | 0 |
| docs | 11 | 825 | 0 |
| data (reference data: medicines, units, lexicons) | 19 | 19,376 | 0 |
| backend/tests_saas, backend/tests | 83 | 12,771 | 30 |
| frontend/e2e-saas | 35 | 6,184 | 64 |
| .github (CI: security-scan job, 28 jobs; review-jobs.yml for the review stack) | 5 | 252 | 5 |

## 4. Dependency changes

None. requirements-saas.txt, backend/requirements-hosted*.txt, frontend/package.json and frontend/package-lock.json are identical between 4a35085 and 431a522. The Render build commands are unchanged (`pip install -r requirements-saas.txt && python -m medbridge.hosted.build_index --fetch-model`; `npm ci && npm run build:demo`).

## 5. Configuration

No required environment change (DEPLOY-PLAN.md section 2). render.production.yaml adds 14 pinned-off flag entries; they matter only for a Blueprint Sync, which stays forbidden.

## 6. Owner approvals required (written, in chat)

| # | Approval | When |
|---|---|---|
| AP-1 | The final RC SHA and the window (date, 14:00 to 16:00 CST recommended) | before Phase A |
| AP-2 | Fast-forward of saas-production to the RC (part of AP-1) | before B1 |
| AP-3 | Git tags (D-4) | before B2, optional |
| AP-4 | Close sign-ups during the window (D-1) | before A3, only if wanted |
| AP-5 | Arm the protected platform admin lock (D-2) | before F4 |
| AP-6 | SAAS_PROTECTED_ADMIN_IDS on the API (D-3) | later, optional |
| AP-7 | Any rollback beyond code (R3, R4, R5) and any force push of saas-production | only if needed |
| AP-8 | Restore drill with the RC migrations on a copy of the real backup (D-6) | before AP-1, recommended |

## 7. External approvals and limitations

- No new external account, key, paid plan or provider is used; $0 additional spend.
- Google OAuth app stays in Testing mode with the owner's test users; unchanged.
- Clinical and regulatory sign-offs (33 requirements), pharmacist review (medicine reads), clinician review (Which Doctor, Voice), counsel opinion (India DPDP, Telemedicine Guidelines) remain activation gates for the features that stay off; this release activates none of them.
- OpenAI adapter shipped disabled; Gemini removed (a GEMINI_API_KEY on the API refuses start-up).
- Render Free: no cron, no pre-deploy command, cold starts; Neon Free: 100 CU-hours a month, 6-hour instant restore window, limited snapshots.
- The local rehearsal used synthetic data in SAAS_ENV=test; real-data evidence needs AP-8.
