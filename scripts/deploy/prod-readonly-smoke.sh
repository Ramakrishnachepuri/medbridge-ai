#!/usr/bin/env bash
# MedBridge post-deploy smoke, READ-ONLY, for the coordinated RC deploy (deploy step E2). Complements
# scripts/prod/post-production-checks.sh (run that first; it covers the five workspaces, headers, CSP, cookies and
# every older flag). This script adds the checks specific to this release.
#
# It sends only GET, HEAD and OPTIONS requests plus two refused POSTs that carry no session (CSRF probes). It uses
# no account, password, code, token or cookie, creates nothing and changes nothing. NOT YET RUN AGAINST
# PRODUCTION: it was tested only against the local rehearsal API (deploy/logs/smoke-local-*.log).
#
#   bash deploy/smoke/prod-readonly-smoke.sh                                   # production defaults
#   API=http://127.0.0.1:8782 WEB= ORIGIN=http://127.0.0.1:4180 EXPECT_ENV=test bash deploy/smoke/prod-readonly-smoke.sh
#   EXPECT_PATCH=yes ...      # once the RC contains the D6 CORS fix (saas-qa a4139c5); 431a522 does not (PATCH refused)
#   EXPECT_OPEN_PILOT=off ... # if sign-ups were closed for the window (deploy step A3)
# Exit 0 = every check passed. Prints no secret (there is none).
set -uo pipefail
API="${API:-https://medbridge-saas-api.onrender.com}"
WEB="${WEB-https://medbridge.rsprsai.com}"
ORIGIN="${ORIGIN:-https://medbridge.rsprsai.com}"
EXPECT_ENV="${EXPECT_ENV:-prod}"
EXPECT_PATCH="${EXPECT_PATCH:-no}"
EXPECT_OPEN_PILOT="${EXPECT_OPEN_PILOT:-on}"
EVIL="https://evil.example"
pass=0; fail=0
ok() { if [ "$2" = 1 ]; then pass=$((pass + 1)); echo "PASS $1"; else fail=$((fail + 1)); echo "FAIL $1 ${3:-}"; fi; }
code() { curl -s -o /dev/null -w '%{http_code}' -m 70 "$@"; }
# 1. health (first call may wake the free API: up to 60 s)
h="$(curl -s -m 70 "$API/api/v2/health")"
grep -q '"status":"ok"' <<< "$h" && grep -q '"database":"ok"' <<< "$h" && grep -q "\"env\":\"$EXPECT_ENV\"" <<< "$h"; ok "API health ok, database ok, env $EXPECT_ENV" "$([ $? = 0 ] && echo 1 || echo 0)" "$h"
if [ -n "$WEB" ]; then
  h2="$(curl -s -m 70 "$WEB/api/v2/health")"; grep -q '"database":"ok"' <<< "$h2"; ok "health through the web /api rewrite" "$([ $? = 0 ] && echo 1 || echo 0)" "$h2"
fi
# 2. auth/options: pilot values as before, every new feature off
o="$(curl -s -m 30 -H "Origin: $ORIGIN" "$API/api/v2/auth/options")"
python3 - "$o" "$EXPECT_OPEN_PILOT" <<'PY'
import json, sys
o = json.loads(sys.argv[1]); want_pilot = sys.argv[2] == "on"
bad = []
for k in ("records_library", "messaging", "messaging_email", "credits", "real_payments", "referrals", "which_doctor",
          "voice_assistant", "connected_history", "medicine_reads", "account_deletion", "admin_deletion", "ai_openai", "ai_hybrid_triage"):
    if k in o and o[k] not in (False, None, "off"):
        bad.append(f"{k}={o[k]}")
if "open_pilot" in o and bool(o["open_pilot"]) != want_pilot:
    bad.append(f"open_pilot={o['open_pilot']} (expected {want_pilot})")
print("OPTIONS_KEYS", ",".join(sorted(o)))
print("OPTIONS_BAD", ";".join(bad) if bad else "none")
PY
[ -n "$o" ] && python3 -c "import json,sys; json.loads(sys.argv[1])" "$o" 2> /dev/null; ok "auth/options answers JSON" "$([ $? = 0 ] && echo 1 || echo 0)"
python3 - "$o" "$EXPECT_OPEN_PILOT" > "${TMPDIR:-/tmp}/mb-smoke-opt.$$" 2>&1 <<'PY'
import json, sys
o = json.loads(sys.argv[1]); want = sys.argv[2] == "on"
off = [k for k in ("records_library", "messaging", "credits", "which_doctor", "voice_assistant", "connected_history", "medicine_reads") if k in o and o[k] not in (False, None, "off")]
p = ("open_pilot" not in o) or bool(o["open_pilot"]) == want
sys.exit(0 if not off and p else 1)
PY
ok "auth/options: new features false, open_pilot as expected ($EXPECT_OPEN_PILOT)" "$([ $? = 0 ] && echo 1 || echo 0)" "$(cat "${TMPDIR:-/tmp}/mb-smoke-opt.$$" 2> /dev/null)"; rm -f "${TMPDIR:-/tmp}/mb-smoke-opt.$$"
# 3. routes of flag-off features do not exist (404 without any sign-in; with the flag on they would answer 401)
Z=00000000-0000-0000-0000-000000000000
for p in /api/v2/threads /api/v2/messaging/doctors /api/v2/credits/balance /api/v2/subscriptions /api/v2/referrals \
         /api/v2/patient/which-doctor/options /api/v2/patient/voice/options /api/v2/patient/$Z/folders /api/v2/patient/$Z/documents \
         /api/v2/patient/$Z/storage /api/v2/doctor/shared-documents; do
  c="$(code -H "Origin: $ORIGIN" "$API$p")"; ok "flag-off route $p answers 404" "$([ "$c" = 404 ] && echo 1 || echo 0)" "got $c"
done
# 4. routes that are live without a flag refuse an anonymous caller (401), never 200
for p in /api/v2/me /api/v2/patient/profiles /api/v2/admin/platform/registration /api/v2/admin/platform/lists/accounts \
         /api/v2/admin/platform/retention /api/v2/doctor/patients; do
  c="$(code -H "Origin: $ORIGIN" "$API$p")"; ok "anonymous $p refused (401/403)" "$([ "$c" = 401 ] || [ "$c" = 403 ] && echo 1 || echo 0)" "got $c"
done
c="$(code -H "Origin: $ORIGIN" -H "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.forged" "$API/api/v2/admin/platform/registration")"
ok "forged token refused on the new admin route" "$([ "$c" = 401 ] || [ "$c" = 403 ] && echo 1 || echo 0)" "got $c"
# 5. CORS
pre() { curl -s -o /dev/null -D - -m 30 -X OPTIONS -H "Origin: $1" -H "Access-Control-Request-Method: $2" -H "Access-Control-Request-Headers: content-type,x-mb-csrf" "$API/api/v2/auth/options" | tr -d '\r'; }
r="$(pre "$ORIGIN" POST)"; grep -qi "^access-control-allow-origin: $ORIGIN" <<< "$r"; ok "CORS preflight POST from $ORIGIN allowed" "$([ $? = 0 ] && echo 1 || echo 0)"
r="$(pre "$EVIL" GET)"; grep -qi "^access-control-allow-origin" <<< "$r"; ok "CORS preflight from $EVIL refused (no allow-origin)" "$([ $? != 0 ] && echo 1 || echo 0)"
r="$(pre "$ORIGIN" PATCH)"; grep -qi "^access-control-allow-methods:.*PATCH" <<< "$r"; got=$([ $? = 0 ] && echo yes || echo no)
ok "CORS preflight PATCH allowed = $EXPECT_PATCH" "$([ "$got" = "$EXPECT_PATCH" ] && echo 1 || echo 0)" "got $got"
r="$(pre "$ORIGIN" TRACE)"; grep -qi "^access-control-allow-methods:.*TRACE" <<< "$r"; ok "CORS preflight TRACE not allowed" "$([ $? != 0 ] && echo 1 || echo 0)"
# 6. CSRF and refresh without a session
c="$(code -X POST -H "Origin: $ORIGIN" "$API/api/v2/auth/refresh")"; ok "refresh without cookie refused" "$([ "$c" -ge 400 ] && [ "$c" -lt 500 ] && echo 1 || echo 0)" "got $c"
c="$(code -X POST -H "Origin: $EVIL" -H "Cookie: mb_refresh=x" "$API/api/v2/auth/refresh")"; ok "refresh from a foreign Origin refused" "$([ "$c" -ge 400 ] && [ "$c" -lt 500 ] && echo 1 || echo 0)" "got $c"
# 7. no dev or review routes on production
if [ "$EXPECT_ENV" = prod ]; then
  for p in /api/v2/dev/mailbox /api/v2/dev/outbox /api/v2/dev/email-capture /docs /openapi.json; do
    c="$(code "$API$p")"; ok "no $p on production" "$([ "$c" = 404 ] && echo 1 || echo 0)" "got $c"
  done
fi
# 8. web: pages and security headers (the Render static site's headers come from render.production.yaml, unchanged)
if [ -n "$WEB" ]; then
  for p in / /signin.html /patient.html /family.html /doctor.html /admin.html; do
    c="$(code "$WEB$p")"; ok "web $p 200" "$([ "$c" = 200 ] && echo 1 || echo 0)" "got $c"
  done
  hd="$(curl -s -o /dev/null -D - -m 30 "$WEB/patient.html" | tr -d '\r' | tr 'A-Z' 'a-z')"
  for hname in strict-transport-security x-frame-options x-content-type-options referrer-policy content-security-policy x-robots-tag permissions-policy; do
    grep -q "^$hname:" <<< "$hd"; ok "web header $hname present" "$([ $? = 0 ] && echo 1 || echo 0)"
  done
fi
echo "SMOKE passed $pass failed $fail"
[ "$fail" = 0 ]
