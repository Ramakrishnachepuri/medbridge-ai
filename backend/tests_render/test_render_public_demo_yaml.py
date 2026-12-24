"""render.public-demo.yaml guard (M14 public demo, owner 2026-12-23): the medbridge-demo static site is free,
has no route to any API, no secret, the build the repo defines, noindex, a CSP that connects to its own origin
only (the same policy as the page's meta tag), and is not one of the other Blueprints' services.

Run: python -m pytest tests_render -v   (needs only pyyaml + pytest)
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
DEMO = ROOT / "render.public-demo.yaml"
PAID_KEYS = {"plan", "preDeployCommand", "disk", "disks", "scaling", "numInstances", "readReplicas", "highAvailability"}


@pytest.fixture(scope="module")
def svc() -> dict:
    data = yaml.safe_load(DEMO.read_text(encoding="utf-8"))
    services = data["services"]
    assert len(services) == 1 and "databases" not in data
    return services[0]


def test_free_static_site_named_medbridge_demo(svc: dict) -> None:
    assert svc["type"] == "web" and svc["runtime"] == "static" and svc["name"] == "medbridge-demo"
    assert not PAID_KEYS & set(svc), "a static site needs no plan or paid keys"
    assert svc["branch"] in ("saas-m14-demo", "saas-m14")
    assert svc["pullRequestPreviewsEnabled"] is False


def test_build_is_the_public_demo_build(svc: dict) -> None:
    assert svc["rootDir"] == "frontend"
    assert svc["buildCommand"] == "npm ci && npm run build:public-demo"
    assert svc["staticPublishPath"] == "./dist-public-demo"
    scripts = json.loads((ROOT / "frontend" / "package.json").read_text(encoding="utf-8"))["scripts"]
    assert "--outDir dist-public-demo" in scripts["build:public-demo"]
    assert "check-public-demo.mjs dist-public-demo" in scripts["build:public-demo"]
    assert [e["key"] for e in svc["envVars"]] == ["NODE_VERSION"], "no secret, no API address"


def test_no_route_to_any_api_and_spa_rewrite(svc: dict) -> None:
    routes = svc["routes"]
    assert routes == [{"type": "rewrite", "source": "/*", "destination": "/index.html"}]
    text = DEMO.read_text(encoding="utf-8")
    body = "\n".join(line for line in text.splitlines() if not line.lstrip().startswith("#"))
    assert "/api" not in body and "onrender.com" not in body and "rsprsai.com" not in body


def _headers(svc: dict) -> dict[tuple[str, str], str]:
    return {(h["path"], h["name"]): h["value"] for h in svc["headers"]}


def test_headers_noindex_security_and_csp(svc: dict) -> None:
    h = _headers(svc)
    assert h[("/*", "X-Robots-Tag")] == "noindex, nofollow, noarchive"
    assert h[("/*", "X-Frame-Options")] == "DENY"
    assert h[("/*", "X-Content-Type-Options")] == "nosniff"
    assert h[("/*", "Referrer-Policy")] == "no-referrer"
    csp = h[("/*", "Content-Security-Policy")]
    d = {p.split()[0]: p.split()[1:] for p in csp.split("; ")}
    assert d["connect-src"] == ["'self'"]
    assert d["worker-src"] == ["'self'", "blob:"]
    assert "'wasm-unsafe-eval'" in d["script-src"]
    assert d["frame-ancestors"] == ["'none'"]
    assert not re.search(r"https?:|unsafe-inline|'unsafe-eval'", csp)
    # the same policy as the page's meta tag (src/build/publicDemo.ts), plus frame-ancestors
    src = (ROOT / "frontend" / "src" / "build" / "publicDemo.ts").read_text(encoding="utf-8")
    for k, v in d.items():
        if k != "frame-ancestors":
            assert f'["{k}", [' in src, k
            for token in v:
                assert f'"{token}"' in src, (k, token)
    assert h[("/assets/*", "Cache-Control")] == "public, max-age=31536000, immutable"
    assert h[("/", "Cache-Control")] == "no-cache"


def test_not_another_blueprints_service() -> None:
    for f in ("render.yaml", "render.production.yaml", "render.review.yaml"):
        p = ROOT / f
        if p.is_file():
            names = [s["name"] for s in (yaml.safe_load(p.read_text(encoding="utf-8")) or {}).get("services", [])]
            assert "medbridge-demo" not in names, f
