#!/usr/bin/env bash
# Plain, portable export of the review database: pg_dump custom format, restorable into ANY
# PostgreSQL 16+ with scripts/review-restore.sh. Encrypts with openssl (AES-256, PBKDF2).
# Usage: DATABASE_URL=... DUMP_PASSPHRASE=... scripts/review-export.sh out-dir   (prints the .enc path)
# Connect with the database OWNER URL (Render: External Database URL). Needs pg_dump 16+.
set -euo pipefail
out="${1:?output dir}"; mkdir -p "$out"
: "${DATABASE_URL:?}" "${DUMP_PASSPHRASE:?}"
umask 077
stamp=$(date -u +%Y%m%dT%H%MZ)
f="$out/medbridge-review-$stamp.dump"
# --no-privileges is NOT used: grants and policies are part of the security model.
# FORCE RLS applies to the owner, so dump AS mb_definer (exempt policy) with row security on.
pg_dump --role=mb_definer --enable-row-security --format=custom --compress=9 --no-comments --schema=mb --schema=mb_auth --schema=mb_meta \
  --file="$f" "$DATABASE_URL"
pg_restore --list "$f" > "$f.toc"           # sanity: the archive is readable
grep -q "TABLE DATA mb users" "$f.toc"
openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -in "$f" -out "$f.enc" -pass env:DUMP_PASSPHRASE
sha256sum "$f.enc" | cut -d' ' -f1 > "$f.enc.sha256"
rm -f "$f" "$f.toc"
echo "$f.enc"
