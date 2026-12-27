# Client IP for the per-IP sign-in limits (M9 security fix)

Applies to the SaaS API (`backend/medbridge/saas`, review on Render: `render.review.yaml`; any host:
`docker/saas-api.Dockerfile`). The v1 hosted API (`render.yaml`, `medbridge.hosted`) is production and is not
changed here; it already prefers CF-Connecting-IP / True-Client-IP (`medbridge/hosted/app.py client_ip`).

## The problem

The review API started uvicorn with `--proxy-headers --forwarded-allow-ips "*"`. uvicorn then trusts every
peer and uses the LEFT-most `X-Forwarded-For` entry as the client (`uvicorn/middleware/proxy_headers.py`:
with `*` it returns `x_forwarded_for_hosts[0]`). Render appends the real client to whatever the client sent:

* Render's own header demo (John Beynon, Render): "X-Forwarded-For: The fake value is kept and the real IP is
  appended, e.g. `192.0.2.44,81.107.0.110, 172.71.x.x, 10.x.x.x`. Don't trust the leftmost entry."
  `True-Client-IP`: "Overwritten with the real client IP"; a client-sent `CF-Connecting-IP` is refused by
  Cloudflare (403, error 1000). https://github.com/johnbeynon/header-test
* Render, FastAPI production best practices: `--forwarded-allow-ips="*"` "trusts every incoming proxy IP to set
  this header. This is a critical vulnerability, allowing bad actors to spoof their IP address. Limit this
  configuration to the private IPs or CIDR blocks of your managed load balancers."
  https://render.com/articles/fastapi-production-best-practices
* Render, DDoS article: traffic passes through Cloudflare and Render's load balancers before the app.
  https://render.com/articles/how-render-handles-ddos-attacks
* Through the static-site rewrite (`/api/*`, same-origin mode): "Render appended the visitor IP to
  `X-Forwarded-For` and also sent it in `True-Client-Ip` and `CF-Connecting-Ip`".
  https://render.com/articles/how-to-proxy-analytics-through-your-own-domain
* Render does not document the number of hops it appends (a public report found the client third from the
  right: client, Cloudflare edge, Render load balancer; https://github.com/pirrozani/django-api/issues/36).

So any client could send a new `X-Forwarded-For` on every request and never meet the per-IP limits
(`otp_start_ip`, `otp_verify_ip` used by the review sign-in, `review_enrol_ip`).

## The fix

* uvicorn runs with `--no-proxy-headers` (render.review.yaml, saas-api.Dockerfile, scripts/review-local-api.sh);
  `--forwarded-allow-ips` is gone. The ASGI client is the real TCP peer.
* `medbridge/saas/client_ip.py` derives the IP for every per-IP limit (app.py, review.py, review_farah.py,
  restore.py):
  * default (no settings): trust NO forwarding header; the TCP peer is the IP;
  * headers are read only when the TCP peer is in `SAAS_TRUSTED_PROXIES` (IPs/CIDRs, `*` refused);
  * then `SAAS_CLIENT_IP_HEADER` (review: `true-client-ip`, which Cloudflare overwrites), else the
    `SAAS_TRUSTED_PROXY_HOPS`-th `X-Forwarded-For` entry from the RIGHT (review: 3);
  * a too-short chain or a value that is not an IP gives the peer (one shared bucket, never a forged one);
  * `X-Real-IP`, `Forwarded`, `X-Client-IP`, `CF-Connecting-IP` are never read.
* Review settings (render.review.yaml): `SAAS_TRUSTED_PROXIES=10.0.0.0/8,127.0.0.1/32` (Render's private load
  balancer hop; a proxy inside the container), `SAAS_CLIENT_IP_HEADER=true-client-ip`,
  `SAAS_TRUSTED_PROXY_HOPS=3`.
* Through the rewrite the chain is longer than direct, so the 3rd entry from the right is then a Render or
  Cloudflare address (shared bucket), never a client-written one; True-Client-IP still names the visitor.
* Rate-limit values are unchanged (`auth.LIMITS`, pinned by a test): 5 per 5 minutes per account, 30 sign-in
  tries per 15 minutes per IP, 20 code requests per 15 minutes per IP, 10 enrolment tries per 15 minutes per IP.

## Production finding 2026-12-21: the static-site rewrite shared one bucket

Measured on production on 2026-12-21 (API env `SAAS_TRUSTED_PROXIES=10.0.0.0/8,127.0.0.1/32`,
`SAAS_CLIENT_IP_HEADER=true-client-ip`, `SAAS_TRUSTED_PROXY_HOPS=3`; both services in Render region singapore):

* a refused password sign-in sent DIRECT to `https://medbridge-saas-api.onrender.com` from `52.26.208.45`
  (Hark's sandbox egress) was counted under `pw_login_ip:sha256("52.26.208.45")[:24]`: correct;
* the same request through the web rewrite `https://medbridge-web-aqjr.onrender.com/api/v2/auth/password/login`
  was counted under the sha256 of `74.220.48.242`, a Render shared outbound address (found by matching
  the hash), inside `74.220.48.0/24`, whose addresses have PTR names under `oregon-egress.render.com`
  (https://bgp.he.net/net/74.220.48.0/24).

Root cause: the rewrite is a Render proxy that calls the API's public address. It leaves Render from the
shared outbound ranges ("Outbound IP ranges are shared across all services in the same region",
https://render.com/docs/outbound-ip-addresses) and re-enters the API's Cloudflare edge, which sets
`True-Client-IP` to the address it saw: the Render egress. Browsers only use the rewrite (same origin), so
every browser user shared one per-IP bucket. That failed closed, but 20 wrong passwords from anyone in 15
minutes (`pw_login_ip` 20/900 s) locked every browser out of signing in (a sign-in denial of service).

### The fix (`SAAS_REWRITE_PROXIES`)

* New setting `SAAS_REWRITE_PROXIES`: Render's outbound CIDRs. Production and review: `74.220.48.0/20`,
  the ARIN allocation registered to Render (https://bgp.he.net/net/74.220.48.0/20). Every Render egress
  /24 published for it lies inside (https://iplens.io/ip-ranges/render): Oregon `74.220.48.0/24`
  (PTR `oregon-egress.render.com`; the rewrite came from `74.220.48.242`) and `74.220.56.0/24`; Singapore
  `74.220.52.0/24` (PTR `singapore-egress.render.com`, https://bgp.he.net/net/74.220.52.0/24) and
  `74.220.60.0/24` (https://community.render.com/t/sg-region-outbound-ips-located-in-the-us/39300). The
  static site has no Outbound tab (static sites "can't initiate outbound traffic"), and its rewrite left
  from an Oregon address although both services are in Singapore, so the whole Render allocation is listed,
  not only the API region's ranges. Render publishes no IPv6 outbound range. `*`, `/0`, zone ids and
  non-public ranges are refused when the settings load; prod_guard C4 refuses a range wider than /16 (IPv4)
  or /32 (IPv6), a private one, one that overlaps `SAAS_TRUSTED_PROXIES`, and the setting without
  `SAAS_CLIENT_IP_HEADER`.
* Only when the trusted header value (Cloudflare's `True-Client-IP`, which it overwrites, so a caller
  outside Render cannot set it) is inside `SAAS_REWRITE_PROXIES` is `X-Forwarded-For` read: from the
  RIGHT, skipping entries in `SAAS_TRUSTED_PROXIES`, `SAAS_REWRITE_PROXIES` and Cloudflare's published
  ranges (`client_ip.CLOUDFLARE_RANGES`, from https://www.cloudflare.com/ips-v4 and /ips-v6, 2026-12-21), at
  most 8 entries. The first other entry is the visitor if it is a valid global address. Junk, a private,
  reserved or documentation address, or a chain with nothing left gives the Render egress address itself
  (one shared bucket). The walk stops at the first entry it does not skip, so it never reaches what the
  client wrote: Render "appended the visitor IP to X-Forwarded-For" and a fake X-Forwarded-For sent by the
  visitor stays on the left (https://render.com/articles/how-to-proxy-analytics-through-your-own-domain;
  "The fake value is kept and the real IP is appended", https://github.com/johnbeynon/header-test; client
  third from the right direct, https://github.com/pirrozani/django-api/issues/36). It works whether the
  rewrite appends one entry (the visitor) or more (the visitor plus Cloudflare or private hops).
* Addresses are normalised: an IPv4-mapped IPv6 address (`::ffff:a.b.c.d`) is the IPv4 address; a zone id,
  a broken bracket or a non-numeric port is junk.
* Aggregate cap: any service hosted on Render calls from the same egress ranges and can write the left of
  `X-Forwarded-For`, so it could pick a new "visitor" per try. Every per-IP limit therefore also counts a
  try that came from a Render address in one bucket per kind, `<kind>:rewrite`, with 10 times the per-IP
  max and the same window (`auth.REWRITE_LIMITS`: `pw_login_ip` 200, `otp_start_ip` 200, `otp_verify_ip`
  300, `code_verify_ip` 300, `google_ip` 300, `passkey_ip` 300 per 15 minutes; `reg_start_ip` 100 and
  `forgot_ip` 100 per hour; `review_enrol_ip` 100 per 15 minutes; `open_pilot_ip` 50 per day (open pilot,
  2026-12-27; the pilot's own limit of new accounts a day, 20 by default, is lower); `rxnotify.REWRITE_LIMITS` the same 10
  times, at most 1000 a minute). Why 10: before this fix all browser users shared ONE bucket (1 times the
  per-IP max) and a Render-hosted caller already had 1 times per egress address it used; now browser users
  share 10 times that in total (each visitor still only its own 20), and a Render-hosted spoofer is bounded
  at 10 times in total whatever it forges, the same as an outside attacker with 10 addresses. The per-account
  limits (`pw_login_email` 10, `totp_user` 5, ...) bind regardless of IP. prod_guard C4 refuses an aggregate
  not above the per-IP max, above 25 times it or 1000, or with another window, and a per-IP kind without one;
  a kind without an aggregate refuses every try from Render (fail closed).
* Accepted residual risk: a Render-hosted attacker that sends 10 times the per-IP max in one window holds
  the aggregate, and browser sign-ins through the rewrite get 429 until the window passes. Before the fix
  anyone anywhere could do that with 1 times the max; now it takes a Render-hosted caller and 10 times
  the volume. Visible to the owner as a `<kind>:rewrite` bucket at its max (V3 SQL).
* A caller outside Render, direct or through the rewrite, can never choose its bucket: direct, Cloudflare
  sets `True-Client-IP` to its real address (not a Render address), so `X-Forwarded-For` is not read;
  through the rewrite only the entry Render appended is taken. An untrusted TCP peer still ignores every
  header. `X-Real-IP`, `Forwarded`, `CF-Connecting-IP`, `X-Client-IP` are never read.
* Per-IP and per-account values are unchanged and pinned (`auth.LIMITS`, `auth.M10_LIMITS`,
  `rxnotify.LIMITS`).

Check after deploy: PRODUCTION-CUTOVER.md V3 (`scripts/prod/client-ip-check.py`).

## Tests

`backend/tests_saas/test_m9_client_ip.py` (39 on 2026-12-21; the static-site rewrite fix added 23: the rewrite from a Render egress gives each visitor its own bucket in three chain layouts; forged left entries, X-Real-IP, Forwarded and CF-Connecting-IP never choose the bucket; one visitor trips at 30 and another then signs in for real; a Render-hosted direct spoofer rotating X-Forwarded-For is refused at the 301st try by `otp_verify_ip:rewrite`; a non-Render direct caller and an untrusted peer are unchanged; junk, private, documentation, too-long and empty chains fall back to the egress bucket; IPv4 and IPv6 handling (IPv4-mapped normalised, zone ids, brackets and ports); `*`, `0.0.0.0/0`, `::/0`, bad CIDRs refused at settings and prod_guard; both limiters count `<kind>:rewrite` in the database; the aggregates, Cloudflare ranges and every per-IP value pinned; real uvicorn with render.production.yaml's start flags: two visitors through the rewrite, and 32 forged tries from an untrusted peer give 429 at the 31st; the V3 script's bucket names). Earlier (16): forged X-Forwarded-For / X-Real-IP / Forwarded /
True-Client-IP / CF-Connecting-IP from an untrusted peer are ignored (direct and with the rewrite's headers);
from Render's hop the real client is used (True-Client-IP, or the 3rd from the right), also via the rewrite's
longer chain, and another client keeps its own allowance; short or junk chains fall back to the peer;
`*` is refused; per-account limit trips at the 6th try through the rewrite; unauthenticated 401, CSRF and
foreign Origin 403, X-MB-Tenant tampering 403, proxy-looking headers grant nothing; a real uvicorn with the
exact start flags from render.review.yaml (negative control: the old flags let 31 forged tries through).
`backend/tests_render/test_render_review_samesite.py`: no `--forwarded-allow-ips`, `--no-proxy-headers`,
the three settings. `frontend/e2e-review/samesite.spec.ts` (4th test): the same through the real https
proxy in the same-origin and two-site layouts, Chromium, Firefox and WebKit.

## Owner check after deploy (UAT-S10)

The trusted peer range is Render's observed private hop, not a documented one. After the next review API
deploy: from one network, 31 wrong sign-ins with a different fake `X-Forwarded-For` each must give 429 on
the 31st; at the same time a second device on another network (mobile data) must still sign in. If the
second device also gets 429, the peer is not in 10.0.0.0/8: set `SAAS_TRUSTED_PROXIES` to the observed hop
(the API never trusts more than the configured list).
