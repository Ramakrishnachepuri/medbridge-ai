#!/usr/bin/env bash
# The restore ledger of a MedBridge database: every deletion tombstone and every revocation record
# (migrations 0021, 0023, 0024), as one JSON document on stdout. No health details: ids, kinds and times.
# Take it from the NEWEST database (or the newest export restored somewhere) and give it to
# scripts/review-replay.sh after restoring any older backup, so nothing deleted or revoked since that
# backup comes back. scripts/review-export.sh writes one beside every export (.ledger.enc).
#   scripts/review-ledger.sh "$DATABASE_URL" > ledger.json   (owner login reads as mb_definer; the
#   read-only mb_backup login reads as itself; remote hosts over TLS only)
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/review-dburl.sh"
url="$(mb_db_url "${1:?database url}")"
mb_assert_tls "$url"
psql "$url" -v ON_ERROR_STOP=1 -qtA <<'SQL'
SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mb_definer') AND pg_has_role(current_user, 'mb_definer', 'SET')
            THEN 'SET ROLE mb_definer' ELSE 'RESET ROLE' END AS r \gset
:r;
SELECT json_build_object(
  'format', 'medbridge-restore-ledger', 'version', 1,
  'tombstones', coalesce((SELECT json_agg(json_build_object('scope', scope, 'patient_id', patient_id, 'user_id', user_id, 'record_id', record_id,
                   'kinds', kinds, 'requested_by', requested_by, 'created_at', created_at) ORDER BY created_at, id) FROM mb.deletion_tombstones), '[]'::json),
  'revocations', coalesce((SELECT json_agg(json_build_object('id', id, 'tenant_id', tenant_id, 'kind', kind, 'target_id', target_id, 'patient_id', patient_id,
                   'revoked_at', revoked_at, 'revoked_by', revoked_by) ORDER BY revoked_at, id) FROM mb.revocation_records), '[]'::json));
SQL
