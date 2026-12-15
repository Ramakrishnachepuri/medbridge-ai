#!/usr/bin/env bash
# Opens a restored database (scripts/review-restore.sh leaves it SEALED): replays every deletion tombstone
# and revocation record of the given ledger (the NEWEST one: scripts/review-ledger.sh on the newest
# database, or the .ledger.enc beside the newest export), checks that every deletion and revocation is in
# force, ends every session that came back with the backup, and only then removes the seal, all in one
# transaction (mb.restore_replay). On any error nothing changes and the database stays sealed (exit 6).
# Running it again changes nothing. Connect with the OWNER login of the restored database.
#   DATABASE_URL=... [DUMP_PASSPHRASE=...] scripts/review-replay.sh ledger.json | medbridge-review-XXXX.ledger.enc
set -euo pipefail
src="${1:?ledger (.json, or .ledger.enc with DUMP_PASSPHRASE)}"
: "${DATABASE_URL:?}"
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/review-dburl.sh"
url="$(mb_db_url "$DATABASE_URL")"
mb_assert_tls "$url"
umask 077
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
case "$src" in
  *.enc)
    : "${DUMP_PASSPHRASE:?DUMP_PASSPHRASE opens an encrypted ledger}"
    if [ -f "$src.sha256" ] && [ "$(mb_sha256 "$src")" != "$(cat "$src.sha256")" ]; then echo "refusing: checksum of $src does not match" >&2; exit 3; fi
    openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in "$src" -out "$tmp/ledger.json" -pass env:DUMP_PASSPHRASE ;;
  *) cp "$src" "$tmp/ledger.json" ;;
esac
[ "$(psql "$url" -v ON_ERROR_STOP=1 -tAc "SELECT pg_has_role(current_user, 'mb_definer', 'SET')")" = "t" ] || { echo "refusing: connect with the owner login of the restored database" >&2; exit 2; }
set +e
out="$(psql "$url" -v ON_ERROR_STOP=1 -qtA -v ledger="$(cat "$tmp/ledger.json")" <<'SQL'
SET ROLE mb_definer;
SELECT mb.restore_replay(:'ledger'::jsonb);
SQL
)"; rc=$?
set -e
if [ "$rc" -ne 0 ]; then echo "replay failed: nothing changed, the database stays sealed" >&2; exit 6; fi
echo "replayed: $out"
open="$(psql "$url" -v ON_ERROR_STOP=1 -tAc "SET ROLE mb_definer; SELECT mb.restore_gate_open()" | tail -1)"
[ "$open" = "t" ] || { echo "the database is still sealed" >&2; exit 6; }
echo "restore gate open: start (resume) the API now"
