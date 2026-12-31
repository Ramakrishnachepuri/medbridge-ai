#!/bin/bash
# Full local deployment rehearsal (sections: integrity, backward compatibility, existing functionality, migration
# safety with locks, duration, idempotency and a failure mid-way, backup restoration, rollback).
# Synthetic data, 127.0.0.1 only, throwaway keys. Never touches Neon, Render or production.
#   OLD_DIR=<4a35085 checkout> RC_DIR=<RC checkout> bash scripts/deploy/rehearsal/run-all.sh
# Optional: REH_PG_BIN, REH_PY, REH_WORK, REH_OUT, REH_PORT (see rh.sh). Results and logs go to $REH_OUT.
# On a shared machine run it in one hold of a lock, for example: flock -w 90 "$REH_LOCK" bash run-all.sh
D0=$(cd "$(dirname "$0")" && pwd); cd "$D0" || exit 1
: "${OLD_DIR:?OLD_DIR must point at a checkout of saas-production 4a35085}" "${RC_DIR:?RC_DIR must point at a checkout of the RC}"
export OLD_DIR RC_DIR REH_OUT=${REH_OUT:-$D0/out} REH_WORK=${REH_WORK:-/tmp/mb-rehearsal} REH_PORT=${REH_PORT:-56730}
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
PY=${REH_PY:-python3}; PG=${REH_PG_BIN:-$(dirname "$(command -v pg_ctl || echo /usr/lib/postgresql/16/bin/pg_ctl)")}
export REH_PY=$PY REH_PG_BIN=$PG
O=$REH_OUT; mkdir -p "$O/logs"; S="bash $D0/rh.sh"
SU=postgresql://postgres@127.0.0.1:$REH_PORT
T() { local a; a=$(date +%s.%N); "$@"; local e=$?; echo "  [timed] $* : $(awk "BEGIN{printf \"%.2f\", $(date +%s.%N)-$a}") s EXIT $e"; return $e; }
st() { $PY dbstate.py "$@" 2>&1 | tail -2; }
sm() { $PY apismoke.py "$@" 2>&1 | tail -14; }
rcsha() { git -C "$RC_DIR" -c safe.directory='*' rev-parse --short HEAD 2> /dev/null || cat "$RC_DIR/SHA" 2> /dev/null; }
echo "START $(date -u) RC=$(rcsha) ($RC_DIR) OLD=$(git -C "$OLD_DIR" -c safe.directory='*' rev-parse --short HEAD)"
echo "== 0. production-shaped database at 0056 (4a35085 code, synthetic pilot-like seed)"
$S pg-start; $S old-migrate; st pre
echo "== 1. existing functionality on 4a35085 before the upgrade (sessions issued here are reused later)"
$S api-old; sm http://127.0.0.1:8781 1-old-on-0056; $S api-stop
echo "== 2. pre-deploy backup (encrypted dump) and snapshot (template copy = Neon snapshot analogue)"
$S snapshot; T $S backup; st premig
echo "== 3. migration safety: 0057-0070 one transaction each, duration and locks on 0056 tables"
T $PY miglocks.py medbridge 2>&1 | tail -16; st post
echo "== 3b. idempotency: the Render start command (RC migrate) on the upgraded database must apply nothing"
T $S rc-migrate
echo "== 3c. backup role re-run (deploy step D1) and read-only verification SQL as mb_backup (step D2)"
# the owner password goes through PGPASSWORD so the timed command line (logged) carries no secret
PGPASSWORD="$(cat "$REH_WORK/ownpw")" T $PG/psql -X -q "postgresql://mb_owner@127.0.0.1:$REH_PORT/medbridge" -v ON_ERROR_STOP=1 -f $RC_DIR/scripts/review-backup-role.sql > "$O/logs/backup-role.log" 2>&1
$PG/psql -X -q $SU/medbridge -c "SET ROLE mb_backup" -f ../verify-post-migration.sql > "$O/logs/verify-post-migration.log" 2>&1; echo "verify-post-migration.sql as mb_backup EXIT $?"
echo "== 4. backward compatibility + existing functionality on the RC (upgraded copy), reusing 4a35085 sessions"
$S api-rc; sm http://127.0.0.1:8782 2-rc-on-0070 --reuse
API=http://127.0.0.1:8782 WEB='' ORIGIN=http://127.0.0.1:4180 EXPECT_ENV=test EXPECT_OPEN_PILOT=off bash ../prod-readonly-smoke.sh > "$O/logs/smoke-local-rc.log" 2>&1; echo "prod-readonly-smoke.sh vs local RC: $(tail -1 "$O/logs/smoke-local-rc.log")"; grep "^FAIL" "$O/logs/smoke-local-rc.log"
$S api-stop
echo "== 5. rollback R1 (code only): 4a35085 on the 0070 schema, reusing RC sessions"
T $S api-old; sm http://127.0.0.1:8781 3-old-on-0070-code-rollback --reuse; $S api-stop
echo "== 6. rollback R3 (down scripts 0070..0057), integrity, schema diff, 4a35085 after"
st predown; T $S down; st down
for d in medbridge_snap medbridge; do $PG/pg_dump -s -d $SU/$d | grep -v -E '^(--|SET |SELECT pg_catalog|\\(un)?restrict)' | sed '/^$/d' > "$O/logs/schema-$d.sql"; done
diff "$O/logs/schema-medbridge_snap.sql" "$O/logs/schema-medbridge.sql" > "$O/logs/schema-diff.txt"; echo "SCHEMA DIFF lines (0056 snapshot vs after down): $(grep -c '^[<>]' "$O/logs/schema-diff.txt")"
echo "   of which not about mb_backup (D1 grants and policies, made after the snapshot): $(grep '^[<>]' "$O/logs/schema-diff.txt" | grep -vc mb_backup)"; grep '^[<>]' "$O/logs/schema-diff.txt" | grep -v mb_backup | head -12
$S api-old; sm http://127.0.0.1:8781 4-old-after-down --reuse; $S api-stop
echo "== 6b. re-up after down (real RC migrate), proves the chain can be applied again"
T $S rc-migrate; st reup
echo "== 7. backup restoration (R5 path): decrypt + pg_restore into a new database, integrity, 4a35085 runs on it"
T $S restore; st restored medbridge_restored
DB=medbridge_restored $S api-old; sm http://127.0.0.1:8781 5-old-on-restored; $S api-stop
echo "== 7b. restored database upgraded by the RC (deploy after a restore)"
DB=medbridge_restored T $S rc-migrate; st restored-up medbridge_restored
echo "== 8. failure mid-way: 0064 made to fail on a fresh 0056 copy"
$PG/psql -q $SU/postgres -c "CREATE DATABASE medbridge_fail TEMPLATE medbridge_snap OWNER mb_owner"
$PY miglocks.py medbridge_fail --inject-fail 0064 2>&1 | tail -9; echo "miglocks with injected failure EXIT ${PIPESTATUS[0]}"
st failpartial medbridge_fail
DB=medbridge_fail $S api-old; sm http://127.0.0.1:8781 6-old-on-partial-schema; $S api-stop
echo "   RC start command on the partial schema after the cause is removed (unmodified files):"
DB=medbridge_fail T $S rc-migrate; st failresumed medbridge_fail
DB=medbridge_fail $S api-rc; sm http://127.0.0.1:8782 7-rc-after-resume; $S api-stop
echo "== 8b. refresh 403 root cause: RC API started WITHOUT SAAS_ALLOWED_ORIGINS (the earlier rehearsal set-up)"
NO_ALLOWED_ORIGINS=1 DB=medbridge_fail $S api-rc; $PY refprobe.py http://127.0.0.1:8782 --tokens 2>&1 | tail -8; $S api-stop
echo "== 9. verdicts"
$PY compare.py
$PY integrity_csv.py
$S api-stop > /dev/null
echo "DONE $(date -u)"
