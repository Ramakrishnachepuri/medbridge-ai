#!/usr/bin/env bash
# Plain, portable export of the review database: pg_dump custom format, restorable into ANY
# PostgreSQL 16+ with scripts/review-restore.sh. Encrypts with openssl (AES-256, PBKDF2).
# Usage: DATABASE_URL=... DUMP_PASSPHRASE=... scripts/review-export.sh out-dir   (prints the .enc path)
#
# Which login (REVIEW-BACKUPS.md):
#   * preferred: the read-only backup login mb_backup (scripts/review-backup-role.sql). It cannot
#     write, and it sees every row through its own SELECT-only policy.
#   * fallback: the database owner (Render: External Database URL); the dump then runs as
#     mb_definer, because FORCE ROW LEVEL SECURITY hides every row from the owner itself.
# Before dumping, the script checks that the dumping role can read EVERY MedBridge table and every
# row (SELECT grant plus a USING (true) SELECT policy on each RLS table) and refuses (exit 4) with the
# table names otherwise, so a backup can never be silently partial.
# Remote hosts are reached over TLS only (scripts/review-dburl.sh; exit 5 otherwise). Needs pg_dump 16+.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/review-dburl.sh"
out="${1:?output dir}"; mkdir -p "$out"
: "${DATABASE_URL:?}" "${DUMP_PASSPHRASE:?}"
if [ "${#DUMP_PASSPHRASE}" -lt 20 ]; then echo "refusing: DUMP_PASSPHRASE must be at least 20 characters" >&2; exit 1; fi
case "${MB_DUMP_PREFIX:-medbridge-review}" in medbridge-review | medbridge-prod) ;; *) echo "refusing: MB_DUMP_PREFIX must be medbridge-review or medbridge-prod" >&2; exit 1 ;; esac
url="$(mb_db_url "$DATABASE_URL")"
mb_assert_tls "$url"
umask 077

# Owner (may SET ROLE mb_definer) -> dump as mb_definer; any other login -> dump as itself.
read -r login can_definer < <(psql "$url" -v ON_ERROR_STOP=1 -tA -F' ' -c \
  "SELECT current_user, EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mb_definer') AND pg_has_role(current_user, 'mb_definer', 'SET')")
role_args=()
dumper="$login"
if [ "$can_definer" = "t" ]; then
  role_args=(--role=mb_definer); dumper=mb_definer
  echo "note: exporting with the owner login (as mb_definer). The read-only mb_backup login is preferred (REVIEW-BACKUPS.md)." >&2
fi

missing="$(psql "$url" -v ON_ERROR_STOP=1 -v d="$dumper" -tA <<'SQL'
SELECT string_agg(format('%I.%I', n.nspname, c.relname), ', ' ORDER BY n.nspname, c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('mb', 'mb_auth', 'mb_meta') AND c.relkind IN ('r', 'p', 'S')
  AND (NOT has_table_privilege(:'d', c.oid, 'SELECT')
       OR (c.relkind IN ('r', 'p') AND c.relrowsecurity AND NOT EXISTS (
             SELECT 1 FROM pg_policy p
             WHERE p.polrelid = c.oid AND p.polpermissive AND p.polcmd IN ('r', '*')
               AND (SELECT oid FROM pg_roles WHERE rolname = :'d') = ANY (p.polroles)
               AND pg_get_expr(p.polqual, p.polrelid) = 'true')));
SQL
)"
if [ -n "$missing" ]; then
  echo "refusing: $dumper cannot read every row of: $missing" >&2
  echo "Run scripts/review-backup-role.sql again as the owner (REVIEW-BACKUPS.md, section 2), then export again." >&2
  exit 4
fi

stamp=$(date -u +%Y%m%dT%H%MZ)
f="$out/${MB_DUMP_PREFIX:-medbridge-review}-$stamp.dump"   # production: MB_DUMP_PREFIX=medbridge-prod (scripts/prod/backup.sh)
# --no-privileges is NOT used: grants and policies are part of the security model.
# --enable-row-security: the dump goes through RLS (as the policies allow the dumping role: all rows).
pg_dump "${role_args[@]}" --enable-row-security --format=custom --compress=9 --no-comments --schema=mb --schema=mb_auth --schema=mb_meta \
  --file="$f" "$url"
pg_restore --list "$f" > "$f.toc"           # sanity: the archive is readable
grep -q "TABLE DATA mb users" "$f.toc"
openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -in "$f" -out "$f.enc" -pass env:DUMP_PASSPHRASE
mb_sha256 "$f.enc" > "$f.enc.sha256"
rm -f "$f" "$f.toc"
# M9 revoke: the restore ledger (deletion tombstones + revocation records, no health details) beside the
# export, encrypted the same way. After restoring an OLDER export, replay the NEWEST ledger
# (scripts/review-replay.sh), so nothing deleted or revoked since that older export comes back.
bash "$here/review-ledger.sh" "$url" | openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -out "${f%.dump}.ledger.enc" -pass env:DUMP_PASSPHRASE
mb_sha256 "${f%.dump}.ledger.enc" > "${f%.dump}.ledger.enc.sha256"
# Row counts right after the dump (not secret: table names and numbers). Compare them with
# scripts/review-table-counts.sh on the restored database. Exact when the API is suspended.
bash "$here/review-table-counts.sh" "$url" > "$f.enc.counts"
echo "$f.enc"
