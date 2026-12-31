# MedBridge post-deploy verification: smoke, security checks, monitoring and sign-off

Prepared 2026-12-30 01:45 CST for the coordinated deploy of the release candidate (RC, candidate 7e61937, PLACEHOLDER until RELEASE-MANIFEST.md names the final SHA) on top of saas-production 4a35085. DEPLOY-PLAN.md refers to section 2 (step E2), section 4 (step F1) and section 6 (sign-off). Every automated check here is read-only: GET, HEAD and OPTIONS plus refused requests that carry no session. No account, password, code, token or cookie is used by the scripts, and nothing in this file records one.

## 1. Order after the web deploy (E1 Live)

| Order | Section | Who | Time (expected / maximum) |
|---|---|---|---|
| 1 | 2. Automated smoke (E2) | agent | 6 / 10 min |
| 2 | 3. Security checks (part of E2; manual rows during F1) | agent, owner | inside E2 and F1 |
| 3 | 4. Real-device checks per workspace and language (F1) | owner | 20 / 25 min |
| 4 | 6. Verification and sign-off sheet | owner signs, agent fills | 2 min |
| 5 | 5. Monitoring for 72 hours | owner glances, agent only when asked | outside the window |

## 2. Automated smoke (deploy step E2)

Run from a checkout of the RC, in this order. The first call can take up to 60 seconds while the free API wakes; both scripts wait 70 seconds.

```bash
bash scripts/prod/post-production-checks.sh            # five workspaces, headers, CSP, cookies, Origin and CORS, flags, bundle
bash scripts/deploy/prod-readonly-smoke.sh              # checks specific to this release
```

| # | Check | Script | Expected |
|---|---|---|---|
| S1 | API health direct and through the web /api rewrite | both | status ok, database ok, env prod |
| S2 | The five workspaces (patient, family member, doctor, clinic admin, platform admin) read-only: page, deep link, title, scripts; their API refuses an anonymous and a forged-token read | post-production-checks.sh | every row PASS |
| S3 | auth/options: open_pilot, email code sign-in and Google as before; every new feature key false | prod-readonly-smoke.sh | PASS (EXPECT_OPEN_PILOT=on unless D-1 closed sign-ups) |
| S4 | 11 flag-off routes of the new features answer 404 | prod-readonly-smoke.sh | 404 each |
| S5 | 6 anonymous calls to new routes refused; forged token refused on the new admin route | prod-readonly-smoke.sh | 401 or 403 |
| S6 | Exit codes | both | 0 and 0; post-production-checks pass count equal to the G9 baseline or higher (new checks), 0 failed |

Rehearsal evidence: prod-readonly-smoke.sh passed 27 of 27 against the local RC (docs/deploy/evidence/smoke-local-rc.txt, with EXPECT_ENV=test and EXPECT_OPEN_PILOT=off because the test environment cannot turn the pilot on). It has never been pointed at production; G9 is its first production run, against 4a35085.

## 3. Security checks

| # | Area | Check | How | Expected |
|---|---|---|---|---|
| X1 | Headers | HSTS (max-age 31536000) on web and API, CSP, X-Content-Type-Options nosniff, frame-ancestors or X-Frame-Options, Referrer-Policy | post-production-checks.sh | PASS |
| X2 | CORS | preflight from https://medbridge.rsprsai.com allowed; from https://evil.example no Access-Control-Allow-Origin; TRACE not allowed | prod-readonly-smoke.sh | PASS |
| X3 | CORS PATCH | PATCH preflight NOT allowed in 7e61937 (the saas-qa D6 fix is not in the RC); run with EXPECT_PATCH=yes once an RC contains D6 | prod-readonly-smoke.sh | PASS with EXPECT_PATCH=no |
| X4 | CSRF | CSRF bootstrap refuses a foreign or missing Origin (403 origin_not_allowed); from the web origin without a session 401 no_session; refresh without cookie and from a foreign Origin refused; no token in any refusal body | both scripts | PASS |
| X5 | Cookies | mb_refresh HttpOnly, Secure, SameSite=Strict, Path=/api/v2/auth, host-only; mb_csrf Secure, SameSite=Strict, Path=/; sign-out cookies carry no value | post-production-checks.sh | PASS |
| X6 | Admin lock | before F4: lock not armed (verify-post-migration.sql in D2); after F4 (another day): `bootstrap status` shows 2 protected accounts and an attempt to change the admin password in the app is refused | D2 output; owner terminal | as stated |
| X7 | Rate limits | an unknown-account sign-in is refused generically (400 with the generic message, or 429 when the per-IP limit is already reached) | post-production-checks.sh | PASS; never hammer the endpoint to prove the 429 |
| X8 | Turnstile | the sign-up and sign-in pages show the Cloudflare widget and complete it on a real phone; no "verification failed" for a normal sign-in | owner during F1 (row W7) | PASS |
| X9 | No review or dev routes, no demo code in the bundle | /api/v2/dev/* and docs routes 404; bundle check | post-production-checks.sh | PASS |
| X10 | Secrets | no key or token in any page or response body; GEMINI_API_KEY and SAAS_OPENAI_API_KEY absent on the API (the API would refuse to start otherwise) | scripts plus the API starting at all | PASS |

## 4. Real-device checks per workspace and language (deploy step F1, owner)

Owner, on a real phone (pilot patient) and a computer (admin), with the accounts the owner already uses. The agent never asks for a password or a code. Tick each row on the sheet in section 6.

| # | Workspace or area | Device | What to do | Expected |
|---|---|---|---|---|
| W1 | Platform admin (English) | computer | sign in with email code and authenticator as usual; open Platform Admin; open the new user list, search one name, open one account view; do not suspend or archive anyone | lists, search and view load; no error banner |
| W2 | Patient (English) | phone | sign in as a pilot patient (or the owner's own patient account); the new ten-module Home loads; open records, appointments and medicines once; switch large text on and off | every module opens; data as before |
| W3 | Family member | phone or computer | open the family member view used before the deploy | profiles and records as before |
| W4 | Doctor | computer | sign in to a doctor account used in the pilot (if one exists; else mark N/A) and open today's list | list loads |
| W5 | Clinic admin | computer | open the clinic admin workspace (if used in the pilot; else N/A) | members and settings load |
| W6 | Telugu and Hindi | phone | switch the language to Telugu, open Home and one record; switch to Hindi, same; switch back to English | text in the chosen language; no raw keys; layout not broken |
| W7 | Sign-up page and Turnstile | phone, private window | open the sign-up page (do not submit), watch the widget complete | widget completes |
| W8 | Google sign-in | computer | start "Continue with Google" with a test user (Testing mode) only if Google sign-in is used by the pilot; cancel at the consent screen is enough | Google page opens on the expected redirect |
| W9 | Session continuity | phone | a session open before the deploy still works without signing in again (rehearsed: 4a35085 sessions are accepted by the RC) | still signed in |

Abort rule: an existing user cannot sign in (W1, W2, W9) or a workspace that worked on 4a35085 fails: ROLLBACK.md R1.

## 5. Monitoring with free tools (first 72 hours)

All $0, all existing accounts; no new monitoring service is required.

| What | Where | How often | Act when |
|---|---|---|---|
| API errors and restarts | Render, medbridge-saas-api, Logs and Events | owner: once in the evening of the deploy day and once a day for 3 days | repeated 5xx, a restart loop, or a traceback: tell the agent; R1 if users are affected |
| Web build and availability | Render, medbridge-web, Events | same | a failed deploy or an unexpected deploy |
| Database load and quota | Neon Console, Monitoring and Usage (100 CU-hours a month on the free plan) | daily for 3 days | CU-hours rising much faster than before the deploy |
| Email budget | Resend dashboard, Emails and Logs (100 a day on the free plan, pilot budget in SAAS_EMAIL_DAILY_BUDGET) | daily | bounces, or sign-in codes not arriving |
| Turnstile | Cloudflare dashboard, Turnstile analytics | once after 24 hours | a jump in failed challenges |
| Google sign-in | Google Cloud console, APIs and Services, OAuth consent (Testing mode) | once | error reports from test users |
| Public checks | `bash scripts/prod/post-production-checks.sh` and `bash scripts/deploy/prod-readonly-smoke.sh` | agent, only when the owner asks (conserve usage); suggested once 24 hours after the deploy | any FAIL |
| Backups | F3 post-deploy backup, then the weekly owner backup | weekly | backup.sh refuses a table (D1 missing) |

Optional, owner decision, still $0: a free external uptime monitor on https://medbridge.rsprsai.com/api/v2/health. Note that pinging a free Render API keeps it awake and uses the monthly free instance hours; not recommended for the pilot.

## 6. Verification and sign-off sheet

| Field | Value |
|---|---|
| RC SHA deployed | ____________ |
| Date and window | ____________ 14:00 to 16:00 CST |
| API Live time (C1) and migration lines seen (14) | ____________ |
| Web Live time (E1) | ____________ |
| Pre-deploy backup (A4) and Neon snapshot (A5) | ____________ |
| Post-deploy backup (F3) and its table count | ____________ |

| Row | Check | Result (PASS / FAIL / N/A) | Note |
|---|---|---|---|
| C2 | health and options | | |
| D1 | backup role re-run | | |
| D2 | verification SQL (56 migrations, 108 tables, no rows lost) | | |
| S1 to S6 | automated smoke, both scripts exit 0 | | pass counts: |
| X1 to X10 | security checks | | |
| W1 | platform admin | | |
| W2 | patient Home and modules | | |
| W3 | family member | | |
| W4 | doctor | | |
| W5 | clinic admin | | |
| W6 | Telugu and Hindi | | |
| W7 | sign-up page and Turnstile | | |
| W8 | Google sign-in | | |
| W9 | session continuity | | |

Sign-off: all rows PASS or N/A with a reason. Owner writes in chat "signed off <RC SHA> at <time> CST". Any FAIL in C2, D2, S, X1 to X5, W1, W2 or W9 means ROLLBACK.md R1 instead of a sign-off.

| Signed off by | Time (CST) | Agent report posted |
|---|---|---|
| owner: ____________ | ____________ | ____________ |
