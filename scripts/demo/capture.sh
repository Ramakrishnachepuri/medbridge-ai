#!/usr/bin/env bash
# M12 follow-up (2026-12-22): run the local end-to-end demo and build its PDF. LOCAL ONLY, synthetic people.
#   1. builds the web site as production does (build:demo steps, VITE_API_BASE=/, root landing) into dist-localdemo
#   2. starts what is not already listening: local PostgreSQL 16 (DEMO_PG_PORT 55432, db mb_demo), the API stack
#      (scripts/demo/local-demo-api.sh: API 8796, Google stand-in 8797, fake email 8798), vite preview 4791 and
#      the one-origin https proxy 4790 (scripts/review-tls-proxy.mjs)
#   3. runs frontend/e2e-demo/demo.spec.ts (playwright.demo.config.ts, chromium, 1 worker) under the shared
#      Playwright lock, screenshots to DEMO_OUT
#   4. builds DEMO_OUT/$DEMO_PDF_NAME (default M13-END-TO-END-DEMO.pdf; scripts/demo/make_pdf.py, report from DEMO_REPORT if set)
# Usage: DEMO_OUT=/path/to/out [DEMO_SKIP_BUILD=1] [DEMO_RESET=1] [PWGREP=title-regex] bash scripts/demo/capture.sh
# DEMO_RESET=1 restarts the API stack (fresh seeded database); otherwise a stack already listening is reused.
# Never production: every address is 127.0.0.1 and the spec refuses any other origin.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
FE="$ROOT/frontend"
OUT="${DEMO_OUT:?set DEMO_OUT to the screenshot folder}"
LOGS="${DEMO_LOGS:-$OUT/logs}"
PG_PORT="${DEMO_PG_PORT:-55432}"
MB_TOOLS_DIR="${MB_TOOLS_DIR:-/workspace/.tools}"   # local toolchain folder (PostgreSQL, venv, Playwright browsers)
MB_LOCK_FILE="${MB_LOCK_FILE:-/workspace/work/mbsaas/pw.lock}"   # shared lock so heavy local jobs run one at a time
PG_BIN="${DEMO_PG_BIN:-$MB_TOOLS_DIR/pg/bin}"
PG_DATA="${DEMO_PG_DATA:-$MB_TOOLS_DIR/pgdata}"
PY="${PYTHON:-$( [ -x "$MB_TOOLS_DIR/venv/bin/python" ] && echo "$MB_TOOLS_DIR/venv/bin/python" || echo python )}"
export PYTHON="$PY" # local-demo-api.sh uses the same interpreter (needs the backend packages)
mkdir -p "$OUT" "$LOGS"
up() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
wait_up() { for _ in $(seq 1 90); do up "$1" && return 0; sleep 1; done; echo "port $1 did not open" >&2; return 1; }
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost

if [ -z "${DEMO_SKIP_BUILD:-}" ]; then
  (cd "$FE" && node scripts/build-demo-data.mjs && node scripts/pglite-assets.mjs && npx tsc -b \
    && VITE_DEMO=1 VITE_ROOT_LANDING=1 VITE_API_BASE=/ npx vite build --outDir dist-localdemo) > "$LOGS/build.log" 2>&1
fi

if ! up "$PG_PORT"; then
  "$PG_BIN/pg_ctl" -D "$PG_DATA" -o "-p $PG_PORT -c listen_addresses=127.0.0.1" -l "$LOGS/pg.log" start
  wait_up "$PG_PORT"
fi
"$PG_BIN/psql" -h 127.0.0.1 -p "$PG_PORT" -U postgres -tc "SELECT 1 FROM pg_database WHERE datname='mb_demo'" | grep -q 1 \
  || "$PG_BIN/createdb" -h 127.0.0.1 -p "$PG_PORT" -U postgres mb_demo

if [ -n "${DEMO_RESET:-}" ] || ! up 8796; then
  [ -f "$LOGS/api.pid" ] && kill -- -"$(cat "$LOGS/api.pid")" 2>/dev/null || true
  sleep 1
  # demo steps 76 and 87 (M14 allow-list, M16 Apply with email): only these synthetic applicants may start an
  # application, for the next 6 hours (step 76 shows the "not open" answer for an address that is not listed)
  export SAAS_ONBOARDING_ALLOWED_EMAILS="${SAAS_ONBOARDING_ALLOWED_EMAILS:-dr.google.applicant@example.test,clinic.google.applicant@example.test,dr.email.applicant@example.test}"
  export SAAS_ONBOARDING_UNTIL="${SAAS_ONBOARDING_UNTIL:-$(date -u -d '+6 hours' +%Y-%m-%dT%H:%M:%SZ)}"
  SAAS_DATABASE_URL="postgresql://postgres@127.0.0.1:$PG_PORT/mb_demo" setsid nohup bash "$ROOT/scripts/demo/local-demo-api.sh" > "$LOGS/api.log" 2>&1 &
  echo $! > "$LOGS/api.pid"
  wait_up 8796; wait_up 8797; wait_up 8798
fi
if ! up 4791; then
  (cd "$FE" && setsid nohup npx vite preview --outDir dist-localdemo --host 127.0.0.1 --port 4791 --strictPort > "$LOGS/web.log" 2>&1 & echo $! > "$LOGS/web.pid")
  wait_up 4791
fi
if ! up 4790; then
  (cd "$FE" && setsid nohup node ../scripts/review-tls-proxy.mjs --listen 127.0.0.1:4790 --route /api/=http://127.0.0.1:8796 --route /=http://127.0.0.1:4791 > "$LOGS/proxy.log" 2>&1 & echo $! > "$LOGS/proxy.pid")
  wait_up 4790
fi

cd "$FE"
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$MB_TOOLS_DIR/pw}" LD_LIBRARY_PATH="${LD_LIBRARY_PATH:-$MB_TOOLS_DIR/libs/usr/lib/aarch64-linux-gnu}" DEMO_OUT="$OUT"
set +e
flock "$MB_LOCK_FILE" npx playwright test -c playwright.demo.config.ts --workers 1 ${PWGREP:+-g "$PWGREP"} > "$LOGS/demo.log" 2>&1
rc=$?
set -e
echo "demo spec exit $rc (log $LOGS/demo.log)"
"$PY" "$ROOT/scripts/demo/make_pdf.py" --shots "$OUT" --out "$OUT/${DEMO_PDF_NAME:-M13-END-TO-END-DEMO.pdf}" ${DEMO_REPORT:+--report "$DEMO_REPORT"}
exit $rc
