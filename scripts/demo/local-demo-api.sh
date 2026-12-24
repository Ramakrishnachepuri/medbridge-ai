#!/usr/bin/env bash
# Local end-to-end demo stack (M12 follow-up, 2026-12-22). NEVER production: SAAS_ENV=dev, a throwaway local
# PostgreSQL 16 database, synthetic @example.test people only, every self-service switch ON:
#   public registration (email + 6-digit code), Continue with Google (redirect flow against the local stand-in,
#   scripts/demo/fake_google.py), Work with Us and Partner with Us applications, email through the local fake
#   Resend (scripts/fake-resend.mjs, GET /messages) exactly as the RX email e2e does.
# One https origin like production (VITE_API_BASE=/): scripts/review-tls-proxy.mjs serves the web build and /api/*.
#
#   SAAS_DATABASE_URL=postgresql://postgres@127.0.0.1:55432/mb_demo bash scripts/demo/local-demo-api.sh
# Ports (env): DEMO_API_PORT 8796, DEMO_GOOGLE_PORT 8797, DEMO_RESEND_PORT 8798, DEMO_WEB_ORIGIN https://127.0.0.1:4790
# Demo passwords for the seeded synthetic staff and patients: DEMO_PASSWORD (a throwaway local value).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PY="${PYTHON:-python}"
: "${SAAS_DATABASE_URL:?set SAAS_DATABASE_URL to a throwaway local PostgreSQL 16 database}"
case "$SAAS_DATABASE_URL" in *@127.0.0.1:*|*@localhost:*) ;; *) echo "refusing: the demo database must be on 127.0.0.1" >&2; exit 2 ;; esac
API_PORT="${DEMO_API_PORT:-8796}"
G_PORT="${DEMO_GOOGLE_PORT:-8797}"
R_PORT="${DEMO_RESEND_PORT:-8798}"
WEB="${DEMO_WEB_ORIGIN:-https://127.0.0.1:4790}"
CLIENT_ID="demo-client.apps.example.test"
key() { "$PY" -c "import os,base64;print(base64.b64encode(os.urandom(32)).decode())"; }
export SAAS_ENV=dev
# loopback only: never through an outbound proxy (the fake Resend and the Google stand-in are on 127.0.0.1)
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
export SAAS_JWT_SECRET="${SAAS_JWT_SECRET:-$(key)}" SAAS_TOTP_KEY="${SAAS_TOTP_KEY:-$(key)}" SAAS_FIELD_KEY="${SAAS_FIELD_KEY:-$(key)}"
export AUTH_PROVIDER=local SAAS_TRANSCRIBER=mock SAAS_NOTE_PROVIDER=mock SAAS_NOTE_FALLBACK=none SAAS_ASSISTANT_RETRIEVER=keyword
export SAAS_ALLOWED_ORIGINS="$WEB" SAAS_TRUSTED_PROXIES=127.0.0.1/32 SAAS_TRUSTED_PROXY_HOPS=1
export SAAS_APP_BASE_URL="$WEB"
export SAAS_FLAG_PUBLIC_REGISTRATION=public SAAS_PUBLIC_REGISTRATION_APPROVAL="local demo only (synthetic, 2026-12-22)"
export SAAS_FLAG_DOCTOR_APPLICATIONS=on SAAS_FLAG_CLINIC_APPLICATIONS=on
# M13 (2026-12-23, local demo only): Google-first doctor and clinic onboarding with supporting documents
export SAAS_FLAG_PROFESSIONAL_ONBOARDING=on
export SAAS_FLAG_GOOGLE_SIGNIN=on SAAS_GOOGLE_CLIENT_ID="$CLIENT_ID" SAAS_GOOGLE_CLIENT_SECRET=demo-local-secret-not-real
export SAAS_GOOGLE_SIGNIN_REDIRECT_URI="$WEB/patient.html"
export SAAS_GOOGLE_TOKEN_URL="http://127.0.0.1:$G_PORT/token" SAAS_GOOGLE_JWKS_URL="http://127.0.0.1:$G_PORT/certs" SAAS_GOOGLE_ISSUER="https://fake-google.example.test"
# M14 (TRY-IT-LOCALLY.md): DEMO_HUMAN=1 sends the browser to the local Google stand-in page instead of Google's
# (the demo spec stands in for Google's page itself, so it leaves this unset)
[ -n "${DEMO_HUMAN:-}" ] && export SAAS_GOOGLE_AUTH_URL="http://127.0.0.1:$G_PORT/auth"
export SAAS_EMAIL_SENDER=resend RESEND_API_KEY=re_demo_local_fake_only SAAS_EMAIL_FROM="MedBridge <no-reply@mail.example.test>" SAAS_RESEND_API_URL="http://127.0.0.1:$R_PORT"
cd "$ROOT/backend"
SAAS_ENV=test "$PY" -m medbridge.saas.migrate --reset > /dev/null
"$PY" -m medbridge.saas.migrate --seed > /dev/null
# demo passwords for the seeded synthetic people (they have none in the seed); staff set up their authenticator
# themselves at first sign-in (QR code), as a real doctor or admin would
"$PY" - <<'EOF'
import os, psycopg
from medbridge.saas.review import hash_password
pw = os.environ.get("DEMO_PASSWORD", "Demo-only-pass-2026!")
people = ["asha.patient@example.test", "meena.family@example.test", "kiran.doctor@example.test", "clinic.admin@example.test", "platform.admin1@example.test", "platform.admin2@example.test"]  # admin2: the second reviewer (M13 two-admin verification)
with psycopg.connect(os.environ["SAAS_DATABASE_URL"], autocommit=True) as c:
    for e in people:
        c.execute("INSERT INTO mb_auth.passwords (user_id, hash, set_reason) SELECT id, %s, 'register' FROM mb.users WHERE email = %s ON CONFLICT (user_id) DO UPDATE SET hash = EXCLUDED.hash", (hash_password(pw), e))
print("demo passwords set for", len(people))
EOF
"$PY" "$ROOT/scripts/demo/fake_google.py" --port "$G_PORT" --client-id "$CLIENT_ID" &
G_PID=$!
node "$ROOT/scripts/fake-resend.mjs" --port "$R_PORT" &
R_PID=$!
trap 'kill $G_PID $R_PID 2>/dev/null || true' EXIT
"$PY" -m uvicorn medbridge.saas.app:create_app --factory --host 127.0.0.1 --port "$API_PORT" --workers 1 --no-proxy-headers --no-access-log --no-server-header --log-level warning
