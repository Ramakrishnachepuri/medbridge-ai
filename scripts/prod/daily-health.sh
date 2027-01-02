#!/usr/bin/env bash
# WS4 10.12: the once-a-day READ-ONLY production health check (GitHub Actions prod-health-daily.yml). GET only, no
# account, no cookie, no secret; it changes nothing. It fails (exit 1) when the API health is not ok, the database is
# not ok, the environment is not prod, the web page does not answer 200, or the /api rewrite does not reach the API.
# A failed scheduled run makes GitHub email the person who last changed the schedule (the owner): that email is the
# alert. One run wakes the free API once (Render free sleeps after 15 minutes) and reads the database once (Neon
# compute wakes for a few minutes, under 1 CU-hour a month), so it never keeps either awake.
#   API=http://127.0.0.1:8866 WEB= EXPECT_ENV=review bash scripts/prod/daily-health.sh     # local check
set -uo pipefail
API="${API:-https://medbridge-saas-api.onrender.com}"
WEB="${WEB-https://medbridge.rsprsai.com}"
EXPECT_ENV="${EXPECT_ENV:-prod}"
fail=0
check() { if [ "$2" = 1 ]; then echo "PASS $1"; else echo "FAIL $1 ${3:-}"; fail=1; fi; }
h="$(curl -s -m 90 --retry 2 --retry-delay 20 "$API/api/v2/health")"
grep -q '"status":"ok"' <<< "$h" && grep -q '"database":"ok"' <<< "$h" && grep -q "\"env\":\"$EXPECT_ENV\"" <<< "$h"
check "API health ok, database ok, env $EXPECT_ENV" "$([ $? = 0 ] && echo 1 || echo 0)" "${h:0:200}"
if [ -n "$WEB" ]; then
  c="$(curl -s -o /dev/null -w '%{http_code}' -m 60 "$WEB/")"
  check "web page answers 200" "$([ "$c" = 200 ] && echo 1 || echo 0)" "got $c"
  h2="$(curl -s -m 90 "$WEB/api/v2/health")"
  grep -q '"database":"ok"' <<< "$h2"
  check "health through the web /api rewrite" "$([ $? = 0 ] && echo 1 || echo 0)" "${h2:0:200}"
fi
exit $fail
