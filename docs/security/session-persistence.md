# Staying signed in after a reload (M9, owner decision DEC-7)

Owner decision of 15 December 2026 (DEC-7 = yes): keep people signed in across a page reload and normal
navigation, with Secure httpOnly cookies, CSRF protection, server-side sessions, and no auth token in
browser storage. Applies to the SaaS workspaces (`patient.html`, `family.html`, `doctor.html`,
`admin.html`) and the review site's common sign-in (`/`). The v1.1.1 app (`frontend/src/app/**`) has no
sign-in and is unchanged. No database migration was needed (the sessions and refresh-token tables of
migration 0002, plus `reauth_at` from 0021, already hold everything).

## 1. Design

Before: the access token and the CSRF value lived in JavaScript memory only. The refresh cookie
survived a reload, but `POST /api/v2/auth/refresh` needs `X-MB-CSRF` and the page no longer had that
value, so every reload signed the person out.

Now:

1. Sign-in (`/auth/review/login`, `/auth/otp/verify`, `/auth/mfa/verify`) returns the access token and
   the CSRF value in the JSON body and sets the refresh token only in the `mb_refresh` cookie (as
   before, hardening S7).
2. On every page load the client (`frontend/src/saas/http.ts`, `HttpClient.resume`) calls
   `POST /api/v2/auth/session` with credentials. The API answers `{"csrf_token": ...}` for the cookie
   this browser holds, **only** when the request's `Origin` is on `SAAS_ALLOWED_ORIGINS` (or, with no
   list, is the API's own origin). A missing Origin, a foreign Origin, or no cookie is refused (403
   `origin_not_allowed`, 401 `no_session`). The answer carries nothing else: no token, no user.
3. The client then calls `POST /api/v2/auth/refresh` with `X-MB-CSRF`. The API rotates the refresh
   token (new cookie) and returns a new access token and CSRF value. MFA state, roles and workspaces
   come from the server as always.
4. Tabs of one browser share the cookie, so every rotation (resume, refresh, sign-out) runs under one
   Web Lock (`navigator.locks`, name `mb-auth-session`): two tabs never present the same refresh token,
   which the server would treat as theft. A tab whose CSRF value went stale because another tab rotated
   gets `csrf_failed` (nothing consumed) and asks `/auth/session` for the current value once. In one
   tab, parallel 401s share one rotation.

### Why this design and not a same-origin proxy

The review web site (`medbridge-review-web.onrender.com`) and API (`medbridge-review-api.onrender.com`)
are two subdomains of `onrender.com`, which is on the Public Suffix List. They are therefore **different
sites**, not just different origins: a `SameSite=Strict` or `Lax` cookie set by the API is never sent on
the web page's `fetch` to the API. So the review keeps `SAAS_COOKIE_SAMESITE=none` (already set in
`render.review.yaml`), and the protection comes from the Secure + httpOnly + Partitioned cookie, the
strict Origin allow-list on the cookie endpoints, CORS that lets only the web origin read answers, and
the CSRF value that only that origin can obtain. Every other `*.onrender.com` site (anyone can create
one) is a different site and a foreign Origin: it is refused.

`docker/nginx-saas.conf` already serves the API under `/api/` on the web origin. That deployment is one
site, keeps the default `SAAS_COOKIE_SAMESITE=strict` and needs no `SAAS_ALLOWED_ORIGINS`; the bootstrap
then accepts only an Origin whose host equals the request's Host. A Render static-site rewrite of
`/api/*` to the API service would make the review one site too, but it is untested (cookies, body
size, timeouts through Render's CDN) and is left as an owner option (section 6).

## 2. Cookies

| Cookie | Set by | Flags | Path | Max-Age | Read by | Purpose |
|---|---|---|---|---|---|---|
| `mb_refresh` | API, on every token response | `HttpOnly; Secure`; SameSite `Strict` (default) or `None; Partitioned` (`SAAS_COOKIE_SAMESITE=none`, two sites); host-only (no `Domain`) | `/api/v2/auth` | 1800 s (the idle window), renewed on every rotation | the API only (never JavaScript) | opaque refresh token (32 random bytes, URL-safe); the database keeps only its SHA-256 |
| `mb_csrf` | API, with `mb_refresh` | `Secure`; same SameSite / Partitioned; not httpOnly | `/` | 1800 s | same-origin JavaScript (one-site deployments only; the review web origin cannot read it) | the CSRF value, HMAC-SHA256(`SAAS_JWT_SECRET`, refresh token); useless without the cookie it pairs with |

Both are cleared (`Max-Age=0`, same path and attributes, `Partitioned` too) by logout and by every
refused refresh that ends the session.

`Partitioned` (CHIPS) is added by `backend/medbridge/saas/cookies.py` itself, because Starlette's own
`partitioned=` needs Python 3.14 and the API runs 3.12. A partitioned cookie is keyed to the top-level
site (the web app), which is the only place it is used; Chrome and Edge keep it even when they block
third-party cookies, Firefox keeps it in its per-site partition (Total Cookie Protection).

## 3. CSRF and Origin rules

| Endpoint | Cookie | Needs | Refused |
|---|---|---|---|
| `POST /api/v2/auth/session` | yes | Origin present and allow-listed (or own origin when no list) | missing / foreign Origin 403 `origin_not_allowed`; no cookie 401 `no_session` |
| `POST /api/v2/auth/refresh` | yes | `X-MB-CSRF` = HMAC of this cookie; a present Origin must be allowed | no or wrong header 403 `csrf_failed` (token not consumed); foreign Origin 403 |
| `POST /api/v2/auth/logout` | optional | the access token, or cookie + `X-MB-CSRF` | neither 401 (cookies cleared anyway); foreign Origin 403 |

A cross-site page can make the browser send the cookie but cannot set `X-MB-CSRF`, cannot read the
bootstrap answer (CORS, and the server refuses its Origin before answering), and cannot compute the
HMAC. The custom header also forces a CORS preflight, which only the allow-listed origin passes.
`SAAS_ALLOWED_ORIGINS` accepts exact `https://` origins only (plus `http://localhost` and
`http://127.0.0.1` for local tests); `*` and trailing slashes are refused at start-up.

## 4. Sessions, expiry, revocation

| Rule | Value | Where |
|---|---|---|
| Access token (JWT HS256, `sid`, `aal`) | 10 minutes | `SaasSettings.access_ttl_s` |
| Idle timeout | 30 minutes since the refresh token was issued (`SAAS_SESSION_IDLE_S`, 300 to 43200) | `auth.py refresh` (`refresh_tokens.created_at`), cookie `Max-Age` |
| Absolute limit | 12 hours from sign-in, however active | `sessions.expires_at` (CHECK <= created_at + 12 h, migration 0002) |
| Rotation | every refresh; the old token is marked used | `refresh_tokens.used_at` |
| Reuse detection | a used token presented again revokes the whole session (`refresh_reused`, audit `session.refresh_reuse`) | `auth.py refresh` |
| Expiry | idle or absolute: the session is revoked, audit `session.expire` with the reason, `session_expired` | `auth.py refresh` |
| Revoked session or device, inactive account | `session_ended`; every access token of that session fails at once (checked on every request) | `auth.py refresh` / `authenticate` |
| Logout | revokes the session (access token or cookie + CSRF), clears both cookies | `app.py logout`, `auth.py logout_refresh` |
| Sign out everywhere else | `POST /api/v2/auth/sessions/revoke-others`: every other session and its device | `auth.py revoke_other_sessions` |
| Fresh identity check | a code entered for this session within 5 minutes (`mfa_at` or `reauth_at`): irreversible deletes (M9 WP-D), and now device revoke and sign out everywhere else; a reload does not refresh it | `app.py recent_identity`, `restore.py fresh` |
| Sign-in rate limit | unchanged: 5 per 5 minutes per account, 30 per 15 minutes per IP | `auth.py LIMITS` |

### Sign out on other devices (every workspace)

Every workspace header (patient, family member, doctor, clinic admin, platform admin) has an
**Other devices** button next to Sign out (`frontend/src/saas/shell/OtherDevices.tsx`, drawn by the
shared `WorkspaceShell`; the pages that talk to the API, `WorkspaceApp` and the review site's
`CommonSignIn`, provide it through `AccountSecurityCtx`; the in-browser practice site has no server
sessions and does not show it). Its dialog calls `POST /api/v2/auth/sessions/revoke-others`. When the
server answers `step_up_required` (no code entered for this session in the last 5 minutes) it shows the
existing confirm step (`/auth/reauth/start` + `/auth/reauth/verify`: an authenticator code, or a new
code to the account's own email), sent in the workspace's own organisation (`X-MB-Tenant`, because a
doctor or clinic admin is a member of the clinic, not of the platform), then ends the other sessions.
A wrong code ends nothing. This device stays signed in. English, Telugu and Hindi (Telugu and Hindi
AI-written, not reviewed; the header's AI note says so), no em dashes, burgundy `#800020` action.

An active person meets the idle timeout never: every page load and every expired access token
refreshes. After 30 minutes without any call the next reload or call shows the sign-in.

## 5. Threat notes

- **XSS on the web origin** can call the API as the person while the page is open (as before DEC-7) and
  can now also bootstrap a session from the cookie. It still cannot read the refresh token (httpOnly),
  so it cannot take the session elsewhere; the CSP (`connect-src` = the API only) limits where it could
  send data. Same exposure as any cookie-session design.
- **CSRF from another site** (including any other `*.onrender.com` site): refused by the Origin check,
  the CSRF header and CORS (tests below).
- **Stolen refresh cookie** (malware, a copied browser profile): usable until the next rotation by the
  real browser; then the first replay of either copy ends the session for both (reuse detection).
  The idle window bounds an unused stolen cookie to 30 minutes; the absolute limit to 12 hours.
- **Shared computer**: the cookie survives a reload but not Sign out; idle sign-out after 30 minutes.
  Closing the tab does not end the session (it ends at the idle timeout); people on shared computers
  should press Sign out.
- **No token in storage**: nothing is written to localStorage, sessionStorage, IndexedDB or Cache
  Storage. The SaaS sources may not reference those APIs at all (`src/saas/noTokenStorage.test.ts`),
  every production and review bundle is checked for a token name next to a storage API
  (`scripts/check-bundle.mjs`), and the review e2e scans every store after sign-in and after a reload
  (`e2e-review/session.spec.ts`).
- **MFA and access**: a reload never upgrades a session. A session that has not passed its
  authenticator step resumes at that step; a fresh sign-in is always `aal1` until its code. Roles,
  workspaces and tenant are read from the server on every request.
- **Browsers that block all third-party cookies** (Safari's default; "block all cookies" settings): the
  cross-site cookie is refused, so on the two-site review a reload shows the sign-in (the behaviour
  before DEC-7). Nothing is stored instead. Fixed by one site for web and API (section 6).
- **Two tabs racing** a rotation: serialized by a Web Lock; without Web Locks (very old browsers) a
  race could end the session (the safe failure).

## 6. Render configuration

No change is required. `render.review.yaml` already sets `SAAS_COOKIE_SAMESITE=none` and
`SAAS_ALLOWED_ORIGINS` (owner-set: the web URL); the idle window defaults to 30 minutes (leave
`SAAS_SESSION_IDLE_S` unset). After deploying the API and the web site: sign in, reload, and you stay
signed in. Optional later (owner decision): one site for web and API (a custom domain for both, or a
tested same-origin `/api` rewrite), then `SAAS_COOKIE_SAMESITE=strict`, which also covers Safari.

## 7. Tests

| What | Where |
|---|---|
| Reload resumes the same session, rotated token, no new session | `backend/tests_saas/test_m9_session_persistence.py` |
| Bootstrap needs cookie + allowed Origin (missing, foreign, `null`, other `onrender.com` refused) | same |
| CSRF missing / wrong / foreign Origin refused, nothing consumed | same; `test_auth.py test_s7_*` |
| Cross-site (allow-listed origin, SameSite=None, Partitioned, CORS preflight only for the web origin) | same |
| Cookie flags (HttpOnly, Secure, SameSite, Path, Max-Age, host-only, Partitioned on set and clear) | same |
| Idle expiry (29 min ok, 31 min ends), absolute expiry, idle setting bounds, inactive account | same |
| Reuse of a rotated cookie after a reload ends the session; revoked session cannot refresh | same |
| Logout then reload stays out; logout with cookie alone needs CSRF; foreign Origin refused | same |
| Sign out everywhere else needs a fresh identity check, ends the others only | same |
| A reload does not refresh the identity check; device revoke needs it | same; `test_auth.py test_a5_*` |
| MFA required on a fresh sign-in, kept across reload; roles and workspaces after reload | same |
| Client: bootstrap then refresh, signed out without a session, MFA state kept, one rotation for parallel 401s, cross-tab CSRF recovery, Web Lock, sign-out headers and fallback | `frontend/src/saas/http.test.ts` |
| No storage API in any SaaS source | `frontend/src/saas/noTokenStorage.test.ts` |
| No token name next to a storage API in any build | `frontend/scripts/check-bundle.mjs` |
| Browser: reload + navigation (address bar, root, back/forward, second tab) stay signed in, storage scan, cookie flags; sign out then reload stays out; idle and absolute expiry; revoked session; reuse; CSRF / Origin; MFA on fresh sign-in; roles after reload. Chromium and Firefox, one site and two sites (`REVIEW_E2E_CROSS_SITE=1`: web on `localhost`, API on `127.0.0.1`, SameSite=None) | `frontend/e2e-review/session.spec.ts` |
| Booking e2e: Meena reloads mid-booking and stays signed in | `frontend/e2e-review/booking.spec.ts` |
| Sign out on other devices: API calls (organisation header, no code taken from a response), dialog flow (fresh identity one call; stale identity confirm step first; wrong code ends nothing), three languages, drawn in all five workspace headers and only with the API | `frontend/src/saas/shell/otherDevices.test.ts` |
| Browser: Sign out on other devices. Patient with a stale identity (wrong code refused, then the authenticator code; the other browser is signed out and its cookie refused; this one stays after a reload); doctor in his clinic in Telugu (roles kept); family, clinic admin and platform admin with a fresh identity (no extra step) and in Hindi | `frontend/e2e-review/session.spec.ts` (3 tests; `review-e2e-db.py sessions <email> stale` moves the last code entry 6 minutes back, the window is unchanged) |
