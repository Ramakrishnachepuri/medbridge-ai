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

## Tests

`backend/tests_saas/test_m9_client_ip.py` (16): forged X-Forwarded-For / X-Real-IP / Forwarded /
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
