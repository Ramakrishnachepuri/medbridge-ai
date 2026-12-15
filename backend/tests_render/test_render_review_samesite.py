"""M9 S15 (Safari session persistence): render.review.yaml carries the same-origin /api rewrite the owner
can switch the review to, without changing what the review does today.

* the web static site rewrites (never redirects) /api/* to the review API over https, keeping the path;
* the destination is the review API service itself (no production host, no custom domain);
* the API still runs the two-site cookie mode (SameSite=None + Partitioned) until the owner's switch,
  so the current review URLs keep working; the web build still takes VITE_API_BASE from the dashboard.
"""

from __future__ import annotations

from pathlib import Path
from urllib.parse import urlsplit

import yaml

REVIEW = Path(__file__).resolve().parents[2] / "render.review.yaml"


def _bp() -> dict:
    return yaml.safe_load(REVIEW.read_text(encoding="utf-8"))


def _svc(bp: dict, name: str) -> dict:
    return next(s for s in bp["services"] if s["name"] == name)


def test_api_rewrite_is_a_same_origin_proxy_to_the_review_api():
    bp = _bp()
    web = _svc(bp, "medbridge-review-web")
    api_rules = [r for r in web["routes"] if r["source"].startswith("/api")]
    assert api_rules == [{"type": "rewrite", "source": "/api/*", "destination": "https://medbridge-review-api.onrender.com/api/*"}]
    dest = urlsplit(api_rules[0]["destination"])
    assert dest.scheme == "https" and dest.hostname == f"{_svc(bp, 'medbridge-review-api')['name']}.onrender.com"
    # the rewrite is the first rule, and no rule redirects (a redirect would leave the site)
    assert web["routes"][0] == api_rules[0]
    assert all(r["type"] == "rewrite" for r in web["routes"])
    # the static publish path has no /api folder of its own (Render serves an existing file before any rule)
    assert not (REVIEW.parent / "frontend" / "public" / "api").exists()


def test_two_site_mode_stays_until_the_owner_switches():
    bp = _bp()
    api = {e["key"]: e for e in _svc(bp, "medbridge-review-api")["envVars"]}
    web = {e["key"]: e for e in _svc(bp, "medbridge-review-web")["envVars"]}
    assert api["SAAS_COOKIE_SAMESITE"]["value"] == "none"
    assert api["SAAS_ALLOWED_ORIGINS"].get("sync") is False  # the web origin, owner-set (same value in both modes)
    assert web["VITE_API_BASE"].get("sync") is False  # the API URL today; "/" after the switch
    for s in bp["services"]:
        assert not s.get("domains"), "no custom domain: the rewrite needs no DNS change"


def test_api_trusts_forwarding_headers_only_from_render():
    """M9 security fix: never uvicorn --forwarded-allow-ips "*" (left-most, client-written X-Forwarded-For);
    the API reads the client IP itself and trusts only Render's private hop (medbridge/saas/client_ip.py)."""
    bp = _bp()
    api = _svc(bp, "medbridge-review-api")
    start = " ".join(api["startCommand"].split())
    assert "--forwarded-allow-ips" not in start and "--proxy-headers" not in start and "--no-proxy-headers" in start
    env = {e["key"]: e for e in api["envVars"]}
    assert env["SAAS_TRUSTED_PROXIES"]["value"] == "10.0.0.0/8,127.0.0.1/32"
    assert env["SAAS_CLIENT_IP_HEADER"]["value"] == "true-client-ip"
    assert env["SAAS_TRUSTED_PROXY_HOPS"]["value"] == "3"
    for f in ("docker/saas-api.Dockerfile", "scripts/review-local-api.sh"):
        text = (REVIEW.parent / f).read_text(encoding="utf-8")
        assert "--forwarded-allow-ips" not in text and "--no-proxy-headers" in text, f
