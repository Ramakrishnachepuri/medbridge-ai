# MedBridge rollback plan for the coordinated deployment (RC on top of 4a35085)

Prepared 2026-12-29 CST, updated 2026-12-30 01:45 CST with the rehearsal on RC 7e61937. Every timing marked "rehearsed" comes from the local rehearsal (REHEARSAL-RESULTS.md; PostgreSQL 16, synthetic pilot-sized data, production-shaped non-superuser owner). Production timings (expected / maximum minutes) add Render build and start time, Neon network latency and owner steps; those come from the deploys of 2026-12-24 to 2026-12-28. The Neon snapshot restore and the full dump restore cannot be measured locally; their ranges are estimates.

## 1. Rollback options at a glance

| Option | What it undoes | Data written since the deploy | Who | Time (expected / maximum) | Use when |
|---|---|---|---|---|---|
| R1 code rollback | API and web code back to 4a35085; the schema stays at 0070 | kept | owner (Render), agent verifies | 24 / 38 min (rehearsed locally: 4a35085 starts on 0070 in 1.1 s, smoke 55/55) | first answer to any functional or security problem after C1 |
| R2 web-only rollback | web back to 4a35085, API stays on the RC | kept | owner | 19 / 31 min | the problem is only in the new web build (the old web works with the new API: the API change is additive) |
| R3 schema rollback by down scripts | migrations 0070 to 0057 removed, schema back to 0056 | kept in every pre-existing table; anything stored ONLY in the 17 new tables or the 6 new columns is dropped | owner (psql as mb_owner), written approval | 46 / 73 min in total including R1 (R3 itself 22 / 35 after R1; local run of all 12 down scripts: 0.40 s) | only if the 0070 schema itself harms 4a35085 (not seen in the rehearsal) |
| R4 Neon snapshot restore | database back to the A5 snapshot | LOST since the snapshot | owner (Neon console) | 20 to 40 min (estimate, not measurable locally) | data damage found soon after the deploy |
| R5 restore from encrypted dump | database rebuilt from the A4 backup in a new database | LOST since the backup (the ledger replays deletions and revocations) | owner (restore.sh) | 1 to 2 h (estimate; the decrypt and restore step itself took 0.59 s locally) | Neon itself unusable or the snapshot also damaged |

Tie to recovery objectives (docs/handover/PRODUCTION-BACKUPS.md section 8, free tier, no service level): R1 and R2 lose nothing (recovery point zero) and restore service in 24 / 38 and 19 / 31 minutes. R3 keeps every pre-existing row and takes 46 / 73 minutes including R1. R4 has a recovery point of "since the A5 snapshot" (the deploy window, minutes) and 20 to 40 minutes of recovery time. R5 has a recovery point of "since the A4 backup" and 1 to 2 hours of recovery time. Detection time and owner availability are not included and are unbounded today.

## 2. Decision tree

1. Did C1 (API deploy) fail to start?
   - Yes: Render keeps the 4a35085 instance serving. Read the first error line.
     - FlagError or AI provider refusal: an environment variable is wrong; fix it (Save only), Manual Deploy again. No rollback needed.
     - A migration error: the migrations before it are applied, the failing one is not (each runs in its own transaction). 4a35085 keeps serving on that partly migrated schema, which it tolerates (it already runs on the full 0070 schema, rehearsal step 3). Stop. Do not redeploy the RC until the cause is understood. Optionally take R3 for the applied ones later, with approval.
   - No: go to 2.
2. Is the problem in the database data (rows missing or wrong in pre-existing tables)?
   - Yes, found within the window: R1 first (stop new writes by new code), then R4. If the snapshot is unusable: R5.
   - No: go to 3.
3. Is the problem only on the web pages (API checks pass, pages broken)?
   - Yes: R2.
   - No: R1.
4. After R1, does 4a35085 work normally (POST-DEPLOY.md checks with the 4a35085 expectations)?
   - Yes: stay there. Keep the 0070 schema (nothing is lost, the next RC deploy needs no migration rerun). Plan the fix as a new RC.
   - No, and the cause is a 0057 to 0070 object: R3 with the owner's written approval, then check again.

## 3. R1 code rollback (Render)

1. Owner: Render, medbridge-saas-api, Manual Deploy, "Deploy a specific commit", 4a3508594e51a2f557f3a827866e4b510c3e9bca (or Rollback on the 4a35085 entry in the service's Deploys list). Do not change the environment.
   - Expected: Live in 8 minutes, at most 12. The start command runs `python -m medbridge.saas.migrate` from 4a35085: it finds every 0001 to 0056 migration applied with matching checksums and simply ignores the newer ledger rows 0057 to 0070 (4a35085 migrate.py only refuses a CHANGED file, never an unknown applied one). Rehearsed: starts, health ok.
2. Owner: Render, medbridge-web, Manual Deploy, specific commit 4a35085, Clear build cache.
3. Agent: `bash scripts/prod/post-production-checks.sh` from the 4a35085 checkout with the A2 EXPECT values: 140 passed, 0 failed expected.
4. Owner: sign in once with the platform admin account.
5. GitHub: leave saas-production at the RC (Render deploys only by a manual click and the commit chosen there), or, with the owner's approval, reset the branch: `git push --force-with-lease=saas-production:<RC> origin 4a35085:refs/heads/saas-production`. The force push is the only non-fast-forward git action in this plan and needs its own written approval.
- Sessions: the JWT secret and the cookie code are the same in both versions, so people stay signed in across R1 (rehearsed in both directions).
- Feature effects: Platform Admin lists, lifecycle actions and the new patient Home disappear again; data they wrote stays in the new tables, unused by 4a35085.
- Protected admin lock: if F4 already ran, the database triggers of 0058 and 0070 stay armed under 4a35085. 4a35085 has no code that changes platform admin accounts outside what the lock allows except its own Members screen; the lock then refuses those changes with a database error. If that matters, run `bootstrap unprotect-platform-admins` from the RC checkout first (owner terminal), then roll back.

## 4. R2 web-only rollback

Owner: Render, medbridge-web, Manual Deploy, specific commit 4a35085, Clear build cache. The 4a35085 web calls only endpoints that exist unchanged in the RC API. Agent: post-production-checks with the RC API (all API checks unchanged).

## 5. R3 schema rollback by down scripts

Preconditions: R1 done (4a35085 serving), owner written approval naming R3, a fresh encrypted backup (backup.sh; it covers the new tables only after D1 was run), and the owner's terminal with the OWNER login (mb_owner).

Order (newest first; one file covers 0064 to 0066), each in one transaction, stop at the first error:

```bash
# on the owner's computer, in a checkout of the RC commit; OWNER_URL read with read -rs, never typed on the command line
for f in db/rollback/0070_gaps_owner_lock_deletion_jobs db/down/0069_p5v_voice_summary db/rollback/0068_p5s_audit_anchors \
         db/rollback/0067_p54_medicine_photo db/rollback/0064_0066_p5c_credits db/down/0063_p52_guidance_sessions \
         db/rollback/0062_mad_message_a_doctor db/rollback/0061_p51_document_analyses db/rollback/0060_p5l_records_library \
         db/rollback/0059_p4_3_test_data_deletion db/rollback/0058_p4_2_admin_lifecycle db/rollback/0057_p4_1_platform_admin_lists; do
  psql "$OWNER_URL" -X -q -v ON_ERROR_STOP=1 -1 -f "$f.down.sql" || break
done
```

What each down script refuses on purpose (they protect data rather than drop it silently):

- 0070: refuses while a real-user account deletion is waiting in its grace period.
- 0068: refuses while an audit anchor exists, unless the session sets `SET LOCAL mb.p5s_down = 'discard'` (owner decision: the anchors are evidence).
- 0064 to 0066: refuses while the credits ledger holds data, unless `SET LOCAL mb.p5c_down = 'discard'`.
- With every new flag off, these tables are expected to be empty, so no refusal is expected.

Data-loss implications: pre-existing tables keep every row; the down scripts drop the 17 new tables and the 6 new columns (documents.storage_backend and the library columns, access_grants.document_ids, doctors.accepts_messages, family_links.monthly_credit_limit, payments.purpose and payments.credits, patient_medications.document_id, google_oidc_states.journey) and restore the old check constraints. Rows that only the RC could create (an admin archive state, a test-data deletion record, a records-library document, a message, a credit entry) are lost. Two enum values stay in mb.consent_purpose ('records_sharing', 'messaging') because PostgreSQL cannot drop an enum value; 4a35085 never uses them; documented in 0060's down script. Rehearsal: schema after the 12 down scripts is identical to the 0056 snapshot except those two enum values and the mb_backup grants made by step D1 (pg_dump --schema-only diff, docs/deploy/evidence/schema-diff.txt).

Time after R1 (expected / maximum): fresh backup 10 / 15, the 12 down scripts on Neon including connection 5 / 8, verification SQL 4 / 6, public checks and owner sign-in 3 / 6; R3 itself 22 / 35, with R1 46 / 73 minutes. Rehearsed locally: 12 scripts in 0.40 s (0.02 to 0.04 s each), schema back to the 0056 snapshot except the two enum values, 4a35085 smoke 55/55 after them, and the RC re-migrates the rolled-back database (14 applied, 0.57 s).

After R3: `psql "$BACKUP_URL" -f scripts/deploy/verify-post-migration.sql` (expects 42 migrations at 0056 and 91 tables now) and post-production-checks.

## 6. R4 Neon snapshot restore

1. Owner: Render, medbridge-saas-api, Suspend (a running API must not write during the restore).
2. Owner: Neon Console, project medbridge-prod-pg16, Backup and Restore, restore the production branch from the A5 snapshot (or, within 6 hours, to a point in time just before the damage). Neon keeps the replaced state as a backup branch.
3. Owner: Resume the API; if the restored point is before C1, deploy 4a35085 (R1) first, because the RC would re-apply 0057 to 0070 at start (harmless, but it repeats the deploy).
4. Agent: post-production-checks; owner signs in once. Everyone signs in again only if sessions were created after the snapshot.
5. Recovery point: everything written after the snapshot is gone; the owner writes down the window.

## 7. R5 restore from the encrypted dump

Follow docs/handover/PRODUCTION-BACKUPS.md section 7 exactly: Suspend the API, new Neon project or database, scripts/prod/neon-owner.sql, `bash scripts/prod/restore.sh <A4 dump> <NEWEST ledger>`, point SAAS_DATABASE_URL at the new mb_owner URL (Save), deploy 4a35085 (the dump is at 0056) or the RC (it migrates the restored 0056 database to 0070 at start), checks, every session ends (the replay revokes them). Recovery point: since the A4 backup. Time: 1 to 2 hours of owner work; the decrypt plus pg_restore step itself took under 1 second locally for a database of this size (rehearsal), and about 30 minutes in the monthly drill including setup.

## 8. Environment rollback

No environment variable changes in the deploy, so nothing to undo by default. If changed during the window:

| Change | Undo |
|---|---|
| A3 sign-ups closed (SAAS_FLAG_OPEN_PILOT=off) | set it back to on, Save, restart (pilot end must still be in the future and at most 30 days away) |
| D-3 SAAS_PROTECTED_ADMIN_IDS added | delete the variable, Save, restart; 4a35085 ignores it anyway |
| F4 protect-platform-admins run | `python -m medbridge.saas.bootstrap unprotect-platform-admins --confirm "remove platform admin protection"` from the owner terminal (RC checkout) |
| Accidental Blueprint Sync | restore the hand-set values from Bitwarden (Google redirect URI and flag, pilot flags, email budget), Save, deploy; this is why Sync is forbidden |

## 9. Time budget inside the window

R1 (maximum 38 minutes) fits when it starts by the 15:20 CST decision point. R2 (maximum 31 minutes) fits likewise. R3, R4 and R5 are outside-the-window work and end the deploy for the day.

| Rollback | Expected | Maximum | Basis |
|---|---|---|---|
| R1 code (API 8 / 12, web 8 / 14, public checks 6 / 8, owner sign-in 2 / 4) | 24 min | 38 min | Render deploys of 2026-12-24 to 2026-12-28; local 4a35085 start on 0070 1.1 s |
| R2 web only (web 8 / 14, public checks 6 / 10, owner page check 5 / 7) | 19 min | 31 min | same |
| R3 down scripts after R1 | 46 min | 73 min | R1 plus 22 / 35; local scripts 0.40 s |
| R4 Neon snapshot restore | 20 min | 40 min | estimate, not measurable locally |
| R5 full dump restore | 1 h | 2 h | estimate from the monthly drill design; local decrypt and restore 0.59 s |
