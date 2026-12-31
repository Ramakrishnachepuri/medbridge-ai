# MedBridge deploy checklist: saas-production 4a35085 to the release candidate

Prepared 2026-12-30 01:45 CST. The tick-box version of DEPLOY-PLAN.md section 6, for use during the window. One step per chat message: the owner answers each owner step with its result line before the agent sends the next. Times are expected / maximum minutes. Commands marked "verify" are read-only.

Fill in before the window:

| Field | Value |
|---|---|
| RC SHA (from RELEASE-MANIFEST.md, AP-1) | ____________ (candidate 7e61937, PLACEHOLDER) |
| Window date (weekday) | ____________ 14:00 to 16:00 CST |
| AP-1 approval quote and time | ____________ |
| D-1 sign-ups closed during the window | no (recommended) / yes |
| D-4 tags | yes (recommended) / no |
| Pre-deploy backup file (A4) | medbridge-prod-____________.dump.enc |
| Neon snapshot name and time (A5) | ____________ |

Roles: OWNER = Render, Neon, owner terminal, real devices; AGENT = git with written approval, read-only public checks, reading pasted results, reports.

## 0. Before the window (not timed inside it)

- [ ] G1 agent: 3 consecutive green CI runs, 28/28 jobs each, on the exact RC SHA (run ids in RELEASE-MANIFEST.md section 1)
- [ ] G2 agent: `git merge-base --is-ancestor 4a35085 <RC> && echo ff-ok` prints ff-ok
- [ ] G3 agent: rehearsal passed on the RC (REHEARSAL-RESULTS.md); rerun `OLD_DIR=<4a35085 checkout> RC_DIR=<RC checkout> bash scripts/deploy/rehearsal/run-all.sh` if migrations or down scripts changed
- [ ] G4 agent: `sha256sum db/migrations/00{57..70}_*.sql` in the RC checkout matches RELEASE-MANIFEST.md section 2
- [ ] G5 owner: written approval AP-1 naming the SHA and the window
- [ ] G6 agent + owner: `git ls-remote origin saas-production` shows 4a3508594e51; Render Events show 4a35085 Live on both services
- [ ] G7 agent: today is before 2027-01-26 12:00 CST (pilot end)
- [ ] G8 owner: D-1, D-2, D-3, D-4, D-6 answered
- [ ] G9 agent, within 24 hours before 14:00 CST: `bash scripts/prod/post-production-checks.sh` exit 0 (record the pass count) and `bash scripts/deploy/prod-readonly-smoke.sh` against production still on 4a35085
- [ ] Owner has ready: password manager (mb_backup URL, mb_owner URL, DUMP_PASSPHRASE), Render dashboard, Neon console, a phone with a pilot patient account, the platform admin account

Abort before the window if any box above is not ticked: nothing has changed; pick a new date.

## A. Before the deploy (from 14:00 CST)

- [ ] A1 agent (2 / 4): confirm G1 to G9 still hold; post the RC SHA and the approval quote
  - verify: `git ls-remote origin saas-production` = 4a35085
  - abort if: any gate false
- [ ] A3 owner (0, or 6 if D-1 = yes): only if D-1 = yes, set SAAS_FLAG_OPEN_PILOT=off, Save, restart the API
  - verify: auth/options `open_pilot` false
- [ ] A4 owner (10 / 15): encrypted backup on the owner's computer
  - `read -rs DATABASE_URL && export DATABASE_URL` (mb_backup URL), `read -rs DUMP_PASSPHRASE && export DUMP_PASSPHRASE`, then `bash scripts/prod/backup.sh ~/mb-prod-backups`
  - expected: `backup OK: 92 tables ... ledger and HMAC tags OK`
  - verify: `bash scripts/prod/verify-backup.sh ~/mb-prod-backups/medbridge-prod-<UTC>.dump.enc`; second copy made; `unset DATABASE_URL DUMP_PASSPHRASE`
  - abort if: backup fails or not 92 tables (nothing has changed yet)
- [ ] A5 owner (3 / 5): Neon Console, medbridge-prod-pg16, Backup and Restore, create snapshot of the production branch
  - expected: "production at <UTC> (manual)" listed; owner pastes name and time
  - abort if: snapshot cannot be made

## B. GitHub

- [ ] B1 agent (2 / 3): `git push origin <RC>:refs/heads/saas-production` (no force)
  - verify: `git ls-remote origin saas-production` = RC
  - abort if: refused as non-fast-forward (re-check G2; nothing deployed)
- [ ] B2 agent, only if D-4 = yes (2 / 3): annotated tags `saas-prod-<YYYYMMDD>-<rc7>` on the RC and `saas-prod-prev-4a35085` on 4a35085, pushed
  - verify: `git ls-remote --tags origin 'saas-prod-*'`

## C. Render API (applies the migrations)

- [ ] C1 owner (10 / 18): Render, medbridge-saas-api, Manual Deploy, Deploy latest commit; confirm the RC SHA is shown. Not Blueprint Sync. No environment change
  - expected: 14 lines `applied migrations/0057_...` to `applied migrations/0070_...`, then uvicorn; status Live
  - owner pastes: the applied lines and the Live time
  - abort if: build fails (old instance keeps serving; stop and report); start fails (C3)
- [ ] C2 agent (3 / 8): health and options
  - verify: `curl -s https://medbridge-saas-api.onrender.com/api/v2/health` and `curl -s https://medbridge.rsprsai.com/api/v2/health` show status ok, database ok, env prod; `curl -s -H 'Origin: https://medbridge.rsprsai.com' https://medbridge-saas-api.onrender.com/api/v2/auth/options` shows open_pilot, email_code_signin, Google as before and every new feature false
  - abort if: health not ok 10 minutes after Live: ROLLBACK.md R1
- [ ] C3 owner (only on a failed start): paste the first error line from the Render log
  - FlagError: fix that variable (Save only), Manual Deploy again
  - migration error: stop; ROLLBACK.md decision tree; do not redeploy blindly (4a35085 keeps serving the partly migrated schema, rehearsed)

## D. Neon verification and backup role

- [ ] D1 owner (2 / 4): `psql "$OWNER_URL" -v ON_ERROR_STOP=1 -f scripts/review-backup-role.sql` (OWNER_URL read with read -rs)
  - expected: `mb_backup ready: read-only on 109 tables`
  - abort if: an error (paste it; nothing user-facing is affected)
- [ ] D2 owner (4 / 6): `psql "$BACKUP_URL" -X -f scripts/deploy/verify-post-migration.sql`
  - expected: 56 ledger rows ending at 0070; 108 tables in mb and mb_auth; the 17 new tables; existing row counts equal the A4 .counts (only users, memberships, patients, sessions and audit rows may have grown by real use); admin lock not armed; registration switch true
  - abort if: a pre-existing table lost rows: R1 then ROLLBACK.md decision tree step 2

## E. Render web

- [ ] E1 owner (8 / 14): Render, medbridge-web, Manual Deploy, Clear build cache and deploy; confirm the RC SHA. No environment change
  - expected: Live; owner pastes the Live time
  - abort if: build fails twice: ROLLBACK.md R2 is not needed (old web still serves); stop and report
- [ ] E2 agent (6 / 10): `bash scripts/prod/post-production-checks.sh` (same EXPECT values as G9) and `bash scripts/deploy/prod-readonly-smoke.sh` (POST-DEPLOY.md section 2)
  - expected: both exit 0; logs kept with the deploy report
  - abort if: a security check fails (headers, CORS, cookies, CSRF, admin routes): ROLLBACK.md R1

## F. After the deploy

- [ ] F1 owner (20 / 25): real-device checks, POST-DEPLOY.md section 4; each row PASS on the sign-off sheet (section 6)
  - abort if: existing users cannot sign in or a workspace that worked on 4a35085 fails: ROLLBACK.md R1
- [ ] F2 owner (0, or 6 if D-1 = yes): reopen sign-ups (SAAS_FLAG_OPEN_PILOT=on, Save, restart); agent verifies open_pilot true
- [ ] F3 owner (8 / 11): post-deploy encrypted backup as A4; record the table count the script prints (109 including mb_meta.schema_migrations); verify-backup.sh
  - if it refuses a table: D1 was skipped; run D1, then F3 again
- [ ] Sign-off: owner writes "signed off" with the time; agent posts the deploy report

Decision point 15:20 CST: if the sign-off is not reachable by then, start ROLLBACK.md R1 (24 / 38 minutes). Hard stop 16:00 CST.

## G. Another day (not in the window)

- [ ] F4 owner, decision D-2 (10 / 15): `python -m medbridge.saas.bootstrap protect-platform-admins --confirm "protect the platform admin accounts"` from the owner terminal (owner URL, SAAS_ENV=prod, SSL_CERT_FILE exported)
  - expected: "Platform admin is now locked to the 2 protected accounts (by user id)"
  - verify: `bootstrap status`; verify-post-migration.sql shows the lock armed; owner signs in once
  - abort if: refuses (not exactly two active non-synthetic platform admins): nothing changed
- [ ] D-3 owner, optional, later: SAAS_PROTECTED_ADMIN_IDS on the API (user ids only), Save, restart; agent re-runs C2

## Totals

| Scope | Expected | Maximum |
|---|---|---|
| Core: A1 2/4, A4 10/15, A5 3/5, B1 2/3, B2 2/3, C1 10/18, C2 3/8, D1 2/4, D2 4/6, E1 8/14, E2 6/10, F3 8/11 | 60 min | 101 min |
| Core plus F1 real-device checks (20/25) | 80 min | 126 min |
| Rollback R1 code, if needed | 24 min | 38 min |
| Rollback R2 web only, if needed | 19 min | 31 min |
| R1 plus R3 down scripts, if needed (outside the window) | 46 min | 73 min |
