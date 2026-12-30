#!/usr/bin/env bash
# MedBridge PRODUCTION rehearsal, LOCAL ONLY (synthetic data, 127.0.0.1, throwaway keys and certificates).
# Proves the production backup, restore, data protection and verification scripts end to end before anything
# exists on Neon or Render:
#
#   A. two PostgreSQL 16 servers that, like Neon, accept TCP only over TLS (hostssl; plain TCP rejected), each
#      with a Neon-like project owner "neondb_owner" (LOGIN CREATEDB CREATEROLE BYPASSRLS, not superuser).
#      Server A = "production", server B = a brand-new empty "project" for the restore.
#   B. scripts/prod/neon-owner.sql makes mb_owner (no BYPASSRLS) and database medbridge; migrations and the
#      synthetic seed (rehearsal only; production never seeds) run as mb_owner over sslmode=verify-full.
#   C. scripts/prod/rls-check.sql passes as mb_owner and FAILS as neondb_owner (why mb_owner exists).
#   D. mb_backup (scripts/review-backup-role.sql) and scripts/prod/backup.sh -> verify-backup.sh; refusals:
#      sslmode=require, sslmode=disable, a wrong certificate authority, a changed byte, a wrong passphrase.
#   E. scripts/prod/restore.sh into server B: identical row counts, restore gate open; a second restore into
#      the same database is refused (exit 2); the restored copy passes rls-check.
#   F. a production-shaped database (migrations only; `migrate --seed` refused in prod) and the real platform
#      tenant (scripts/prod/platform-tenant.sql); the API in PROD mode (AUTH_PROVIDER=local, prod_guard passed)
#      over verify-full; scripts/prod/local_render_site.py serves the web build with render.production.yaml's
#      headers and routes over HTTPS; scripts/prod/post-production-checks.sh passes (EXPECT_ENV=prod); the same
#      site WITHOUT the Blueprint headers fails the checks (negative test).
#   F1. the production database role guard: migrate, bootstrap, verification, platform-tenant.sql and the API
#      refuse Neon's default neondb_owner on neondb, mb_owner on a database it does not own, and a role that is
#      only indirectly a member of neon_superuser; nothing is created.
#   G. PROD start-up refusals: a weakened safeguard (cookie, host, key, review token, registration), the
#      seeded database, the old placeholder and the supabase stub each stop the start.
#   H. D5 (owner decision, rehearsal only): the verification clinic script, the API with
#      PROD_VERIFICATION_ACCOUNTS=on, the authenticated read-only checks, removal, audit.
#
#   bash scripts/prod/rehearse-local.sh run   OUT_DIR   [WEB_DIST]   # WEB_DIST default frontend/dist-demo
#   bash scripts/prod/rehearse-local.sh stop                         # stops every process it started
# Ports: PostgreSQL 56050 (A), 56051 (B); API 8751; HTTPS web 8752, HTTPS API 8753. Data: /tmp/prod-pg.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$here/../.." && pwd)"
# Local toolchain: MB_TOOLS_DIR (default /workspace/.tools) holds pg/bin, venv, pw and libs; MB_LOCK_FILE (default
# /workspace/work/mbsaas/pw.lock) serialises the browser smoke with other heavy local jobs.
MB_TOOLS_DIR="${MB_TOOLS_DIR:-/workspace/.tools}"; MB_LOCK_FILE="${MB_LOCK_FILE:-/workspace/work/mbsaas/pw.lock}"
PG="$MB_TOOLS_DIR/pg/bin"; PY="$MB_TOOLS_DIR/venv/bin/python"; W=/tmp/prod-pg
export PATH="$PG:$PATH" NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
stop() {
  for f in "$W"/*.pid; do [ -f "$f" ] && { kill "$(cat "$f")" 2> /dev/null || true; rm -f "$f"; }; done
  local pids=""
  for d in a b; do [ -f "$W/$d/postmaster.pid" ] && pids="$pids $(head -1 "$W/$d/postmaster.pid")"; done
  for p in $pids; do kill "$p" 2> /dev/null || true; done
  for i in $(seq 1 40); do  # wait until each server has really exited (its port is free again)
    local alive=0; for p in $pids; do kill -0 "$p" 2> /dev/null && alive=1; done
    [ $alive = 0 ] && break; sleep 0.25
  done
}
[ "${1:-}" = stop ] && { stop; exit 0; }
[ "${1:-}" = run ] || { echo "usage: $0 run OUT_DIR [WEB_DIST] | stop"; exit 2; }
OUT="${2:?OUT_DIR}"; DIST="${3:-$repo/frontend/dist-demo}"
mkdir -p "$OUT"; stop; rm -rf "$W"; mkdir -p "$W/tls" "$W/sec" "$W/bk"; chmod 700 "$W/sec" "$W/bk"
umask 077
step() { echo; echo "== $*"; }
ok() { echo "OK   $*"; }
expect_fail() {  # expect_fail "label" WANT_EXIT cmd...
  local label="$1" want="$2"; shift 2; set +e; "$@" > "$W/ef.out" 2>&1; local rc=$?; set -e
  if [ "$rc" = "$want" ]; then ok "$label refused (exit $rc): $(tail -1 "$W/ef.out")"; else echo "FAIL $label: exit $rc (want $want)"; cat "$W/ef.out"; exit 1; fi
}
rand() { openssl rand -base64 33 | tr -d '/+=' | cut -c1-32; }

step "A. TLS certificates (throwaway CA; server certificate for localhost and 127.0.0.1)"
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-384 -nodes -days 2 -subj "/CN=MedBridge rehearsal CA" -keyout "$W/tls/ca.key" -out "$W/tls/ca.crt" 2> /dev/null
openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-384 -nodes -subj "/CN=localhost" -keyout "$W/tls/server.key" -out "$W/tls/server.csr" 2> /dev/null
printf 'subjectAltName=DNS:localhost,IP:127.0.0.1\n' > "$W/tls/ext"
openssl x509 -req -in "$W/tls/server.csr" -CA "$W/tls/ca.crt" -CAkey "$W/tls/ca.key" -CAcreateserial -days 2 -extfile "$W/tls/ext" -out "$W/tls/server.crt" 2> /dev/null
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-384 -nodes -days 2 -subj "/CN=Some other CA" -keyout "$W/tls/other.key" -out "$W/tls/other.crt" 2> /dev/null
ok "certificates made"
export MB_PROD_SSLROOTCERT="$W/tls/ca.crt"

declare -A PORT=([a]=56050 [b]=56051)
for port in 56050 56051 8751 8752 8753; do  # a port the last run's server closed may sit in TIME_WAIT for up to a minute
  for i in $(seq 1 80); do python3 -c "import socket,sys; s=socket.socket(); s.bind(('127.0.0.1', int(sys.argv[1])))" "$port" 2> /dev/null && break; sleep 1; done
done
for d in a b; do
  initdb -D "$W/$d" -U postgres -A trust > /dev/null
  cat > "$W/$d/pg_hba.conf" <<EOF
local   all  postgres                 trust
hostssl all  all       127.0.0.1/32   scram-sha-256
host    all  all       127.0.0.1/32   reject
EOF
  pg_ctl -D "$W/$d" -l "$W/$d.log" -o "-p ${PORT[$d]} -k $W -c listen_addresses=127.0.0.1 -c ssl=on -c ssl_cert_file=$W/tls/server.crt -c ssl_key_file=$W/tls/server.key -c fsync=off -c password_encryption=scram-sha-256" start > /dev/null
  for i in $(seq 1 30); do pg_isready -h "$W" -p "${PORT[$d]}" > /dev/null 2>&1 && break; sleep 0.5; done
  rand > "$W/sec/neon_$d"
  psql -h "$W" -p "${PORT[$d]}" -U postgres -qX -v ON_ERROR_STOP=1 -v pw="$(cat "$W/sec/neon_$d")" <<'SQL'
CREATE ROLE neondb_owner LOGIN CREATEDB CREATEROLE BYPASSRLS PASSWORD :'pw';
CREATE DATABASE neondb OWNER neondb_owner;
SQL
done
ok "servers A (56050) and B (56051): TLS-only TCP, Neon-like owner neondb_owner (BYPASSRLS, not superuser)"
url() { printf 'postgresql://%s:%s@127.0.0.1:%s/%s?sslmode=verify-full&sslrootcert=%s' "$1" "$(cat "$2")" "$3" "$4" "$W/tls/ca.crt"; }
expect_fail "plain TCP without TLS (server side, like Neon)" 2 psql "postgresql://neondb_owner:$(cat "$W/sec/neon_a")@127.0.0.1:56050/neondb?sslmode=disable" -Xtc "SELECT 1"

step "B. mb_owner (no BYPASSRLS) and database medbridge via scripts/prod/neon-owner.sql, then migrations + synthetic seed"
for d in a b; do
  psql "$(url neondb_owner "$W/sec/neon_$d" "${PORT[$d]}" neondb)" -qXtA -v ON_ERROR_STOP=1 -v tmp="$(openssl rand -base64 30)Aa1!" -f "$here/neon-owner.sql" | tail -1
  psql "$(url neondb_owner "$W/sec/neon_$d" "${PORT[$d]}" neondb)" -qX -v ON_ERROR_STOP=1 -v tmp="$(openssl rand -base64 30)Aa1!" -f "$here/neon-owner.sql" > /dev/null  # idempotent
  rand > "$W/sec/owner_$d"   # stands in for Neon Console > Roles > Reset password
  psql -h "$W" -p "${PORT[$d]}" -U postgres -qX -v ON_ERROR_STOP=1 -v pw="$(cat "$W/sec/owner_$d")" neondb <<< "ALTER ROLE mb_owner PASSWORD :'pw'"
  psql "$(url neondb_owner "$W/sec/neon_$d" "${PORT[$d]}" neondb)" -qX -v ON_ERROR_STOP=1 -c "ALTER ROLE mb_owner LOGIN"
done
OWNER_A="$(url mb_owner "$W/sec/owner_a" 56050 medbridge)"; OWNER_B="$(url mb_owner "$W/sec/owner_b" 56051 medbridge)"
(cd "$repo/backend" && SAAS_DATABASE_URL="$OWNER_A" SAAS_DB_SSLMODE=verify-full "$PY" -m medbridge.saas.migrate --seed > "$W/migrate.log" 2>&1) || { cat "$W/migrate.log"; exit 1; }
ok "migrations + synthetic seed as mb_owner over verify-full: $(grep -c . "$W/migrate.log") lines applied"
[ "$(psql "$OWNER_A" -XtAc "SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user")" = f ] && ok "API login mb_owner has no BYPASSRLS"

step "C. data protection check (scripts/prod/rls-check.sql)"
PGOPTIONS="-c mb.rls_check_allow_synthetic=on" psql "$OWNER_A" -X -q -v ON_ERROR_STOP=1 -f "$here/rls-check.sql" | tee "$OUT/rls-check-mb_owner.txt"
NEON_A_MED="$(url neondb_owner "$W/sec/neon_a" 56050 medbridge)"
set +e; PGOPTIONS="-c mb.rls_check_allow_synthetic=on" psql "$NEON_A_MED" -X -q -v ON_ERROR_STOP=1 -f "$here/rls-check.sql" > "$OUT/rls-check-neondb_owner.txt" 2>&1; rc=$?; set -e
[ "$rc" = 3 ] && grep -q "FAIL 1" "$OUT/rls-check-neondb_owner.txt" && grep -q "FAIL 4" "$OUT/rls-check-neondb_owner.txt" \
  && ok "as neondb_owner (BYPASSRLS) the check FAILS on 1 and 4 (exit 3): $(grep -c '^FAIL' "$OUT/rls-check-neondb_owner.txt") failing checks" \
  || { echo "FAIL rls-check as neondb_owner should fail"; cat "$OUT/rls-check-neondb_owner.txt"; exit 1; }

step "D. backup (read-only mb_backup login) and its refusals"
psql "$OWNER_A" -X -q -v ON_ERROR_STOP=1 -f "$repo/scripts/review-backup-role.sql" | tail -1
rand > "$W/sec/backup"
psql "$OWNER_A" -qX -v ON_ERROR_STOP=1 -v pw="$(cat "$W/sec/backup")" <<< "ALTER ROLE mb_backup PASSWORD :'pw'"
psql "$OWNER_A" -qX -v ON_ERROR_STOP=1 -c "GRANT CONNECT ON DATABASE medbridge TO mb_backup"   # neon-owner.sql closed CONNECT to PUBLIC
BACKUP_A="$(url mb_backup "$W/sec/backup" 56050 medbridge)"
export DUMP_PASSPHRASE="$(rand)-$(rand)"
enc="$(DATABASE_URL="$BACKUP_A" bash "$here/backup.sh" "$W/bk" 2> "$W/backup.err")" || { cat "$W/backup.err"; exit 1; }
ok "backup: $(basename "$enc") ($(wc -c < "$enc" | tr -d ' ') bytes); $(grep 'backup OK' "$W/backup.err")"
ls "$W/bk" | sed 's/^/     /'
grep -q "exporting with the owner login" "$W/backup.err" && { echo "FAIL backup used the owner login"; exit 1; } || ok "dumped as mb_backup (read-only), not the owner"
python3 -c 'import json,sys; m=json.load(open(sys.argv[1])); assert m["format"]=="medbridge-prod-backup" and m["tables"]>50; s=json.dumps(m); assert "127.0.0.1" not in s and "mb_backup" not in s; print("OK   manifest:", m["tables"], "tables, no host or login in it")' "${enc%.dump.enc}.manifest.json"
head -c 64 "$enc" | grep -q "^Salted__" && ok "the backup file is ciphertext (openssl Salted__ header), not a readable dump"
expect_fail "sslmode=require" 5 env DATABASE_URL="${BACKUP_A/verify-full/require}" bash "$here/backup.sh" "$W/bk-x"
expect_fail "sslmode=disable" 5 env DATABASE_URL="${BACKUP_A/verify-full/disable}" bash "$here/backup.sh" "$W/bk-x"
expect_fail "a server certificate from another CA" 5 env DATABASE_URL="${BACKUP_A/ca.crt/other.crt}" MB_PROD_SSLROOTCERT="$W/tls/other.crt" bash "$here/backup.sh" "$W/bk-x"
expect_fail "a short passphrase" 1 env DATABASE_URL="$BACKUP_A" DUMP_PASSPHRASE=short-passphrase bash "$here/backup.sh" "$W/bk-x"
cp "$enc" "$W/tampered-medbridge-prod-x.dump.enc"; for s in sha256 hmac counts; do cp "$enc.$s" "$W/tampered-medbridge-prod-x.dump.enc.$s"; done
cp "${enc%.dump.enc}.ledger.enc" "$W/tampered-medbridge-prod-x.ledger.enc"; cp "${enc%.dump.enc}.ledger.enc.hmac" "$W/tampered-medbridge-prod-x.ledger.enc.hmac"
printf 'X' | dd of="$W/tampered-medbridge-prod-x.dump.enc" bs=1 seek=200 conv=notrunc 2> /dev/null
mb_sha() { sha256sum "$1" | cut -d' ' -f1; }; mb_sha "$W/tampered-medbridge-prod-x.dump.enc" > "$W/tampered-medbridge-prod-x.dump.enc.sha256"  # attacker also fixes the sha256
expect_fail "one changed byte (with a matching new sha256)" 3 bash "$here/verify-backup.sh" "$W/tampered-medbridge-prod-x.dump.enc"
expect_fail "a wrong passphrase" 3 env DUMP_PASSPHRASE="wrong-$(rand)" bash "$here/verify-backup.sh" "$enc"

step "E. restore into server B (a new, empty project) with the newest ledger"
psql "$OWNER_B" -XtAc "SELECT count(*) FROM pg_namespace WHERE nspname IN ('mb','mb_auth','mb_meta')" | grep -qx 0 && ok "target is empty"
DATABASE_URL="$OWNER_B" bash "$here/restore.sh" "$enc" "${enc%.dump.enc}.ledger.enc" 2> "$W/restore.err" | tee "$OUT/restore.txt" || { cat "$W/restore.err"; exit 1; }
expect_fail "a second restore into the same (now not empty) database" 2 env DATABASE_URL="$OWNER_B" bash "$here/restore.sh" "$enc" "${enc%.dump.enc}.ledger.enc"
PGOPTIONS="-c mb.rls_check_allow_synthetic=on" psql "$OWNER_B" -X -q -v ON_ERROR_STOP=1 -f "$here/rls-check.sql" | tail -1

step "F. production database (migrations only, no seed) + platform tenant; the API in PROD mode (AUTH_PROVIDER=local) over verify-full"
psql -h "$W" -p 56050 -U postgres -qX -v ON_ERROR_STOP=1 neondb <<'SQL'
CREATE DATABASE medbridge_prod OWNER mb_owner;
REVOKE CONNECT, TEMPORARY ON DATABASE medbridge_prod FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE medbridge_prod TO mb_owner;
SQL
PROD_A="$(url mb_owner "$W/sec/owner_a" 56050 medbridge_prod)"
# the production keys of this rehearsal (Render generates them once: base64 of 256 random bits)
{ echo "SAAS_JWT_SECRET=$(openssl rand -base64 32)"; echo "SAAS_TOTP_KEY=$(openssl rand -base64 32)"; echo "SAAS_FIELD_KEY=$(openssl rand -base64 32)"; } > "$W/sec/keys.env"
prod_env() {  # the Blueprint's API values (render.production.yaml) with local hosts; $1 = database URL
  set -a; . "$W/sec/keys.env"; set +a
  export SAAS_ENV=prod AUTH_PROVIDER=local SAAS_DATABASE_URL="$1" SAAS_DB_SSLMODE=verify-full SAAS_COOKIE_SAMESITE=strict \
    SAAS_ALLOWED_ORIGINS=https://medbridge.rsprsai.com SAAS_ROBOTS=noindex SAAS_TRUSTED_PROXIES=127.0.0.1/32 SAAS_CLIENT_IP_HEADER=true-client-ip SAAS_TRUSTED_PROXY_HOPS=1 \
    SAAS_TRANSCRIBER=mock SAAS_NOTE_PROVIDER=mock SAAS_NOTE_FALLBACK=none SAAS_ASSISTANT_RETRIEVER=keyword \
    SAAS_FLAG_PUBLIC_REGISTRATION=off SAAS_FLAG_GOOGLE_SIGNIN=off SAAS_FLAG_PASSKEYS=off SAAS_FLAG_GOOGLE_CALENDAR=off SAAS_EMAIL_SENDER=none SAAS_FLAG_REAL_PATIENT_ONBOARDING=off
}
(cd "$repo/backend" && prod_env "$PROD_A" && expect_fail "migrate --seed with SAAS_ENV=prod" 2 "$PY" -m medbridge.saas.migrate --seed)
psql "$PROD_A" -XtAc "SELECT count(*) FROM pg_namespace WHERE nspname = 'mb'" | grep -qx 0 && ok "the refused --seed changed nothing"
(cd "$repo/backend" && prod_env "$PROD_A" && "$PY" -m medbridge.saas.migrate > "$W/migrate-prod.log" 2>&1) || { cat "$W/migrate-prod.log"; exit 1; }
ok "production migrations as mb_owner over verify-full: $(grep -c '^applied migrations/' "$W/migrate-prod.log") applied, $(grep -c '^applied seed/' "$W/migrate-prod.log") seed files"
psql "$PROD_A" -X -q -v ON_ERROR_STOP=1 -f "$here/platform-tenant.sql" 2>&1 | grep -q "platform tenant: MedBridge platform, real" && ok "platform tenant (PROD-G10): real, created by scripts/prod/platform-tenant.sql" || { echo "FAIL platform tenant"; exit 1; }
psql "$PROD_A" -X -q -v ON_ERROR_STOP=1 -f "$here/platform-tenant.sql" > /dev/null && ok "platform-tenant.sql is idempotent"

step "F1. production database role guard (live finding 2026-12-20: the API ran on Neon's default URL, neondb_owner on neondb)"
# Neon-like: neondb_owner is a member of neon_superuser (BYPASSRLS). A second Neon-style role that has no
# BYPASSRLS of its own but belongs to neon_superuser owns its own database (an indirect membership only).
rand > "$W/sec/member_a"
psql -h "$W" -p 56050 -U postgres -qX -v ON_ERROR_STOP=1 -v pw="$(cat "$W/sec/member_a")" neondb <<'SQL'
CREATE ROLE neon_superuser NOLOGIN BYPASSRLS CREATEDB CREATEROLE;
GRANT neon_superuser TO neondb_owner;
CREATE ROLE neon_mid NOLOGIN;
GRANT neon_superuser TO neon_mid;
CREATE ROLE neon_member LOGIN NOBYPASSRLS NOSUPERUSER PASSWORD :'pw';
GRANT neon_mid TO neon_member;
CREATE DATABASE neon_member_db OWNER neon_member;
SQL
NEON_DEFAULT="$(url neondb_owner "$W/sec/neon_a" 56050 neondb)"
MB_ON_NEONDB="$(url mb_owner "$W/sec/owner_a" 56050 neondb)"
MEMBER_OWN="$(url neon_member "$W/sec/member_a" 56050 neon_member_db)"
for pair in "neondb_owner on neondb (Neon's default URL)|$NEON_DEFAULT" "mb_owner on neondb (not its owner)|$MB_ON_NEONDB" "neon_member (in neon_superuser through neon_mid) on its own database|$MEMBER_OWN"; do
  label="${pair%%|*}"; u="${pair#*|}"
  (cd "$repo/backend" && prod_env "$u" && expect_fail "migrate as $label" 2 "$PY" -m medbridge.saas.migrate)
  (cd "$repo/backend" && prod_env "$u" && expect_fail "bootstrap status as $label" 2 "$PY" -m medbridge.saas.bootstrap status)
  (cd "$repo/backend" && prod_env "$u" && expect_fail "verification status as $label" 2 "$PY" -m medbridge.saas.verification status)
  expect_fail "platform-tenant.sql as $label" 3 psql "$u" -X -q -v ON_ERROR_STOP=1 -f "$here/platform-tenant.sql"
  grep -q "production database role refused" "$W/ef.out" || { echo "FAIL platform-tenant.sql refusal text"; cat "$W/ef.out"; exit 1; }
  [ "$(psql "$u" -XtAc "SELECT count(*) FROM pg_namespace WHERE nspname IN ('mb', 'mb_meta', 'mb_auth')")" = 0 ] && ok "nothing was created as $label" || { echo "FAIL schemas created as $label"; exit 1; }
done
(cd "$repo/backend" && prod_env "$NEON_DEFAULT" && "$PY" - <<'PY'
from fastapi.testclient import TestClient
from medbridge.saas.app import create_app
try:
    with TestClient(create_app()):
        pass
    raise SystemExit("FAIL the API started as neondb_owner on neondb")
except RuntimeError as e:
    msg = str(e)
    assert "neondb_owner" in msg and "neondb" in msg and "SAAS_DATABASE_URL" in msg and "neon_superuser" in msg, msg
    assert "postgresql://" not in msg and "@" not in msg, msg
    print("OK   API start as neondb_owner on neondb refused:", msg[:200])
PY
) || exit 1
psql "$PROD_A" -X -q -v ON_ERROR_STOP=1 -f "$here/rls-check.sql" | tail -1
[ -d "$DIST" ] || { echo "FAIL no web build at $DIST"; exit 1; }
start_api() {  # extra env assignments as arguments
  (
    cd "$repo/backend"; prod_env "$PROD_A"
    for kv in "$@"; do export "$kv"; done
    nohup "$PY" -m uvicorn medbridge.saas.app:create_app --factory --host 127.0.0.1 --port 8751 --workers 1 --no-proxy-headers --no-access-log --no-server-header >> "$W/api.log" 2>&1 &
    echo $! > "$W/api.pid"
  )
  for i in $(seq 1 60); do curl -s --noproxy '*' -o /dev/null http://127.0.0.1:8751/api/v2/health && break; sleep 1; done
}
stop_api() { kill "$(cat "$W/api.pid")" 2> /dev/null || true; for i in $(seq 1 40); do kill -0 "$(cat "$W/api.pid")" 2> /dev/null || break; sleep 0.25; done; rm -f "$W/api.pid"; }
: > "$W/api.log"; start_api
curl -s --noproxy '*' http://127.0.0.1:8751/api/v2/health | grep -q '"env":"prod"' && ok "API up in PROD mode (AUTH_PROVIDER=local, prod_guard passed): $(curl -s --noproxy '*' http://127.0.0.1:8751/api/v2/health)" || { cat "$W/api.log"; exit 1; }
start_site() {
  nohup "$PY" "$here/local_render_site.py" --dist "$DIST" --web-port 8752 --api-port 8753 --api http://127.0.0.1:8751 --cert "$W/tls/server.crt" --key "$W/tls/server.key" "$@" > "$W/site.log" 2>&1 &
  echo $! > "$W/site.pid"
  for i in $(seq 1 30); do curl -s --noproxy '*' --cacert "$W/tls/ca.crt" -o /dev/null https://127.0.0.1:8752/ && break; sleep 0.5; done
}
checks() {  # $1 = output file; more env assignments as arguments
  local f="$1"; shift
  set +e
  env WEB=https://127.0.0.1:8752 API=https://127.0.0.1:8753 ORIGIN=https://medbridge.rsprsai.com LOCAL_CA="$W/tls/ca.crt" EXPECT_ENV=prod "$@" bash "$here/post-production-checks.sh" > "$f" 2>&1; local rc=$?
  set -e; return $rc
}
start_site
if checks "$OUT/post-production-checks.txt"; then ok "post-production checks pass against the PROD-mode API: $(tail -1 "$OUT/post-production-checks.txt")"; else grep '^FAIL' "$OUT/post-production-checks.txt"; exit 1; fi
if [ "${SKIP_BROWSERS:-}" != 1 ]; then  # real browsers (shared Playwright lock, one worker)
  (cd "$repo/frontend" && SMOKE_BROWSERS="${SMOKE_BROWSERS:-chromium,firefox,mobile}" NO_PROXY=127.0.0.1,localhost PLAYWRIGHT_BROWSERS_PATH="$MB_TOOLS_DIR/pw" LD_LIBRARY_PATH="$MB_TOOLS_DIR/libs/usr/lib/aarch64-linux-gnu" \
    flock "$MB_LOCK_FILE" node "$here/headers-smoke.mjs" https://127.0.0.1:8752 "$OUT/headers-smoke.json") > "$OUT/headers-smoke.txt" 2>&1 \
    && ok "browsers draw every workspace page with the Blueprint headers: $(tail -1 "$OUT/headers-smoke.txt")" || { cat "$OUT/headers-smoke.txt"; exit 1; }
fi
kill "$(cat "$W/site.pid")"; rm -f "$W/site.pid"; sleep 1
start_site --no-headers
if checks "$OUT/post-production-checks-no-headers.txt"; then echo "FAIL the checks passed without headers"; exit 1; else ok "negative test: without the Blueprint headers the checks fail ($(grep -c '^FAIL' "$OUT/post-production-checks-no-headers.txt") failures)"; fi
kill "$(cat "$W/site.pid")"; rm -f "$W/site.pid"; sleep 1
if grep -Eqi 'example\.test|@|eyJ|bearer|password|mb_refresh|mb_csrf' "$W/api.log"; then echo "FAIL the API log holds an address, a token or a cookie"; exit 1; fi
ok "API log after every check: $(wc -l < "$W/api.log" | tr -d ' ') lines, no email address, token, cookie or password (uvicorn --no-access-log + RedactingFilter)"

step "G. PROD start-up refusals (prod_guard and the seed check)"
(cd "$repo/backend" && prod_env "$PROD_A" && "$PY" - "$repo/render.production.yaml" "$OWNER_B" > "$OUT/prod-boot.txt" 2>&1 <<'PY'
import base64, os, sys, yaml
from fastapi.testclient import TestClient
bp = yaml.safe_load(open(sys.argv[1]))
api = next(s for s in bp["services"] if s.get("runtime") == "python")
want = {e["key"]: str(e["value"]) for e in api["envVars"] if "value" in e}
assert want["AUTH_PROVIDER"] == "local" and want["SAAS_ENV"] == "prod" and want["PROD_VERIFICATION_ACCOUNTS"] == "off"
from medbridge.saas import flags
from medbridge.saas.settings import get_saas_settings
from medbridge.saas.app import create_app
f = flags.load("prod")
print("flags:", {"registration": f.registration, "google_signin": f.google_signin, "passkeys": f.passkeys, "google_calendar": f.google_calendar, "email_sender": f.email_sender, "verification_accounts": f.verification_accounts})
def start(label, **env):
    old = {k: os.environ.get(k) for k in env}
    os.environ.update({k: v for k, v in env.items() if v is not None})
    for k, v in env.items():
        if v is None:
            os.environ.pop(k, None)
    get_saas_settings.cache_clear()
    try:
        with TestClient(create_app()) as c:
            r = c.get("/api/v2/health").json()
        print(f"{label}: STARTED ({r['env']}, database {r['database']})")
        return True
    except Exception as e:  # noqa: BLE001
        print(f"{label}: refused: {type(e).__name__}: {str(e)[:220]}")
        return False
    finally:
        for k, v in old.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
assert start("Blueprint values on the production database")
assert not start("SAAS_COOKIE_SAMESITE=none", SAAS_COOKIE_SAMESITE="none")
assert not start("SAAS_ALLOWED_ORIGINS=https://127.0.0.1:8752", SAAS_ALLOWED_ORIGINS="https://127.0.0.1:8752")
assert not start("SAAS_FIELD_KEY = the dev key", SAAS_FIELD_KEY=base64.b64encode(__import__("hashlib").sha256(b"medbridge-dev-only-field-key").digest()).decode())
assert not start("REVIEW_BOOTSTRAP_TOKEN set", REVIEW_BOOTSTRAP_TOKEN="t" * 48)
assert not start("SAAS_FLAG_PUBLIC_REGISTRATION=public without approval", SAAS_FLAG_PUBLIC_REGISTRATION="public", SAAS_EMAIL_SENDER="resend", RESEND_API_KEY="re_test_" + "x" * 20, SAAS_EMAIL_FROM="MedBridge <no-reply@mail.example.com>", SAAS_APP_BASE_URL="https://medbridge.rsprsai.com")
assert not start("the seeded (restored) database", SAAS_DATABASE_URL=sys.argv[2])
assert not start("AUTH_PROVIDER=pending-prod-b1", AUTH_PROVIDER="pending-prod-b1")
assert not start("AUTH_PROVIDER=supabase (stub)", AUTH_PROVIDER="supabase")
PY
) || { cat "$OUT/prod-boot.txt"; exit 1; }
cat "$OUT/prod-boot.txt"

step "H. D5 (owner decision; rehearsal only): verification clinic, authenticated read-only checks, removal"
(cd "$repo/backend" && prod_env "$PROD_A" && "$PY" -m medbridge.saas.verification create --out "$W/sec/verify.json" --confirm "MedBridge Verification Clinic" > "$OUT/verification-create.txt" 2>&1) || { cat "$OUT/verification-create.txt"; exit 1; }
ok "$(cat "$OUT/verification-create.txt")"
grep -q '"password"' "$OUT/verification-create.txt" && { echo "FAIL a secret was printed"; exit 1; } || ok "no secret printed (file mode $(stat -c %a "$W/sec/verify.json"))"
stop_api; start_api PROD_VERIFICATION_ACCOUNTS=on
start_site
if checks "$OUT/post-production-checks-verification.txt" PROD_VERIFICATION_ACCOUNTS=on VERIFY_CREDENTIALS="$W/sec/verify.json"; then
  ok "post-production checks with the authenticated read-only pass: $(tail -1 "$OUT/post-production-checks-verification.txt") ($(grep -c '^PASS .*: ' "$OUT/post-production-checks-verification.txt") lines)"
else grep '^FAIL' "$OUT/post-production-checks-verification.txt"; exit 1; fi
kill "$(cat "$W/site.pid")"; rm -f "$W/site.pid"
stop_api
(cd "$repo/backend" && prod_env "$PROD_A" && "$PY" -m medbridge.saas.verification remove --confirm "MedBridge Verification Clinic" > "$OUT/verification-remove.txt" 2>&1) || { cat "$OUT/verification-remove.txt"; exit 1; }
(cd "$repo/backend" && prod_env "$PROD_A" && "$PY" -m medbridge.saas.verification status) | grep -q '"accounts": 0' && ok "removed: $(cat "$OUT/verification-remove.txt" | head -c 300)"
# as mb_definer: FORCE RLS hides mb.audit_log from the owner login itself (0010), so a bare query reads nothing
audit="$(psql "$PROD_A" -XtAq -c "SET ROLE mb_definer" -c "SELECT string_agg(action || ' x' || n, ', ') FROM (SELECT action, count(*) n FROM mb.audit_log WHERE action LIKE 'verification.%' GROUP BY 1 ORDER BY 1) a")"
case "$audit" in *verification.accounts.remove*) ok "audit: $audit" ;; *) echo "FAIL the removal is not in the audit log ($audit)"; exit 1 ;; esac
start_api
curl -s --noproxy '*' http://127.0.0.1:8751/api/v2/health | grep -q '"env":"prod"' && ok "PROD-mode API starts again with the flag off and the clinic removed"
stop_api
if grep -Eqi 'example\.test|@|eyJ|bearer|password|mb_refresh|mb_csrf' "$W/api.log"; then echo "FAIL the API log holds an address, a token or a cookie"; exit 1; fi
ok "API log after the verification pass: $(wc -l < "$W/api.log" | tr -d ' ') lines, no address, token, cookie or password"
stop
echo; echo "== rehearsal complete: every step passed"
