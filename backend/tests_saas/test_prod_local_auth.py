"""PROD-B1 and D5 against PostgreSQL: a SAAS_ENV=prod API with AUTH_PROVIDER=local on an unseeded,
production-shaped database (migrations only), and the D5 MedBridge Verification Clinic (owner script, flag,
read-only sign-in, exclusion from the directory, removal, audit)."""

from __future__ import annotations

import base64
import os
import uuid
from pathlib import Path

import psycopg
import pytest
from fastapi.testclient import TestClient

from medbridge.saas import migrate, prod_guard, settings, totp, verification

from .conftest import ADMIN_URL, _drop_database, _url, is_superuser, platform_tenant_sql

ROOT = Path(__file__).resolve().parents[2]
ORIGIN = "https://medbridge.rsprsai.com"


def _k() -> str:
    return base64.b64encode(os.urandom(32)).decode()


def _db(url: str, **kw) -> psycopg.Connection:
    """A connection that sees and writes every row, like a DBA: the superuser, or on a non-superuser owner
    (the Render-like CI job, and production's Neon owner) the owner acting as mb_definer, since FORCE RLS
    applies to the owner itself (0010; the conftest `owner` fixture does the same)."""
    if not is_superuser(url):
        kw["options"] = (kw.get("options", "") + " -c role=mb_definer").strip()
    return psycopg.connect(url, **kw)


@pytest.fixture(scope="module")
def pre_g10_template():
    """Migrations only (production never seeds): the database as it is before scripts/prod/platform-tenant.sql (PROD-G10)."""
    name = f"mb_prod_pre_{os.getpid()}_{uuid.uuid4().hex[:6]}"
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        c.execute(f"CREATE DATABASE {name}")
    applied = migrate.apply(_url(name), seed=False, settings=settings.SaasSettings(database_url=_url(name), env="test", jwt_secret="t" * 40, auth_provider="local"))
    assert applied and not [v for v in applied if v.startswith("seed/")]
    yield name
    _drop_database(name)


@pytest.fixture(scope="module")
def prod_template():
    """Migrations only (production never seeds), then the real platform tenant (scripts/prod/platform-tenant.sql).
    It needs no other fixture: test modules import it (with prod_db) by name."""
    name = f"mb_prod_tmpl_{os.getpid()}_{uuid.uuid4().hex[:6]}"
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        c.execute(f"CREATE DATABASE {name}")
    applied = migrate.apply(_url(name), seed=False, settings=settings.SaasSettings(database_url=_url(name), env="test", jwt_secret="t" * 40, auth_provider="local"))
    assert applied and not [v for v in applied if v.startswith("seed/")]
    with psycopg.connect(_url(name), autocommit=True) as c:
        for _ in range(2):  # idempotent
            c.execute(platform_tenant_sql(_url(name)))  # as the owner itself, as on production
    with _db(_url(name), autocommit=True) as c:
        assert c.execute("SELECT name, is_synthetic, kind::text FROM mb.tenants").fetchall() == [("MedBridge platform", False, "platform")]
    yield name
    _drop_database(name)


@pytest.fixture
def prod_db(prod_template, monkeypatch):
    name = "mb_prod_t_" + uuid.uuid4().hex[:12]
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        c.execute(f"CREATE DATABASE {name} TEMPLATE {prod_template}")
    url = _url(name)
    for k in list(os.environ):
        if k.startswith("SAAS_") or k in ("AUTH_PROVIDER", "PROD_VERIFICATION_ACCOUNTS", "MB_SEED_NOW") or k.startswith("REVIEW_"):
            monkeypatch.delenv(k, raising=False)
    env = {
        "SAAS_ENV": "prod",
        "AUTH_PROVIDER": "local",
        "SAAS_DATABASE_URL": url,
        "SAAS_JWT_SECRET": base64.b64encode(os.urandom(48)).decode(),
        "SAAS_TOTP_KEY": _k(),
        "SAAS_FIELD_KEY": _k(),
        "SAAS_COOKIE_SAMESITE": "strict",
        "SAAS_ALLOWED_ORIGINS": ORIGIN,
        "SAAS_ROBOTS": "noindex",
    }
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    settings.get_saas_settings.cache_clear()
    yield url
    settings.get_saas_settings.cache_clear()
    _drop_database(name)


def _app():
    from medbridge.saas.app import create_app

    settings.get_saas_settings.cache_clear()
    return create_app()


def test_prod_api_starts_with_local_auth_and_keeps_dev_and_review_paths_closed(prod_db):
    with TestClient(_app()) as c:
        r = c.get("/api/v2/health")
        assert r.status_code == 200 and r.json() == {"status": "ok", "env": "prod", "database": "ok"}
        assert r.headers["strict-transport-security"].startswith("max-age=") and r.headers["x-robots-tag"].startswith("noindex")
        # the email-code sign-in (dev mailbox) is closed on production, and nothing is created by trying
        assert c.post("/api/v2/auth/otp/start", json={"email": "someone@example.com"}).status_code == 404
        assert c.post("/api/v2/auth/otp/verify", json={"challenge_id": str(uuid.uuid4()), "code": "123456"}).status_code == 404
        for p in (
            "/api/v2/dev/mailbox?email=x@example.test",
            "/api/v2/dev/outbox?email=x@example.test",
            "/api/v2/dev/email-capture?email=x@example.test",
            "/openapi.json",
            "/api/v2/docs",
            "/review/enrol",
        ):
            assert c.get(p).status_code == 404, p
        assert c.post("/api/v2/auth/review/login", json={"email": "a@example.test", "password": "x" * 16, "code": "000000"}).status_code == 404
        assert c.post("/api/v2/auth/verification/login", json={"email": verification.EMAILS[0], "password": "x" * 16, "code": "000000"}).status_code == 404  # D5 off
        o = c.get("/api/v2/auth/options").json()
        # access fix: signing in to an existing account is on in production; creating one stays off
        assert o["registration"] == "off" and o["password_sign_in"] is True and o["google"]["enabled"] is False and o["passkeys"]["enabled"] is False
        assert o["patient_onboarding"] is False and o["password_reset"] is False
        assert c.get("/api/v2/me").status_code == 401
        r = c.post("/api/v2/auth/session", headers={"Origin": ORIGIN})
        assert r.status_code == 401 and r.json()["error"] == "no_session"
        assert c.post("/api/v2/auth/session", headers={"Origin": "https://127.0.0.1:8752"}).status_code == 403
    with _db(prod_db) as conn:
        assert conn.execute("SELECT count(*) FROM mb.users").fetchone()[0] == 0


def test_prod_api_refuses_to_start_when_a_safeguard_is_missing(prod_db, monkeypatch):
    monkeypatch.setenv("REVIEW_BOOTSTRAP_TOKEN", "t" * 48)
    with pytest.raises(prod_guard.ProdStartRefused, match="C7 REVIEW_BOOTSTRAP_TOKEN must not be set on production"):
        _app()
    monkeypatch.delenv("REVIEW_BOOTSTRAP_TOKEN")
    monkeypatch.setenv("SAAS_COOKIE_SAMESITE", "none")
    with pytest.raises(prod_guard.ProdStartRefused, match="C1"):
        _app()
    monkeypatch.setenv("SAAS_COOKIE_SAMESITE", "strict")
    monkeypatch.setenv("SAAS_FIELD_KEY", base64.b64encode(b"field-key-for-tests-32-bytes-!!!").decode())
    with pytest.raises(ValueError, match="C3 SAAS_FIELD_KEY"):
        _app()


def test_prod_api_refuses_a_database_with_the_synthetic_seed(template_db, monkeypatch, prod_db):
    """C8 at start-up: the seeded test template (conftest) stands in for a production database someone seeded."""
    name = "mb_prod_seeded_" + uuid.uuid4().hex[:10]
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        c.execute(f"CREATE DATABASE {name} TEMPLATE {template_db}")
    try:
        monkeypatch.setenv("SAAS_DATABASE_URL", _url(name))
        app = _app()
        with pytest.raises(RuntimeError, match="synthetic seed user"):
            with TestClient(app):
                pass
    finally:
        settings.get_saas_settings.cache_clear()
        _drop_database(name)


def test_migrate_refuses_the_seed_on_prod(prod_db):
    assert migrate.main(["--seed"]) == 2
    with pytest.raises(RuntimeError, match="never loads the synthetic seed"):
        migrate.apply(prod_db, seed=True, settings=settings.get_saas_settings())
    assert migrate.main([]) == 0  # plain migrations still run (nothing new to apply)


# ---------------------------------------------------------------- D5
def _st(url: str) -> dict:
    """The three headline keys of `status` (it also reports per-table counts, residue and real-row totals)."""
    st = verification.status(url)
    return {k: st[k] for k in ("tenant", "tenant_synthetic", "accounts")}


def _login(c, cred, code_step=None):
    step = code_step or totp.current_step()
    return c.post(
        "/api/v2/auth/verification/login",
        json={"email": cred["email"], "password": cred["password"], "code": totp.code_at(cred["totp_secret"], step), "device_label": "pytest"},
        headers={"Origin": ORIGIN},
    )


def test_verification_clinic_create_login_read_only_and_remove(prod_db, monkeypatch):
    s = settings.get_saas_settings()
    creds = verification.create(prod_db, s)
    assert [c["email"] for c in creds] == list(verification.EMAILS) and len(creds) == 6
    assert all(len(c["password"]) >= 24 and len(c["totp_secret"]) >= 32 for c in creds)
    with pytest.raises(verification.VerificationError, match="already exists"):
        verification.create(prod_db, s)
    assert _st(prod_db) == {"tenant": True, "tenant_synthetic": True, "accounts": 6}
    with _db(prod_db) as conn:
        # nothing secret is stored in the clear
        assert (
            conn.execute(
                "SELECT count(*) FROM mb_auth.totp_factors WHERE user_id = ANY(%s::uuid[]) AND secret_b32 IS NULL AND secret_enc IS NOT NULL", (list(verification.USER_IDS),)
            ).fetchone()[0]
            == 6
        )
        assert conn.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'verification.accounts.create'").fetchone()[0] == 1
        t = conn.execute("SELECT name, is_synthetic FROM mb.tenants WHERE id = %s", (verification.TENANT,)).fetchone()
        assert t == ("MedBridge Verification Clinic", True)

    # flag OFF: the accounts cannot sign in, and production refuses to start with synthetic users present
    with pytest.raises(RuntimeError, match="synthetic seed user"):
        with TestClient(_app()):
            pass

    monkeypatch.setenv("PROD_VERIFICATION_ACCOUNTS", "on")
    by = {c["account"]: c for c in creds}
    T = verification.TENANT
    with TestClient(_app()) as c:
        bad = dict(by["patient"], password="not-the-password-0000")
        assert _login(c, bad).status_code == 400
        assert c.post("/api/v2/auth/verification/login", json={"email": "someone@example.com", "password": "x" * 16, "code": "000000"}).json()["error"] == "login_invalid"
        tok = {}
        used = {}  # the TOTP step each sign-in used (CI #223: replay that step, not the step current later)
        for key, cred in by.items():
            used[key] = totp.current_step()
            r = _login(c, cred, code_step=used[key])
            assert r.status_code == 200, (key, r.text)
            assert "refresh_token" not in r.json() and r.json()["aal"] == "aal2"
            setc = " ".join(r.headers.get_list("set-cookie")).lower()
            assert "httponly" in setc and "secure" in setc and "samesite=strict" in setc
            tok[key] = {"Authorization": "Bearer " + r.json()["access_token"]}
        # a code is single use: the doctor's own code again is refused. Replaying the step the sign-in used, not
        # totp.current_step() again: when the 30 s step rolled over in between, that was a fresh, valid code
        # (CI #223 at 10:50:00 UTC got 200).
        assert _login(c, by["doctor"], code_step=used["doctor"]).status_code == 400

        def get(key, path, tenant=T):
            return c.get(path, headers={**tok[key], **({"X-MB-Tenant": tenant} if tenant else {})})

        # authenticated, read-only pass across the five workspaces
        assert get("patient", "/api/v2/me", None).status_code == 200
        # patient and family memberships sit on the platform tenant (schema rule); their records are synthetic
        r = get("patient", "/api/v2/patient/profiles", None)
        assert r.status_code == 200, r.text
        assert verification.PATIENT in r.text
        r = get("patient", f"/api/v2/patient/{verification.PATIENT}/home", None)
        assert r.status_code == 200, r.text
        r = get("family", "/api/v2/family/people", None)
        assert r.status_code == 200 and verification.PATIENT in r.text, r.text
        assert get("doctor", "/api/v2/doctor/dashboard").status_code == 200
        assert get("clinic_admin", "/api/v2/admin/overview").status_code == 200
        assert get("front_desk", "/api/v2/admin/appointments").status_code == 200
        assert get("platform_probe", "/api/v2/me", None).status_code == 200
        r = get("platform_probe", "/api/v2/admin/tenants", verification.PLATFORM_TENANT)
        assert r.status_code == 403, r.text  # no platform power for a synthetic account
        # never a real clinic, and no staff role on the platform tenant
        with _db(prod_db, autocommit=True, options="-c search_path=mb,public") as conn:
            conn.execute(
                "INSERT INTO mb.tenants (id, kind, name, slug, is_synthetic) VALUES ('00000000-0000-4000-8000-00000000aa01', 'clinic', 'A real clinic', 'real-clinic-x', false)"
            )
            conn.execute(
                "INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES ('00000000-0000-4000-8000-00000000aa01', %s, 'tenant_admin')",
                (verification.ACCOUNTS[3].user_id,),
            )
        r = get("clinic_admin", "/api/v2/admin/overview", "00000000-0000-4000-8000-00000000aa01")
        assert r.status_code == 403 and r.json()["error"] == "environment_mismatch", r.text
        assert get("clinic_admin", "/api/v2/admin/overview", verification.PLATFORM_TENANT).status_code == 403
        with _db(prod_db, autocommit=True) as conn:
            conn.execute("DELETE FROM mb.memberships WHERE tenant_id = '00000000-0000-4000-8000-00000000aa01'")
            conn.execute("DELETE FROM mb.tenants WHERE id = '00000000-0000-4000-8000-00000000aa01'")
        # read-only: every write is refused, signing out is not
        for key, path in (("patient", "/api/v2/auth/sessions/revoke-others"), ("clinic_admin", "/api/v2/admin/clinics"), ("doctor", "/api/v2/auth/mfa/enrol")):
            r = c.post(path, json={}, headers={**tok[key], "X-MB-Tenant": T, "Origin": ORIGIN})
            assert r.status_code == 403 and r.json()["error"] == "verification_read_only", (path, r.text)
            assert r.headers["cache-control"] == "no-store"
        r = c.put(f"/api/v2/admin/clinics/{verification.CLINIC}", json={}, headers={**tok["clinic_admin"], "X-MB-Tenant": T})
        assert r.json()["error"] == "verification_read_only"
        # real people never find or book the verification doctor
        d = c.get("/api/v2/directory/doctors")
        assert d.status_code == 200 and verification.DOCTOR not in d.text
        assert c.get(f"/api/v2/directory/doctors/{verification.DOCTOR}/slots").status_code == 404
        assert c.post("/api/v2/auth/logout", headers={**tok["front_desk"], "Origin": ORIGIN}).status_code in (200, 204)
    with _db(prod_db) as conn:
        assert conn.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'verification.login' AND outcome = 'success'").fetchone()[0] == 6

    out = verification.remove(prod_db)
    assert out["removed"]["mb.users"] == 6 and out["removed"]["mb.tenants"] == 1 and out["removed"]["mb_auth.sessions"] >= 6
    assert _st(prod_db) == {"tenant": False, "tenant_synthetic": False, "accounts": 0}
    assert verification.remove(prod_db) == {"removed": {}, "note": "nothing to remove"}
    with _db(prod_db) as conn:
        assert conn.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'verification.accounts.remove'").fetchone()[0] == 1
        assert conn.execute("SELECT count(*) FROM mb.users WHERE is_synthetic").fetchone()[0] == 0
    monkeypatch.delenv("PROD_VERIFICATION_ACCOUNTS")
    with TestClient(_app()) as c:  # flag off and the clinic gone: production starts as before
        assert c.get("/api/v2/health").json()["env"] == "prod"


def test_verification_cli_is_owner_only_and_writes_the_secrets_once(prod_db, tmp_path, capsys):
    out = tmp_path / "creds.json"
    assert verification.main(["create", "--out", str(out)]) == 2  # no --confirm
    assert verification.main(["create", "--confirm", verification.NAME]) == 2  # no --out
    assert verification.main(["create", "--out", str(out), "--confirm", verification.NAME]) == 0
    assert oct(out.stat().st_mode & 0o777) == "0o600"
    printed = capsys.readouterr().out
    data = out.read_text()
    first = __import__("json").loads(data)["accounts"][0]
    assert first["password"] not in printed and first["totp_secret"] not in printed and "verify.patient@example.test" in printed
    with pytest.raises(FileExistsError):  # never overwrites a secrets file
        verification.main(["create", "--out", str(out), "--confirm", verification.NAME])
    other = tmp_path / "again.json"
    assert verification.main(["create", "--out", str(other), "--confirm", verification.NAME]) == 3  # one-time
    assert not other.exists()
    assert verification.main(["remove", "--confirm", verification.NAME]) == 0


def test_verification_create_refuses_outside_prod_and_without_the_platform_tenant(prod_db, pre_g10_template):
    s = settings.get_saas_settings()
    import dataclasses

    with pytest.raises(verification.VerificationError, match="production only"):
        verification.create(prod_db, dataclasses.replace(s, env="review"))
    # without the platform tenant: a copy of the database before platform-tenant.sql ran (the platform tenant
    # cannot be deleted once it exists, since the P5.C credit base rows reference it)
    name = "mb_prod_pre_t_" + uuid.uuid4().hex[:12]
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        c.execute(f"CREATE DATABASE {name} TEMPLATE {pre_g10_template}")
    try:
        with pytest.raises(verification.VerificationError, match="PROD-G10"):
            verification.create(_url(name), s)
        assert verification.status(_url(name))["accounts"] == 0
    finally:
        _drop_database(name)
