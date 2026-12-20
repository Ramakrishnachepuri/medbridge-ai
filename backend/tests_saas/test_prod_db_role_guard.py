"""Production live finding (owner setup 2026-12-20): the production API and the owner's scripts ran with Neon's
default connection string (role neondb_owner, database neondb) instead of mb_owner on database medbridge. The
migrations created every table in neondb, medbridge stayed empty, and nothing refused. neondb_owner belongs to
neon_superuser (BYPASSRLS), which defeats the FORCE ROW LEVEL SECURITY design.

On SAAS_ENV=prod every entry point that opens the database (the API start, migrate, bootstrap, verification,
scripts/prod/platform-tenant.sql) now refuses when the login role is a superuser, has BYPASSRLS, is directly or
indirectly a member of a role that has either, or does not own current_database(). The refusal names the setting,
the role and the database, never the connection string.

These tests use the real guard (fixture real_role_guard). The default CI job connects as the server's superuser,
so elsewhere in tests_saas the guard is replaced there (conftest); the non-superuser owner job runs it for real
everywhere.
"""

from __future__ import annotations

import base64
import os
import uuid
from pathlib import Path

import psycopg
import pytest
from fastapi.testclient import TestClient

from medbridge.saas import bootstrap, migrate, prod_guard, settings, verification

from .conftest import ADMIN_URL, _drop_database, _url, is_superuser

ROOT = Path(__file__).resolve().parents[2]
PLATFORM_SQL = (ROOT / "scripts/prod/platform-tenant.sql").read_text()

CLEAN = {"role": "mb_owner", "database": "medbridge", "rolsuper": False, "rolbypassrls": False, "privileged": [], "owns_database": True}


def _facts(**kw) -> dict:
    return {**CLEAN, **kw}


# ---------------------------------------------------------------- the decision (every branch)
def test_a_plain_owner_of_its_database_passes():
    assert prod_guard.role_problems(_facts()) == []


@pytest.mark.parametrize(
    ("kw", "words"),
    [
        ({"rolsuper": True}, "is a superuser"),
        ({"rolbypassrls": True}, "has BYPASSRLS"),
        ({"privileged": ["neon_superuser"]}, "is a member of neon_superuser"),
        ({"owns_database": False}, "does not own database medbridge"),
    ],
)
def test_each_unsafe_role_is_refused(kw, words):
    found = prod_guard.role_problems(_facts(**kw))
    assert found and any(words in f for f in found), found


def test_the_neon_default_url_gets_every_reason_and_names_role_database_and_setting():
    msg = prod_guard.role_refusal(_facts(role="neondb_owner", database="neondb", rolbypassrls=True, privileged=["neon_superuser"], owns_database=False))
    assert msg.startswith("production database role refused: SAAS_DATABASE_URL connects as role neondb_owner to database neondb")
    for w in ("has BYPASSRLS", "is a member of neon_superuser", "does not own database neondb", "mb_owner", "medbridge"):
        assert w in msg, msg


# ---------------------------------------------------------------- the query, on this server
def _login_role(admin: psycopg.Connection, name: str, pw: str) -> None:
    admin.execute("SET createrole_self_grant = 'set, inherit'")  # lets a CREATEROLE owner create its database
    admin.execute(f"CREATE ROLE {name} LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '{pw}'")


def _as(name: str, pw: str, db: str) -> str:
    base = _url(db)
    scheme, rest = base.split("://", 1)
    hostpart = rest.split("@", 1)[-1]
    return f"{scheme}://{name}:{pw}@{hostpart}"


@pytest.fixture
def plain_role():
    """A new login role (no superuser, no BYPASSRLS) that owns a new empty database, made by the test admin
    (the superuser, or the CREATEROLE owner of the non-superuser job)."""
    name = "mbguard_" + uuid.uuid4().hex[:10]
    pw = uuid.uuid4().hex
    db = name + "_db"
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        _login_role(c, name, pw)
        c.execute(f"CREATE DATABASE {db} OWNER {name}")
    yield {"name": name, "pw": pw, "db": db}
    _drop_database(db)
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        c.execute(f"DROP ROLE IF EXISTS {name}")


def _check(url: str) -> str | None:
    with psycopg.connect(url, autocommit=True) as c, c.cursor() as cur:
        return prod_guard.check_database_role(cur)


def test_a_new_plain_role_passes_on_its_own_database_and_is_refused_on_another(plain_role, db_url, real_role_guard):
    assert _check(_as(plain_role["name"], plain_role["pw"], plain_role["db"])) is None
    other = db_url.rsplit("/", 1)[1]
    msg = _check(_as(plain_role["name"], plain_role["pw"], other))
    assert msg and f"role {plain_role['name']} to database {other}" in msg and f"does not own database {other}" in msg


def test_the_check_reads_the_login_role_even_after_set_role(plain_role, real_role_guard):
    url = _as(plain_role["name"], plain_role["pw"], plain_role["db"])
    with psycopg.connect(url, autocommit=True) as c, c.cursor() as cur:
        cur.execute("SET ROLE NONE")
        facts = prod_guard.role_facts(cur)
    assert facts["role"] == plain_role["name"] and facts["owns_database"] is True


def test_the_test_owner_of_this_job(db_url, real_role_guard):
    """The default job's owner is the server's superuser (refused); the non-superuser job's owner is a plain
    CREATEROLE owner of its own databases, like Render's review owner and mb_owner (passes)."""
    msg = _check(db_url)
    if is_superuser(db_url):
        assert msg and "is a superuser" in msg
    else:
        assert msg is None


def test_indirect_membership_in_a_bypassrls_role_is_refused(plain_role, real_role_guard):
    """neondb_owner's case: BYPASSRLS through neon_superuser, not on the role itself. Needs a server role that
    may create a BYPASSRLS role (the default job); a non-superuser owner may not (the Render-like job), which
    the else branch proves, so a production-like owner cannot build this chain either."""
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        su = bool(c.execute("SELECT rolsuper FROM pg_roles WHERE rolname = current_user").fetchone()[0])
        if not su:
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                c.execute("CREATE ROLE mbguard_never NOLOGIN BYPASSRLS")
            return
        top, mid = plain_role["name"] + "_su", plain_role["name"] + "_mid"
        c.execute(f"CREATE ROLE {top} NOLOGIN BYPASSRLS")
        c.execute(f"CREATE ROLE {mid} NOLOGIN")
        c.execute(f"GRANT {top} TO {mid}")
        c.execute(f"GRANT {mid} TO {plain_role['name']}")
    try:
        msg = _check(_as(plain_role["name"], plain_role["pw"], plain_role["db"]))
        assert msg and f"is a member of {top}" in msg and f"member of {mid}" not in msg, msg
    finally:
        with psycopg.connect(ADMIN_URL, autocommit=True) as c:
            c.execute(f"REVOKE {mid} FROM {plain_role['name']}")
            c.execute(f"DROP ROLE {mid}")
            c.execute(f"DROP ROLE {top}")


# ---------------------------------------------------------------- the entry points refuse and create nothing
def _k() -> str:
    return base64.b64encode(os.urandom(32)).decode()


@pytest.fixture
def prod_env_wrong_db(plain_role, monkeypatch):
    """SAAS_ENV=prod with every API safeguard on, pointed at a database the role does not own (the admin's
    own empty database), like mb_owner on neondb."""
    other = "mbguard_other_" + uuid.uuid4().hex[:8]
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        c.execute(f"CREATE DATABASE {other}")
    url = _as(plain_role["name"], plain_role["pw"], other)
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
        "SAAS_ALLOWED_ORIGINS": "https://medbridge.rsprsai.com",
        "SAAS_ROBOTS": "noindex",
    }
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    settings.get_saas_settings.cache_clear()
    yield {"url": url, "db": other, "role": plain_role["name"], "pw": plain_role["pw"]}
    settings.get_saas_settings.cache_clear()
    _drop_database(other)


def _schemas(db: str) -> int:
    with psycopg.connect(_url(db), autocommit=True) as c:
        return c.execute("SELECT count(*) FROM pg_namespace WHERE nspname IN ('mb', 'mb_meta', 'mb_auth')").fetchone()[0]


def _refusal_ok(text: str, e: dict) -> None:
    assert f"role {e['role']} to database {e['db']}" in text and "SAAS_DATABASE_URL" in text, text
    assert e["pw"] not in text and "postgresql://" not in text, text


def test_migrate_refuses_and_creates_nothing(prod_env_wrong_db, real_role_guard, capsys):
    assert migrate.main([]) == 2
    _refusal_ok(capsys.readouterr().err, prod_env_wrong_db)
    with pytest.raises(prod_guard.ProdStartRefused):
        migrate.apply(prod_env_wrong_db["url"], settings=settings.get_saas_settings())
    assert _schemas(prod_env_wrong_db["db"]) == 0


def test_bootstrap_and_verification_refuse(prod_env_wrong_db, real_role_guard, capsys):
    assert bootstrap.main(["status"]) == 2
    _refusal_ok(capsys.readouterr().err, prod_env_wrong_db)
    assert verification.main(["status"]) == 2
    _refusal_ok(capsys.readouterr().err, prod_env_wrong_db)
    assert _schemas(prod_env_wrong_db["db"]) == 0


def test_the_api_refuses_to_start(prod_env_wrong_db, real_role_guard):
    from medbridge.saas.app import create_app

    with pytest.raises(RuntimeError) as ei:
        with TestClient(create_app()):
            pass
    _refusal_ok(str(ei.value), prod_env_wrong_db)


def test_platform_tenant_sql_refuses_and_creates_nothing(prod_env_wrong_db, real_role_guard):
    with psycopg.connect(prod_env_wrong_db["url"], autocommit=True) as c:
        with pytest.raises(psycopg.errors.RaiseException) as ei:
            c.execute(PLATFORM_SQL)
    text = str(ei.value)
    assert "production database role refused" in text and f"role {prod_env_wrong_db['role']}" in text and f"database {prod_env_wrong_db['db']}" in text
    assert _schemas(prod_env_wrong_db["db"]) == 0


def test_review_and_test_environments_are_not_checked(db_url, monkeypatch, real_role_guard):
    """Review on Render runs its own (non-superuser) owner with SAAS_ENV=review; local and CI run tests as a
    superuser. The guard is for SAAS_ENV=prod only."""
    for env in ("review", "test", "dev"):
        st = settings.SaasSettings(database_url=db_url, env=env, jwt_secret="t" * 40, auth_provider="local", totp_key_b64=_k(), field_key_b64=_k())
        assert migrate.apply(db_url, settings=st) == []  # migrated already; nothing refused
