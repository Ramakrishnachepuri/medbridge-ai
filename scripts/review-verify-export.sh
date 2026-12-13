#!/usr/bin/env bash
# Checks an encrypted export WITHOUT touching any database: the sha256 matches, the passphrase opens
# it, and the archive lists the table data of every MedBridge table it should. The decrypted copy
# lives only in a private temporary folder and is deleted at the end.
#   DUMP_PASSPHRASE=... scripts/review-verify-export.sh medbridge-review-XXXX.dump.enc
# Prints "export OK: N tables with data entries, <size>" or fails (3 checksum, 1 passphrase/archive).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/review-dburl.sh"
enc="${1:?encrypted dump}"
: "${DUMP_PASSPHRASE:?}"
umask 077
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
[ -f "$enc.sha256" ] || { echo "refusing: $enc.sha256 is missing" >&2; exit 3; }
if [ "$(mb_sha256 "$enc")" != "$(cat "$enc.sha256")" ]; then echo "refusing: checksum of $enc does not match" >&2; exit 3; fi
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in "$enc" -out "$tmp/db.dump" -pass env:DUMP_PASSPHRASE
pg_restore --list "$tmp/db.dump" > "$tmp/toc"
n=$(grep -c " TABLE DATA " "$tmp/toc" || true)
grep -q "TABLE DATA mb users" "$tmp/toc"
grep -q "TABLE DATA mb_auth review_accounts" "$tmp/toc"
if [ -f "$enc.counts" ]; then
  want=$(wc -l < "$enc.counts")
  [ "$n" -ge "$want" ] || { echo "export has $n table data entries, the source had $want tables" >&2; exit 1; }
fi
echo "export OK: $n tables with data entries, $(wc -c < "$enc" | tr -d ' ') bytes encrypted"
