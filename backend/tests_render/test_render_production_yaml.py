"""render.production.yaml guard (M10 final, track PROD): the production Blueprint stays $0, holds no secret value,
keeps every switch OFF (Google sign-in is owner-set, sync: false, M13), cannot deploy by itself, and can never touch the live v1.1.1 API (render.yaml) or the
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
    "SAAS_FLAG_PASSKEYS": "off",
    "SAAS_FLAG_GOOGLE_CALENDAR": "off",
    "SAAS_FLAG_REAL_PATIENT_ONBOARDING": "off",
    "SAAS_FLAG_GOOGLE_MEET": "off",
    "SAAS_VIDEO_FALLBACK": "none",
    "SAAS_FLAG_RX_PATIENT_NOTIFY": "off",
    "SAAS_FLAG_EMAIL_NOTIFICATIONS": "off",
    "SAAS_FLAG_RX_PUBLIC_VERIFY": "off",
    "SAAS_FLAG_RESEND_WEBHOOKS": "off",
    # P4.3: Platform Admin test-data deletion and retention sweep, pinned off
    "SAAS_FLAG_ADMIN_DELETION": "off",
    # GAPS: real-user account deletion with a grace period, and the retention job runner, pinned off
    "SAAS_FLAG_ACCOUNT_DELETION": "off",
    "SAAS_FLAG_JOB_SCHEDULER": "off",
    "PROD_VERIFICATION_ACCOUNTS": "off",
    # UAT fix track C (D5 extension, owner approved 2026-12-19): the verification write window, pinned off
    "PROD_VERIFICATION_WRITES": "off",
    # M12 (owner rule): Work with Us and Partner with Us application forms, pinned off
    "SAAS_FLAG_DOCTOR_APPLICATIONS": "off",
    "SAAS_FLAG_CLINIC_APPLICATIONS": "off",
    # M13 (owner rule): Google-first doctor and clinic onboarding, pinned off
    "SAAS_FLAG_PROFESSIONAL_ONBOARDING": "off",
    # M14 (owner rule): the allow-listed patient sign-up test window, pinned off
    "SAAS_FLAG_PATIENT_SIGNUP_TEST": "off",
    # M15 (owner rule): the invite-only pilot, pinned off (the owner turns it on in the dashboard, Save only)
    "SAAS_FLAG_INVITE_PILOT": "off",
    # open pilot (owner, 2026-12-27): anyone may sign up while it is on; pinned off (dashboard, Save only)
    "SAAS_FLAG_OPEN_PILOT": "off",
    # pilot email code sign-in (owner, 2026-12-27): pinned off
    "SAAS_FLAG_EMAIL_CODE_SIGNIN": "off",
    # P5.4: medicine reads (prescriptions and medicine packs), pinned off
    "SAAS_FLAG_MEDICINE_READS": "off",
    # wire-docs: document analysis (values with their source, unclear parts, 14 answers), pinned off
    "SAAS_FLAG_DOCUMENT_ANALYSIS": "off",
    # P5.5: connected medical history (timeline and trends), pinned off
    "SAAS_FLAG_CONNECTED_HISTORY": "off",
    # SEC-03 rollback safety: argon2id password writes and rehash on sign-in, pinned off until the release is stable
    "SAAS_FLAG_ARGON2_REHASH": "off",
    # P5.2 (owner approval 2026-12-28 s6): Which Doctor to Consult?, rules awaiting clinician review, pinned off
    "SAAS_FLAG_WHICH_DOCTOR": "off",
    # P5.V (owner approval 2026-12-28 s7): Voice Health Assistant, same rules awaiting clinician review, pinned off
    "SAAS_FLAG_VOICE_ASSISTANT": "off",
    # wire-ux 8.6: next-step line under each workspace tab (TE/HI await native review), pinned off
    "SAAS_FLAG_NEXT_STEPS": "off",
    # P5.L (owner rule): My Health Records library, pinned off
    "SAAS_FLAG_RECORDS_LIBRARY": "off",
    # Message a Doctor (owner rule): messaging and its email copy, pinned off
    "SAAS_FLAG_MESSAGING": "off",
    "SAAS_FLAG_MESSAGING_EMAIL": "off",
    # P5.C (owner rule): credits, real payments and referral rewards, pinned off
    "SAAS_FLAG_CREDITS": "off",
    "SAAS_FLAG_REAL_PAYMENTS": "off",
    "SAAS_FLAG_REFERRALS": "off",
    # AI model evaluation track (owner, 2026-12-29): the OpenAI model adapter, ready but disabled, pinned off
    "SAAS_FLAG_AI_OPENAI": "off",
    # ai4 (RC, 2026-12-29): hybrid emergency detection, inert in code (ACTIVATION_ALLOWED is False), pinned off
    "SAAS_FLAG_AI_HYBRID_TRIAGE": "off",
}
# M13 Blueprint fix: owner-set in Render, never pinned (a sync keeps all four together). Not a value in the yaml.
OWNER_SET = ("SAAS_FLAG_GOOGLE_SIGNIN", "SAAS_GOOGLE_SIGNIN_REDIRECT_URI", "SAAS_GOOGLE_CLIENT_ID", "SAAS_GOOGLE_CLIENT_SECRET")
# M16 (owner, 2026-12-24): the email sender is owner-set too (`sync: false`, no value); a sync reset it to none once.
OWNER_SET_EMAIL = ("SAAS_EMAIL_SENDER",)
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
    # the static-site rewrite reaches the API from Render's outbound range (finding 2026-12-21)
    assert env["SAAS_REWRITE_PROXIES"] == "74.220.48.0/20"


def test_every_switch_off(bp):
    env = {k: e.get("value") for k, e in _env(_svc(bp, "medbridge-saas-api")).items()}
    for k, want in FLAGS_OFF.items():
        assert env.get(k) == want, f"{k} must be {want}"
    assert not [k for k in env if (k.startswith("SAAS_GOOGLE") and k not in OWNER_SET) or k.startswith("SAAS_WEBAUTHN") or k == "SAAS_PUBLIC_REGISTRATION_APPROVAL"]


def test_every_switch_flags_py_reads_is_pinned_off(bp):
    """A switch added to flags.py later must be pinned off here too: the Blueprint never relies on a default.
    Read from the source text (this job installs no API dependencies)."""
    src = (ROOT / "backend/medbridge/saas/flags.py").read_text()
    switches = (set(re.findall(r'_bool\("([A-Z_]+)"\)', src)) | {"SAAS_FLAG_PUBLIC_REGISTRATION", "SAAS_VIDEO_FALLBACK"}) - set(OWNER_SET)
    assert "SAAS_EMAIL_SENDER" in src and "SAAS_EMAIL_SENDER" not in switches  # owner-set (OWNER_SET_EMAIL), checked below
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


# M12 follow-up (owner 2026-12-22 22:58 CST): Continue with Google for an owner-only test. The owner sets
# SAAS_FLAG_GOOGLE_SIGNIN=on and SAAS_GOOGLE_SIGNIN_REDIRECT_URI by hand in Render (client id and secret are
# already there). M13: those four keys are `sync: false` in the yaml (owner-set, never pinned).
OWNER_GOOGLE = {
    "SAAS_FLAG_GOOGLE_SIGNIN": "on",
    "SAAS_GOOGLE_SIGNIN_REDIRECT_URI": "https://medbridge.rsprsai.com/patient.html",
    "SAAS_GOOGLE_CLIENT_ID": "123456789012-placeholder.apps.googleusercontent.com",
    "SAAS_GOOGLE_CLIENT_SECRET": "placeholder-not-a-secret",
}


def _blueprint_env(bp, monkeypatch, **extra):
    for k in list(os.environ):
        if k.startswith("SAAS_") or k in ("RESEND_API_KEY",):
            monkeypatch.delenv(k, raising=False)
    for e in _svc(bp, "medbridge-saas-api")["envVars"]:
        if "value" in e:
            monkeypatch.setenv(e["key"], str(e["value"]))
    for k, v in extra.items():
        monkeypatch.setenv(k, v)


def test_prod_accepts_google_on_with_the_redirect_at_the_patient_page_and_everything_else_off(bp, monkeypatch):
    from medbridge.saas import flags

    _blueprint_env(bp, monkeypatch, **OWNER_GOOGLE)
    f = flags.load("prod")
    assert f.google_signin and f.google_signin_redirect_uri == "https://medbridge.rsprsai.com/patient.html"
    assert f.public_view()["google"]["mode"] == "redirect"
    # registration and real patient onboarding stay off: Google can sign in an existing account only
    assert f.registration == "off" and not f.real_patient_onboarding and not f.patient_accounts
    # the production Google endpoints, never a test issuer
    assert f.google_auth_url == flags.GOOGLE_AUTH_URL and f.google_token_url == flags.GOOGLE_TOKEN_URL and f.google_jwks_url == flags.GOOGLE_JWKS
    # the site root (the v1.1.1 app) or another host's path is refused at start-up
    for bad in ("https://medbridge.rsprsai.com/", "https://medbridge.rsprsai.com/index.html", "https://medbridge.rsprsai.com/patient.html?x=1"):
        monkeypatch.setenv("SAAS_GOOGLE_SIGNIN_REDIRECT_URI", bad)
        with pytest.raises(flags.FlagError):
            flags.load("prod")


def test_google_is_owner_set_sync_false_never_pinned_and_holds_no_value(bp):
    """M13 permanent Blueprint fix: the yaml no longer pins SAAS_FLAG_GOOGLE_SIGNIN (production has it on by the
    owner's hand). The flag, the redirect, the client id and the secret are all `sync: false` with no value, so a
    Blueprint sync never resets one of them without the others."""
    env = {e["key"]: e for e in _svc(bp, "medbridge-saas-api")["envVars"]}
    for k in OWNER_SET:
        assert env[k] == {"key": k, "sync": False}, (k, env[k])


def test_registration_and_patient_onboarding_stay_pinned_off(bp):
    """Whatever the owner sets for Google, a sync puts public registration, real patient onboarding, the doctor
    and clinic applications and the email sender back to their pinned values: Google can never create a patient
    account on production through the Blueprint."""
    env = {e["key"]: e for e in _svc(bp, "medbridge-saas-api")["envVars"]}
    for k, want in (
        ("SAAS_FLAG_PUBLIC_REGISTRATION", "off"),
        ("SAAS_FLAG_REAL_PATIENT_ONBOARDING", "off"),
        ("SAAS_FLAG_DOCTOR_APPLICATIONS", "off"),
        ("SAAS_FLAG_CLINIC_APPLICATIONS", "off"),
        ("SAAS_FLAG_PROFESSIONAL_ONBOARDING", "off"),
    ):
        assert env[k].get("value") == want and "sync" not in env[k], k
    assert "SAAS_PUBLIC_REGISTRATION_APPROVAL" not in env


def test_email_sender_is_owner_set_sync_false_and_a_sync_keeps_registration_closed(bp, monkeypatch):
    """M16: SAAS_EMAIL_SENDER is `sync: false` with no value (a Blueprint sync on 2026-12-24 reset a pinned none and
    stopped the live Resend email). It is listed exactly once, nothing about it is generated, and no email key or
    sender address is in the yaml. A sync over an owner value of resend keeps resend, and registration, real patient
    onboarding and the applications stay pinned off, so email being on can never open sign-up by itself."""
    from medbridge.saas import flags

    entries = [e for e in _svc(bp, "medbridge-saas-api")["envVars"] if e["key"] in OWNER_SET_EMAIL]
    assert entries == [{"key": "SAAS_EMAIL_SENDER", "sync": False}], entries
    keys = {e["key"] for e in _svc(bp, "medbridge-saas-api")["envVars"]}
    assert not keys & {"RESEND_API_KEY", "SAAS_EMAIL_FROM", "SAAS_EMAIL_ADAPTER"}
    after = _after_sync(bp, {"SAAS_EMAIL_SENDER": "resend"})
    assert after["SAAS_EMAIL_SENDER"] == "resend"
    for k in (
        "SAAS_FLAG_PUBLIC_REGISTRATION",
        "SAAS_FLAG_REAL_PATIENT_ONBOARDING",
        "SAAS_FLAG_DOCTOR_APPLICATIONS",
        "SAAS_FLAG_CLINIC_APPLICATIONS",
        "SAAS_FLAG_PROFESSIONAL_ONBOARDING",
        "SAAS_FLAG_INVITE_PILOT",
        "SAAS_FLAG_OPEN_PILOT",
        "SAAS_FLAG_EMAIL_CODE_SIGNIN",
    ):
        assert after[k] == "off", k
    unset = _after_sync(bp, {})
    assert "SAAS_EMAIL_SENDER" not in unset  # a new service: unset, which flags.py reads as none
    for k in list(os.environ):
        if k.startswith("SAAS_FLAG") or k.startswith("SAAS_EMAIL"):
            monkeypatch.delenv(k, raising=False)
    assert flags.load("prod").email is False


def _after_sync(bp, owner_values: dict) -> dict:
    """What Render holds after a Blueprint sync: pinned values from the yaml, `sync: false` keys keep the
    owner's value (or stay unset), keys the yaml does not list keep whatever was there."""
    out = dict(owner_values)
    for e in _svc(bp, "medbridge-saas-api")["envVars"]:
        if "value" in e:
            out[e["key"]] = str(e["value"])
    return out


@pytest.mark.parametrize("owner_values", [OWNER_GOOGLE, {}], ids=["google-on", "google-unset"])
def test_a_blueprint_sync_never_leaves_the_redirect_with_the_flag_off(bp, monkeypatch, owner_values):
    from medbridge.saas import flags

    after = _after_sync(bp, owner_values)
    assert after.get("SAAS_FLAG_GOOGLE_SIGNIN") == owner_values.get("SAAS_FLAG_GOOGLE_SIGNIN")
    assert after.get("SAAS_GOOGLE_SIGNIN_REDIRECT_URI") == owner_values.get("SAAS_GOOGLE_SIGNIN_REDIRECT_URI")
    for k in list(os.environ):
        if k.startswith("SAAS_") or k in ("RESEND_API_KEY",):
            monkeypatch.delenv(k, raising=False)
    for k, v in after.items():
        monkeypatch.setenv(k, v)
    f = flags.load("prod")  # starts in both cases
    assert f.google_signin is bool(owner_values)
    assert f.registration == "off" and not f.real_patient_onboarding and not f.patient_accounts


def test_the_start_up_guard_still_refuses_the_redirect_with_the_flag_off(bp, monkeypatch):
    """The fail-closed start-up rule stays (a hand edit could still make that state); the Blueprint just never does."""
    from medbridge.saas import flags

    _blueprint_env(bp, monkeypatch, **{k: v for k, v in OWNER_GOOGLE.items() if k != "SAAS_FLAG_GOOGLE_SIGNIN"})
    with pytest.raises(flags.FlagError, match="SAAS_FLAG_GOOGLE_SIGNIN is off"):
        flags.load("prod")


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


# ---- production live findings (owner setup 2026-12-20) ----


def _site():
    import importlib.util

    spec = importlib.util.spec_from_file_location("local_render_site", ROOT / "scripts/prod/local_render_site.py")
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


# The header rules as they were at 77408b7, when production answered (V1 run 1, 2026-12-20): no-cache on
# /, /records and /admin.html; Render's default "public, max-age=0, s-maxage=300" on /records/ and
# /records/index.html.
RULES_77408B7 = [
    {"path": "/*.html", "name": "Cache-Control", "value": "no-cache"},
    {"path": "/", "name": "Cache-Control", "value": "no-cache"},
    {"path": "/records", "name": "Cache-Control", "value": "no-cache"},
    {"path": "/records/", "name": "Cache-Control", "value": "no-cache"},
]


def _cache(site, path, rules):
    return [v for n, v in site.headers_for(path, rules) if n == "Cache-Control"]


def test_header_matching_model_reproduces_what_production_answered():
    site = _site()
    for path in ("/", "/records", "/admin.html"):
        assert _cache(site, path, RULES_77408B7) == ["no-cache"], path
    for path in ("/records/", "/records/index.html"):
        assert _cache(site, path, RULES_77408B7) == [], path


@pytest.mark.parametrize(
    "path", ["/", "/index.html", "/admin.html", "/patient.html", "/family.html", "/doctor.html", "/welcome.html", "/records", "/records/", "/records/index.html", "/sw.js"]
)
def test_every_page_is_served_no_cache_however_render_matches_header_paths(bp, path):
    """Each page address gets no-cache both on the path as asked and on the path Render matches (a folder
    request taken as its index file), with `*` kept inside one path segment."""
    site = _site()
    rules = [h for h in _svc(bp, "medbridge-web")["headers"] if h["name"] == "Cache-Control"]
    for p in {path, site.render_header_path(path)}:
        got = [h["value"] for h in rules if site.render_path_matches(h["path"], p)]
        assert got and set(got) == {"no-cache"}, f"{path} (matched as {p}): {got}"


def test_api_trusts_the_system_ca_bundle_for_sslrootcert_system(bp):
    """psycopg[binary] bundles its own OpenSSL, whose default CA file (/usr/lib/psycopg-openssl/cert.pem) does
    not exist on Render, so sslrootcert=system trusted nothing and the first production start failed with
    "certificate verify failed" (2026-12-20). SSL_CERT_FILE points OpenSSL at the image's CA bundle."""
    env = _env(_svc(bp, "medbridge-saas-api"))
    assert env["SSL_CERT_FILE"].get("value") == "/etc/ssl/certs/ca-certificates.crt"
    assert "sync" not in env["SSL_CERT_FILE"] and "generateValue" not in env["SSL_CERT_FILE"]
    assert env["SAAS_DB_SSLMODE"]["value"] == "verify-full"


def test_database_url_comment_names_the_role_the_runbook_uses():
    text = PROD_BP.read_text(encoding="utf-8")
    assert "mb_app_login" not in text  # the runbook (N4, R6b) and neon-owner.sql use mb_owner
    assert "role mb_owner" in text
