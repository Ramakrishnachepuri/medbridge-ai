# Staying signed in on Safari: one site for the review web app and API (M9, backlog S15)

Status: implemented in the repository and tested locally and in CI; **not deployed**. The switch is an
owner step (section 4). Production (`medbridge.rsprsai.com`, v1.1.1) is not touched by any of this.

## 1. The problem

The review web app (`https://medbridge-review-web.onrender.com`) and API
(`https://medbridge-review-api.onrender.com`) are two different **sites**: `onrender.com` is on the
Public Suffix List, so each subdomain is its own registrable domain. The httpOnly refresh cookie
(`mb_refresh`, DEC-7, `session-persistence.md`) is therefore a third-party cookie on the web page.
Chrome, Edge and Firefox keep it because it is `SameSite=None; Secure; Partitioned`. Safari on macOS,
iOS and iPadOS blocks **every** third-party cookie by default, Partitioned ones included
("ITP by default blocks all third-party cookies. There are no exceptions to this blocking",
https://webkit.org/tracking-prevention/). So on Safari the cookie is never stored and a reload shows the
sign-in (nothing is put in browser storage instead; the owner rule forbids it).

Reproduced locally with Playwright WebKit 27.2 over https (`e2e-review/samesite.spec.ts`, two-site TLS
layout): the API's `Set-Cookie` is refused, `POST /api/v2/auth/session` answers 401 `no_session`, the
reload shows the sign-in. The same build on one origin keeps the session.

## 2. The fix: the web site proxies `/api/*` to the API (Render rewrite)

`render.review.yaml` gives the static site a rewrite rule (not a redirect):

```yaml
- type: rewrite
  source: /api/*
  destination: https://medbridge-review-api.onrender.com/api/*
```

With the web app built with `VITE_API_BASE=/` the browser calls `https://medbridge-review-web.onrender.com/api/v2/...`:
its own origin. The cookie is first-party, so it is `SameSite=Strict` (the API default), host-only on
the web host, `Secure; HttpOnly`, `Path=/api/v2/auth`, `Max-Age=1800`, and not Partitioned. Nothing
about CSRF changes: `/auth/refresh` still needs `X-MB-CSRF`, `/auth/session` still needs an allow-listed
Origin, and the allow-list (`SAAS_ALLOWED_ORIGINS`) keeps the same value (the web origin), because behind
the rewrite the API sees `Host: medbridge-review-api.onrender.com` and `Origin: https://medbridge-review-web.onrender.com`.
The page CSP becomes `connect-src 'self'` plus the medicine services (no API host).

What Render documents about such a rewrite (https://render.com/docs/redirects-rewrites,
https://render.com/articles/how-to-proxy-analytics-through-your-own-domain): the destination may be a
full public URL; the browser cannot see that the content came from elsewhere; a test on an `onrender.com`
static site showed method, body, path and query forwarded unchanged, `Host` set to the destination host,
the visitor IP appended to `X-Forwarded-For` (also `True-Client-Ip`, `CF-Connecting-Ip`), and `Cookie`
and `Authorization` forwarded unchanged. Render does **not** document response `Set-Cookie` passthrough,
a request body size limit or a timeout for rewrites. Those are verified by the owner's UAT (section 5)
before the review is announced as Safari-ready. The review API has no WebSockets or streaming responses
(Ask answers in one JSON response), so none is needed through the rewrite.

Safari's tracking prevention extras do not apply: the cookie is set by the page's own host (no CNAME or
IP-address cloaking, which only caps cookies at 7 days anyway, https://webkit.org/blog/11338/cname-cloaking-and-bounce-tracking-defense/,
and the cookie lives 30 minutes); the 7-day deletion of script-writable storage
(https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/) covers localStorage,
IndexedDB and similar, never a server-set httpOnly cookie, and the app stores nothing there.

Through the rewrite the API trusts nothing the proxy hop adds: the client IP for the per-IP sign-in
limits comes from `medbridge/saas/client_ip.py` (uvicorn `--no-proxy-headers`, forwarding headers only from
Render's own hop; see `docs/security/client-ip.md`), the browser's `Origin` is checked against the allow-list
(the rewrite's `Host` is the API's own host, so the own-origin rule never decides), and authentication,
CSRF, the per-account limit and tenant membership are unchanged (`backend/tests_saas/test_m9_client_ip.py`,
`frontend/e2e-review/samesite.spec.ts`).

## 3. Modes, side by side

| | Two sites (today) | One site (after the switch) |
|---|---|---|
| Web build `VITE_API_BASE` | `https://medbridge-review-api.onrender.com` | `/` |
| API `SAAS_COOKIE_SAMESITE` | `none` (adds `Partitioned`) | `strict` |
| API `SAAS_ALLOWED_ORIGINS` | `https://medbridge-review-web.onrender.com` | same |
| Browser calls | the API host (CORS) | the web host `/api/*` (same origin, no CORS) |
| Chrome / Edge / Firefox / Android Chrome | stay signed in | stay signed in |
| Safari macOS / iOS / iPadOS | signed out on reload | stay signed in |
| CSP `connect-src` | `'self'` + API host + medicine services | `'self'` + medicine services |

Both modes are in the code at once; only the two values above choose. The rewrite rule is harmless in
two-site mode (nothing calls `/api/*` on the web host).

## 4. Owner switch (Render dashboard, no DNS, $0)

Both values are now in `render.review.yaml` (`SAAS_COOKIE_SAMESITE: strict` on medbridge-review-api,
`VITE_API_BASE: "/"` on medbridge-review-web), pinned by `backend/tests_render/test_render_review_samesite.py`
and `test_render_review_yaml.py`, so a Blueprint sync applies them and keeps them (a dashboard-only change
would be reverted by the next sync).

1. Merge the branch to `saas-review` (owner). Keep Blueprint Auto Sync off and deploy by hand.
2. medbridge-review-api > Manual Deploy; wait for `/api/v2/health` to show `"database":"ok"`.
3. Blueprint > Manual Sync: the web service gets the `/api/*` rewrite (first rule) and `VITE_API_BASE=/`;
   the API gets `SAAS_COOKIE_SAMESITE=strict`. Leave `SAAS_ALLOWED_ORIGINS` as it is.
4. medbridge-review-web > Manual Deploy > Clear build cache & deploy (`VITE_API_BASE` is baked in at build
   time); then check `https://medbridge-review-web.onrender.com/api/v2/health` shows `{"status":"ok","env":"review",...}`.
5. Run the UAT in section 5 on real devices.

Undo (two sites): `saas-review` back to the previous commit first (otherwise the next sync re-applies the
file), then `VITE_API_BASE` = `https://medbridge-review-api.onrender.com` and `SAAS_COOKIE_SAMESITE` = `none`,
deploy both (API first, then web).

## 5. What only real devices can prove

The local and CI tests emulate the rewrite with `scripts/review-tls-proxy.mjs` and run Playwright
WebKit, which is WebKit, not Safari: real Safari's ITP, iOS and iPadOS are only covered by the UAT rows
in the M9 UAT tracker (Safari macOS, iPhone, iPad, Android Chrome: reload, navigate, close and reopen
the tab, 30-minute idle, sign out, sign out on other devices). The live rewrite's `Set-Cookie`
passthrough, body size (scribe audio up to 25 MB) and latency are checked there too.

## 6. Options considered

| Option | Same site? | Cost | Owner steps | Why not chosen / notes |
|---|---|---|---|---|
| A. Render static-site rewrite `/api/*` (chosen) | yes (one origin) | $0 | Render settings + 2 manual deploys | Set-Cookie passthrough, body size and timeouts are not documented by Render: UAT gates the switch |
| B. Custom subdomains `review.rsprsai.com` + `review-api.rsprsai.com` | yes (same registrable domain) | $0 within 2 included custom domains (Hobby), else $0.25/month each | DNS records on `rsprsai.com` (production's domain), Render custom domains | touches the production domain's DNS (owner approval), makes the review same-site with production, and is refused today by the review Blueprint guard (no `rsprsai`, no custom domains) |
| C. FastAPI serves the built web app (one web service) | yes | $0 | build both in one service, Manual Deploy | the pages would sleep with the free API (about a minute to wake), Node build inside the Python service, every static header re-implemented in the API, larger change on the merge path |
| D. Storage Access API, a token in storage, a Cloudflare/Netlify proxy | - | - | - | SAA is for embedded iframes and needs a user prompt; tokens in storage are forbidden; new providers need sign-ups (forbidden) or production hosting (Netlify) |
