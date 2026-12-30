#!/bin/bash
# Refresh 403 root cause as its own short phase: RC API WITHOUT SAAS_ALLOWED_ORIGINS on the medbridge_fail copy,
# reusing the newest session apismoke saved. Needs the rehearsal cluster still running (after run-all.sh, before pg-stop).
#   OLD_DIR=... RC_DIR=... bash phase-8b.sh
D0=$(cd "$(dirname "$0")" && pwd); cd "$D0" || exit 1
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
echo "== 8b ($(date -u +%T) UTC): RC API without SAAS_ALLOWED_ORIGINS on medbridge_fail, newest saved session"
NO_ALLOWED_ORIGINS=1 DB=medbridge_fail bash rh.sh api-rc
"${REH_PY:-python3}" refprobe.py http://127.0.0.1:8782 --tokens
bash rh.sh api-stop
