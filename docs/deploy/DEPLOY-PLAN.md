# MedBridge coordinated deployment plan: saas-production 4a35085 to the integrated release candidate

Prepared 2026-12-29 23:45 CST, updated 2026-12-30 01:45 CST with the rehearsal on RC 7e61937 and measured timings. Documentation and local rehearsal only: nothing in this package has touched GitHub production branches, Render, Neon, Google, Cloudflare, Resend or DNS.

Companion documents (all in docs/deploy/): DEPLOY-CHECKLIST.md (the tick-box version of section 6, used during the window), POST-DEPLOY.md (smoke, security checks, monitoring, sign-off sheet), ROLLBACK.md, BACKUP-RECOVERY.md, RELEASE-MANIFEST.md, REHEARSAL-RESULTS.md, BACKWARD-COMPAT.md. Scripts: scripts/deploy/.

| Item | Value |
|---|---|
| Live now | saas-production 4a3508594e51 (schema 0056, 92 tables in the backup count), API medbridge-saas-api, web medbridge-web, https://medbridge.rsprsai.com |
| Release candidate (RC) | saas-int head 7e6193735814 (2026-12-30 00:00 CST). PLACEHOLDER until integration publishes int/RC-CANDIDATE.md; the final RC SHA replaces this value in RELEASE-MANIFEST.md before any approval is asked |
| Schema after deploy | 0070 (14 new migrations 0057 to 0070), 108 tables in mb and mb_auth (109 with mb_meta.schema_migrations) |
| Code rollback target | 4a35085 (runs unchanged on the 0070 schema; rehearsed, BACKWARD-COMPAT.md section 5) |
| Earlier rollback target | b7e06a5 (only if 4a35085 itself had to be abandoned; also runs on 0056 and later) |
| Untouched | main b4cb2da (v1.1.1 Pages and v1 API redeploy on any push to main), saas-review 1a35c3e |
| Latest production backup | medbridge-prod-20261228T1639Z.dump.enc (92 tables, ledger and HMAC OK) |
| Flags live now | SAAS_FLAG_OPEN_PILOT=on, SAAS_FLAG_EMAIL_CODE_SIGNIN=on (pilot until 2027-01-26 12:00 CST), Google sign-in on, Resend sender on |
| Render Blueprint Auto Sync | OFF. Never press Blueprint Sync: render.production.yaml pins flags off that are on in production |
| Window | weekday, 14:00 to 16:00 CST, date chosen by the owner in AP-1 (section 5) |
| Duration (core deploy) | expected about 60 min, maximum about 101 min |
| Duration with owner real-device checks (F1) | expected about 80 min, maximum about 126 min |

## 1. What changes and what does not

Changes (all inside GitHub branch saas-production, the Render API build, the Render web build and the Neon database schema):

1. Code: 456 files, 80,534 lines added, 619 removed against 4a35085 (docs/deploy/evidence/diff-stat-4a35085-7e61937.txt). No Python or npm dependency change: requirements-saas.txt, backend/requirements-hosted*.txt, frontend/package.json and package-lock.json are byte-identical.
2. Schema: migrations 0057 to 0070 run automatically when the new API starts (the Render start command is `python -m medbridge.saas.migrate && exec uvicorn ...`; Render Free has no pre-deploy command). Each migration runs in its own transaction. No migration 0001 to 0056 changed, so there is no checksum drift refusal.
3. Every new patient, doctor or admin feature that needs a flag stays off: the new flags (SAAS_FLAG_RECORDS_LIBRARY, SAAS_FLAG_MESSAGING, SAAS_FLAG_MESSAGING_EMAIL, SAAS_FLAG_CREDITS, SAAS_FLAG_REAL_PAYMENTS, SAAS_FLAG_REFERRALS, SAAS_FLAG_WHICH_DOCTOR, SAAS_FLAG_VOICE_ASSISTANT, SAAS_FLAG_MEDICINE_READS, SAAS_FLAG_CONNECTED_HISTORY, SAAS_FLAG_ADMIN_DELETION, SAAS_FLAG_ACCOUNT_DELETION, SAAS_FLAG_JOB_SCHEDULER, SAAS_FLAG_AI_OPENAI, SAAS_FLAG_AI_HYBRID_TRIAGE) all default to off when the variable is absent, which it is on Render today. Their routes answer 404.
4. Not behind a flag, so visible after deploy: Platform Admin lists, search, views and the in-app registration switch (P4.1, 0057; the switch defaults to open, and the server setting can still close it), Platform Admin suspend, reactivate, archive and activity (P4.2, 0058), the GAPS Google application journey and the protected-admin enforcement (armed only after the owner runs protect-platform-admins, step F4, on a separate day), the P5.3 ten-module patient Home and large text, report reading improvements (M9: units, garbled rows, triage and grounding), UX copy changes, and the P5.S log redaction and prompt-injection guard.

Unchanged: Google OAuth client and its redirect URI https://medbridge.rsprsai.com/patient.html (oidc.py and the HTML entry pages are unchanged), Cloudflare Turnstile widget and hostnames (site key and secret unchanged), Resend domain mail.rsprsai.com, its key and the pilot email budget (new templates exist but are only used by flags that stay off), DNS at Namecheap, Neon project medbridge-prod-pg16 and its roles (no migration creates a role; mb_job, mb_app, mb_auth, mb_ai, mb_definer already exist), Render service names, plans, regions and headers.

## 2. Environment variables

Required changes: NONE. The RC starts with exactly today's Render environment (checked in code: every new variable has a default; flags.py refuses start-up only for combinations nobody sets today). The full list of every variable the RC reads is rc/ENV-AND-FLAGS.md (branch saas-rc-cleanup).

| Variable | Service | Action | Value | Source |
|---|---|---|---|---|
| (all existing variables) | API, web | keep | unchanged | Render dashboard |
| SAAS_PILOT_UNTIL | API | keep | the current end, 2027-01-26 12:00 CST | must stay in the future and at most 30 days away at every API start while SAAS_FLAG_OPEN_PILOT=on (flags.py _open_pilot). Deploy before 2027-01-26 12:00 CST or decide the pilot end first |
| SAAS_ALLOWED_ORIGINS | API | keep | https://medbridge.rsprsai.com | the refresh and CSRF Origin checks depend on it; the rehearsal's only 403 came from leaving it unset (REHEARSAL-RESULTS.md section 3) |
| SAAS_PROTECTED_ADMIN_IDS | API | OPTIONAL, owner decision D-3, after F4 | the two platform admin user ids (UUIDs, comma separated; never an address) | printed by `python -m medbridge.saas.bootstrap status` on the owner's terminal; not recorded here |
| SAAS_FLAG_* new flags listed in section 1 | API | do NOT add during the deploy | (absent = off) | render.production.yaml lists them as "off"; adding them later as explicit off is cosmetic |
| VITE_API_BASE, VITE_TURNSTILE_SITE_KEY | web | keep | unchanged | no new VITE_ variable in the RC |
| SAAS_OPENAI_API_KEY | API | must stay ABSENT | | a key without SAAS_FLAG_AI_OPENAI=on refuses start-up in production |
| GEMINI_API_KEY | API | must stay ABSENT | | Gemini is removed; a set key refuses start-up (seen in the rehearsal) |

## 3. Roles: who does what

- OWNER: everything on Render, Neon, Google, Cloudflare, Resend, Namecheap and the owner's terminal (backups, psql with the owner or backup login, bootstrap commands), and the real-device checks. The owner holds every key and passphrase; Hark never sees them.
- AGENT (Hark): git operations on GitHub branches with the owner's written approval, read-only public checks (scripts/prod/post-production-checks.sh, scripts/deploy/prod-readonly-smoke.sh), reading Render and Neon results the owner pastes, the chat log and the reports.
- One step per message, as for every deploy since M12. The owner answers each step with its result line before the next is sent.

## 4. Gates before the window (all must be true; checked the day before or the morning of the window, not inside it)

| Gate | Check | Who |
|---|---|---|
| G1 | Final RC SHA has 3 consecutive green CI runs, all jobs (28/28), on that exact SHA | agent (job counts from complete logs) |
| G2 | RC descends from 4a35085 (`git merge-base --is-ancestor 4a35085 <RC>`): fast-forward possible. True for 7e61937 (279 commits ahead) | agent |
| G3 | Local rehearsal on the final RC passed (REHEARSAL-RESULTS.md; rerun `scripts/deploy/rehearsal/run-all.sh` if the RC changed migrations or down scripts) | agent |
| G4 | RELEASE-MANIFEST.md filled with the final SHA, migration checksums and approvals list | agent |
| G5 | Owner written approval AP-1 naming the SHA and the window | owner |
| G6 | Production still at 4a35085: `git ls-remote origin saas-production` and Render Events show 4a35085 Live | agent + owner |
| G7 | Today's date is before 2027-01-26 12:00 CST (pilot end, section 2) or the owner has decided the pilot end | agent |
| G8 | Owner decisions D-1, D-2, D-3, D-4 and D-6 answered (section 9) | owner |
| G9 | Baseline public checks against production (still 4a35085) pass: post-production-checks.sh exit 0 and prod-readonly-smoke.sh with the 4a35085 expectations, run within 24 hours before the window (this is step A2, moved out of the window) | agent |

## 5. Recommended window and communication

Window: 14:00 to 16:00 CST on a weekday after G1 to G9 hold. 14:00 CST is 01:30 IST the next day, the quietest hour for pilot users in India (the product's languages are English, Telugu and Hindi and the database is in Singapore), while the owner is awake in Dallas. Avoid 2026-12-31 and 2027-01-01 (holiday, slower help from anyone) and anything after 2027-01-25 (pilot end). First realistic date once the gates hold: Monday 2027-01-04.

Fit: expected 80 minutes including the owner's real-device checks leaves 40 minutes of the 120 for slack. The worst case of 126 minutes does not fit together with a rollback, so three things are deliberately kept out of the window: the gates and the baseline (G1 to G9, before), and arming the protected platform admin lock (F4, decision D-2) on another day after sign-off. Decision point 15:20 CST: if the sign-off sheet cannot be completed by then, start the code rollback (R1, maximum 38 minutes, done by 15:58 CST).

Communication:

1. T minus 24 h (owner, optional for a pilot of at most 100 people): a short note to pilot users: "MedBridge will be updated on <date> between 14:00 and 16:00 CST (01:30 to 03:30 IST). You may be asked to sign in again; nothing you saved is affected." Rehearsal shows sessions survive, so the sign-in line is caution only.
2. During: the agent posts each step's result in this chat; no public status page exists (free tier).
3. After: the agent posts the sign-off sheet (POST-DEPLOY.md section 6) and a short deploy report; the owner decides whether pilot users get a "what's new" note (only features without flags are visible: section 1 item 4).

## 6. Step-by-step

Times are per step, expected / maximum, in minutes. They come from the four production deploys of 2026-12-24 to 2026-12-28 (Render build and start, owner backup) and the rehearsal (database work is under one second locally). "Verify" commands are read-only. DEPLOY-CHECKLIST.md repeats this section as tick boxes.

### Phase A: before the deploy (inside the window, from 14:00 CST)

| # | Who | Step | Expected result | Verify | Abort if | Time |
|---|---|---|---|---|---|---|
| A1 | agent | Confirm G1 to G9 still hold; post the final SHA and the approval quote | all true | `git ls-remote origin saas-production` = 4a35085; CI run ids | any gate false | 2 / 4 |
| A2 | agent | Baseline public checks: done before the window (G9). Re-run only if G9 is older than 24 hours | as G9 | exit codes 0 | baseline fails: fix or explain before changing anything | 0 (before window) |
| A3 | owner | D-1: leave sign-ups as they are (recommended, 0 min) or close them first (SAAS_FLAG_OPEN_PILOT=off, Save, restart, 6 min) | as decided | auth/options `open_pilot` | | 0 (D-1 = no) |
| A4 | owner | Pre-deploy encrypted backup on the owner's computer: `bash scripts/prod/backup.sh ~/mb-prod-backups` with the mb_backup URL and DUMP_PASSPHRASE from the password manager (BACKUP-RECOVERY.md section 2); verify; second copy | `backup OK: 92 tables ... ledger and HMAC tags OK`, new medbridge-prod-<UTC>.dump.enc | `bash scripts/prod/verify-backup.sh <file>` | backup fails or not 92 tables: stop, nothing has changed yet | 10 / 15 |
| A5 | owner | Neon manual snapshot of the production branch (Neon Console, project medbridge-prod-pg16, Backup and Restore, create snapshot) | snapshot "production at <UTC> (manual)" listed | owner pastes the name and time | snapshot cannot be made: stop (it is the fast restore path) | 3 / 5 |

### Phase B: GitHub

| # | Who | Step | Expected result | Verify | Abort if | Time |
|---|---|---|---|---|---|---|
| B1 | agent | Fast-forward saas-production from 4a35085 to the RC: `git push origin <RC>:refs/heads/saas-production` (no force; refused if not a fast-forward). Render does not deploy on push (autoDeployTrigger off) | push accepted | `git ls-remote origin saas-production` = RC | push refused as non-fast-forward: stop, re-check G2 | 2 / 3 |
| B2 | agent, only with owner approval D-4 | Annotated tags `saas-prod-<YYYYMMDD>-<rc7>` on the RC and `saas-prod-prev-4a35085` on 4a35085 | tags on origin | `git ls-remote --tags origin 'saas-prod-*'` | | 2 / 3 |

Merge commit alternative: only if the RC were not a descendant of 4a35085 (7e61937 is). Then: branch saas-rc-merge from 4a35085, `git merge --no-ff <RC>`, CI 3 greens on that merge commit, and that SHA becomes the RC. main is not touched (pushing main redeploys the v1.1.1 Pages site and the v1 API).

### Phase C: Render API (this applies the migrations)

| # | Who | Step | Expected result | Verify | Abort if | Time |
|---|---|---|---|---|---|---|
| C1 | owner | Render, service medbridge-saas-api, Manual Deploy, Deploy latest commit (it must show the RC SHA). Not Blueprint Sync. Do not change the environment in the same step | build then start; the deploy log shows 14 lines `applied migrations/0057_...` to `applied migrations/0070_...`, then uvicorn starting; status Live | owner pastes the "applied" lines and the Live time | build fails (no change made, old instance keeps serving); start fails (see C3) | 10 / 18 |
| C2 | agent | Health and options, read-only | `/api/v2/health` 200, database ok; `/api/v2/auth/options` shows the same pilot values as before (open_pilot, email_code_signin, Google, registration) and false for every new feature key | `curl -s https://medbridge-saas-api.onrender.com/api/v2/health`, the same through https://medbridge.rsprsai.com/api/v2/health, and auth/options | health not ok 10 min after Live: go to ROLLBACK.md R1 | 3 / 8 |
| C3 | owner | Only if C1 start failed: copy the first error line from the Render log | Render keeps the previous instance (4a35085) serving; the migrations that finished stay applied, which 4a35085 tolerates (rehearsal: forced failure at 0064) | agent reads the line | a FlagError: fix the variable named and redeploy; a migration error: ROLLBACK.md decision tree, do not retry blindly | only on failure |

Neon side of C1: migrations run as mb_owner (prod_guard refuses neondb_owner, a BYPASSRLS role or a role that does not own the database). Local time for all 14 migrations: 0.20 s (slowest 0065 at 0.025 s); on Neon add the compute wake-up (a few seconds) and network round trips. Locks measured per migration (BACKWARD-COMPAT.md section 5.3): AccessExclusive on access_grants and documents (0060), doctors and family_links (0062), family_links (0065), payments and webhook_events (0066), patient_medications (0067), google_oidc_states (0070), each held only until that migration commits (milliseconds at pilot size). A pilot request touching such a table in those milliseconds waits; it does not fail.

### Phase D: Neon verification and backup role

| # | Who | Step | Expected result | Verify | Abort if | Time |
|---|---|---|---|---|---|---|
| D1 | owner | Re-run the backup role script as mb_owner (new tables need the read-only grant, else the next backup refuses): `psql "$OWNER_URL" -v ON_ERROR_STOP=1 -f scripts/review-backup-role.sql` | `mb_backup ready: read-only on 109 tables`, no error | D2 | error: stop and paste it (nothing user-facing is affected) | 2 / 4 |
| D2 | owner | Read-only verification queries with the mb_backup login: `psql "$BACKUP_URL" -X -f scripts/deploy/verify-post-migration.sql` | migrations 0070 last, 56 rows; 108 tables in mb and mb_auth; the 17 new tables present; existing-table row counts equal the A4 backup's .counts for the same tables (users, memberships, patients, sessions may only grow by real use); platform admin lock not armed yet; registration switch true | owner pastes the output (counts only, no data) | a pre-existing table lost rows: ROLLBACK.md decision tree step 2 | 4 / 6 |

### Phase E: Render web

| # | Who | Step | Expected result | Verify | Abort if | Time |
|---|---|---|---|---|---|---|
| E1 | owner | Render, service medbridge-web, Manual Deploy, Clear build cache and deploy (must show the RC SHA). Environment unchanged | Live | owner pastes the Live time | build fails: old web keeps serving and works with the new API (the API change is additive); retry once, then ROLLBACK.md R2 | 8 / 14 |
| E2 | agent | Public checks with the RC's own scripts: `bash scripts/prod/post-production-checks.sh` (same EXPECT values as G9) and `bash scripts/deploy/prod-readonly-smoke.sh` (POST-DEPLOY.md section 2) | both exit 0 | logs kept with the deploy report | a security check fails (headers, CORS, cookies, CSRF, admin lock): ROLLBACK.md R1 for the web and API | 6 / 10 |

### Phase F: after the deploy

| # | Who | Step | Expected result | Verify | Abort if | Time |
|---|---|---|---|---|---|---|
| F1 | owner | Real-device checks (POST-DEPLOY.md section 4): own platform admin sign-in, one pilot patient sign-in on a phone, each workspace once, Telugu and Hindi once | each row PASS on the sign-off sheet (POST-DEPLOY.md section 6) | sheet | sign-in broken for existing users: ROLLBACK.md R1 | 20 / 25 |
| F2 | owner | D-1 follow-up: only if sign-ups were closed in A3, reopen (SAAS_FLAG_OPEN_PILOT=on, Save, restart) | auth/options open_pilot true | agent curl | | 0 (D-1 = no) |
| F3 | owner | Post-deploy encrypted backup (backup.sh, as A4) | `backup OK` with the new table count (109 including mb_meta.schema_migrations; record what the script prints) | verify-backup.sh | refuses a table: D1 was skipped, run it | 8 / 11 |
| F4 | owner, decision D-2, ANOTHER DAY | Arm the protected platform admin lock from the owner's terminal: `python -m medbridge.saas.bootstrap protect-platform-admins --confirm "protect the platform admin accounts"` (owner URL, SAAS_ENV=prod, SSL_CERT_FILE exported) | "Platform admin is now locked to the 2 protected accounts (by user id)" | `bootstrap status`; verify-post-migration.sql shows the lock armed | refuses (not exactly two active non-synthetic platform admins): stop, nothing changed | 10 / 15, outside the window |
| F5 | agent | Deploy report, sign-off sheet, daily log | report delivered | | | after the window |

### Totals

| Scope | Steps | Expected | Maximum |
|---|---|---|---|
| Core deploy | A1, A4, A5, B1, B2, C1, C2, D1, D2, E1, E2, F3 | 60 min | 101 min |
| Core plus owner real-device checks | the above plus F1 | 80 min | 126 min |
| Not in the window | G1 to G9 and A2 (before), F4 (another day), F5 (after) | | |
| Only if decided or on failure | A3 and F2 (6 min each), C3 | | |

Expected sums: 2 + 10 + 3 + 2 + 2 + 10 + 3 + 2 + 4 + 8 + 6 + 8 = 60; F1 adds 20. Maximum sums: 4 + 15 + 5 + 3 + 3 + 18 + 8 + 4 + 6 + 14 + 10 + 11 = 101; F1 adds 25.

## 7. External services, one by one

| Service | Change | Why |
|---|---|---|
| GitHub | saas-production fast-forward to the RC; optional tags (D-4) | B1, B2 |
| Render API medbridge-saas-api | Manual Deploy of the RC; no env change | C1 |
| Render web medbridge-web | Clear cache and deploy of the RC; no env change | E1 |
| Render Blueprint | none; never Sync (would reset the owner-set flags to the yaml's "off" and remove the hand-set Google redirect, then the API refuses to start or the pilot closes) | rule since 2026-12-23 |
| Neon | migrations 0057 to 0070 through the API start; backup role re-run (D1); snapshot before (A5) | C1, D1 |
| Google OAuth (project medbridge-ai) | none: redirect URI and origin unchanged | oidc.py unchanged |
| Cloudflare Turnstile | none: same site key, secret and hostname medbridge.rsprsai.com | no Turnstile code or key change |
| Resend | none: same domain, key and budget (SAAS_EMAIL_DAILY_BUDGET, SAAS_EMAIL_STAFF_RESERVE, SAAS_EMAIL_MONTHLY_GUARD) | new templates used only by off flags |
| Scheduler or cron | none. Render Free has no cron; SAAS_FLAG_JOB_SCHEDULER is refused on production by the code whatever its value; .github/workflows/review-jobs.yml targets the review stack only, and scheduled GitHub workflows run only from the default branch (main). Retention and deletion jobs therefore do not run on production; with every related flag off there is nothing for them to do | GAPS (c) |
| DNS (Namecheap) | none during the window. DMARC and CAA records are separate owner items (RELEASE-MANIFEST.md section 7), not part of this deploy | |

## 8. Abort rules for the whole window

- Before C1 nothing in production has changed: any failure in A or B means stop, report, and pick a new window (if B1 already moved the branch, nothing is deployed; leaving saas-production at the RC is harmless because Render deploys only on a manual click, but the agent resets it to 4a35085 with the owner's approval if the deploy is called off for more than a day).
- From C1 on: if existing users cannot sign in, if a workspace that worked on 4a35085 fails, or if a security check fails, go to ROLLBACK.md R1 (code rollback, expected 24, maximum 38 minutes, no data loss). Do not try forward fixes inside the window.
- Decision point 15:20 CST: sign-off not reachable means start R1 then. Hard stop 16:00 CST.

## 9. Owner decisions needed before the window

| # | Decision | Recommendation |
|---|---|---|
| AP-1 | Final RC SHA and the window (weekday, 14:00 to 16:00 CST) | approve once G1 to G4 hold on the final SHA |
| D-1 | Close sign-ups during the window? | No: migrations are additive and take seconds; closing costs two extra API restarts (12 minutes) |
| D-2 | Arm the protected platform admin lock (F4)? | Yes, on another day after the sign-off, so the window keeps its slack. Consequence: your two admin accounts lose self-service password and authenticator changes; changes only by `recover-platform-admin` from your terminal (docs/handover/RECOVERY.md section 3) |
| D-3 | Also set SAAS_PROTECTED_ADMIN_IDS on the API (API-side refusal in addition to the database lock)? | Optional, later, in a separate restart once F4 worked |
| D-4 | Push git tags for this release? | Yes (two tags, B2); until now rollback points lived only in documents |
| D-6 | Restore drill of a real backup plus the RC migrations on a throwaway copy before the window | Recommended (BACKUP-RECOVERY.md section 4): the only evidence on real rows before the deploy |
