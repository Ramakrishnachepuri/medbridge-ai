#!/usr/bin/env bash
# Restore a PRODUCTION backup into a NEW, EMPTY database (owner-run). Used for the monthly restore drill
# (into a throwaway Neon project, or PostgreSQL 16 on the owner's computer) and for a real disaster restore
# (into a new Neon project that the API is then pointed at). Never into the live database: the restore
# refuses (exit 2) any database that already has a MedBridge schema.
#
#   read -rs DATABASE_URL && export DATABASE_URL         # OWNER login (mb_owner) of the NEW, EMPTY database
#   read -rs DUMP_PASSPHRASE && export DUMP_PASSPHRASE
#   bash scripts/prod/restore.sh <medbridge-prod-<time>.dump.enc> <NEWEST medbridge-prod-<time>.ledger.enc>
#
# Steps: verify-backup.sh (HMAC, sha256, passphrase, archive) -> scripts/review-restore.sh (roles, SEAL,
# pg_restore in one transaction, definer exemptions) -> scripts/review-replay.sh with the NEWEST ledger
# (every deletion and revocation since that backup is applied again, every session ended, then the seal is
# removed; any error leaves it sealed, exit 6) -> exact row counts compared with the backup's .counts (the
# audit log may only grow: the replay writes its own two entries).
# Exit 0 = restored, open and identical counts. Exit 7 = restored and open but counts differ (printed): expected
# only when an OLDER backup was restored and the newer ledger removed rows; investigate otherwise.
# All with the production connection rules (MB_PROD_DB=1: sslmode=verify-full only).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
enc="${1:?encrypted backup (.dump.enc)}"; ledger="${2:?the NEWEST ledger (.ledger.enc)}"
: "${DATABASE_URL:?}" "${DUMP_PASSPHRASE:?}"
export MB_PROD_DB=1
umask 077
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
python3 "$here/hmac_tag.py" check "$ledger"
bash "$here/verify-backup.sh" "$enc" >&2
bash "$here/../review-restore.sh" "$enc" >&2
bash "$here/../review-replay.sh" "$ledger" >&2
bash "$here/../review-table-counts.sh" "$DATABASE_URL" > "$tmp/after"
# mb.audit_log may only GROW: the replay records itself there (tombstones.replay, restore.replay). Every other
# table must match the backup exactly.
grep -v '^mb\.audit_log=' "$enc.counts" > "$tmp/want"; grep -v '^mb\.audit_log=' "$tmp/after" > "$tmp/got"
a0="$(sed -n 's/^mb\.audit_log=//p' "$enc.counts")"; a1="$(sed -n 's/^mb\.audit_log=//p' "$tmp/after")"
if diff "$tmp/want" "$tmp/got" > "$tmp/diff" && [ -n "$a0" ] && [ -n "$a1" ] && [ "$a1" -ge "$a0" ]; then
  echo "restore OK: $(wc -l < "$tmp/after" | tr -d ' ') tables, row counts identical to the backup (audit log $a0 -> $a1: the replay's own entries), restore gate open"
else
  echo "restored and open, but row counts differ from the backup (audit log $a0 -> $a1):" >&2; cat "$tmp/diff" >&2; exit 7
fi
