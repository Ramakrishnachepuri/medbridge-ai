#!/usr/bin/env bash
# Exact row count of every MedBridge table (schemas mb, mb_auth, mb_meta), one "schema.table=N" per
# line, sorted. With the owner login it reads as mb_definer (the owner's FORCE RLS exemption); with
# the read-only mb_backup login it reads as itself (its SELECT-only policies). Nothing is hidden either
# way: scripts/review-export.sh refuses a login that cannot see every row.
# Usage: scripts/review-table-counts.sh "$DATABASE_URL"   (remote hosts over TLS only)
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/review-dburl.sh"
url="$(mb_db_url "${1:?database url}")"
mb_assert_tls "$url"
psql "$url" -v ON_ERROR_STOP=1 -qtA <<'SQL'
SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mb_definer') AND pg_has_role(current_user, 'mb_definer', 'SET')
            THEN 'SET ROLE mb_definer' ELSE 'RESET ROLE' END AS r \gset
:r;
SELECT format('%s.%s=%s', n.nspname, c.relname,
              (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'p') AND n.nspname IN ('mb', 'mb_auth', 'mb_meta')
ORDER BY 1;
SQL
