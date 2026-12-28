#!/usr/bin/env bash
# MedBridge PRODUCTION: post-production verification over PUBLIC HTTPS only, READ-ONLY.
# By default no password, code, token, cookie or database is used; nothing is created, changed or deleted. It sends:
# GETs; one sign-in attempt for an account that does not exist (prod-probe-nobody@example.test, refused);
# CSRF-bootstrap and sign-out requests that carry no session at all (refused). Anyone (Hark or the owner) can
# run it at any time, as often as needed, before and after the cutover.
#
#   bash scripts/prod/post-production-checks.sh                       # https://medbridge.rsprsai.com
#   WEB=https://medbridge-web-aqjr.onrender.com bash scripts/prod/post-production-checks.sh   # before the DNS switch
#   API=https://<real api host>.onrender.com ...                       # if Render added a suffix to the name
#   ROBOTS=index ...                                                   # after owner decision D2 opens indexing
#   WEB=https://medbridge-web-aqjr.onrender.com ORIGIN=https://medbridge.rsprsai.com ...   # runbook V1
#   (the production web address of runbook R8; medbridge-web.onrender.com belongs to another company)
#
# Covers: API health and database (direct and through the /api/* rewrite), the five workspaces read-only
# (patient, family, doctor, clinic admin, platform admin: page, deep link, title, scripts, and their API
# refusing an unauthenticated and a forged-token read with 401), security headers and CSP, cookie attributes,
# Origin and CORS refusals, every integration flag and public registration OFF, no dev/review/docs routes, no
# review or demo code in the bundle, the legacy v1.1.1 rollback prerequisites, and the v1.1.1 assistant API
# (information only: it is not part of this deploy).
#
# D5: with PROD_VERIFICATION_ACCOUNTS=on and VERIFY_CREDENTIALS=<owner file> (section 15) it also signs in the six
# MedBridge Verification Clinic accounts (read-only) and reads each workspace; that is the only time it signs in.
#
# Exit 0 = every check passed. Needs bash, curl, grep, python3. Prints no secret (there is none).
# Local rehearsal only (scripts/prod/rehearse-local.sh): WEB and API may be https://127.0.0.1:<port> with
# LOCAL_CA=<throwaway CA file> and ORIGIN=https://medbridge.rsprsai.com (the API's allowed origin), as for runbook V1.
set -uo pipefail
WEB="${WEB:-https://medbridge.rsprsai.com}"
API="${API:-https://medbridge-saas-api.onrender.com}"
# The browser Origin the API allows (SAAS_ALLOWED_ORIGINS). Before the DNS switch, checks run against the
# onrender.com address with ORIGIN=https://medbridge.rsprsai.com (runbook V1).
ORIGIN="${ORIGIN:-$WEB}"
EXPECT_ENV="${EXPECT_ENV:-prod}"
ROBOTS="${ROBOTS:-noindex}"
# M13: Continue with Google is owner-set (render.production.yaml sync: false). EXPECT_GOOGLE=off (default) wants it
# off; EXPECT_GOOGLE=on wants it on in redirect mode with a client id. Everything else stays off either way.
EXPECT_GOOGLE="${EXPECT_GOOGLE:-off}"
# M13 (owner, 2026-12-23): EXPECT_EMAIL=on once Resend is the sender (password reset for existing accounts opens);
# EXPECT_ONBOARDING=on only during an owner-approved, timed doctor and clinic onboarding window.
EXPECT_EMAIL="${EXPECT_EMAIL:-off}"
EXPECT_ONBOARDING="${EXPECT_ONBOARDING:-off}"
# M14: EXPECT_PATIENT_SIGNUP=on only during an owner-approved, allow-listed patient sign-up test window.
EXPECT_PATIENT_SIGNUP="${EXPECT_PATIENT_SIGNUP:-off}"
# M15: EXPECT_PILOT=on while the invite-only pilot is on (use it with EXPECT_ONBOARDING=on: the pilot opens Apply with
# Google for the pilot list, with no window end); EXPECT_CALENDAR=on (Google Calendar) or meet (Calendar and Meet).
EXPECT_PILOT="${EXPECT_PILOT:-off}"
EXPECT_CALENDAR="${EXPECT_CALENDAR:-off}"
UA="MedBridge-post-production-check/1.0"
fails=0; passes=0
pass() { echo "PASS $*"; passes=$((passes + 1)); }
fail() { echo "FAIL $*"; fails=$((fails + 1)); }
info() { echo "INFO $*"; }
case "$ROBOTS" in noindex | index) ;; *) echo "ROBOTS must be noindex or index"; exit 2 ;; esac
case "$EXPECT_GOOGLE" in off | on) ;; *) echo "EXPECT_GOOGLE must be off or on"; exit 2 ;; esac
case "$EXPECT_EMAIL" in off | on) ;; *) echo "EXPECT_EMAIL must be off or on"; exit 2 ;; esac
case "$EXPECT_ONBOARDING" in off | on) ;; *) echo "EXPECT_ONBOARDING must be off or on"; exit 2 ;; esac
case "$EXPECT_PATIENT_SIGNUP" in off | on) ;; *) echo "EXPECT_PATIENT_SIGNUP must be off or on"; exit 2 ;; esac
case "$EXPECT_PILOT" in off | on) ;; *) echo "EXPECT_PILOT must be off or on"; exit 2 ;; esac
case "$EXPECT_CALENDAR" in off | on | meet) ;; *) echo "EXPECT_CALENDAR must be off, on or meet"; exit 2 ;; esac
case "$WEB$API$ORIGIN" in *http://*) echo "refusing: https only"; exit 2 ;; esac
LOCAL=0; K=()
case "$WEB" in https://127.0.0.1:*)
  case "$API" in https://127.0.0.1:*) ;; *) echo "refusing: a local WEB needs a local API"; exit 2 ;; esac
  [ -f "${LOCAL_CA:-}" ] || { echo "refusing: local rehearsal needs LOCAL_CA=<CA file> (no certificate check is ever skipped)"; exit 2; }
  LOCAL=1; K=(--cacert "$LOCAL_CA") ;;
esac
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
web_lc="$(echo "$WEB" | tr 'A-Z' 'a-z')"
api_host="${API#https://}"

get() {  # get URL [timeout] [extra curl args...] -> $tmp/h (lower-case headers), $tmp/b; echoes the status
  local u="$1" t="${2:-60}"; shift 2 2> /dev/null || shift $#
  : > "$tmp/h.raw"
  curl -sS "${K[@]}" -A "$UA" --max-time "$t" -D "$tmp/h.raw" -o "$tmp/b" -w '%{http_code}' "$@" "$u" 2> /dev/null || true
  tr 'A-Z' 'a-z' < "$tmp/h.raw" 2> /dev/null | tr -d '\r' > "$tmp/h" || true
}
post() {  # post URL ORIGIN-or-empty JSON
  local o=(); [ -n "$2" ] && o=(-H "Origin: $2")
  : > "$tmp/h.raw"
  curl -sS "${K[@]}" -A "$UA" --max-time 60 -D "$tmp/h.raw" -o "$tmp/b" -w '%{http_code}' -X POST \
    -H 'Content-Type: application/json' "${o[@]}" -d "$3" "$1" 2> /dev/null || true
  tr 'A-Z' 'a-z' < "$tmp/h.raw" 2> /dev/null | tr -d '\r' > "$tmp/h" || true
}
hdr() { grep -i "^$1:" "$tmp/h" | tail -1 | cut -d' ' -f2-; }
no_token_in_body() { ! grep -Eqi 'access_token|refresh_token|csrf_token|"token"' "$tmp/b"; }
err_code() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("error",""))' "$tmp/b" 2> /dev/null; }
health_ok() { python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); sys.exit(0 if d.get("status")=="ok" and d.get("env")==sys.argv[2] and d.get("database")=="ok" else 1)' "$tmp/b" "$EXPECT_ENV" 2> /dev/null; }

echo "== MedBridge post-production checks ($(date -u +%Y-%m-%dT%H:%MZ)): web $WEB, api $API, expect env $EXPECT_ENV, robots $ROBOTS"

# 1. API health, direct (a sleeping free service takes about a minute to wake: up to 3 tries of 90 s)
code=000
for i in 1 2 3; do code=$(get "$API/api/v2/health" 90); [ "$code" = 200 ] && break; info "health try $i: $code, waiting"; sleep 20; done
if [ "$code" = 200 ] && health_ok; then pass "API health 200, env $EXPECT_ENV, database ok: $(cat "$tmp/b")"; else fail "API health: $code $(head -c 200 "$tmp/b")"; fi
case "$(hdr strict-transport-security)" in *max-age=*) pass "API sends HSTS" ;; *) fail "API HSTS missing" ;; esac
case "$(hdr x-content-type-options)" in *nosniff*) pass "API nosniff" ;; *) fail "API nosniff missing" ;; esac
[ "$(hdr cache-control)" = no-store ] && pass "API Cache-Control no-store" || fail "API Cache-Control: $(hdr cache-control)"
if [ "$ROBOTS" = noindex ]; then case "$(hdr x-robots-tag)" in *noindex*) pass "API X-Robots-Tag noindex (D2)" ;; *) fail "API X-Robots-Tag missing (D2 noindex)" ;; esac; fi

# 2. the /api/* rewrite: the browser's only way to the API (one site)
c=$(get "$WEB/api/v2/health" 90)
if [ "$c" = 200 ] && health_ok; then pass "rewrite $WEB/api/v2/health reaches the API, database ok"; else fail "rewrite /api/* does not reach the API ($c: $(head -c 200 "$tmp/b"))"; fi

# 3. no schema, docs, dev, review or enrolment routes (direct and through the rewrite)
for p in /openapi.json /api/v2/docs /docs /redoc /review/enrol /review/enrol-farah /api/v2/dev/outbox /api/v2/dev/mailbox?email=x@example.test /api/v2/dev/email-capture; do
  c=$(get "$API$p"); [ "$c" = 404 ] && pass "API $p is 404" || fail "API $p answered $c (expected 404)"
done
c=$(get "$WEB/api/v2/docs"); [ "$c" = 404 ] && pass "web /api/v2/docs is 404 through the rewrite" || fail "web /api/v2/docs answered $c"

# 4. sign-in refusals: email codes never work; an unknown account is refused without a token or a cookie
c=$(post "$WEB/api/v2/auth/otp/start" "$ORIGIN" '{"email":"prod-probe-nobody@example.test"}')
case "$c" in 200 | 201 | 202) fail "otp/start accepted a request ($c): email-code sign-in must be off" ;; 000) fail "otp/start: no answer" ;; *) pass "email-code sign-in refused ($c)" ;; esac
grep -q '^set-cookie:' "$tmp/h" && fail "otp/start set a cookie" || pass "otp/start sets no cookie"
c=$(post "$WEB/api/v2/auth/review/login" "$ORIGIN" '{"email":"prod-probe-nobody@example.test","password":"not-a-real-password-0123","code":"000000","device_label":"post-production-check"}')
if [ "$EXPECT_ENV" = prod ]; then
  [ "$c" = 404 ] && pass "review sign-in route is absent on production (404)" || fail "review sign-in route answered $c on production"
else
  { [ "$c" = 429 ] || { [ "$c" = 400 ] && grep -q "That email, password or code is not right." "$tmp/b"; }; } && pass "unknown account refused generically ($c)" || fail "unknown account sign-in answered $c"
fi
no_token_in_body && pass "refused sign-in carries no token" || fail "refused sign-in body names a token"
grep -q '^set-cookie:' "$tmp/h" && fail "refused sign-in set a cookie" || pass "refused sign-in sets no cookie"

# 5. Origin refusals on the CSRF bootstrap (no session sent)
for o in "https://example.com" "https://evil-medbridge.onrender.com" "$API" ""; do
  c=$(post "$WEB/api/v2/auth/session" "$o" '{}'); e=$(err_code)
  [ "$c" = 403 ] && [ "$e" = origin_not_allowed ] && pass "CSRF bootstrap refuses Origin '${o:-none}'" || fail "CSRF bootstrap with Origin '${o:-none}' answered $c $e"
  grep -q '^access-control-allow-origin:' "$tmp/h" && fail "CORS allow header for Origin '${o:-none}'" || true
done
c=$(post "$WEB/api/v2/auth/session" "$ORIGIN" '{}'); e=$(err_code)
[ "$c" = 401 ] && [ "$e" = no_session ] && pass "CSRF bootstrap from $ORIGIN without a session: 401 no_session" || fail "CSRF bootstrap from the web origin answered $c $e"
no_token_in_body && pass "CSRF bootstrap refusal carries no token" || fail "CSRF bootstrap refusal names a token"

# 6. cookie attributes (a sign-out without any session: 401 and both cookies cleared)
c=$(post "$WEB/api/v2/auth/logout" "https://example.com" '{}')
[ "$c" = 403 ] && pass "sign-out from a foreign Origin refused" || fail "sign-out from a foreign Origin answered $c"
c=$(post "$WEB/api/v2/auth/logout" "$ORIGIN" '{}')
[ "$c" = 401 ] && pass "sign-out without a session: 401" || fail "sign-out without a session answered $c"
rc="$(grep '^set-cookie: mb_refresh=' "$tmp/h" | tail -1)"; cc="$(grep '^set-cookie: mb_csrf=' "$tmp/h" | tail -1)"
if [ -z "$rc" ] || [ -z "$cc" ]; then fail "sign-out did not send both cookies"; else
  has() { echo "$1" | tr ';' '\n' | sed 's/^ *//' | grep -qx "$2"; }
  ok=1
  for a in httponly secure "path=/api/v2/auth" "samesite=strict"; do has "$rc" "$a" || ok=0; done
  for a in secure "path=/" "samesite=strict"; do has "$cc" "$a" || ok=0; done
  has "$cc" httponly && ok=0; has "$rc" partitioned && ok=0; has "$cc" partitioned && ok=0
  echo "$rc$cc" | grep -q "domain=" && ok=0
  [ $ok = 1 ] && pass "cookies: mb_refresh HttpOnly Secure SameSite=Strict Path=/api/v2/auth host-only; mb_csrf Secure SameSite=Strict Path=/" || fail "cookie attributes: [$rc] [$cc]"
  echo "$rc" | grep -Eq '^set-cookie: mb_refresh=("")?;' && echo "$cc" | grep -Eq '^set-cookie: mb_csrf=("")?;' && pass "sign-out cookies carry no value" || fail "sign-out cookies carry a value"
fi

# 7. CORS: a foreign origin gets nothing, from the API or the web site
for b in "$API" "$WEB"; do
  p="$(curl -sS "${K[@]}" -A "$UA" -o /dev/null -D - -X OPTIONS -H "Origin: https://example.com" -H 'Access-Control-Request-Method: POST' \
        "$b/api/v2/patient/profiles" 2> /dev/null | tr 'A-Z' 'a-z' | tr -d '\r')"
  echo "$p" | grep -q "^access-control-allow-origin:" && fail "a foreign origin got a CORS allow header from $b" || pass "a foreign origin gets no CORS allow header from $b"
done

# 8. web headers (Blueprint render.production.yaml) on the root and on every workspace page
pp_want="camera=(self), geolocation=(), microphone=(self), payment=()"
check_headers() {  # $1 = page label
  [ "$(hdr x-frame-options)" = deny ] && pass "$1 X-Frame-Options DENY" || fail "$1 X-Frame-Options: $(hdr x-frame-options)"
  [ "$(hdr x-content-type-options)" = nosniff ] && pass "$1 nosniff" || fail "$1 nosniff missing"
  [ "$(hdr referrer-policy)" = no-referrer ] && pass "$1 Referrer-Policy no-referrer" || fail "$1 Referrer-Policy: $(hdr referrer-policy)"
  case "$(hdr strict-transport-security)" in *max-age=31536000*) pass "$1 HSTS" ;; *) fail "$1 HSTS missing" ;; esac
  [ "$(hdr permissions-policy)" = "$pp_want" ] && pass "$1 Permissions-Policy camera=(self) (DEC-4)" || fail "$1 Permissions-Policy: '$(hdr permissions-policy)'"
  [ "$(hdr cross-origin-opener-policy)" = same-origin ] && pass "$1 COOP same-origin" || fail "$1 COOP: $(hdr cross-origin-opener-policy)"
  case "$(hdr content-security-policy)" in *"frame-ancestors 'none'"*) pass "$1 CSP header frame-ancestors 'none'" ;; *) fail "$1 CSP header: '$(hdr content-security-policy)'" ;; esac
  case "$(hdr cache-control)" in *no-cache*) pass "$1 HTML Cache-Control no-cache" ;; *) fail "$1 HTML Cache-Control: $(hdr cache-control)" ;; esac
  if [ "$ROBOTS" = noindex ]; then case "$(hdr x-robots-tag)" in *noindex*nofollow*noarchive*) pass "$1 X-Robots-Tag noindex (D2)" ;; *) fail "$1 X-Robots-Tag: $(hdr x-robots-tag)" ;; esac
  else [ -z "$(hdr x-robots-tag)" ] && pass "$1 no X-Robots-Tag (D2: indexing open)" || fail "$1 X-Robots-Tag still set: $(hdr x-robots-tag)"; fi
}
title_ok() {  # $1 = label
  local t; t="$(grep -o '<title>[^<]*</title>' "$tmp/b" | head -1)"
  case "$t" in "<title>MedBridge"*)
    if echo "$t" | grep -qi "powered by\|rsprs\|MedBridge AI"; then fail "$1 title: $t (brand is MedBridge alone)"; else pass "$1 title is MedBridge"; fi ;;
  *) fail "$1 title: ${t:-none}" ;; esac
}
c=$(get "$WEB/"); [ "$c" = 200 ] && pass "web / 200" || fail "web / answered $c"
cp "$tmp/b" "$tmp/index.html"; check_headers "web /"; title_ok "web /"
# 8b. owner decision D1 (replaced 2026-12-20): the root is the MedBridge landing page, with no link to the v1.1.1
# app; v1.1.1 stays at the unlisted page /records/ (always noindex in the page, whatever D2 decides later)
grep -q '<title>MedBridge: Your health, connected for life</title>' "$tmp/index.html" && pass "web / is the MedBridge landing page (D1)" || fail "web / is not the MedBridge landing page (D1)"
grep -qi 'records/' "$tmp/index.html" && fail "web / names /records/ (D1: no link on the landing page)" || pass "web / has no link to the v1.1.1 page (D1)"
for p in /records/ /records /records/index.html; do
  c=$(get "$WEB$p"); t="$(grep -o '<title>[^<]*</title>' "$tmp/b" | head -1)"
  [ "$c" = 200 ] && [ "$t" = "<title>MedBridge</title>" ] && pass "web $p 200, the v1.1.1 app (D1)" || fail "web $p: $c $t"
  grep -q '<meta name="robots" content="noindex, nofollow, noarchive"' "$tmp/b" && pass "web $p page is noindex (D1)" || fail "web $p page has no noindex meta"
  check_headers "web $p"
done

# 9. the five workspaces, read-only: page, deep link through the Blueprint route, title, headers, scripts load
declare -A PAGE=([patient]=/patient.html [family]=/family.html [doctor]=/doctor.html [clinic-admin]=/admin.html#clinic [platform-admin]=/admin.html#platform)
declare -A DEEP=([patient]=/patient/home [family]=/family/people [doctor]=/doctor/today [clinic-admin]=/admin/clinic [platform-admin]=/admin/platform)
: > "$tmp/alljs"
for ws in patient family doctor clinic-admin platform-admin; do
  pg="${PAGE[$ws]%%#*}"
  c=$(get "$WEB$pg"); [ "$c" = 200 ] && pass "$ws page $pg 200" || fail "$ws page $pg answered $c"
  title_ok "$ws page"; [ "$ws" = patient ] && check_headers "$ws page"
  cp "$tmp/b" "$tmp/page"
  js="$(grep -o 'src="/assets/[^"]*\.js"\|href="/assets/[^"]*\.js"' "$tmp/page" | sed 's/.*="//; s/"$//' | sort -u)"
  bad=""; n=0
  for a in $js; do n=$((n + 1)); c=$(get "$WEB$a"); [ "$c" = 200 ] || bad="$bad $a:$c"; cat "$tmp/b" >> "$tmp/alljs"; done
  [ $n -gt 0 ] && [ -z "$bad" ] && pass "$ws page: $n scripts load" || fail "$ws page scripts:${bad:- none found}"
  c=$(get "$WEB${DEEP[$ws]}"); t="$(grep -o '<title>[^<]*</title>' "$tmp/b" | head -1)"
  [ "$c" = 200 ] && cmp -s "$tmp/b" "$tmp/page" && pass "$ws deep link ${DEEP[$ws]} serves $pg" || fail "$ws deep link ${DEEP[$ws]}: $c $t"
done
# 9b. their API refuses reads without a session and with a forged token (401, never 200 or 5xx), via the rewrite
declare -A READ=([patient]=/api/v2/patient/profiles [family]=/api/v2/family/people [doctor]=/api/v2/doctor/dashboard [clinic-admin]=/api/v2/admin/overview [platform-admin]=/api/v2/admin/tenants [account]=/api/v2/me)
for ws in patient family doctor clinic-admin platform-admin account; do
  c=$(get "$WEB${READ[$ws]}"); [ "$c" = 401 ] && pass "$ws API ${READ[$ws]} without a session: 401" || fail "$ws API ${READ[$ws]} without a session answered $c"
  c=$(get "$WEB${READ[$ws]}" 60 -H "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJwcm9iZSJ9.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")
  [ "$c" = 401 ] && pass "$ws API with a forged token: 401" || fail "$ws API with a forged token answered $c"
  no_token_in_body || fail "$ws API refusal names a token"
done

# 10. page CSP (the build's meta tag, VITE_API_BASE=/)
csp="$(grep -o '<meta http-equiv="Content-Security-Policy" content="[^"]*"' "$tmp/index.html" | sed 's/.*content="//; s/"$//')"
if [ -z "$csp" ]; then fail "no CSP meta tag on /"; else
  echo "$csp" | grep -q "default-src 'self'" && echo "$csp" | grep -q "object-src 'none'" && echo "$csp" | grep -Eq "script-src 'self' 'wasm-unsafe-eval'( https://challenges\.cloudflare\.com)?;" \
    && pass "CSP meta base directives" || fail "CSP meta base directives: $csp"
  echo "$csp" | grep -Eq "'unsafe-inline'|'unsafe-eval'" && fail "CSP allows unsafe-inline or unsafe-eval" || pass "CSP has no unsafe-inline or unsafe-eval"
  conn="$(echo "$csp" | tr ';' '\n' | grep connect-src | sed 's/^ *//')"
  [ "$conn" = "connect-src 'self' https://rxnav.nlm.nih.gov https://api.fda.gov https://connect.medlineplus.gov" ] \
    && pass "CSP connect-src is 'self' plus the three medicine services" || fail "CSP connect-src: $conn"
fi

# 11. bundle: production build only (no review or demo-only code), no API host baked in, assets immutable
for m in review-banner review-signin review-common-signin demo-env-banner demo-persona role-switcher dr-reauth-demo-code; do
  grep -q -- "$m" "$tmp/alljs" "$tmp/index.html" && fail "bundle carries '$m' (review or demo code on production)" || pass "bundle has no '$m'"
done
grep -q "$api_host" "$tmp/alljs" && fail "scripts name $api_host (web not built with VITE_API_BASE=/)" || pass "scripts name no API host (one site)"
a1="$(grep -o 'src="/assets/[^"]*\.js"' "$tmp/index.html" | head -1 | sed 's/.*="//; s/"$//')"
if [ -n "$a1" ]; then get "$WEB$a1" > /dev/null; case "$(hdr cache-control)" in *immutable*) pass "assets Cache-Control immutable" ;; *) fail "assets Cache-Control: $(hdr cache-control)" ;; esac; fi

# 12. every integration flag and public registration OFF (public, no secret)
c=$(get "$WEB/api/v2/auth/options")
if [ "$c" = 200 ] && python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); g=d.get("google",{}); want=sys.argv[2]=="on"; google_ok = (g.get("enabled") is True and g.get("mode")=="redirect" and isinstance(g.get("client_id"),str) and g.get("client_id","").endswith(".apps.googleusercontent.com")) if want else (g.get("enabled") is False and g.get("client_id") is None); ok = google_ok and d.get("registration")=="off" and d.get("passkeys",{}).get("enabled") is False and d.get("google_calendar") is ((sys.argv[5] if len(sys.argv) > 5 else "off") != "off") and d.get("password_sign_in") is True and d.get("password_reset") is (sys.argv[3]=="on") and d.get("patient_onboarding") is False and d.get("google_meet") is ((sys.argv[5] if len(sys.argv) > 5 else "off") == "meet") and d.get("video_fallback") == "none" and (d.get("professional_onboarding") is True if sys.argv[4]=="on" else d.get("professional_onboarding") in (False, None)); sys.exit(0 if ok else 1)' "$tmp/b" "$EXPECT_GOOGLE" "$EXPECT_EMAIL" "$EXPECT_ONBOARDING" "$EXPECT_CALENDAR" 2> /dev/null; then
  # PROD-B1 (AUTH_PROVIDER=local): MedBridge's own password sign-in is ON on production; password reset by email follows EXPECT_EMAIL
  # (off while SAAS_EMAIL_SENDER is none, D3); real patient onboarding, Google Meet and the video fallback are off
  pass "flags: registration off, Google sign-in $EXPECT_GOOGLE (EXPECT_GOOGLE), passkeys off, Google Calendar and Meet off, patient onboarding off, doctor and clinic onboarding $EXPECT_ONBOARDING (EXPECT_ONBOARDING), password sign-in on (PROD-B1), password reset $EXPECT_EMAIL (EXPECT_EMAIL)"
else fail "auth options $c: $(head -c 300 "$tmp/b") (want Google $EXPECT_GOOGLE and every other switch off)"; fi

# 12b. M14: an onboarding window is closed to everyone but the allow-list and ends on time (public answer only;
# the allow-list itself is never published, so the owner confirms it in the dashboard: LIVE-VERIFY-M14.md)
if [ "$EXPECT_ONBOARDING" = on ] && [ "$EXPECT_PILOT" = on ]; then
  python3 -c 'import json,sys; o=json.load(open(sys.argv[1])); sys.exit(0 if o.get("professional_onboarding") is True and o.get("professional_onboarding_until") is None else 1)' "$tmp/b" 2> /dev/null \
    && pass "onboarding open for the pilot list only (no window end published; SAAS_PILOT_UNTIL is never published)" || fail "pilot: professional onboarding is not open, or a window end is published"
elif [ "$EXPECT_ONBOARDING" = on ]; then
  if python3 -c 'import json,sys,datetime as d; o=json.load(open(sys.argv[1])); u=o.get("professional_onboarding_until"); t=d.datetime.fromisoformat(u) if u else None; n=d.datetime.now(d.timezone.utc); sys.exit(0 if t and n < t <= n + d.timedelta(hours=24) else 1)' "$tmp/b" 2> /dev/null; then
    pass "onboarding window: open until $(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["professional_onboarding_until"])' "$tmp/b") UTC, at most 24 hours (SAAS_ONBOARDING_UNTIL)"
  else fail "onboarding window: professional_onboarding_until missing, past or more than 24 hours away"; fi
  c=$(get "$WEB/api/v2/onboarding")
  case "$c" in 401 | 403) pass "onboarding routes need a signed-in applicant ($c)" ;; *) fail "GET /api/v2/onboarding answered $c without a session" ;; esac
else
  python3 -c 'import json,sys; o=json.load(open(sys.argv[1])); sys.exit(0 if o.get("professional_onboarding_until") in (None,) else 1)' "$tmp/b" 2> /dev/null \
    && pass "onboarding window: none open (professional_onboarding_until null)" || fail "onboarding window: an end time is published while EXPECT_ONBOARDING=off"
fi

# 12c. M14: the patient sign-up test window (allow-listed, time-boxed) is open only when expected
python3 -c 'import json,sys; o=json.load(open(sys.argv[1])); sys.exit(0 if (o.get("patient_signup_window") is True) == (sys.argv[2] == "on") else 1)' "$tmp/b" "$EXPECT_PATIENT_SIGNUP" 2> /dev/null \
  && pass "patient sign-up test window $EXPECT_PATIENT_SIGNUP (EXPECT_PATIENT_SIGNUP)" || fail "patient sign-up test window does not match EXPECT_PATIENT_SIGNUP=$EXPECT_PATIENT_SIGNUP"

# 12d. M15: the invite-only pilot is open only when expected (the allow-list is never published)
python3 -c 'import json,sys; o=json.load(open(sys.argv[1])); s=json.dumps(o); sys.exit(0 if (o.get("invite_pilot") is True) == (sys.argv[2] == "on") and "@" not in s else 1)' "$tmp/b" "$EXPECT_PILOT" 2> /dev/null \
  && pass "invite-only pilot $EXPECT_PILOT (EXPECT_PILOT), no address published" || fail "invite-only pilot does not match EXPECT_PILOT=$EXPECT_PILOT (or an address is published)"

# 13. legacy v1.1.1 rollback prerequisites (same origin keeps the device records; ROLLBACK-REHEARSAL.md)
c=$(get "$WEB/sw.js")
if [ "$c" = 200 ]; then
  case "$(hdr cache-control)" in *no-cache*) pass "/sw.js is served with Cache-Control no-cache (a rollback's sw-retire.js replaces it at once)" ;; *) fail "/sw.js Cache-Control: $(hdr cache-control)" ;; esac
  grep -q "mb-shell-" "$tmp/b" && pass "/sw.js is the SaaS app-shell worker (mb-shell-* caches: what sw-retire.js removes)" || info "/sw.js has no mb-shell- marker (a rollback build is live?)"
else fail "/sw.js answered $c"; fi
if [ $LOCAL = 0 ]; then
  [ "$web_lc" = "https://medbridge.rsprsai.com" ] && pass "served on https://medbridge.rsprsai.com: the v1.1.1 origin, so device records stay reachable" || info "checked on $WEB (before the DNS switch; the device records are reachable only on https://medbridge.rsprsai.com)"
fi

# 14. the v1.1.1 assistant API is not part of this deploy (information only)
if [ $LOCAL = 0 ]; then
  c=$(get "https://medbridge-api-f8n7.onrender.com/api/v1/health" 90); info "v1.1.1 assistant API /api/v1/health answered $c (not changed by this deploy)"
fi

# 15. D5 (owner decision, OFF): authenticated READ-ONLY pass across the five workspaces, ONLY when the API runs
#     with PROD_VERIFICATION_ACCOUNTS=on and the owner gives the file `verification create` wrote.
#     PROD_VERIFICATION_ACCOUNTS=on VERIFY_CREDENTIALS=~/medbridge-verification.json bash scripts/prod/post-production-checks.sh
if [ "${PROD_VERIFICATION_ACCOUNTS:-off}" = on ]; then
  if [ ! -f "${VERIFY_CREDENTIALS:-}" ]; then fail "PROD_VERIFICATION_ACCOUNTS=on needs VERIFY_CREDENTIALS=<the owner's file>"; else
    here_d="$(cd "$(dirname "$0")" && pwd)"
    python3 "$here_d/verification_pass.py" "$WEB" "$ORIGIN" "$VERIFY_CREDENTIALS" "${LOCAL_CA:-}" > "$tmp/verify.out" 2>&1
    cat "$tmp/verify.out"
    passes=$((passes + $(grep -c '^PASS' "$tmp/verify.out"))); fails=$((fails + $(grep -c '^FAIL' "$tmp/verify.out")))
    grep -q '^PASS' "$tmp/verify.out" || fail "verification pass printed no result"
  fi
else
  c=$(post "$WEB/api/v2/auth/verification/login" "$ORIGIN" '{"email":"verify.patient@example.test","password":"not-a-real-password-0123","code":"000000"}')
  [ "$c" = 404 ] && pass "D5 verification sign-in is off (404)" || fail "D5 verification sign-in answered $c with PROD_VERIFICATION_ACCOUNTS off"
fi

echo "== $passes passed, $fails failed"
[ $fails = 0 ]
