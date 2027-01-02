"""M9 (booking "Failed to fetch" RCA): every header and method the web app really sends must pass the
API's CORS preflight, on every route family, with the web site and the API on different origins.

The review deployment serves the web app (medbridge-review-web) and the API (medbridge-review-api) on
different origins, so the browser sends an OPTIONS preflight before any request with a non-simple
header. c6c460a sent Idempotency-Key on book/rebook (and refunds) but the API's allow_headers lacked it,
so Chrome refused the POST before it left the browser ("Failed to fetch"; nothing in the API logs).

The header names and the (method, path) pairs are read from the frontend sources, not typed here, so a
new header or method added to a client without a matching CORS rule fails this test.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

from .test_review_env import SITE, rclient  # noqa: F401  (fixture: review-mode API with SITE allowed)

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "frontend" / "src" / "saas"
CLIENTS = sorted(p for p in SRC.rglob("*.ts") if not p.name.endswith(".test.ts") and ("fetch(" in p.read_text() or p.name == "http.ts"))
# UAT QA D6: the (method, path) calls are read from every client module, not only the ones that call fetch()
# themselves; messaging/api.ts and records/api.ts send PATCH through a shared transport and were never scanned.
CALLERS = sorted(p for p in SRC.rglob("*.ts") if not p.name.endswith(".test.ts"))
HEADER_RES = [
    re.compile(r'"([A-Z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)+)"\s*:'),  # { "X-MB-Tenant": t }
    re.compile(r"\bh\.([A-Z][A-Za-z0-9]+)\s*="),  # h.Authorization = ...
    re.compile(r'\bh\["([A-Za-z0-9-]+)"\]\s*='),  # h["Content-Type"] = ...
]
CALL_RE = re.compile(r'"(GET|POST|PUT|DELETE|PATCH|HEAD)",\s*[`"](/[^`"?]*)')
TEXT_RE = re.compile(r"\.text\(`(/[^`?]*)")


def _clean(path: str) -> str:
    path = re.sub(r"\$\{[^}]*\}", "x", path)
    return path.split("${", 1)[0]  # a nested template (query string helper) ends the path


def _scan() -> tuple[set[str], set[tuple[str, str]]]:
    headers: set[str] = set()
    calls: set[tuple[str, str]] = set()
    # WS4: headers are read from every client module (api.ts) too; records/api.ts sends X-MB-Meta and X-MB-Query through the
    # shared transport and was never scanned, so a cross-origin upload failed at the preflight ("couldn't reach").
    for p in sorted(set(CLIENTS) | {c for c in CALLERS if c.name.lower().endswith("api.ts")}):
        s = p.read_text()
        for rx in HEADER_RES:
            headers.update(rx.findall(s))
    for p in CALLERS:
        s = p.read_text()
        for m, path in CALL_RE.findall(s):
            calls.add((m, _clean(path)))
        for path in TEXT_RE.findall(s):
            calls.add(("GET", _clean(path)))
    return headers, calls


def test_scan_finds_the_clients_and_known_headers():
    headers, calls = _scan()
    assert any(p.name == "http.ts" and p.parent.name == "patient" for p in CLIENTS)
    # the scan must keep seeing what we know is sent; if a refactor hides them, fix the scan, not this list
    assert {"Authorization", "Content-Type", "X-MB-Tenant", "X-MB-CSRF", "Idempotency-Key"} <= headers, headers
    assert ("POST", "/patient/x/appointments") in calls and ("POST", "/patient/appointments/x/rebook") in calls
    assert ("POST", "/patient/appointments/x/cancel") in calls
    # UAT QA D6: the PATCH calls sent through shared transports are seen too
    assert ("PATCH", "/doctor/messaging-settings") in calls and ("PATCH", "/documents/x") in calls, sorted(c for c in calls if c[0] == "PATCH")
    families = {c[1].split("/")[1] for c in calls}
    assert {"auth", "me", "patient", "patients", "admin", "directory", "workspaces", "consents"} <= families, families


def test_every_frontend_header_and_method_passes_preflight(rclient):  # noqa: F811
    headers, calls = _scan()
    req_headers = ",".join(sorted(h.lower() for h in headers))
    refused = []
    for method, path in sorted(calls):
        r = rclient.options(f"/api/v2{path}", headers={"Origin": SITE, "Access-Control-Request-Method": method, "Access-Control-Request-Headers": req_headers})
        if r.status_code != 200 or r.headers.get("access-control-allow-origin") != SITE:
            refused.append((method, path, r.status_code, r.text[:80]))
    assert refused == [], f"preflight refused for headers [{req_headers}]: {refused}"


@pytest.mark.parametrize("header", ["idempotency-key", "x-mb-tenant", "x-mb-csrf", "authorization", "content-type"])
def test_each_header_alone_on_booking(rclient, header):  # noqa: F811
    for path in ("/api/v2/patient/p1/appointments", "/api/v2/patient/appointments/a1/rebook", "/api/v2/admin/payments/x/refund"):
        r = rclient.options(path, headers={"Origin": SITE, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": header})
        assert r.status_code == 200, (path, header, r.status_code, r.text)


def test_unknown_headers_methods_and_origins_stay_refused(rclient):  # noqa: F811
    base = {"Origin": SITE, "Access-Control-Request-Method": "POST"}
    assert rclient.options("/api/v2/patient/p1/appointments", headers={**base, "Access-Control-Request-Headers": "x-evil"}).status_code == 400
    # UAT QA D6: PATCH is sent by the web app (messaging settings, folders, documents), so it is allowed now; a method
    # the web app never sends stays refused
    for method in ("TRACE", "CONNECT"):
        assert rclient.options("/api/v2/patient/p1/appointments", headers={"Origin": SITE, "Access-Control-Request-Method": method}).status_code == 400, method
    bad = rclient.options("/api/v2/patient/p1/appointments", headers={**base, "Origin": "https://evil.example", "Access-Control-Request-Headers": "idempotency-key"})
    assert "access-control-allow-origin" not in bad.headers


def test_review_api_hides_schema_and_pins_https(rclient):  # noqa: F811
    """M9 (tracker 11): no public /openapi.json or docs on review; HSTS on every API response."""
    for path in ("/openapi.json", "/api/v2/docs", "/redoc"):
        assert rclient.get(path).status_code == 404, path
    h = rclient.get("/api/v2/health").headers
    assert h["strict-transport-security"] == "max-age=31536000"
    assert h["x-content-type-options"] == "nosniff" and h["x-frame-options"] == "DENY" and h["referrer-policy"] == "no-referrer"
    assert "default-src 'none'" in h["content-security-policy"] and h["cache-control"] == "no-store"
