#!/usr/bin/env bash
# Checks a PRODUCTION backup WITHOUT touching any database (owner-run):
#   DUMP_PASSPHRASE=... bash scripts/prod/verify-backup.sh ~/mb-prod-backups/medbridge-prod-<time>.dump.enc
# 1. the HMAC tag of the backup and of its ledger (exit 3 when changed, swapped or another passphrase)
# 2. scripts/review-verify-export.sh: sha256, the passphrase opens it, the archive lists the table data of
#    every table the source had (.counts)
# 3. the ledger decrypts to a restore ledger (format medbridge-restore-ledger)
# Prints "backup OK: ..." on success. The decrypted copies live only in a private temporary folder.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
enc="${1:?encrypted backup (.dump.enc)}"
: "${DUMP_PASSPHRASE:?}"
case "$enc" in *medbridge-prod-*.dump.enc) ;; *) echo "refusing: not a production backup file name (medbridge-prod-<time>.dump.enc)" >&2; exit 2 ;; esac
ledger="${enc%.dump.enc}.ledger.enc"
umask 077
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
python3 "$here/hmac_tag.py" check "$enc"
python3 "$here/hmac_tag.py" check "$ledger"
res="$(MB_PROD_DB=1 bash "$here/../review-verify-export.sh" "$enc")"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in "$ledger" -out "$tmp/ledger.json" -pass env:DUMP_PASSPHRASE
python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); assert d.get("format")=="medbridge-restore-ledger", "not a restore ledger"' "$tmp/ledger.json"
echo "backup OK: ${res#export OK: }; ledger OK; HMAC tags OK"
