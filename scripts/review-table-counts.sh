#!/usr/bin/env bash
# Exact row count of every MedBridge table (schemas mb, mb_auth, mb_meta), one "schema.table=N" per
# line, sorted. Reads as mb_definer (the owner's FORCE RLS exemption), so nothing is hidden.
# Usage: scripts/review-table-counts.sh "$DATABASE_URL"
set -euo pipefail
url="${1:?database url}"
psql "$url" -v ON_ERROR_STOP=1 -qtA <<'SQL'
SET ROLE mb_definer;
SELECT format('%s.%s=%s', n.nspname, c.relname,
              (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'p') AND n.nspname IN ('mb', 'mb_auth', 'mb_meta')
ORDER BY 1;
SQL
