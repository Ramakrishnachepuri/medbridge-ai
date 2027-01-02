#!/usr/bin/env bash
# WS4 production-config e2e (frontend/playwright.prodcfg.config.ts): the SaaS API on a throwaway local PostgreSQL 16
# with EVERY feature switch exactly as render.production.yaml pins it, plus ONLY the documented activation switches
# named in PRODCFG_ACTIVATE (a space-separated list of KEY=value, each checked against ALLOWED below). Nothing else is
# turned on, and the specs set no switch of their own.
#
# Why SAAS_ENV=review and not prod: production refuses the synthetic seed and every synthetic account, needs a Neon
# verify-full TLS connection and https-only cookies on medbridge.rsprsai.com. The review mode runs the same code paths
# with synthetic accounts; the switches (SAAS_FLAG_*) and the service settings below are production's.
#   SAAS_DATABASE_URL=postgresql://postgres@127.0.0.1:55432/prodcfg_e2e PRODCFG_ACTIVATE="SAAS_FLAG_CREDITS=on" \
#     REVIEW_BOOTSTRAP_TOKEN=... scripts/prodcfg-local-api.sh 8866
set -euo pipefail
PORT="${1:-8866}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PY="${PYTHON:-python}"
: "${SAAS_DATABASE_URL:?set SAAS_DATABASE_URL to a throwaway PostgreSQL 16 database}"
# Every pinned production value of a switch or a service setting (keys with `value:`; sync: false keys stay unset,
# which is off or none, as on a new production service).
eval "$("$PY" - "$ROOT/render.production.yaml" <<'PYEOF'
import re, shlex, sys
txt = open(sys.argv[1], encoding="utf-8").read()
keep = re.compile(r"^(SAAS_FLAG_[A-Z0-9_]+|SAAS_NAMED_TESTERS|SAAS_SERVICE_COUNTRY|SAAS_TRANSCRIBER|SAAS_NOTE_PROVIDER|SAAS_NOTE_FALLBACK|SAAS_VIDEO_FALLBACK|SAAS_ASSISTANT_RETRIEVER)$")
n = 0
for m in re.finditer(r"- key: (\S+)\n\s+value: \"?([^\"\n#]*?)\"?\s*(?:#.*)?\n", txt):
    k, v = m.group(1), m.group(2).strip()
    if keep.match(k):
        print(f"export {k}={shlex.quote(v)}")
        n += 1
if n < 20:
    raise SystemExit("render.production.yaml: fewer than 20 switches read")
print(f"export PRODCFG_SWITCHES_READ={n}")
PYEOF
)"
# The documented activation switches (AUDIT-162.csv activation_steps, PLAN.md WS4 batches). Anything else is refused.
ALLOWED=" SAAS_FLAG_CREDITS=on SAAS_FLAG_ADMIN_DELETION=on SAAS_FLAG_RECORDS_LIBRARY=on SAAS_BLOB_ADAPTER=postgres_sealed SAAS_FLAG_CONNECTED_HISTORY=on SAAS_FLAG_MESSAGING=on SAAS_FLAG_NEXT_STEPS=on SAAS_FLAG_DOCUMENT_ANALYSIS=on SAAS_NAMED_TESTERS=on "
for kv in ${PRODCFG_ACTIVATE:-}; do
  case "$ALLOWED" in *" $kv "*) export "$kv" ;; *) echo "prodcfg: $kv is not a documented activation switch" >&2; exit 2 ;; esac
done
echo "prodcfg: $PRODCFG_SWITCHES_READ production switches; activated: ${PRODCFG_ACTIVATE:-none}" >&2
key() { "$PY" -c "import os,base64;print(base64.b64encode(os.urandom(32)).decode())"; }
export SAAS_JWT_SECRET="${SAAS_JWT_SECRET:-$(key)}" SAAS_TOTP_KEY="${SAAS_TOTP_KEY:-$(key)}" SAAS_FIELD_KEY="${SAAS_FIELD_KEY:-$(key)}"
export REVIEW_BOOTSTRAP_TOKEN="${REVIEW_BOOTSTRAP_TOKEN:?set REVIEW_BOOTSTRAP_TOKEN (40+ characters)}"
export SAAS_ALLOWED_ORIGINS="${SAAS_ALLOWED_ORIGINS:-http://127.0.0.1:4480}"
export AUTH_PROVIDER=local SAAS_TRUSTED_PROXIES=127.0.0.1/32 SAAS_TRUSTED_PROXY_HOPS=1
cd "$ROOT/backend"
SAAS_ENV=test "$PY" -m medbridge.saas.migrate --reset > /dev/null
export SAAS_ENV=review
"$PY" -m medbridge.saas.migrate --seed > /dev/null
"$PY" -m medbridge.saas.review bootstrap
exec "$PY" -m uvicorn medbridge.saas.app:create_app --factory --host 127.0.0.1 --port "$PORT" --workers 1 --no-proxy-headers --no-access-log --no-server-header --log-level warning
