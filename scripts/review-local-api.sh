#!/usr/bin/env bash
# Runs the SaaS API exactly as render.review.yaml starts it (SAAS_ENV=review: migrations + synthetic
# seed + review bootstrap + uvicorn), on a local or CI PostgreSQL 16. Used by the review e2e
# (frontend/playwright.review.config.ts). Synthetic data only; throwaway keys when none are given.
#   SAAS_DATABASE_URL=postgresql://owner:pw@127.0.0.1:5432/db scripts/review-local-api.sh [port]
# REVIEW_E2E_RESET=1 drops and rebuilds the SaaS schemas first (local reruns; never on a real DB).
set -euo pipefail
PORT="${1:-8766}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PY="${PYTHON:-python}"
: "${SAAS_DATABASE_URL:?set SAAS_DATABASE_URL to a throwaway PostgreSQL 16 database}"
key() { "$PY" -c "import os,base64;print(base64.b64encode(os.urandom(32)).decode())"; }
export SAAS_JWT_SECRET="${SAAS_JWT_SECRET:-$(key)}"
export SAAS_TOTP_KEY="${SAAS_TOTP_KEY:-$(key)}"
export SAAS_FIELD_KEY="${SAAS_FIELD_KEY:-$(key)}"
export REVIEW_BOOTSTRAP_TOKEN="${REVIEW_BOOTSTRAP_TOKEN:?set REVIEW_BOOTSTRAP_TOKEN (40+ characters)}"
export SAAS_ALLOWED_ORIGINS="${SAAS_ALLOWED_ORIGINS:-http://127.0.0.1:4180}"
export AUTH_PROVIDER=local SAAS_TRANSCRIBER=mock SAAS_NOTE_PROVIDER=mock SAAS_NOTE_FALLBACK=none
export SAAS_ASSISTANT_RETRIEVER="${SAAS_ASSISTANT_RETRIEVER:-keyword}"
# Client IP as on Render (medbridge/saas/client_ip.py): uvicorn --no-proxy-headers; forwarding headers count
# only from the local https proxy (scripts/review-tls-proxy.mjs on 127.0.0.1, which appends one hop).
export SAAS_TRUSTED_PROXIES="${SAAS_TRUSTED_PROXIES:-127.0.0.1/32}" SAAS_TRUSTED_PROXY_HOPS="${SAAS_TRUSTED_PROXY_HOPS:-1}"
cd "$ROOT/backend"
if [ "${REVIEW_E2E_RESET:-}" = "1" ]; then
  SAAS_ENV=test "$PY" -m medbridge.saas.migrate --reset > /dev/null
fi
export SAAS_ENV=review
"$PY" -m medbridge.saas.migrate --seed > /dev/null
"$PY" -m medbridge.saas.review bootstrap
exec "$PY" -m uvicorn medbridge.saas.app:create_app --factory --host 127.0.0.1 --port "$PORT" --workers 1 --no-proxy-headers --no-access-log --no-server-header --log-level warning
