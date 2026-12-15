#!/usr/bin/env bash
# Restore an encrypted export (scripts/review-export.sh) into a FRESH, EMPTY PostgreSQL 16+
# database (a new Render free DB or any other host), connecting as its owner. No superuser needed.
#   DATABASE_URL=... DUMP_PASSPHRASE=... scripts/review-restore.sh medbridge-review-XXXX.dump.enc
# Refuses (exit 2) when the target already has any MedBridge schema, so it can never overwrite a
# database in use. On Render, suspend the API before you point it at the new database, otherwise
# its start command seeds the new database first and the restore refuses it.
# Connect with the OWNER login of the new database (the read-only mb_backup login cannot restore).
# The restored database is SEALED (0024, scripts/review-restore-seal.sql): open it with
# scripts/review-replay.sh and the NEWEST ledger (the .ledger.enc of the newest export).
# Remote hosts are reached over TLS only (scripts/review-dburl.sh; exit 5 otherwise).
set -euo pipefail
enc="${1:?encrypted dump}"
: "${DATABASE_URL:?}" "${DUMP_PASSPHRASE:?}"
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/review-dburl.sh"
url="$(mb_db_url "$DATABASE_URL")"
mb_assert_tls "$url"
umask 077
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
if [ -f "$enc.sha256" ] && [ "$(mb_sha256 "$enc")" != "$(cat "$enc.sha256")" ]; then
  echo "refusing: checksum of $enc does not match $enc.sha256" >&2; exit 3
fi
n=$(psql "$url" -v ON_ERROR_STOP=1 -tAc "SELECT count(*) FROM pg_namespace WHERE nspname IN ('mb','mb_auth','mb_meta')")
if [ "$n" != "0" ]; then
  echo "refusing: the target database is not empty (it already has $n MedBridge schema(s)). Restore only into a new, empty database." >&2
  exit 2
fi
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in "$enc" -out "$tmp/db.dump" -pass env:DUMP_PASSPHRASE
pg_restore --list "$tmp/db.dump" > /dev/null   # readable archive (wrong passphrase fails above or here)
psql "$url" -v ON_ERROR_STOP=1 -qc "CREATE EXTENSION IF NOT EXISTS pgcrypto; CREATE EXTENSION IF NOT EXISTS citext;"
psql "$url" -v ON_ERROR_STOP=1 -qf "$here/review-roles.sql"
# M9 revoke (0024): seal BEFORE the data arrives. The restored database stays closed to the API (it refuses
# to start, /api/v2/health says restore_pending, every request gets 503) until scripts/review-replay.sh has
# replayed every deletion and revocation made since this backup, from the NEWEST ledger.
psql "$url" -v ON_ERROR_STOP=1 -qtAf "$here/review-restore-seal.sql" > /dev/null
# --no-owner: objects become owned by the connecting owner (role names of the old host do not matter);
# ownership of definer functions and views and the definer policies are re-applied below.
pg_restore --no-owner --exit-on-error --single-transaction --dbname="$url" "$tmp/db.dump"
psql "$url" -v ON_ERROR_STOP=1 -qtAc "SELECT mb_meta.apply_definer_exemptions();" > /dev/null
psql "$url" -v ON_ERROR_STOP=1 -tAc "SET ROLE mb_definer; SELECT 'restored users='||count(*)||', all synthetic='||coalesce(bool_and(is_synthetic), true) FROM mb.users" | tail -1
[ "$(psql "$url" -v ON_ERROR_STOP=1 -tAc "SELECT count(*) FROM mb_gate.restore_seal")" = "1" ]
echo "SEALED: the API stays closed until scripts/review-replay.sh <newest ledger> succeeds" >&2
