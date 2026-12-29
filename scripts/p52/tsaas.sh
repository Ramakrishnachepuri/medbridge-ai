#!/bin/bash
# One-shot (caller holds pw.lock): start the P5.2 throwaway PostgreSQL, run the given tests_saas files, stop it by PID.
W=$(cd "$(dirname "$0")/../.." && pwd); L=$1; shift
"$W/scripts/p52/pg.sh" start > "$L"
cd "$W/backend"
PATH=/workspace/.tools/pg/bin:$PATH SAAS_TEST_ADMIN_URL=postgresql://postgres@127.0.0.1:56520/postgres timeout 85 /workspace/.tools/venv/bin/python -m pytest -q -p no:cacheprovider -rfEs -x "$@" >> "$L" 2>&1
echo "PYTEST EXIT $?" >> "$L"
"$W/scripts/p52/pg.sh" stop >> "$L"
