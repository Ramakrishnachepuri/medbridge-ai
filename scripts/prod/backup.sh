#!/usr/bin/env bash
# MedBridge PRODUCTION backup (owner-run, on the owner's own computer). Synthetic-data tested; see
# docs/handover/PRODUCTION-BACKUPS.md for when and how. Hark never runs this against production and never
# sees the URL or the passphrase.
#
#   read -rs DATABASE_URL && export DATABASE_URL           # Neon: the mb_backup login (read-only), verify-full
#   read -rs DUMP_PASSPHRASE && export DUMP_PASSPHRASE     # 24+ characters, from the password manager
#   bash scripts/prod/backup.sh ~/mb-prod-backups          # prints the .dump.enc path
#
# What it does, in order (any failure stops it, nothing half-written is kept as a good backup):
#   1. scripts/review-export.sh with the production connection rules (MB_PROD_DB=1: sslmode=verify-full
#      only, encryption confirmed on the client) and the file prefix medbridge-prod: the read-only login must
#      see every row of every MedBridge table (else exit 4), pg_dump custom format, AES-256 (openssl, PBKDF2
#      600000 rounds) with DUMP_PASSPHRASE, sha256, row counts, and the restore ledger encrypted the same way
#   2. an HMAC-SHA256 tag over each encrypted file, keyed by the passphrase (.hmac), so a changed or swapped
#      file is detected even if its .sha256 was changed with it (the .sha256 alone cannot show that)
#   3. a manifest (.manifest.json): time, git commit, tool versions, file sizes, sha256 and the row counts
#      file's sha256. No host, user, password or data in it
#   4. scripts/prod/verify-backup.sh on the result (decrypts to a private temporary folder, lists the archive)
#
# Neon Free: each pg_dump counts toward the 5 GB of public network transfer a month
# (https://neon.com/docs/introduction/plans). A dump of the synthetic-size database is a few MB.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:?output dir}"
: "${DATABASE_URL:?}" "${DUMP_PASSPHRASE:?}"
if [ "${#DUMP_PASSPHRASE}" -lt 24 ]; then echo "refusing: DUMP_PASSPHRASE must be at least 24 characters for production" >&2; exit 1; fi
command -v python3 > /dev/null || { echo "refusing: python3 is needed for the HMAC tag" >&2; exit 1; }
export MB_PROD_DB=1 MB_DUMP_PREFIX=medbridge-prod
umask 077
mkdir -p "$out"
enc="$(bash "$here/../review-export.sh" "$out")"
ledger="${enc%.dump.enc}.ledger.enc"
[ -f "$enc" ] && [ -f "$ledger" ] || { echo "backup failed: export files missing" >&2; exit 1; }
for f in "$enc" "$ledger"; do python3 "$here/hmac_tag.py" write "$f"; done
python3 - "$enc" "$ledger" "$here" <<'PY'
import hashlib, json, os, subprocess, sys, datetime
enc, ledger, here = sys.argv[1:4]
def sha(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()
def run(*a):
    try:
        return subprocess.run(a, capture_output=True, text=True, timeout=20, cwd=here).stdout.strip()
    except Exception:  # noqa: BLE001
        return ""
counts = enc + ".counts"
m = {
    "format": "medbridge-prod-backup", "version": 1,
    "created_utc": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "git_commit": run("git", "rev-parse", "HEAD"),
    "pg_dump": run("pg_dump", "--version"), "openssl": run("openssl", "version"),
    "encryption": "openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt; HMAC-SHA256 tag keyed by the passphrase",
    "files": {os.path.basename(p): {"bytes": os.path.getsize(p), "sha256": sha(p)} for p in (enc, ledger)},
    "counts_sha256": sha(counts) if os.path.exists(counts) else None,
    "tables": sum(1 for _ in open(counts)) if os.path.exists(counts) else None,
}
with open(enc[: -len(".dump.enc")] + ".manifest.json", "w") as f:
    json.dump(m, f, indent=2)
PY
bash "$here/verify-backup.sh" "$enc" >&2
echo "$enc"
