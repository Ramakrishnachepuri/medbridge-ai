# MedBridge coordinated deployment plan: saas-production 4a35085 to the integrated release candidate

Prepared 2026-12-29 23:45 CST. Documentation and local rehearsal only: nothing in this package has touched GitHub production branches, Render, Neon, Google, Cloudflare, Resend or DNS.

| Item | Value |
|---|---|
| Live now | saas-production 4a3508594e51 (schema 0056, 92 tables in the backup count), API medbridge-saas-api, web medbridge-web, https://medbridge.rsprsai.com |
| Release candidate (RC) | saas-int head 431a5229c30b (as of 2026-12-29 23:30 CST). PLACEHOLDER: integration is still open; the final RC SHA replaces this value in RELEASE-MANIFEST.md before any approval is asked |
| Schema after deploy | 0070 (14 new migrations 0057 to 0070), 108 tables in mb and mb_auth (109 with mb_meta.schema_migrations) |
| Code rollback target | 4a35085 (runs unchanged on the 0070 schema; rehearsed, see BACKWARD-COMPAT.md section 5) |
| Earlier rollback target | b7e06a5 (only if 4a35085 itself had to be abandoned; also runs on 0056 and later) |
| Untouched | main b4cb2da (v1.1.1 Pages and v1 API redeploy on any push to main), saas-review 1a35c3e |
| Latest production backup | medbridge-prod-20261228T1639Z.dump.enc (92 tables, ledger and HMAC OK) |
| Flags live now | SAAS_FLAG_OPEN_PILOT=on, SAAS_FLAG_EMAIL_CODE_SIGNIN=on (pilot until 2027-01-26 12:00 CST), Google sign-in on, Resend sender on |
| Render Blueprint Auto Sync | OFF. Never press Blueprint Sync: render.production.yaml pins flags off that are on in production |

## 1. What changes and what does not

Changes (all inside GitHub branch saas-production, the Render API build, the Render web build and the Neon database schema):

1. Code: 449 files, 79,655 lines added, 569 removed against 4a35085 (data/diff-stat-4a35085-431a522.txt). No Python or npm dependency change: requirements-saas.txt, frontend/package.json and package-lock.json are byte-identical.
2. Schema: migrations 0057 to 0070 run automatically when the new API starts (the Render start command is `python -m medbridge.saas.migrate && exec uvicorn ...`; Render Free has no pre-deploy command). Each migration runs in its own transaction. No migration 0001 to 0056 changed, so there is no checksum drift refusal.
3. Every new patient, doctor or admin feature that needs a flag stays off: the new flags (SAAS_FLAG_RECORDS_LIBRARY, SAAS_FLAG_MESSAGING, SAAS_FLAG_MESSAGING_EMAIL, SAAS_FLAG_CREDITS, SAAS_FLAG_REAL_PAYMENTS, SAAS_FLAG_REFERRALS, SAAS_FLAG_WHICH_DOCTOR, SAAS_FLAG_VOICE_ASSISTANT, SAAS_FLAG_MEDICINE_READS, SAAS_FLAG_CONNECTED_HISTORY, SAAS_FLAG_ADMIN_DELETION, SAAS_FLAG_ACCOUNT_DELETION, SAAS_FLAG_JOB_SCHEDULER, SAAS_FLAG_AI_OPENAI, SAAS_FLAG_AI_HYBRID_TRIAGE) all default to off when the variable is absent, which it is on Render today. Their routes answer 404.
4. Not behind a flag, so visible after deploy: Platform Admin lists, search, views and the in-app registration switch (P4.1, 0057; the switch defaults to open, and the server setting can still close it), Platform Admin suspend, reactivate, archive and activity (P4.2, 0058), the GAPS Google application journey and the protected-admin enforcement (armed only after the owner runs protect-platform-admins, step F4), the P5.3 ten-module patient Home and large text, UX copy changes, and the P5.S log redaction and prompt-injection guard.

Unchanged: Google OAuth client and its redirect URI https://medbridge.rsprsai.com/patient.html (oidc.py and the HTML entry pages are unchanged), Cloudflare Turnstile widget and hostnames (site key and secret unchanged), Resend domain mail.rsprsai.com, its key and the pilot email budget (new templates exist but are only used by flags that stay off), DNS at Namecheap, Neon project medbridge-prod-pg16 and its roles (no migration creates a role; mb_job, mb_app, mb_auth, mb_ai, mb_definer already exist), Render service names, plans, regions and headers.

## 2. Environment variables

Required changes: NONE. The RC starts with exactly today's Render environment (checked in code: every new variable has a default; flags.py refuses start-up only for combinations nobody sets today).

| Variable | Service | Action | Value | Source |
|---|---|---|---|---|
| (all existing variables) | API, web | keep | unchanged | Render dashboard |
| SAAS_PILOT_UNTIL | API | keep | the current end, 2027-01-26 12:00 CST | must stay in the future and at most 30 days away at every API start while SAAS_FLAG_OPEN_PILOT=on (flags.py _open_pilot). Deploy before 2027-01-26 12:00 CST or decide the pilot end first |
| SAAS_PROTECTED_ADMIN_IDS | API | OPTIONAL, owner decision D-3, after F4 | the two platform admin user ids (UUIDs, comma separated; never an address) | printed by `python -m medbridge.saas.bootstrap status` on the owner's terminal; not recorded here |
| SAAS_FLAG_* new flags listed in section 1 | API | do NOT add during the deploy | (absent = off) | render.production.yaml lists them as "off"; adding them later as explicit off is cosmetic |
| VITE_API_BASE, VITE_TURNSTILE_SITE_KEY | web | keep | unchanged | no new VITE_ variable in the RC |
| SAAS_OPENAI_API_KEY | API | must stay ABSENT | | a key without SAAS_FLAG_AI_OPENAI=on refuses start-up in production |
| GEMINI_API_KEY | API | must stay ABSENT | | Gemini is removed; a set key refuses start-up (seen in the rehearsal) |

The RC's own list of every variable will be in rc/ENV-AND-FLAGS.md once integration writes it; this table was built from code (`grep` of SAAS_, VITE_, PROD_ names in backend and frontend at 4a35085 and 431a522: 58 names added, none removed).

## 3. Roles: who does what

- OWNER: everything on Render, Neon, Google, Cloudflare, Resend, Namecheap and the owner's terminal (backups, psql with the owner or backup login, bootstrap commands). The owner holds every key and passphrase; Hark never sees them.
- AGENT (Hark): git operations on GitHub branches with the owner's written approval, read-only public checks (scripts/prod/post-production-checks.sh, deploy/smoke/prod-readonly-smoke.sh), reading Render and Neon results the owner pastes, the chat log and the reports.
- One step per message, as for every deploy since M12. The owner answers each step with its result line before the next is sent.

## 4. Gates before the window (all must be true)

| Gate | Check | Who |
|---|---|---|
| G1 | Final RC SHA has 3 green CI runs, all jobs (28/28), on that exact SHA | agent (ci/jobs.py counts) |
| G2 | RC descends from 4a35085 (`git merge-base --is-ancestor 4a35085 <RC>`): fast-forward possible. True for 431a522 | agent |
| G3 | Local rehearsal on the final RC passed (BACKWARD-COMPAT.md section 5; rerun `deploy/rehearsal/run-all.sh` if the RC changed migrations) | agent |
| G4 | RELEASE-MANIFEST.md filled with the final SHA, migration checksums and approvals list | agent |
| G5 | Owner written approval naming the SHA and the window | owner |
| G6 | Production still at 4a35085: `git ls-remote origin saas-production` and Render Events show 4a35085 Live | agent + owner |
| G7 | Today's date is before 2027-01-26 12:00 CST (pilot end, see section 2) or the owner has decided the pilot end | agent |
| G8 | Open owner decisions D-1 to D-5 (section 9) answered | owner |

## 5. Recommended window and communication

Window: 14:00 to 16:00 CST on a weekday after G1 to G8 hold, earliest 2026-12-30. Reason: 14:00 CST is 01:30 IST the next day, the quietest hour for pilot users in India (the product's languages are English, Telugu and Hindi and the database is in Singapore), while the owner is awake in Dallas. Avoid 2026-12-31 evening to 2027-01-01 (holiday, slower help from anyone) and anything after 2027-01-25 (pilot end). Expected duration 75 to 105 minutes, with 30 minutes of slack for a rollback inside the window.

Communication:

1. T minus 24 h (owner, optional for a pilot of at most 100 people): a short note to pilot users: "MedBridge will be updated on <date> between 14:00 and 16:00 CST (01:30 to 03:30 IST). You may be asked to sign in again; nothing you saved is affected." Rehearsal shows sessions survive, so the sign-in line is caution only.
2. During: the agent posts each step's result in this chat; no public status page exists (free tier).
3. After: the agent posts the sign-off sheet (POST-DEPLOY.md section 6) and a short deploy report; the owner decides whether pilot users get a "what's new" note (only features without flags are visible: section 1 item 4).

## 6. Step-by-step

Times are estimates from the four production deploys of 2026-12-24 to 2026-12-28 (pilot-release-log, release-log-m16-m17) and this rehearsal. "Verify" commands are read-only.

### Phase A: before the deploy (T minus 30 min)

| # | Who | Step | Expected result | Verify | Abort if | Time |
|---|---|---|---|---|---|---|
| A1 | agent | Confirm G1 to G8; post the final SHA and the approval quote | all true | ls-remote; ci/jobs.py | any gate false | 5 min |
| A2 | agent | Baseline public checks against production (still 4a35085) | `post-production-checks.sh` 140 passed, 0 failed with EXPECT_GOOGLE=on EXPECT_EMAIL=on EXPECT_ONBOARDING=on EXPECT_PILOT=on (as on 2026-12-28) | the script's exit code 0 | baseline fails: fix or explain before changing anything | 3 min |
| A3 | owner | D-1: leave sign-ups as they are (recommended) or close them first (SAAS_FLAG_OPEN_PILOT=off, Save, restart) | as decided | auth/options `open_pilot` | | 0 or 6 min |
| A4 | owner | Pre-deploy encrypted backup on the owner's computer: `bash scripts/prod/backup.sh ~/mb-prod-backups` with the mb_backup URL and DUMP_PASSPHRASE from Bitwarden (BACKUP-RECOVERY.md section 2) | `backup OK: 92 tables ... ledger and HMAC tags OK`, new medbridge-prod-<UTC>.dump.enc | `bash scripts/prod/verify-backup.sh <file>`; second copy made | backup fails or not 92 tables: stop, nothing has changed yet | 10 min |
| A5 | owner | Neon manual snapshot of the production branch (Neon Console, project medbridge-prod-pg16, Backup and Restore, create snapshot) | snapshot "production at <UTC> (manual)" listed | owner pastes the name and time | snapshot cannot be made: stop (it is the fast restore path) | 3 min |

### Phase B: GitHub

| # | Who | Step | Expected result | Verify | Abort if | Time |
|---|---|---|---|---|---|---|
| B1 | agent | Fast-forward saas-production from 4a35085 to the RC: `git push origin <RC>:refs/heads/saas-production` (no force; refused if not a fast-forward). Render does not deploy on push (autoDeployTrigger off) | push accepted | `git ls-remote origin saas-production` = RC | push refused as non-fast-forward: stop, re-check G2 | 2 min |
| B2 | agent, only with owner approval D-4 | Annotated tags `saas-prod-<YYYYMMDD>-<rc7>` on the RC and `saas-prod-prev-4a35085` on 4a35085 | tags on origin | `git ls-remote --tags origin 'saas-prod-*'` | | 2 min |

Merge commit alternative: only if the RC were not a descendant of 4a35085 (it is). Then: branch saas-rc-merge from 4a35085, `git merge --no-ff <RC>`, CI 3 greens on that merge commit, and that SHA becomes the RC. Not needed for 431a522.

main is not touched (pushing main redeploys the v1.1.1 Pages site and the v1 API).

### Phase C: Render API (this applies the migrations)

| # | Who | Step | Expected result | Verify | Abort if | Time |
|---|---|---|---|---|---|---|
| C1 | owner | Render, service medbridge-saas-api, Manual Deploy, Deploy latest commit (it must show the RC SHA). Not Blueprint Sync. Do not change the environment in the same step | build then start; the deploy log shows 14 lines `applied migrations/0057_...` to `applied migrations/0070_...`, then uvicorn starting; status Live | owner pastes the "applied" lines and the Live time | build fails (no change made, old instance keeps serving); start fails (see C3) | 6 to 12 min |
| C2 | agent | Health and options, read-only | `/api/v2/health` 200, database ok; `/api/v2/auth/options` shows the same pilot values as before (open_pilot, email_code_signin, Google, registration) and false for every new feature key | curl both, direct and through the web rewrite | health not ok 10 min after Live: go to ROLLBACK.md R1 | 3 min |
| C3 | owner | Only if C1 start failed: copy the first error line from the Render log | Render keeps the previous instance (4a35085) serving; the migrations that finished stay applied, which 4a35085 tolerates (rehearsal step 3) | agent reads the line | a FlagError: fix the variable named and redeploy; a migration error: ROLLBACK.md decision tree, do not retry blindly | 5 min |

Neon side of C1: migrations run as mb_owner (prod_guard refuses neondb_owner, a BYPASSRLS role or a role that does not own the database). Local rehearsal time for all 14 migrations: see BACKWARD-COMPAT.md section 5 (seconds). On Neon add the compute wake-up (a few seconds) and network round trips. Locks: two existing-table constraint swaps (access_grants in 0060, family_links in 0062 and 0065, payments and webhook_events in 0066, patient_medications in 0067) take a short ACCESS EXCLUSIVE lock and revalidate the rows; at pilot size (under 100 accounts) this is milliseconds.

### Phase D: Neon verification and backup role

| # | Who | Step | Expected result | Verify | Abort if | Time |
|---|---|---|---|---|---|---|
| D1 | owner | Re-run the backup role script as mb_owner (new tables need the read-only grant, else the next backup refuses): `psql "$OWNER_URL" -v ON_ERROR_STOP=1 -f scripts/review-backup-role.sql` | no error | D2 | error: stop and paste it (nothing user-facing is affected) | 2 min |
| D2 | owner | Read-only verification queries with the mb_backup login: `psql "$BACKUP_URL" -X -f deploy/sql/verify-post-migration.sql` | migrations 0070 last, 56 rows; 108 tables in mb and mb_auth; existing-table row counts equal the A4 backup's .counts for the same tables (users, memberships, patients, sessions may only grow by real use); platform admin lock not armed yet; registration switch true | owner pastes the output (counts only, no data) | a pre-existing table lost rows: ROLLBACK.md R3 | 5 min |

### Phase E: Render web

| # | Who | Step | Expected result | Verify | Abort if | Time |
|---|---|---|---|---|---|---|
| E1 | owner | Render, service medbridge-web, Manual Deploy, Clear build cache and deploy (must show the RC SHA). Environment unchanged | Live | owner pastes the Live time | build fails: old web keeps serving and works with the new API (the API change is additive); retry once, then ROLLBACK.md R2 | 6 to 10 min |
| E2 | agent | Public checks with the RC's own script: `post-production-checks.sh` (same EXPECT values as A2) and `deploy/smoke/prod-readonly-smoke.sh` | both exit 0 | logs saved under deploy/logs/ | a security check fails (headers, CORS, cookies, CSRF, admin lock): ROLLBACK.md R1 for the web and API | 8 min |

### Phase F: after the deploy

| # | Who | Step | Expected result | Verify | Abort if | Time |
|---|---|---|---|---|---|---|
| F1 | owner | Real-device checks (POST-DEPLOY.md section 4): own platform admin sign-in (email code and authenticator), one pilot patient sign-in on a phone, each workspace once, Telugu and Hindi once | each row PASS on the sign-off sheet | sheet | sign-in broken for existing users: ROLLBACK.md R1 | 20 min |
| F2 | owner | D-1 follow-up: if sign-ups were closed in A3, reopen (SAAS_FLAG_OPEN_PILOT=on, Save, restart) | auth/options open_pilot true | agent curl | | 6 min |
| F3 | owner | Post-deploy encrypted backup (backup.sh, as A4) | `backup OK: 108 tables` (the count line of the backup is per table in mb, mb_auth and mb_meta as the script defines it; record whatever the script prints and compare with the RC's own count) | verify-backup.sh | refuses a table: D1 was skipped, run it | 10 min |
| F4 | owner, decision D-2 | Arm the protected platform admin lock from the owner's terminal: `python -m medbridge.saas.bootstrap protect-platform-admins --confirm "protect the platform admin accounts"` (owner URL, SAAS_ENV=prod, SSL_CERT_FILE exported) | "Platform admin is now locked to the 2 protected accounts (by user id)" | `bootstrap status`; D2 query shows the lock armed | refuses (not exactly two active non-synthetic platform admins): stop, nothing changed | 5 min |
| F5 | agent | Deploy report, sign-off sheet, daily log, memory | report delivered | | | 15 min |

Total: about 75 minutes without A3 and F4, about 105 minutes with both.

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
| DNS (Namecheap) | none | |

## 8. Abort rules for the whole window

- Before C1 nothing in production has changed: any failure in A or B means stop, report, and pick a new window (if B1 already moved the branch, nothing is deployed; leaving saas-production at the RC is harmless because Render deploys only on a manual click, but the agent resets it to 4a35085 with the owner's approval if the deploy is called off for more than a day).
- From C1 on: if existing users cannot sign in, if a workspace that worked on 4a35085 fails, or if a security check fails, go to ROLLBACK.md R1 (code rollback, about 10 minutes, no data loss). Do not try forward fixes inside the window.
- Hard stop: 16:00 CST. If the sign-off is not complete by then, roll back the code and reschedule.

## 9. Owner decisions needed before the window

| # | Decision | Recommendation |
|---|---|---|
| D-1 | Close sign-ups during the window? | No: migrations are additive and take seconds; closing costs two extra API restarts |
| D-2 | Arm the protected platform admin lock (F4) in this window? | Yes, after F1 passes. Consequence: your two admin accounts lose self-service password and authenticator changes; changes only by `recover-platform-admin` from your terminal (docs/handover/RECOVERY.md section 3) |
| D-3 | Also set SAAS_PROTECTED_ADMIN_IDS on the API (API-side refusal in addition to the database lock)? | Optional, later, in a separate restart once F4 worked |
| D-4 | Push git tags for this release? | Yes (two tags, B2); until now rollback points lived only in documents |
| D-5 | Window date | 14:00 to 16:00 CST on a weekday after the gates hold |
