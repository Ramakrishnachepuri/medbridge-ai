"""render.review.yaml guard (M3): the review Blueprint stays $0, holds no secret values, keeps the
settings the review relies on, and is not the production Blueprint (render.yaml).

Run: python -m pytest tests_render -v   (needs only pyyaml + pytest)
"""

from __future__ import annotations

from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
REVIEW = ROOT / "render.review.yaml"
PROD = ROOT / "render.yaml"

# Keys that only exist on paid Render plans, or that add billable resources.
PAID_KEYS = {"preDeployCommand", "disk", "disks", "scaling", "numInstances", "readReplicas", "highAvailability", "maxShutdownDelaySeconds"}
SECRET_WORDS = ("SECRET", "KEY", "TOKEN", "PASSWORD", "PASSPHRASE", "DATABASE_URL")


@pytest.fixture(scope="module")
def bp() -> dict:
    assert REVIEW.is_file(), "render.review.yaml is missing at the repo root"
    data = yaml.safe_load(REVIEW.read_text(encoding="utf-8"))
    assert isinstance(data, dict)
    return data


def _walk(node, path=""):
    if isinstance(node, dict):
        for k, v in node.items():
            yield f"{path}.{k}" if path else str(k), k, v
            yield from _walk(v, f"{path}.{k}" if path else str(k))
    elif isinstance(node, list):
        for i, v in enumerate(node):
            yield from _walk(v, f"{path}[{i}]")


def _services(bp):
    return bp.get("services") or []


def _api(bp):
    return next(s for s in _services(bp) if s["name"] == "medbridge-review-api")


def _web(bp):
    return next(s for s in _services(bp) if s["name"] == "medbridge-review-web")


def _env(svc) -> dict:
    return {e["key"]: e for e in svc.get("envVars") or []}


def test_every_plan_is_free(bp):
    resources = list(_services(bp)) + list(bp.get("databases") or [])
    assert resources, "no resources"
    for r in resources:
        if r.get("runtime") == "static":
            assert r.get("plan", "free") == "free", r["name"]  # static sites are free and take no plan
        else:
            assert r.get("plan") == "free", f"{r['name']}: plan must be free, got {r.get('plan')!r}"
    plans = [v for _, k, v in _walk(bp) if k == "plan"]
    assert plans and all(p == "free" for p in plans), plans


def test_no_paid_only_keys(bp):
    found = sorted({p for p, k, _ in _walk(bp) if k in PAID_KEYS})
    assert not found, f"paid-only keys present: {found}"


def test_only_expected_resources(bp):
    assert sorted(s["name"] for s in _services(bp)) == ["medbridge-review-api", "medbridge-review-web"]
    assert [d["name"] for d in bp["databases"]] == ["medbridge-review-db"]
    assert all(s["type"] == "web" for s in _services(bp)), "no workers, cron jobs or private services (not free)"


def test_previews_off_and_manual_deploys(bp):
    raw = REVIEW.read_text(encoding="utf-8")
    assert bp["previews"]["generation"] == "off"
    assert 'generation: "off"' in raw, 'previews.generation must be the quoted string "off" (YAML 1.1 reads bare off as false)'
    for s in _services(bp):
        assert s.get("autoDeployTrigger") == "off", s["name"]
        assert s.get("branch") == "saas-review", s["name"]


def test_database_pinned_and_free(bp):
    db = bp["databases"][0]
    assert db["plan"] == "free"
    assert str(db["postgresMajorVersion"]) == "16"
    assert isinstance(db["postgresMajorVersion"], str), "quote the version"
    assert db["region"] == _api(bp)["region"], "API and DB in one region (private network)"


def test_database_external_access_closed(bp):
    """Owner requirement: no access to the review DB from the internet by default. An empty list blocks
    every external connection (Render). Manual backups open only the owner's own /32, temporarily, in
    the dashboard (docs/handover/REVIEW-BACKUPS.md); a Blueprint sync closes it again."""
    db = bp["databases"][0]
    assert "ipAllowList" in db, "ipAllowList must be present: omitting it means 'allow every IP' on Render"
    assert db["ipAllowList"] == [], f"review DB ipAllowList must be [] (closed), got {db['ipAllowList']!r}"
    assert "ipAllowList: []" in REVIEW.read_text(encoding="utf-8")
    for s in _services(bp):
        assert "ipAllowList" not in s, "web services take no ipAllowList on free plans (Scale plan feature)"


def test_api_database_connection_requires_tls(bp):
    api = _env(_api(bp))
    assert api["SAAS_DB_SSLMODE"]["value"] in ("require", "verify-ca", "verify-full")
    assert api["SAAS_DB_SSLMODE"]["value"] == "require", "Render internal TLS uses self-signed certificates: require, not verify-*"


def test_migrations_run_in_start_command(bp):
    api = _api(bp)
    start = " ".join(api["startCommand"].split())
    assert "preDeployCommand" not in api
    i_mig, i_boot, i_uv = start.index("medbridge.saas.migrate --seed"), start.index("medbridge.saas.review bootstrap"), start.index("uvicorn")
    assert i_mig < i_boot < i_uv
    assert "--workers 1" in start and "$PORT" in start
    assert api["healthCheckPath"] == "/api/v2/health"


def test_secrets_are_generated_or_entered_never_written(bp):
    for svc in _services(bp):
        for key, e in _env(svc).items():
            if any(w in key for w in SECRET_WORDS) and key != "SAAS_DATABASE_URL":
                assert "value" not in e, f"{svc['name']}.{key} has a literal value"
                assert e.get("generateValue") is True or e.get("sync") is False, f"{svc['name']}.{key}"
    api = _env(_api(bp))
    for k in ("SAAS_JWT_SECRET", "SAAS_TOTP_KEY", "SAAS_FIELD_KEY"):
        assert api[k].get("generateValue") is True, k
    for k in ("SAAS_ALLOWED_ORIGINS", "REVIEW_BOOTSTRAP_TOKEN"):
        assert api[k].get("sync") is False, k
    assert api["SAAS_DATABASE_URL"]["fromDatabase"] == {"name": "medbridge-review-db", "property": "connectionString"}
    # M9 S15: same origin ("/"), a fixed value in the file, not an address someone types
    assert _env(_web(bp))["VITE_API_BASE"] == {"key": "VITE_API_BASE", "value": "/"}


def test_review_settings(bp):
    api = _env(_api(bp))
    assert api["SAAS_ENV"]["value"] == "review"
    assert api["SAAS_ROBOTS"]["value"] == "noindex"
    assert api["AUTH_PROVIDER"]["value"] == "local"
    assert api["SAAS_COOKIE_SAMESITE"]["value"] == "strict"  # M9 S15: one site (the /api/* rewrite)
    for k in ("SAAS_TRANSCRIBER", "SAAS_NOTE_PROVIDER"):
        assert api[k]["value"] == "mock", "review uses self-hosted adapters only, no external AI"
    assert "GROQ_API_KEY" not in api and "OPENAI_API_KEY" not in api and "GEMINI_API_KEY" not in api
    web = _web(bp)
    assert _env(web)["VITE_REVIEW_ENV"]["value"] == "1"
    assert "build:review" in web["buildCommand"] and web["staticPublishPath"] == "./dist-review"
    headers = {(h["path"], h["name"]): h["value"] for h in web["headers"]}
    assert "noindex" in headers[("/*", "X-Robots-Tag")]
    assert headers[("/*", "X-Frame-Options")] == "DENY"


REVIEW_PERMISSIONS_POLICY = "camera=(self), geolocation=(), microphone=(self), payment=()"


def test_review_permissions_policy_allows_camera_on_this_site_only(bp):
    """Owner approval 2026-12-17 (DEC-4): the review web site allows the computer camera for itself
    (camera=(self)); geolocation, microphone and payment are exactly as before."""
    headers = {(h["path"], h["name"]): h["value"] for h in _web(bp)["headers"]}
    assert headers[("/*", "Permissions-Policy")] == REVIEW_PERMISSIONS_POLICY
    pp = [h for h in _web(bp)["headers"] if h["name"].lower() == "permissions-policy"]
    assert len(pp) == 1, "one Permissions-Policy header on the review web service"
    assert not any(h["name"].lower() == "permissions-policy" for h in _api(bp).get("headers") or [])


def test_production_blueprint_has_no_camera_header():
    """The production Blueprint (render.yaml) is untouched by the review camera change."""
    raw = PROD.read_text(encoding="utf-8").lower()
    assert "permissions-policy" not in raw and "camera=" not in raw


def test_review_differs_from_production(bp):
    prod = yaml.safe_load(PROD.read_text(encoding="utf-8"))
    assert REVIEW.read_bytes() != PROD.read_bytes()
    prod_names = {s["name"] for s in prod.get("services") or []} | {d["name"] for d in prod.get("databases") or []}
    review_names = {s["name"] for s in _services(bp)} | {d["name"] for d in bp["databases"]}
    assert not prod_names & review_names, f"review reuses production names: {prod_names & review_names}"
    assert all(s.get("branch") != "main" for s in _services(bp)), "review never deploys main"
    assert all(s.get("branch") == "main" for s in prod.get("services") or []), "production Blueprint unchanged (deploys main)"
    assert "medbridge.hosted.app:app" in " ".join(s.get("startCommand", "") for s in prod["services"])  # production is the v1 hosted API


def test_review_has_no_production_pointers(bp):
    """Nothing in the review Blueprint names a production host, service, origin or key."""
    raw = REVIEW.read_text(encoding="utf-8").lower()
    for word in ("rsprsai", "github.io", "netlify", "f8n7", "medbridge-api.", "medbridge-api ", "upstash"):
        assert word not in raw, f"production pointer {word!r} in render.review.yaml"
    prod = yaml.safe_load(PROD.read_text(encoding="utf-8"))
    prod_keys = {e["key"] for s in prod.get("services") or [] for e in s.get("envVars") or []}
    review_keys = {e["key"] for s in _services(bp) for e in s.get("envVars") or []}
    shared = prod_keys & review_keys
    assert shared <= {"PYTHON_VERSION", "NODE_VERSION"}, f"review reuses production variables: {sorted(shared)}"
    for s in _services(bp):
        assert not s.get("domains"), "no custom domains on review (production owns medbridge.rsprsai.com)"
