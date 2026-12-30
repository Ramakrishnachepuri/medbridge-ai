# MedBridge release manifest: coordinated deployment of the integrated release candidate

Prepared 2026-12-30 01:45 CST. Status: DRAFT. The RC SHA below is a PLACEHOLDER until integration publishes int/RC-CANDIDATE.md (not present at 2026-12-30 01:45 CST). When it appears, its SHA replaces the candidate here, sections 1 to 3 are re-checked against it, and only then is the owner asked for written approval AP-1.

## 1. Commits

| Item | Value |
|---|---|
| Final RC commit | PLACEHOLDER. Current candidate: saas-int head 7e6193735814712d5cd5a67e17579b87297a95bf ("saas-int merge M9: saas-acc-r5 final 87ed94e"; origin saas-int = 7e61937 at 2026-12-30 01:15 CST) |
| CI on the candidate (integration's runs on saas-int) | #437 run 52690742818 success 28/28 (11,416 passed, 0 failed, flaky or skipped); #439 run 52696871178 success 28/28; #443 run 52700858690 queued at 01:11 CST (run 3 of 3). Source: int/INTEGRATION-LOG.md and the GitHub Actions API |
| What 7e61937 adds on 431a522 (the earlier rehearsal target) | F3 46550fe (test-only crawl.spec.ts fix) and M9 merge of saas-acc-r5 87ed94e (report reading: units, garbled rows, Telugu and Hindi rows, triage and grounding). No migration, no flag, no environment change |
| Not in the candidate | saas-qa (QA defects D1 to D9, including D6 CORS PATCH; QA not closed), saas-acc-r6 (per-sex ranges, random glucose safety), saas-triage-r7, saas-rc-cleanup (docs and env reference), saas-sec. Each merge changes the RC SHA; a merge that adds or changes a migration or a down script requires re-running scripts/deploy/rehearsal/run-all.sh |
| Deployment package branch | saas-rc-deploy (this documentation and scripts/deploy on top of 7e61937; documentation and scripts only, no product code). Its own CI runs are listed in its closing note; the deploy itself uses the RC SHA, not this branch, unless integration merges it into the RC |
| Production now | saas-production 4a3508594e51a2f557f3a827866e4b510c3e9bca |
| Ancestry | 4a35085 is an ancestor of 7e61937 (279 commits): fast-forward possible |
| Rollback target | 4a35085 (code; runs on the 0070 schema, rehearsed); earlier b7e06a5 |
| Untouched branches | main b4cb2da, saas-review 1a35c3e |

## 2. Migrations 0057 to 0070 (sha256 of the file text, as recorded by medbridge.saas.migrate)

Identical in 431a522 and 7e61937 (re-computed on 7e61937 at 2026-12-30 01:20 CST; docs/deploy/evidence/migrations-sha256.txt).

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

Down scripts and their sha256: docs/deploy/evidence/down-sha256.txt (12 files in db/rollback and db/down; 0064 to 0066 share one), identical in 431a522 and 7e61937. Migrations 0001 to 0056 unchanged against 4a35085 (`git diff --name-status 4a35085 7e61937 -- db` shows only additions).

Check on the final RC: `cd <RC checkout> && sha256sum db/migrations/00{57..70}_*.sql` must match this table, or the table is regenerated and the rehearsal rerun.

## 3. Files changed against 4a35085 (7e61937)

456 files, 80,534 insertions, 619 deletions (docs/deploy/evidence/diff-stat-4a35085-7e61937.txt has the full list).

| Area | Files | Insertions | Deletions |
|---|---|---|---|
| backend/medbridge (product code) | 86 | 18,720 | 123 |
| frontend/src (product code; frontend/src/app identical to 2559d13) | 153 | 14,255 | 360 |
| db (14 migrations, 12 down scripts) | 26 | 4,697 | 0 |
| scripts | 28 | 2,727 | 0 |
| docs | 11 | 825 | 0 |
| data (reference data: medicines, units, lexicons, catalog) | 20 | 19,416 | 30 |
| backend/tests_saas, backend/tests | 87 | 13,347 | 31 |
| frontend/e2e-saas, frontend/e2e-review | 38 | 6,226 | 70 |
| .github (CI: security-scan job, 28 jobs; review-jobs.yml for the review stack; dependabot.yml; reviewed audit lists) | 5 | 252 | 5 |
| root (.gitleaks.toml, render.production.yaml) | 2 | 69 | 0 |

## 4. Dependency changes

None. requirements-saas.txt, backend/requirements-hosted*.txt, frontend/package.json and frontend/package-lock.json are identical between 4a35085 and 7e61937. The Render build commands are unchanged (`pip install -r requirements-saas.txt && python -m medbridge.hosted.build_index --fetch-model`; `npm ci && npm run build:demo`).

## 5. Configuration and feature visibility

No required environment change (DEPLOY-PLAN.md section 2). render.production.yaml adds 14 pinned-off flag entries; they matter only for a Blueprint Sync, which stays forbidden.

Visible after the deploy without any flag (tell pilot users if wanted, DEPLOY-PLAN.md section 5):

- Platform Admin lists, search, account views and the in-app registration switch (0057).
- Platform Admin lifecycle: suspend, reactivate, archive and activity (0058).
- The new ten-module patient Home and large text (P5.3).
- Report reading improvements (M9), UX copy changes, log redaction and the prompt-injection guard (P5.S), the Google application journey (GAPS).

Behind flags that stay off (routes answer 404): records library, Message a Doctor and its email, credits, real payments, referrals, Which Doctor, voice assistant, medicine reads, connected history, admin and account deletion, job scheduler, OpenAI adapter, hybrid triage.

Condition before any messaging or records flag is turned on: the saas-qa D6 fix (CORS allows PATCH, which those screens use) must be in the deployed code. 7e61937 does not contain it; prod-readonly-smoke.sh checks this (EXPECT_PATCH=no now, yes after D6).

## 6. Owner approvals and decisions (written, in chat)

| # | Approval or decision | Recommendation | When |
|---|---|---|---|
| AP-1 | The final RC SHA and the window: a weekday, 14:00 to 16:00 CST (first realistic date Monday 2027-01-04, before the pilot end 2027-01-26 12:00 CST) | approve once G1 to G4 hold on the final SHA | before Phase A |
| AP-2 | Fast-forward of saas-production to the RC (part of AP-1) | yes | before B1 |
| D-1 | Close sign-ups during the window | no (migrations are additive and take seconds) | before A3 |
| D-2 | Arm the protected platform admin lock (F4) | yes, on another day after the sign-off, to keep the window's slack; afterwards admin password and authenticator changes only by recover-platform-admin | after sign-off |
| D-3 | SAAS_PROTECTED_ADMIN_IDS on the API (user ids only) | optional, later, separate restart after F4 | after F4 |
| D-4 | Git tags saas-prod-<YYYYMMDD>-<rc7> and saas-prod-prev-4a35085 | yes | before B2 |
| D-6 | Restore drill of a real backup plus the RC migrations on a throwaway copy (owner steps below) | recommended, before AP-1 | before the window |
| AP-7 | Any rollback beyond code (R3, R4, R5) and any force push of saas-production | only if needed | on demand |

D-6 owner steps (BACKUP-RECOVERY.md section 4; about 45 minutes; $0; nothing touches production):

1. Create a throwaway target: PostgreSQL 16 on the owner's computer, or a new free Neon project medbridge-drill, prepared with scripts/prod/neon-owner.sql.
2. From a checkout of 4a35085: `bash scripts/prod/restore.sh <newest .dump.enc> <newest .ledger.enc>` with the DRILL mb_owner URL (read -rs). Expected `restore OK: ... row counts identical to the backup ..., restore gate open`.
3. `psql "$DATABASE_URL" -X -q -v ON_ERROR_STOP=1 -f scripts/prod/rls-check.sql`, expected `rls-check: all PASS`.
4. From a checkout of the RC: `SAAS_ENV=prod python -m medbridge.saas.migrate` with the drill owner URL and SSL_CERT_FILE exported. Expected 14 `applied` lines, 0057 to 0070.
5. `psql "$DRILL_OWNER_URL" -v ON_ERROR_STOP=1 -f scripts/review-backup-role.sql`, then `psql "$DRILL_BACKUP_URL" -X -f scripts/deploy/verify-post-migration.sql`: 56 migrations, 108 tables, existing counts equal the backup's .counts.
6. Paste only the counts and the result lines in chat (no data, no URL). Delete the drill project or database.

## 7. External approvals, owner DNS items and limitations

- No new external account, key, paid plan or provider is used; $0 additional spend.
- Google OAuth app stays in Testing mode with the owner's test users; unchanged.
- Owner DNS items raised by the security workstream (separate from this deploy, Namecheap, $0; the security branch saas-sec had not published its final report when this was written, so confirm the exact values against it):
  - DMARC: a TXT record for the Resend sending domain (`_dmarc.mail.rsprsai.com`), starting with `v=DMARC1; p=none; rua=mailto:<an address the owner reads>`, tightened to quarantine after a few weeks of clean reports (docs/handover/EMAIL-RESEND-SETUP.md describes the same step).
  - CAA: rsprsai.com had no CAA record on 2026-12-21. If one is added, it must allow the certificate authorities Render uses (letsencrypt.org and pki.goog), otherwise certificate renewal for medbridge.rsprsai.com fails.
- Clinical and regulatory sign-offs (33 requirements), pharmacist review (medicine reads), clinician review (Which Doctor, Voice), counsel opinion (India DPDP, Telemedicine Guidelines) remain activation gates for the features that stay off; this release activates none of them.
- OpenAI adapter shipped disabled; Gemini removed (a GEMINI_API_KEY on the API refuses start-up).
- Render Free: no cron, no pre-deploy command, cold starts; Neon Free: 100 CU-hours a month, 6-hour instant restore window, limited snapshots.
- The local rehearsal used synthetic data in SAAS_ENV=test; real-data evidence needs D-6.
