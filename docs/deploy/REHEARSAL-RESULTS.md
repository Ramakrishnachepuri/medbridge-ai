# MedBridge deployment rehearsal results: 4a35085 to RC 7e61937

Run 2026-12-30 01:00:26 to 01:01:19 CST (53 s end to end) on the local sandbox, inside one hold of the shared machine lock. Repeated 2026-12-30 01:10:58 to 01:11:55 CST with the scripts as committed under scripts/deploy/rehearsal (same verdicts, section 8). LOCAL ONLY: PostgreSQL 16 on 127.0.0.1:56730, synthetic seed, throwaway keys deleted after the run. Nothing on Render, Neon, Google, Cloudflare, Resend, DNS or any production branch was touched.

| Item | Value |
|---|---|
| Old code (production now) | saas-production 4a35085 (a detached checkout, OLD_DIR) |
| RC rehearsed | origin saas-int head 7e61937 (merge M9 saas-acc-r5 87ed94e on top of 431a522), `git archive` of backend, db, scripts and data (RC_DIR). 7e61937 adds no migration against 431a522 (the earlier rehearsal target) |
| Database | `medbridge` owned by `mb_owner` (LOGIN CREATEROLE CREATEDB, not superuser, no BYPASSRLS, as on Neon); 4a35085 migrations 0001 to 0056 plus the repository's synthetic pilot-like seed (15 accounts, 2 platform admins, patients, family, doctors, clinic, records, appointments, consents, grants, audit rows) |
| APIs | uvicorn from each checkout, SAAS_ENV=test (dev mailbox email codes), one SAAS_JWT_SECRET for both versions (as on Render), SAAS_ALLOWED_ORIGINS=http://127.0.0.1:4180 |
| Scripts | scripts/deploy/rehearsal/run-all.sh (driver), rh.sh (phases), dbstate.py (integrity snapshot), miglocks.py (per-migration time and locks), apismoke.py (API smoke and session reuse), compare.py (verdicts), integrity_csv.py (per-table file), refprobe.py and phase-8b.sh (refresh 403 root cause). Paths come from OLD_DIR, RC_DIR, REH_PG_BIN, REH_PY, REH_WORK, REH_OUT and REH_PORT |
| Raw evidence (committed) | docs/deploy/evidence/: run-all.txt, run-all-committed-scripts.txt, results.json, results.md, integrity-per-table.csv, miglocks-medbridge.json, miglocks-medbridge_fail.json, refprobe.json, timings.txt, smoke-local-rc.txt, verify-post-migration.txt, down.txt, schema-diff.txt, migrations-sha256.txt, down-sha256.txt, diff-stat-4a35085-7e61937.txt. The state-*.json snapshots (about 60 KB each) stay with the local run |

## 1. Verdict per owner requirement

| # | Requirement | Result | Evidence | Timing (local) |
|---|---|---|---|---|
| 1 | Database integrity (row counts and checksums before and after, FK orphans, constraints, sequences, RLS, grants) | PASS | premig to post: 0 rows lost or altered in all 91 tables of 0056 (row-level md5 multiset), 10 rows added only by the migrations' reference INSERTs (feature_flags 1, permissions 1, plan_features 6, plans 1, role_permissions 1); FK orphans 0 of 283 foreign keys; 0 constraints not validated (593 before, 803 after); sequences unchanged (2 existing, 2 new unused); RLS flags unchanged on all 91 existing tables, all 17 new tables have RLS enabled and forced and at least one policy; ACL unchanged on all 91 existing tables; policies unchanged on existing tables; roles unchanged (7), no superuser or BYPASSRLS flag changed; platform admins 2 before and after | integrity snapshot 0.08 to 0.19 s per database |
| 2 | Backward compatibility (4a35085 sessions, accounts and records usable on the RC; refresh flow with correct origins) | PASS | API smoke 2-rc-on-0070: 55 passed, 0 failed. For each of 5 accounts (patient, family member, doctor, clinic admin, platform admin) the access token AND the refresh cookie issued by 4a35085 are accepted by the RC (/me 200, /auth/session returns the same CSRF value, /auth/refresh 200). Same in the other direction after the code rollback (3-old-on-0070: 55/55) and after the down scripts (4-old-after-down: 55/55). The earlier 403 is explained in section 3 (rehearsal set-up, not a code defect) | each smoke 0.6 to 1.0 s |
| 3 | Existing functionality (smoke of current pilot features on the RC against the upgraded copy) | PASS | 2-rc-on-0070: email-code sign-in for 5 roles, refresh, /me, patient profiles, Home, records, appointments, medicines for patient and family member, doctor and admin workspaces answer as on 4a35085 (403 step-up or MFA where 4a35085 also answers 403), 5 new routes 404 while their flags are off. scripts/deploy/prod-readonly-smoke.sh against the local RC: 27 passed, 0 failed (section 5) | 0.6 s; smoke script 2 s |
| 4 | Migration safety (locks and duration per migration, idempotent re-run, forced failure at 0064 and recovery) | PASS | 14 migrations, one transaction each, 0.20 s in total (slowest 0065 at 0.025 s); locks in section 2. RC start command on the upgraded database applied 0 migrations, EXIT 0 (idempotent). 0064 made to fail (in-memory `SELECT 1/0`): 0057 to 0063 stayed applied, 0064 rolled back completely (99 tables, 49 ledger rows, FK orphans 0, 0 existing rows lost), 4a35085 ran on the partial schema (35/35), then the unmodified RC start command applied the remaining 7 (0064 to 0070) and the RC ran (35/35) | migrations 0.20 s; re-run 0.41 s; failure run 0.124 s; resume 0.54 s |
| 5 | Backup restoration (encrypted dump, restore, integrity check, timed) | PASS | pg_dump -Fc plus openssl aes-256-cbc pbkdf2 600,000 (same algorithm as scripts/prod/backup.sh), 855,808 bytes encrypted, sha256 verified before decrypt; pg_restore --single-transaction into a new database: 0 rows lost or added in 91 tables (premig to restored), FK orphans 0, constraints, sequences, RLS, ACL (owner default made explicit) identical; 4a35085 ran on it (35/35); RC migrations on the restored copy applied 14, 0 existing rows lost | backup 0.31 s; decrypt and restore 0.59 s; upgrade of restored copy 0.65 s |
| 6 | Rollback (down scripts and restore paths, timed, 4a35085 runs after) | PASS with one documented residue | R1 code rollback: 4a35085 starts on the 0070 schema (1.1 s) and passes 55/55 reusing the RC's sessions. R3: all 12 down scripts EXIT 0 in 0.40 s (0.02 to 0.04 s each); after them 91 tables, 42 ledger rows, FK orphans 0, every 0056 table back to its 0056 row set (predown to down removes exactly the 10 reference rows the migrations added); schema identical to the 0056 snapshot except the two enum values `records_sharing` and `messaging` left in mb.consent_purpose (PostgreSQL cannot drop an enum value; 4a35085 never uses them) and the mb_backup grants and policies created by step D1 after the snapshot; 4a35085 passes 55/55 after the down scripts; the RC migrates the rolled-back database again (14 applied, 0.57 s). R5: section 1 row 5 | R1 start 1.1 s; R3 0.40 s; re-up 0.57 s |

Row change explained, not counted as loss: between the pre-migration snapshot and the end of the run, 5 rows of mb_auth.refresh_tokens differ. They are the refresh tokens issued by 4a35085 in smoke 1 and rotated later by the reuse checks (used_at set), which is the application's own write. Pair premig to post (migrations only) shows 0 rows lost or altered.

## 2. Migration duration and locks on tables that exist at 0056 (measured just before each commit)

| Migration | Seconds | Strongest lock per existing table |
|---|---|---|
| 0057 platform admin lists | 0.012 | feature_flags RowExclusive, flag_overrides AccessShare |
| 0058 admin lifecycle | 0.012 | audit_log Share; memberships, tenants, users ShareRowExclusive |
| 0059 test data deletion | 0.012 | tenants, users ShareRowExclusive; doctors, memberships, patients AccessShare |
| 0060 records library | 0.021 | access_grants, documents AccessExclusive; patients, tenants, users ShareRowExclusive |
| 0061 document analyses | 0.012 | documents, patients, tenants, users ShareRowExclusive |
| 0062 Message a Doctor | 0.016 | doctors, family_links AccessExclusive; access_grants, patients, tenants, users ShareRowExclusive; memberships AccessShare |
| 0063 guidance sessions | 0.010 | patients, tenants, users ShareRowExclusive |
| 0064 credits ledger | 0.018 | patients, tenants, users ShareRowExclusive; memberships AccessShare |
| 0065 plans, pricing, promos | 0.025 | family_links AccessExclusive; plans, tenants, users ShareRowExclusive; permissions, plan_features, role_permissions RowExclusive; roles RowShare; memberships AccessShare |
| 0066 payments purpose | 0.011 | payments, webhook_events AccessExclusive; users ShareRowExclusive |
| 0067 medicine photo | 0.009 | patient_medications AccessExclusive; documents ShareRowExclusive; reminders AccessShare |
| 0068 audit anchors | 0.010 | tenants ShareRowExclusive |
| 0069 voice summary | 0.006 | none |
| 0070 owner lock, deletion jobs | 0.010 | google_oidc_states AccessExclusive; google_identities, passwords, totp_factors, webauthn_credentials ShareRowExclusive; memberships, roles AccessShare |

Meaning for production: an AccessExclusive lock blocks reads and writes of that table, ShareRowExclusive blocks writes (and other DDL) but not reads; each is held only until its migration commits. Locally the longest hold is 0.025 s. On Neon each migration adds network round trips and the first one the compute wake-up (seconds). The Render start command runs the migrations before uvicorn starts, while 4a35085 keeps serving; a pilot request that touches a locked table in those seconds waits, it does not fail. Lock waits are not a deploy risk at pilot size.

## 3. Refresh cookie 403 from the earlier run: root cause

Code path (identical in 4a35085 and 7e61937, backend/medbridge/saas/cookies.py and app.py): POST /api/v2/auth/refresh first calls `origin_ok`; a request whose Origin header is present but not allowed is refused with 403 `origin_not_allowed`. With SAAS_ALLOWED_ORIGINS unset, the only allowed Origin is the API's own host (`_own_origin_ok`). The earlier rehearsal started the APIs without SAAS_ALLOWED_ORIGINS while apismoke sent `Origin: http://127.0.0.1:4180`, so the refresh calls were refused by design. Production sets SAAS_ALLOWED_ORIGINS to the web origin, which is why the same flow works there today.

Proof in this run: with SAAS_ALLOWED_ORIGINS=http://127.0.0.1:4180 every cross-version refresh passed (15 of 15 across smokes 2, 3 and 4), and the same smokes show a refresh from https://evil.example refused with 403 `origin_not_allowed` before the token is looked at.

Direct reproduction (phase 8b, scripts/deploy/rehearsal/phase-8b.sh and refprobe.py, run 2026-12-30 01:09 CST and again in the committed-scripts run at 01:11 CST; evidence/refprobe.json): RC API started WITHOUT SAAS_ALLOWED_ORIGINS, newest saved session, correct CSRF value:

| Probe | Result |
|---|---|
| (a) refresh with Origin http://127.0.0.1:4180 (not the API's own origin) | 403 `origin_not_allowed` ("This site may not call the API.") |
| (b) the same cookie with no Origin header | 200, tokens issued (so (a) did not consume or damage the cookie) |
| (c) the rotated cookie with the API's own origin | 200, tokens issued |

The 403 depends only on the Origin allow-list, never on the cookie: exactly the earlier symptom, reproduced and explained. (In the first run's inline step 8b the probe hit the sign-in rate limit, 429, because it tried a fresh sign-in; the separate phase reuses a saved session instead.)

Verdict: not a code defect. The refresh cookie is single-use (rotation with reuse detection, auth.py `refresh`): reusing a rotated cookie ends the session with 401 `refresh_reused`, never a 403, so single-use cookies were not the cause either.

## 4. Per-table integrity

Every one of the 91 tables of 0056, with row counts before migration, after migration, after the down scripts and in the restored copy, md5 over each table's 0056 columns, RLS flags, ACL equality and policy counts: docs/deploy/evidence/integrity-per-table.csv (91 rows) and results.md. Summary:

| Snapshot | Tables | Ledger rows | Rows | FKs checked | FK orphans | Not validated | Constraints | Functions | Triggers | Platform admins |
|---|---|---|---|---|---|---|---|---|---|---|
| pre (0056, seed) | 91 | 42 | 326 | 226 | 0 | 0 | 593 | 255 | 110 | 2 |
| premig (after 4a35085 smoke, before backup) | 91 | 42 | 375 | 226 | 0 | 0 | 593 | 255 | 110 | 2 |
| post (0070) | 108 | 56 | 394 | 283 | 0 | 0 | 803 | 404 | 130 | 2 |
| down (after 12 down scripts) | 91 | 42 | 483 | 226 | 0 | 0 | 593 | 255 | 110 | 2 |
| restored (from encrypted dump) | 91 | 42 | 375 | 226 | 0 | 0 | 593 | 255 | 110 | 2 |
| restored-up (RC on restored copy) | 108 | 56 | 443 | 283 | 0 | 0 | 803 | 404 | 130 | 2 |
| failpartial (0064 failed) | 99 | 49 | 376 | 255 | 0 | 0 | 717 | 343 | 118 | 2 |
| failresumed | 108 | 56 | 443 | 283 | 0 | 0 | 803 | 404 | 130 | 2 |

Row totals grow between snapshots only through API smoke sign-ins (sessions, refresh tokens, devices, attempts, audit rows). The 36 tables without forced RLS are the same 36 before and after (reference catalogues and mb_auth tables; a design choice of earlier milestones); the migrations change none of them.

## 5. scripts/deploy/prod-readonly-smoke.sh against the LOCAL RC only

`API=http://127.0.0.1:8782 WEB= ORIGIN=http://127.0.0.1:4180 EXPECT_ENV=test EXPECT_OPEN_PILOT=off`: 27 passed, 0 failed (evidence/smoke-local-rc.txt): health, auth/options JSON with every new feature false, 11 flag-off routes 404, 6 anonymous calls refused, forged token refused on a new admin route, CORS preflight allowed for the web origin and refused for https://evil.example, PATCH not allowed (7e61937 does not contain the D6 fix), TRACE not allowed, refresh without cookie and from a foreign Origin refused. EXPECT_OPEN_PILOT=off is required locally because SAAS_ENV=test cannot turn the open pilot on (flags.py); in the first pass with the production default (on) the only failure was exactly that line. The script was never pointed at production.

## 6. Step D1 and D2 in the rehearsal

scripts/review-backup-role.sql as mb_owner on the upgraded database: "mb_backup ready: read-only on 109 tables". scripts/deploy/verify-post-migration.sql as mb_backup: EXIT 0, 56 ledger rows ending at 0070, 108 tables, the 17 new tables present (evidence/verify-post-migration.txt).

## 7. What this rehearsal cannot show

Real production rows (owner decision D-6: restore drill of the real backup plus RC migrations on a copy), Neon latency and compute wake-up, Render build and start times (taken from the last four deploys instead, DEPLOY-PLAN.md section 6), production-only flags (open pilot, email code sign-in, Google redirect) and real browsers on real devices (POST-DEPLOY checks F1).

## 8. Repeat with the committed scripts

To prove the scripts as committed (paths from environment variables instead of sandbox paths), the whole rehearsal was run again from scripts/deploy/rehearsal on 2026-12-30 01:10:58 to 01:11:55 CST (57 s), with RC_DIR set to the saas-rc-deploy worktree (7e61937 plus documentation; backend, db and scripts/review-backup-role.sql identical to 7e61937), OLD_DIR set to 4a35085, and a separate throwaway cluster on port 56731 (evidence/run-all-committed-scripts.txt).

| Check | First run 01:00 CST | Committed-scripts run 01:11 CST |
|---|---|---|
| 0056 rows lost or altered by the migrations (91 tables) | 0 (10 reference rows added) | 0 (10 reference rows added) |
| FK orphans, constraints not validated | 0 of 283, 0 (593 to 803) | 0 of 283, 0 (593 to 803) |
| Migrations, total and slowest | 0.20 s, 0065 0.025 s | 0.218 s, 0065 0.027 s |
| Idempotent re-run | 0 applied | 0 applied |
| API smokes (old on 0056, RC on 0070, old after code rollback, old after down, old on restored, old on partial, RC after resume) | 35, 55, 55, 55, 35, 35, 35 passed, 0 failed | 35, 55, 55, 55, 35, 35, 35 passed, 0 failed |
| prod-readonly-smoke.sh vs local RC | 27/27 | 27/27 |
| Encrypted dump, restore | 855,808 bytes, 0.59 s, 0 rows differ | 855,840 bytes, 0.60 s, 0 rows differ |
| 12 down scripts | 0.40 s, schema equals the 0056 snapshot except 2 enum values | 0.69 s, same result |
| Forced failure at 0064 | 0057 to 0063 kept, 0064 rolled back, resume applies 7 | same |
| Refresh 403 probe | 429 inline (sign-in limit); 403, 200, 200 in phase 8b | 403, 200, 200 |
| integrity-per-table.csv | 91 rows | 91 rows; counts, RLS, ACL and policies identical to the first run (md5 values differ because the seed creates new random ids each run) |

One harmless irregularity in the second run: the driver file was edited while it was running (a comment line added so that the logged backup-role command carries no password), which made bash read one line out of step (`ho: command not found`) and repeat the idempotent RC migrate once (0 applied). The committed run-all.sh contains that fix; no result depends on it. The local backup-role logs that held the throwaway owner password of the now deleted clusters were redacted, and no such log is committed.
