"""M9 S15 (Safari session persistence): render.review.yaml runs the review as ONE site.

* the web static site rewrites (never redirects) /api/* to the review API over https, keeping the path;
* the destination is the review API service itself (no production host, no custom domain);
* the web build calls its own origin (VITE_API_BASE=/) and the API sets SameSite=Strict cookies
  (no Partitioned); SAAS_ALLOWED_ORIGINS stays the owner-set web origin;
* CI's same-origin jobs build and run exactly these two values (WebKit, Chromium, Firefox).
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


def _modes(bp: dict) -> tuple[dict, dict]:
    api = {e["key"]: e for e in _svc(bp, "medbridge-review-api")["envVars"]}
    web = {e["key"]: e for e in _svc(bp, "medbridge-review-web")["envVars"]}
    return api, web


def test_same_origin_mode_is_set_in_the_blueprint():
    bp = _bp()
    api, web = _modes(bp)
    assert api["SAAS_COOKIE_SAMESITE"] == {"key": "SAAS_COOKIE_SAMESITE", "value": "strict"}
    assert web["VITE_API_BASE"] == {"key": "VITE_API_BASE", "value": "/"}  # same origin, never //api or a host
    assert api["SAAS_ALLOWED_ORIGINS"].get("sync") is False  # the web origin, owner-set (same value in both modes)
    assert "value" not in api["SAAS_ALLOWED_ORIGINS"]
    for s in bp["services"]:
        assert not s.get("domains"), "no custom domain: the rewrite needs no DNS change"


def test_ci_same_origin_jobs_run_the_blueprint_values():
    """The e2e-review-samesite same-origin jobs (Chromium, Firefox, WebKit) build the web app with the
    Blueprint's VITE_API_BASE and run the API with its SAAS_COOKIE_SAMESITE, through the /api/* rewrite
    emulation, with session.spec.ts and samesite.spec.ts."""
    root = REVIEW.parent
    api, web = _modes(_bp())
    ci = yaml.safe_load((root / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8"))
    job = ci["jobs"]["e2e-review-samesite"]
    same = [m for m in job["strategy"]["matrix"]["include"] if m["layout"] == "same-origin"]
    assert sorted(m["browsers"] for m in same) == ["chromium", "firefox", "webkit"]
    steps = {st.get("name", ""): st for st in job["steps"]}
    build = next(st["run"] for n, st in steps.items() if n.startswith("Review build"))
    assert f"VITE_API_BASE=${{{{ matrix.layout == 'same-origin' && '{web['VITE_API_BASE']['value']}' ||" in build
    assert "npm run build:review" in build  # the same build command as the web service (check-bundle review)
    run = next(st["run"] for n, st in steps.items() if n.startswith("Safari same-site end-to-end"))
    assert "matrix.layout == 'same-origin' && 'samesite'" in run and "PW_BROWSERS=${{ matrix.browsers }}" in run
    pkg = (root / "frontend" / "package.json").read_text(encoding="utf-8")
    assert (
        '"test:e2e:review:samesite": "cross-env REVIEW_E2E_RESET=1 REVIEW_E2E_SAME_ORIGIN=1 playwright test -c playwright.review.config.ts session.spec.ts samesite.spec.ts"' in pkg
    )
    cfg = (root / "frontend" / "playwright.review.config.ts").read_text(encoding="utf-8")
    assert f'...(REVIEW_SAME_ORIGIN ? {{ SAAS_COOKIE_SAMESITE: "{api["SAAS_COOKIE_SAMESITE"]["value"]}" }} : {{}})' in cfg
    assert "retries: 0" in cfg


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
    assert env["SAAS_REWRITE_PROXIES"]["value"] == "74.220.48.0/20"  # Render outbound (static-site rewrite)
    for f in ("docker/saas-api.Dockerfile", "scripts/review-local-api.sh"):
        text = (REVIEW.parent / f).read_text(encoding="utf-8")
        assert "--forwarded-allow-ips" not in text and "--no-proxy-headers" in text, f
