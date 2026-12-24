#!/usr/bin/env bash
# M14 (owner, 2026-12-23): try MedBridge yourself on your own computer, with made-up people only.
# One command (Git Bash on Windows, or macOS / Linux), from the repository folder:
#
#   bash scripts/demo/try-it-locally.sh
#
# It builds the web site like production (first run only, or TRY_REBUILD=1), makes a fresh local database
# "mb_try" with the synthetic seed people, and starts, all on 127.0.0.1 only:
#   https://127.0.0.1:4790/       MedBridge (one site, like production; a self-signed certificate: your browser
#                                 warns once, choose Advanced, then Continue to 127.0.0.1)
#   http://127.0.0.1:8798/inbox   the local mailbox: every email MedBridge sends (codes, links), nothing leaves
#   http://127.0.0.1:8797/auth    the Google stand-in: Continue with Google lets you pick a made-up account
# Press Ctrl+C to stop everything. Never production: SAAS_ENV=dev, every address @example.test.
#
# Settings (environment, all optional):
#   TRY_PG_ADMIN_URL  an admin login on your local PostgreSQL 16, default postgresql://postgres@127.0.0.1:55432/postgres
#                     (with a password: postgresql://postgres:<your local password>@127.0.0.1:55432/postgres)
#   DEMO_PASSWORD     the password of the seeded synthetic people (default Demo-only-pass-2026!)
#   PYTHON            the Python with the backend packages (default: python, or the venv in backend/.venv)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
FE="$ROOT/frontend"
ADMIN_URL="${TRY_PG_ADMIN_URL:-postgresql://postgres@127.0.0.1:55432/postgres}"
case "$ADMIN_URL" in *@127.0.0.1:*|*@localhost:*) ;; *) echo "refusing: TRY_PG_ADMIN_URL must be a database on 127.0.0.1" >&2; exit 2 ;; esac
DB_URL="${ADMIN_URL%/*}/mb_try"
if [ -z "${PYTHON:-}" ]; then
  for c in "$ROOT/backend/.venv/Scripts/python.exe" "$ROOT/backend/.venv/bin/python" python3 python; do
    if command -v "$c" > /dev/null 2>&1 || [ -x "$c" ]; then PYTHON="$c"; break; fi
  done
fi
export PYTHON DEMO_PASSWORD="${DEMO_PASSWORD:-Demo-only-pass-2026!}" DEMO_HUMAN=1
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
LOGS="$ROOT/.try-logs"
mkdir -p "$LOGS"
up() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
wait_up() { for _ in $(seq 1 120); do up "$1" && return 0; sleep 1; done; echo "port $1 did not open (logs in $LOGS)" >&2; return 1; }
for p in 4790 4791 8796 8797 8798; do
  if up "$p"; then echo "port $p is already in use: stop the earlier run (Ctrl+C in its window) and try again" >&2; exit 2; fi
done

echo "1/4 database: a fresh mb_try on $(echo "$ADMIN_URL" | sed 's#//[^@]*@#//#')"
"$PYTHON" - "$ADMIN_URL" <<'EOF'
import sys, psycopg
with psycopg.connect(sys.argv[1], autocommit=True) as c:
    c.execute("DROP DATABASE IF EXISTS mb_try WITH (FORCE)")
    c.execute("CREATE DATABASE mb_try")
EOF

# A local-only build (--mode development) in its own folder: the same pages as production, plus the one thing a
# production build refuses, opening the local Google stand-in page (NODE_ENV=development; authErrors.ts googlePageOk allows a
# 127.0.0.1 page only when import.meta.env.DEV). Never deploy dist-localtry.
if [ ! -f "$FE/dist-localtry/index.html" ] || [ -n "${TRY_REBUILD:-}" ]; then
  echo "2/4 building the web site (a few minutes the first time; log $LOGS/build.log)"
  (cd "$FE" && node scripts/build-demo-data.mjs && node scripts/pglite-assets.mjs && npx tsc -b \
    && npx cross-env NODE_ENV=development VITE_DEMO=1 VITE_ROOT_LANDING=1 VITE_API_BASE=/ vite build --mode development --outDir dist-localtry) > "$LOGS/build.log" 2>&1
else
  echo "2/4 web site already built (TRY_REBUILD=1 to build again)"
fi

PIDS=()
stop() { for p in "${PIDS[@]}"; do kill "$p" 2> /dev/null || true; done; }
trap stop EXIT INT TERM
echo "3/4 starting the API, the Google stand-in and the local mailbox (log $LOGS/api.log)"
SAAS_DATABASE_URL="$DB_URL" bash "$ROOT/scripts/demo/local-demo-api.sh" > "$LOGS/api.log" 2>&1 &
PIDS+=($!)
wait_up 8796 && wait_up 8797 && wait_up 8798
(cd "$FE" && exec npx vite preview --outDir dist-localtry --host 127.0.0.1 --port 4791 --strictPort) > "$LOGS/web.log" 2>&1 &
PIDS+=($!)
wait_up 4791
(cd "$FE" && exec node ../scripts/review-tls-proxy.mjs --listen 127.0.0.1:4790 --route /api/=http://127.0.0.1:8796 --route /=http://127.0.0.1:4791) > "$LOGS/proxy.log" 2>&1 &
PIDS+=($!)
wait_up 4790
cat <<EOF
4/4 ready.

  MedBridge        https://127.0.0.1:4790/
  Local mailbox    http://127.0.0.1:8798/inbox
  Made-up people   asha.patient@example.test (patient), meena.family@example.test (family),
                   kiran.doctor@example.test (doctor), clinic.admin@example.test (clinic admin),
                   platform.admin1@example.test and platform.admin2@example.test (platform admins)
  Their password   the DEMO_PASSWORD value (default Demo-only-pass-2026!)

Walkthrough: docs/handover/TRY-IT-LOCALLY.md. Press Ctrl+C here to stop everything.
EOF
wait
