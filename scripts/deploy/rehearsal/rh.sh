#!/bin/bash
# Deployment rehearsal phases (LOCAL ONLY, synthetic data, throwaway keys). Never touches Neon, Render or production.
#   OLD_DIR=<checkout of saas-production 4a35085> RC_DIR=<checkout of the RC> bash rh.sh <phase>
# Phases: pg-start | old-migrate | snapshot | backup | api-old | api-rc | api-stop | rc-migrate | down | restore | pg-stop
# Environment (all optional except OLD_DIR and RC_DIR):
#   REH_PG_BIN  PostgreSQL 16 bin directory (default: directory of pg_ctl on PATH)
#   REH_PY      Python with the backend requirements (default: python3)
#   REH_WORK    throwaway work directory for the cluster, keys, dumps and tokens (default /tmp/mb-rehearsal)
#   REH_OUT     results directory (default: ./out next to this script); logs go to $REH_OUT/logs
#   REH_PORT    local PostgreSQL port (default 56730)
# Timings are appended to $REH_OUT/timings.log (phase, seconds). No secret is written outside REH_WORK: the dump
# passphrase, owner password and JWT secret are random per run, kept in mode-600 files and deleted by pg-stop.
set -uo pipefail
PH=${1:?phase}
D0=$(cd "$(dirname "$0")" && pwd)
PG=${REH_PG_BIN:-$(dirname "$(command -v pg_ctl || echo /usr/lib/postgresql/16/bin/pg_ctl)")}; PY=${REH_PY:-python3}
OLD=${OLD_DIR:?OLD_DIR must point at a checkout of saas-production 4a35085}
RC=${RC_DIR:?RC_DIR must point at a checkout of the release candidate}
H=${REH_OUT:-$D0/out}; L=$H/logs; W=${REH_WORK:-/tmp/mb-rehearsal}; P=${REH_PORT:-56730}
export REH_OUT=$H REH_WORK=$W REH_PORT=$P
mkdir -p "$L" "$W"; chmod 700 "$W"
export PATH=$PG:$PATH NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
SU=postgresql://postgres@127.0.0.1:$P/postgres
own() { echo "postgresql://mb_owner:$(cat $W/ownpw)@127.0.0.1:$P/${1:-${DB:-medbridge}}"; }
t0=$(date +%s.%N)
tm() { echo "$PH $(awk "BEGIN{printf \"%.1f\", $(date +%s.%N)-$t0}") s $*" | tee -a $H/timings.log; }
apienv() {  unset GEMINI_API_KEY GROQ_API_KEY OPENROUTER_API_KEY OPENAI_API_KEY GOOGLE_TOKEN GOOGLE_WORKSPACE_CLI_TOKEN GREENHOUSE_TOKEN  # host keys must not reach the app
  # same JWT secret for both code versions, as on Render (one secret across deploys)
  SAAS_DATABASE_URL="$(own)"; SAAS_JWT_SECRET="rehearsal-only-$(cat "$W/jwt")"
  export SAAS_ENV=test AUTH_PROVIDER=local SAAS_DATABASE_URL SAAS_JWT_SECRET
  # NO_ALLOWED_ORIGINS=1 reproduces the earlier rehearsal set-up (allow-list unset) for the refresh 403 root cause
  if [ "${NO_ALLOWED_ORIGINS:-}" = 1 ]; then unset SAAS_ALLOWED_ORIGINS; else export SAAS_ALLOWED_ORIGINS=http://127.0.0.1:4180; fi
  export SAAS_TRANSCRIBER=mock SAAS_NOTE_PROVIDER=mock SAAS_NOTE_FALLBACK=none SAAS_ASSISTANT_RETRIEVER=keyword
  export MB_SEED_NOW="2026-12-28T10:00:00-06:00"
}
case $PH in
pg-start)
  rm -rf $W/data; $PG/initdb -D $W/data -U postgres -A trust > $L/initdb.log 2>&1
  nohup setsid $PG/postgres -D $W/data -p $P -k /tmp -c listen_addresses=127.0.0.1 -c max_connections=60 > $L/pg.log 2>&1 &
  for _ in $(seq 1 30); do $PG/pg_isready -h 127.0.0.1 -p $P -q && break; sleep 1; done
  head -c 18 /dev/urandom | base64 | tr -dc A-Za-z0-9 > $W/ownpw; head -c 30 /dev/urandom | base64 | tr -dc A-Za-z0-9 > $W/jwt
  head -c 36 /dev/urandom | base64 | tr -dc A-Za-z0-9 > $W/pass; chmod 600 $W/ownpw $W/jwt $W/pass
  # production-shaped owner: LOGIN CREATEROLE CREATEDB, NOT superuser, NO BYPASSRLS, owns database medbridge (as mb_owner on Neon)
  $PG/psql -q "$SU" -v ON_ERROR_STOP=1 -c "SET createrole_self_grant = 'set, inherit'" \
    -c "CREATE ROLE mb_owner LOGIN CREATEROLE CREATEDB NOSUPERUSER NOBYPASSRLS PASSWORD '$(cat $W/ownpw)'" \
    -c "ALTER ROLE mb_owner SET createrole_self_grant = 'set, inherit'" -c "CREATE DATABASE medbridge OWNER mb_owner"
  tm "PG16 up on $P, mb_owner + medbridge created";;
old-migrate)
  apienv; cd $OLD/backend && PYTHONPATH=$PWD timeout 55 $PY -c "
from medbridge.saas import migrate; a = migrate.apply('$(own)', seed=True); print(len(a), a[0], a[-1])" > $L/old-migrate.log 2>&1
  echo "EXIT $?" >> $L/old-migrate.log; tm "4a35085 migrations 0001-0056 + synthetic seed as mb_owner: $(tail -2 $L/old-migrate.log | tr '\n' ' ')";;
snapshot)  # local analogue of a Neon branch snapshot: a copy of the database made from it as a template
  $PG/psql -q "$SU" -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='medbridge' AND pid<>pg_backend_pid()" > /dev/null
  $PG/psql -q "$SU" -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS medbridge_snap" -c "CREATE DATABASE medbridge_snap TEMPLATE medbridge OWNER mb_owner"
  tm "template copy medbridge_snap (EXIT $?)";;
backup)  # same algorithm as scripts/prod/backup.sh (pg_dump -Fc, openssl aes-256-cbc pbkdf2 600000, sha256)
  umask 077; f=$W/medbridge-rehearsal-$(date -u +%Y%m%dT%H%MZ).dump
  $PG/pg_dump -Fc -d "postgresql://postgres@127.0.0.1:$P/medbridge" -f $f && \
  openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -in $f -out $f.enc -pass file:$W/pass && rm -f $f && \
  sha256sum $f.enc > $f.enc.sha256; echo "$f.enc" > $W/lastdump
  tm "pg_dump+encrypt $(stat -c %s $f.enc 2>/dev/null) bytes (EXIT $?)";;
api-old|api-rc)
  [ $PH = api-old ] && D=$OLD && PORT=8781 || { D=$RC; PORT=8782; }
  apienv; cd "$D/backend" || exit 1
  nohup setsid env PYTHONPATH=$PWD $PY -m uvicorn medbridge.saas.app:create_app --factory --host 127.0.0.1 --port $PORT --workers 1 --no-access-log --log-level warning > "$L/$PH-$(date +%H%M%S).log" 2>&1 &
  echo $! > $W/$PH.pid
  for _ in $(seq 1 45); do curl -sf -m 2 http://127.0.0.1:$PORT/api/v2/health > /dev/null && break; sleep 1; done
  tm "$D start, health: $(curl -s -m 3 http://127.0.0.1:$PORT/api/v2/health)";;
api-stop)
  for f in $W/api-old.pid $W/api-rc.pid; do [ -f $f ] && { kill "$(cat "$f")" 2> /dev/null; rm -f "$f"; }; done; sleep 2; tm "stopped";;
rc-migrate)  # what the Render start command does first: python -m medbridge.saas.migrate (RC code); DB= selects the database
  apienv; lg=$L/rc-migrate-${DB:-medbridge}-$(date +%H%M%S).log
  cd $RC/backend && PYTHONPATH=$PWD timeout 55 $PY -m medbridge.saas.migrate > $lg 2>&1
  e=$?; tm "RC migrate on ${DB:-medbridge} EXIT $e, applied $(grep -c '^applied' $lg)";;
down)  # down scripts newest first (0070..0057; one script for 0064-0066), each as mb_owner in one transaction
  cd "$RC" || exit 1; for f in 0070_gaps_owner_lock_deletion_jobs 0069_p5v_voice_summary 0068_p5s_audit_anchors 0067_p54_medicine_photo 0064_0066_p5c_credits \
      0063_p52_guidance_sessions 0062_mad_message_a_doctor 0061_p51_document_analyses 0060_p5l_records_library 0059_p4_3_test_data_deletion \
      0058_p4_2_admin_lifecycle 0057_p4_1_platform_admin_lists; do
    s=db/rollback/$f.down.sql; [ -f $s ] || s=db/down/$f.down.sql
    a=$(date +%s.%N); $PG/psql -q "$(own)" -v ON_ERROR_STOP=1 -1 -f $s > $L/down-$f.log 2>&1; e=$?
    echo "$f EXIT $e $(awk "BEGIN{printf \"%.2f\", $(date +%s.%N)-$a}") s" | tee -a $L/down.log; [ $e = 0 ] || break
  done; tm "down chain done";;
restore)  # restore the encrypted dump into a NEW empty database (as restore.sh does on a fresh Neon project)
  e=$(cat $W/lastdump); sha256sum -c $e.sha256 > /dev/null || { tm "sha256 FAIL"; exit 1; }
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in $e -out $W/r.dump -pass file:$W/pass
  $PG/psql -q "$SU" -c "DROP DATABASE IF EXISTS medbridge_restored" -c "CREATE DATABASE medbridge_restored OWNER mb_owner"
  $PG/pg_restore -d "postgresql://postgres@127.0.0.1:$P/medbridge_restored" --single-transaction --exit-on-error $W/r.dump > $L/restore.log 2>&1
  x=$?; rm -f $W/r.dump; tm "decrypt + pg_restore EXIT $x";;
pg-stop)
  for f in $W/api-old.pid $W/api-rc.pid; do [ -f "$f" ] && kill "$(cat "$f")" 2> /dev/null; done
  $PG/pg_ctl -D $W/data stop -m fast > /dev/null 2>&1; rm -rf $W; tm "PG stopped, $W removed (keys, dumps)";;
esac
