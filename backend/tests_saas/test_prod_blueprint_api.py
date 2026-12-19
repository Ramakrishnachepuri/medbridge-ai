"""Production Blueprint and scripts against the API itself (M10 final, track PROD).

These checks start the API's production check (prod_guard) with the values render.production.yaml sets, and
match scripts/prod/verification_pass.py against the API's own TOTP and verification accounts. They import the
API (auth, secretbox, starlette, psycopg), so they live here, where requirements-saas-dev.txt is installed; the
Blueprint guard job (tests_render) installs only pyyaml + pytest. No database.
"""

from __future__ import annotations

import base64
import importlib.util
import os
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
PROD_BP = ROOT / "render.production.yaml"
PROD = ROOT / "scripts" / "prod"


@pytest.fixture(scope="module")
def bp() -> dict:
    data = yaml.safe_load(PROD_BP.read_text(encoding="utf-8"))
    assert isinstance(data, dict)
    return data


def _svc(bp, name):
    return next(s for s in bp["services"] if s["name"] == name)


def _bp_env(bp, monkeypatch) -> dict:
    for k in list(os.environ):
        if k.startswith("SAAS_") or k in ("RESEND_API_KEY", "AUTH_PROVIDER", "PROD_VERIFICATION_ACCOUNTS", "MB_SEED_NOW") or k.startswith("REVIEW_"):
            monkeypatch.delenv(k, raising=False)
    for e in _svc(bp, "medbridge-saas-api")["envVars"]:
        if "value" in e:
            monkeypatch.setenv(e["key"], str(e["value"]))
        elif e.get("generateValue"):  # what Render generates: base64 of 256 random bits
            monkeypatch.setenv(e["key"], base64.b64encode(os.urandom(32)).decode())
    monkeypatch.setenv("SAAS_DATABASE_URL", "postgresql://mb_owner@db.example.test/medbridge?sslmode=verify-full&sslrootcert=system")
    return dict(os.environ)


def test_prod_api_with_the_blueprint_values_passes_the_production_check(bp, monkeypatch):
    from medbridge.saas import flags, prod_guard
    from medbridge.saas.auth import LocalDevAuthProvider, make_provider
    from medbridge.saas.settings import get_saas_settings

    env = _bp_env(bp, monkeypatch)
    get_saas_settings.cache_clear()
    try:
        s = get_saas_settings()
        f = flags.load("prod")
        assert prod_guard.problems(s, f, env) == []
        clearance = prod_guard.require(s, f, env)
        assert isinstance(make_provider(s, None, clearance), LocalDevAuthProvider)
        with pytest.raises(RuntimeError, match="production check"):
            make_provider(s)  # no clearance: refused on prod
    finally:
        get_saas_settings.cache_clear()


def test_prod_refuses_a_weakened_blueprint(bp, monkeypatch):
    from medbridge.saas import flags, prod_guard
    from medbridge.saas.settings import get_saas_settings

    _bp_env(bp, monkeypatch)
    monkeypatch.setenv("SAAS_COOKIE_SAMESITE", "none")
    monkeypatch.setenv("SAAS_ALLOWED_ORIGINS", "http://localhost:5173")
    get_saas_settings.cache_clear()
    try:
        s = get_saas_settings()
        with pytest.raises(prod_guard.ProdStartRefused, match="C1 SAAS_COOKIE_SAMESITE.*C2 SAAS_ALLOWED_ORIGINS"):
            prod_guard.require(s, flags.load("prod"), dict(os.environ))
    finally:
        get_saas_settings.cache_clear()


def test_verification_pass_matches_the_api():
    """D5: the read-only verification pass uses the API's TOTP codes, verification ids and account list."""
    spec = importlib.util.spec_from_file_location("verification_pass", PROD / "verification_pass.py")
    vp = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(vp)
    from medbridge.saas import totp, verification

    s = totp.new_secret()
    assert vp.code_at(s, 12345) == totp.code_at(s, 12345)
    assert (vp.TENANT, vp.PATIENT, vp.DOCTOR, vp.PLATFORM) == (verification.TENANT, verification.PATIENT, verification.DOCTOR, verification.PLATFORM_TENANT)
    assert set(vp.READS) == {a.key for a in verification.ACCOUNTS}
