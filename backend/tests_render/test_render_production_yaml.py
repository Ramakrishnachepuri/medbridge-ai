"""render.production.yaml guard (M10 final, track PROD): the production Blueprint stays $0, holds no secret value,
keeps every switch OFF, cannot deploy by itself, and can never touch the live v1.1.1 API (render.yaml) or the
review services (render.review.yaml).

Run: python -m pytest tests_render -v   (needs only pyyaml + pytest)
"""

from __future__ import annotations

import base64
import os
import re
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
PROD_BP = ROOT / "render.production.yaml"
V1 = ROOT / "render.yaml"
REVIEW = ROOT / "render.review.yaml"

PAID_KEYS = {"preDeployCommand", "disk", "disks", "scaling", "numInstances", "readReplicas", "highAvailability", "maxShutdownDelaySeconds"}
SECRET_WORDS = ("SECRET", "KEY", "TOKEN", "PASSWORD", "PASSPHRASE", "DATABASE_URL")
FLAGS_OFF = {
    "SAAS_FLAG_PUBLIC_REGISTRATION": "off",
    "SAAS_FLAG_GOOGLE_SIGNIN": "off",
    "SAAS_FLAG_PASSKEYS": "off",
    "SAAS_FLAG_GOOGLE_CALENDAR": "off",
    "SAAS_FLAG_REAL_PATIENT_ONBOARDING": "off",
    "SAAS_EMAIL_SENDER": "none",
    "SAAS_FLAG_GOOGLE_MEET": "off",
    "SAAS_VIDEO_FALLBACK": "none",
    "SAAS_FLAG_RX_PATIENT_NOTIFY": "off",
    "SAAS_FLAG_EMAIL_NOTIFICATIONS": "off",
    "SAAS_FLAG_RX_PUBLIC_VERIFY": "off",
    "SAAS_FLAG_RESEND_WEBHOOKS": "off",
    "PROD_VERIFICATION_ACCOUNTS": "off",
    # UAT fix track C (D5 extension, owner approved 2026-12-19): the verification write window, pinned off
    "PROD_VERIFICATION_WRITES": "off",
}
PP = "camera=(self), geolocation=(), microphone=(self), payment=()"


def _load(p: Path) -> dict:
    data = yaml.safe_load(p.read_text(encoding="utf-8"))
    assert isinstance(data, dict)
    return data


@pytest.fixture(scope="module")
def bp() -> dict:
    assert PROD_BP.is_file(), "render.production.yaml is missing at the repo root"
    return _load(PROD_BP)


def _walk(node, path=""):
    if isinstance(node, dict):
        for k, v in node.items():
            p = f"{path}.{k}" if path else str(k)
            yield p, k, v
            yield from _walk(v, p)
    elif isinstance(node, list):
        for i, v in enumerate(node):
            yield from _walk(v, f"{path}[{i}]")


def _svc(bp, name):
    return next(s for s in bp["services"] if s["name"] == name)


def _env(svc) -> dict:
    return {e["key"]: e for e in svc.get("envVars") or []}


def _hdr(web) -> dict:
    return {(h["path"], h["name"]): h["value"] for h in web.get("headers") or []}


def test_separate_service_names_never_the_live_or_review_ones(bp):
    names = sorted(s["name"] for s in bp["services"])
    assert names == ["medbridge-saas-api", "medbridge-web"]
    taken = {s["name"] for s in _load(V1)["services"]} | {s["name"] for s in _load(REVIEW)["services"]} | {d["name"] for d in _load(REVIEW).get("databases") or []}
    assert taken & set(names) == set(), "a production service would take over a live or review service"
    assert "medbridge-api" in taken and "medbridge-review-api" in taken


def test_no_database_and_no_custom_domain_in_the_blueprint(bp):
    assert "databases" not in bp, "production data lives in Neon Free, not Render free Postgres (30-day expiry, no backups)"
    assert not [p for p, k, _ in _walk(bp) if k in ("domains", "domain")], "the custom domain is added by hand at cutover step C5"


def test_every_plan_free_and_no_paid_keys(bp):
    api = _svc(bp, "medbridge-saas-api")
    assert api["plan"] == "free"
    assert _svc(bp, "medbridge-web").get("plan", "free") == "free"
    assert not sorted({p for p, k, _ in _walk(bp) if k in PAID_KEYS})
    assert bp["previews"]["generation"] == "off"
    assert all(s["type"] == "web" for s in bp["services"])


def test_manual_deploys_only_from_the_placeholder_branch(bp):
    for s in bp["services"]:
        assert s["autoDeployTrigger"] == "off", s["name"]
        assert s["branch"] == "saas-production", s["name"]
    assert "autoDeploy" not in {k for _, k, _ in _walk(bp)}


def test_start_command_migrates_without_seed_or_review_bootstrap(bp):
    api = _svc(bp, "medbridge-saas-api")
    cmd = " ".join(api["startCommand"].split())
    assert "python -m medbridge.saas.migrate &&" in cmd
    assert "--seed" not in cmd and "review" not in cmd
    assert "--no-proxy-headers" in cmd and "--forwarded-allow-ips" not in cmd and "--workers 1" in cmd


def test_no_http_health_check_so_neon_can_scale_to_zero(bp):
    api = _svc(bp, "medbridge-saas-api")
    assert "healthCheckPath" not in api, "an HTTP health check reads the database every few seconds and keeps Neon awake"


def test_no_secret_values_and_new_keys(bp):
    for s in bp["services"]:
        for e in s.get("envVars") or []:
            k = e["key"]
            if any(w in k.replace("PASSKEYS", "") for w in SECRET_WORDS):  # the passkeys switch is not a key
                assert "value" not in e, f"{s['name']}: {k} must not carry a value"
                assert e.get("generateValue") is True or e.get("sync") is False, k
    env = _env(_svc(bp, "medbridge-saas-api"))
    for k in ("SAAS_JWT_SECRET", "SAAS_TOTP_KEY", "SAAS_FIELD_KEY"):
        assert env[k].get("generateValue") is True, k
    assert env["SAAS_DATABASE_URL"].get("sync") is False
    assert "REVIEW_BOOTSTRAP_TOKEN" not in env and "GEMINI_API_KEY" not in env and "RESEND_API_KEY" not in env


def test_production_settings(bp):
    env = {k: e.get("value") for k, e in _env(_svc(bp, "medbridge-saas-api")).items()}
    assert env["SAAS_ENV"] == "prod"
    assert env["SAAS_DB_SSLMODE"] == "verify-full"
    assert env["SAAS_COOKIE_SAMESITE"] == "strict"
    assert env["SAAS_ALLOWED_ORIGINS"] == "https://medbridge.rsprsai.com"
    assert env["SAAS_ROBOTS"] == "noindex"
    assert env["SAAS_NOTE_FALLBACK"] == "none"
    assert env["SAAS_TRUSTED_PROXIES"] == "10.0.0.0/8,127.0.0.1/32" and env["SAAS_CLIENT_IP_HEADER"] == "true-client-ip"


def test_every_switch_off(bp):
    env = {k: e.get("value") for k, e in _env(_svc(bp, "medbridge-saas-api")).items()}
    for k, want in FLAGS_OFF.items():
        assert env.get(k) == want, f"{k} must be {want}"
    assert not [k for k in env if k.startswith("SAAS_GOOGLE") or k.startswith("SAAS_WEBAUTHN") or k == "SAAS_PUBLIC_REGISTRATION_APPROVAL"]


def test_every_switch_flags_py_reads_is_pinned_off(bp):
    """A switch added to flags.py later must be pinned off here too: the Blueprint never relies on a default.
    Read from the source text (this job installs no API dependencies)."""
    src = (ROOT / "backend/medbridge/saas/flags.py").read_text()
    switches = set(re.findall(r'_bool\("([A-Z_]+)"\)', src)) | {"SAAS_FLAG_PUBLIC_REGISTRATION", "SAAS_EMAIL_SENDER", "SAAS_VIDEO_FALLBACK"}
    assert {"SAAS_FLAG_GOOGLE_MEET", "SAAS_FLAG_RESEND_WEBHOOKS", "SAAS_FLAG_REAL_PATIENT_ONBOARDING", "PROD_VERIFICATION_ACCOUNTS"} <= switches
    assert switches <= set(FLAGS_OFF), f"not pinned off in FLAGS_OFF: {sorted(switches - set(FLAGS_OFF))}"
    env = {k: e.get("value") for k, e in _env(_svc(bp, "medbridge-saas-api")).items()}
    assert {k: env.get(k) for k in switches} == {k: FLAGS_OFF[k] for k in switches}


def test_auth_provider_is_the_first_party_local_sign_in(bp):
    """PROD-B1 built: the approved design runs AUTH_PROVIDER=local (MedBridge's own sign-in), guarded on prod by
    prod_guard.py. D5 stays off."""
    env = {k: e.get("value") for k, e in _env(_svc(bp, "medbridge-saas-api")).items()}
    assert env["AUTH_PROVIDER"] == "local"
    assert env["PROD_VERIFICATION_ACCOUNTS"] == "off"


def test_flags_from_the_blueprint_load_all_off_in_prod(bp, monkeypatch):
    from medbridge.saas import flags

    for k in list(os.environ):
        if k.startswith("SAAS_") or k in ("RESEND_API_KEY",):
            monkeypatch.delenv(k, raising=False)
    for e in _svc(bp, "medbridge-saas-api")["envVars"]:
        if "value" in e:
            monkeypatch.setenv(e["key"], str(e["value"]))
    f = flags.load("prod")
    assert f.registration == "off" and f.email_sender == "none"
    assert not (f.google_signin or f.passkeys or f.google_calendar or f.accounts or f.email)
    assert not (f.google_meet or f.rx_patient_notify or f.email_notifications or f.rx_public_verify or f.resend_webhooks or f.verification_accounts or f.real_patient_onboarding)
    assert f.video_fallback == "none"
    view = f.public_view()
    assert view["registration"] == "off" and view["google"]["client_id"] is None
    # access fix: signing in to an EXISTING account works on production with registration off; creating a
    # patient or family account does not (real patient onboarding off); no reset by email (no sender)
    assert view["password_sign_in"] is True and f.sign_in and not f.patient_accounts
    assert view["password_reset"] is False and view["patient_onboarding"] is False


# The two checks that start the API's production check with these Blueprint values import the API (auth,
# secretbox, starlette) and so live in tests_saas/test_prod_blueprint_api.py, where its requirements are installed.


def test_prod_refuses_weak_keys_for_the_local_provider():
    from medbridge.saas.settings import SaasSettings

    k = base64.b64encode(os.urandom(32)).decode()
    k2 = base64.b64encode(os.urandom(32)).decode()
    with pytest.raises(ValueError, match="production start refused.*SAAS_JWT_SECRET has too little variety"):
        SaasSettings(database_url="postgresql://x@h/db", env="prod", jwt_secret="x" * 40, auth_provider="local", totp_key_b64=k, field_key_b64=k2)


def test_web_build_is_the_production_bundle_one_site(bp):
    web = _svc(bp, "medbridge-web")
    assert web["runtime"] == "static" and web["rootDir"] == "frontend"
    assert web["buildCommand"] == "npm ci && npm run build:demo" and web["staticPublishPath"] == "./dist-demo"
    env = {e["key"]: e.get("value") for e in web["envVars"]}
    assert env["VITE_API_BASE"] == "/"
    assert "VITE_REVIEW_ENV" not in env and "VITE_DEMO_ENV" not in env


def test_web_security_headers(bp):
    h = _hdr(_svc(bp, "medbridge-web"))
    assert h[("/*", "X-Frame-Options")] == "DENY"
    assert h[("/*", "X-Content-Type-Options")] == "nosniff"
    assert h[("/*", "Referrer-Policy")] == "no-referrer"
    assert h[("/*", "Strict-Transport-Security")].startswith("max-age=31536000")
    assert h[("/*", "Permissions-Policy")] == PP  # owner DEC-4 2026-12-17: camera=(self)
    assert h[("/*", "Cross-Origin-Opener-Policy")] == "same-origin"
    assert h[("/*", "X-Robots-Tag")] == "noindex, nofollow, noarchive"
    assert h[("/assets/*", "Cache-Control")] == "public, max-age=31536000, immutable"
    assert h[("/*.html", "Cache-Control")] == "no-cache" and h[("/", "Cache-Control")] == "no-cache" and h[("/sw.js", "Cache-Control")] == "no-cache"
    assert h[("/records/", "Cache-Control")] == h[("/records", "Cache-Control")] == "no-cache"  # D1 (2026-12-20): the v1.1.1 page is always revalidated


def test_csp_header_only_adds_what_the_meta_policy_cannot_and_never_loosens_it(bp):
    csp = _hdr(_svc(bp, "medbridge-web"))[("/*", "Content-Security-Policy")]
    parts = {d.split()[0]: d.split()[1:] for d in (x.strip() for x in csp.split(";")) if d}
    assert parts["frame-ancestors"] == ["'none'"]
    meta = (ROOT / "frontend/src/build/csp.ts").read_text(encoding="utf-8")
    for d, v in parts.items():
        if d == "frame-ancestors":
            continue  # ignored in a <meta> policy, so it can live only in the header
        assert f'["{d}", [{", ".join(chr(34) + x + chr(34) for x in v)}]]' in meta, f"{d} {v} must match the meta policy in src/build/csp.ts"
    assert not {"default-src", "script-src", "connect-src", "style-src", "img-src"} & set(parts), "the header must not duplicate (and so narrow) the meta directives"
    assert "unsafe" not in csp


def test_routes_one_site(bp):
    routes = _svc(bp, "medbridge-web")["routes"]
    assert routes[0] == {"type": "rewrite", "source": "/api/*", "destination": "https://medbridge-saas-api.onrender.com/api/*"}
    assert all(r["type"] == "rewrite" for r in routes), "redirects would leave the one origin"
    assert {r["source"]: r["destination"] for r in routes[1:]} == {
        "/patient/*": "/patient.html",
        "/family/*": "/family.html",
        "/doctor/*": "/doctor.html",
        "/admin/*": "/admin.html",
        # owner decision D1 (replaced 2026-12-20): the v1.1.1 app at its unlisted page on this origin
        "/records": "/records/index.html",
        "/records/*": "/records/index.html",
    }


def test_live_v1_blueprint_untouched():
    v1 = _load(V1)
    s = v1["services"][0]
    assert [x["name"] for x in v1["services"]] == ["medbridge-api"] and s["branch"] == "main" and s["healthCheckPath"] == "/api/v1/health"
