#!/bin/bash
# M10 rollback rehearsal, local stack, synthetic data only (m10/prod/ROLLBACK-REHEARSAL.md section 3).
#   rehearse-local.sh start            PostgreSQL 16 (own data dir), a fresh database with the synthetic seed,
#                                      the API in dev mode, the one-site server on 127.0.0.1:4290
#   rehearse-local.sh run <browser>    the four phases (A v1.1.1, B SaaS over it, C roll back, D roll forward)
#   rehearse-local.sh stop             stops what start started, by PID
# Needs: V111_DIST (v1.1.1 build, tag v1.1.1, npm run build:demo), SAAS_DIST (this branch, npm run build:demo),
# OUT (results folder). Every key is a throwaway value made here for this run; nothing is real.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$HERE/../.." && pwd)
W=${W:-/tmp/mb-rehearsal}; PORT=${PORT:-4290}; APIPORT=${APIPORT:-8790}; PGPORT=${PGPORT:-55571}
MB_TOOLS_DIR=${MB_TOOLS_DIR:-/workspace/.tools}   # local toolchain folder (pg/bin, venv)
export PATH=$MB_TOOLS_DIR/pg/bin:$PATH
PY=${PY:-$MB_TOOLS_DIR/venv/bin/python}
case "${1:-}" in
start)
  mkdir -p "$W"
  [ -d "$W/pg" ] || initdb -D "$W/pg" -U postgres -A trust >/dev/null
  pg_ctl -D "$W/pg" -o "-p $PGPORT -k /tmp -c listen_addresses=127.0.0.1 -c fsync=off" -l "$W/pg.log" start >/dev/null
  for i in $(seq 1 20); do pg_isready -h 127.0.0.1 -p $PGPORT >/dev/null 2>&1 && break; sleep 0.5; done
  psql -h 127.0.0.1 -p $PGPORT -U postgres -qc "DROP DATABASE IF EXISTS mb_rehearsal" -c "CREATE DATABASE mb_rehearsal"
  export SAAS_DATABASE_URL=postgresql://postgres@127.0.0.1:$PGPORT/mb_rehearsal SAAS_ENV=dev AUTH_PROVIDER=local
  export SAAS_JWT_SECRET=$(head -c 48 /dev/urandom | base64 | tr -d '\n') SAAS_ALLOWED_ORIGINS=http://127.0.0.1:$PORT
  (cd "$REPO/backend" && $PY -m medbridge.saas.migrate --seed >"$W/migrate.log" 2>&1)
  (cd "$REPO/backend"; nohup $PY -m uvicorn medbridge.saas.app:create_app --factory --host 127.0.0.1 --port $APIPORT --no-access-log >"$W/api.log" 2>&1 </dev/null & echo $! >"$W/api.pid")
  # the three builds the phases deploy: v1.1.1, this SaaS build, and v1.1.1 + the retiring /sw.js + the
  # /records/ page that forwards to the root (rollback-v111-prod, PRODUCTION-CUTOVER.md 6.1)
  rm -rf "$W/rollback" && cp -r "$V111_DIST" "$W/rollback" && cp "$HERE/sw-retire.js" "$W/rollback/sw.js" && mkdir -p "$W/rollback/records" && cp "$HERE/records-redirect.html" "$W/rollback/records/index.html"
  ln -sfn "$V111_DIST" "$W/current"
  (nohup python3 "$HERE/one_site_server.py" "$W/current" $PORT http://127.0.0.1:$APIPORT >"$W/web.log" 2>&1 </dev/null & echo $! >"$W/web.pid")
  for i in $(seq 1 40); do curl -sf --noproxy '*' http://127.0.0.1:$PORT/api/v2/health >/dev/null && break; sleep 1; done
  curl -s --noproxy '*' http://127.0.0.1:$PORT/api/v2/health; echo ;;
run)
  cd "$REPO/frontend"
  BASE=http://127.0.0.1:$PORT ROOT="$W/current" V111="$V111_DIST" SAAS="$SAAS_DIST" ROLLBACK="$W/rollback" API=http://127.0.0.1:$PORT OUT="$OUT" \
    node scripts/rollback-rehearsal.mjs "${2:-chromium}" ;;
stop)
  for f in web api; do [ -f "$W/$f.pid" ] && kill "$(cat "$W/$f.pid")" 2>/dev/null || true; rm -f "$W/$f.pid"; done
  P=$(head -1 "$W/pg/postmaster.pid" 2>/dev/null || true); [ -n "$P" ] && kill "$P" || true ;;
*) echo "usage: $0 start|run <browser>|stop"; exit 2 ;;
esac
