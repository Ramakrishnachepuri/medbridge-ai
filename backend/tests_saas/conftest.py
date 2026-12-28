"""SaaS M1 tests against a real PostgreSQL 16 (SAAS_TEST_ADMIN_URL, superuser on a throwaway server).

A template database is built once from db/migrations + db/seed; every test gets a fresh copy.
"""

from __future__ import annotations

import functools
import os
import time
import uuid
from pathlib import Path

import psycopg
import pytest

from medbridge.saas import migrate, settings, totp

ADMIN_URL = os.environ.get("SAAS_TEST_ADMIN_URL", "postgresql://postgres@127.0.0.1:55432/postgres")
# Unique per run so two runs on one PostgreSQL server never clobber each other (M2 fix).
TEMPLATE = f"mb_saas_tmpl_{os.getpid()}_{uuid.uuid4().hex[:6]}"

U = {  # synthetic seed users (db/seed/0001_synthetic.sql)
    "asha": "10000000-0000-0000-0000-000000000001",
    "ravi": "10000000-0000-0000-0000-000000000002",
    "meena": "10000000-0000-0000-0000-000000000003",
    "kiran": "10000000-0000-0000-0000-000000000004",
    "farah": "10000000-0000-0000-0000-000000000005",
    "clinicadmin": "10000000-0000-0000-0000-000000000006",
    "orgadmin": "10000000-0000-0000-0000-000000000007",
    "frontdesk": "10000000-0000-0000-0000-000000000008",
    "padmin1": "10000000-0000-0000-0000-000000000009",
    "padmin2": "10000000-0000-0000-0000-00000000000a",
    "auditor": "10000000-0000-0000-0000-00000000000b",
    "stranger": "10000000-0000-0000-0000-00000000000c",
}
EMAIL = {
    "asha": "asha.patient@example.test",
    "ravi": "ravi.patient@example.test",
    "meena": "meena.family@example.test",
    "kiran": "kiran.doctor@example.test",
    "farah": "farah.doctor@example.test",
    "clinicadmin": "clinic.admin@example.test",
    "orgadmin": "org.admin@example.test",
    "frontdesk": "front.desk@example.test",
    "padmin1": "platform.admin1@example.test",
    "padmin2": "platform.admin2@example.test",
    "auditor": "auditor@example.test",
    "stranger": "stranger@example.test",
}
T = {
    "platform": "00000000-0000-0000-0000-000000000001",
    "solo": "00000000-0000-0000-0000-0000000000d1",
    "clinic": "00000000-0000-0000-0000-0000000000c1",
    "org": "00000000-0000-0000-0000-0000000000e1",
    "orgclinic": "00000000-0000-0000-0000-0000000000e2",
}
P = {"asha": "20000000-0000-0000-0000-000000000001", "ravi": "20000000-0000-0000-0000-000000000002", "meena": "20000000-0000-0000-0000-000000000003"}


def _url(db: str) -> str:
    return ADMIN_URL.rsplit("/", 1)[0] + "/" + db


def _drop_database(name: str, wait_s: float = 30.0, retries: int = 20) -> None:
    """Teardown cleanup that works for a non-superuser owner (the CI job with Render-like privileges).

    Root cause of the one teardown error seen in CI (run 49135215798): DROP DATABASE ... WITH (FORCE)
    terminates every other backend on the database, and PostgreSQL 16 lets a role terminate only
    backends of roles it has the privileges of (or holders of pg_signal_backend). An autovacuum
    worker has no role (pg_stat_activity.usesysid is NULL), so a non-superuser owner gets
    "permission denied to terminate process" whenever autovacuum is working on the fresh copy;
    reproduced locally on PG 16.16. The test's own connections belong to the owner and are
    terminated fine. The owner gets no extra grant for this (no pg_signal_backend, no superuser).

    The fixtures open no pools: every query uses a short connection that is closed when it ends, and
    the TestClient fixture closes before this teardown. So: (1) wait, bounded, until
    pg_stat_activity shows no other backend on the database (readable by any role), then (2) drop
    with FORCE, (3) retry briefly only as a backup in case a new autovacuum worker started in between."""
    from medbridge.saas import db as _db

    _db.pool_clear()  # login latency (2026-12-27): idle pooled API connections are closed before the drop
    deadline = time.monotonic() + wait_s
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        while time.monotonic() < deadline:
            n = c.execute(
                "SELECT count(*) FROM pg_stat_activity WHERE datname = %s AND pid <> pg_backend_pid()",
                (name,),
            ).fetchone()[0]
            if n == 0:
                break
            time.sleep(0.1)
    for i in range(retries):
        try:
            with psycopg.connect(ADMIN_URL, autocommit=True) as c:
                c.execute(f"DROP DATABASE IF EXISTS {name} WITH (FORCE)")
            return
        except psycopg.errors.InsufficientPrivilege:
            if i == retries - 1:
                raise
            time.sleep(0.25)


@pytest.fixture(scope="session")
def template_db():
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        c.execute(f"DROP DATABASE IF EXISTS {TEMPLATE}")
        c.execute(f"CREATE DATABASE {TEMPLATE}")
    applied = migrate.apply(_url(TEMPLATE), seed=True)
    assert applied[0] == "migrations/0001_core_schema.sql" and applied[-1].startswith("seed/")
    yield TEMPLATE
    _drop_database(TEMPLATE)


@pytest.fixture
def db_url(template_db, monkeypatch):
    name = "mb_saas_t_" + uuid.uuid4().hex[:12]
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        c.execute(f"CREATE DATABASE {name} TEMPLATE {template_db}")
    url = _url(name)
    monkeypatch.setenv("SAAS_DATABASE_URL", url)
    monkeypatch.setenv("SAAS_ENV", "test")
    monkeypatch.setenv("AUTH_PROVIDER", "local")
    monkeypatch.setenv("SAAS_JWT_SECRET", "test-secret-" + "x" * 40)
    settings.get_saas_settings.cache_clear()
    yield url
    settings.get_saas_settings.cache_clear()
    _drop_database(name)


def is_superuser(url: str) -> bool:
    with psycopg.connect(url, autocommit=True) as c:
        return bool(c.execute("SELECT rolsuper FROM pg_roles WHERE rolname = current_user").fetchone()[0])


@functools.cache
def admin_is_superuser() -> bool:
    try:
        return is_superuser(ADMIN_URL)
    except psycopg.Error:
        return False


@pytest.fixture
def real_role_guard():
    """Requested by a test that must run the production database role guard for real on every server."""
    return None


@pytest.fixture(autouse=True)
def _prod_role_guard_on_a_superuser_server(request, monkeypatch):
    """The production database role guard (prod_guard.check_database_role, live finding 2026-12-20) refuses a
    superuser login on SAAS_ENV=prod by design. The default CI job and local runs connect as the server's
    superuser, so there the SAAS_ENV=prod tests that are about something else see the guard pass. The
    non-superuser owner job (Render-like, the production owner's privileges) runs the real guard in every test,
    and test_prod_db_role_guard.py runs it for real in both jobs (fixture real_role_guard)."""
    if "real_role_guard" in request.fixturenames or not admin_is_superuser():
        yield
        return
    from medbridge.saas import prod_guard

    monkeypatch.setattr(prod_guard, "check_database_role", lambda cur, setting="SAAS_DATABASE_URL": None, raising=False)
    yield


def platform_tenant_sql(url: str) -> str:
    """scripts/prod/platform-tenant.sql as the tests run it. On a superuser server (the default job) its role
    guard block (between the two "role guard" marker lines) is left out, for the same reason as above; the
    non-superuser job runs the file exactly as written."""
    text = (Path(__file__).resolve().parents[2] / "scripts/prod/platform-tenant.sql").read_text()
    if not is_superuser(url):
        return text
    start, end = text.index("-- role guard: begin"), text.index("-- role guard: end")
    return text[:start] + text[end:]


@pytest.fixture
def owner(db_url):
    """Connection for assertions and set-up that sees every row, like a DBA.

    On a superuser (CI default, local) it is the superuser and bypasses RLS. On a non-superuser
    owner (Render-like, the CI "non-superuser owner" job) FORCE RLS applies to the owner, so the
    session's default role is mb_definer, whose zz_definer_all policies see every row (0010). It is
    set as a connection option, so RESET ROLE returns to mb_definer, not to the plain owner."""
    opts = {} if is_superuser(db_url) else {"options": "-c role=mb_definer"}
    with psycopg.connect(db_url, autocommit=True, **opts) as c:
        c.execute("SET search_path = mb, public")
        yield c


@pytest.fixture
def dba(db_url):
    """The plain migration owner (or the superuser): for DDL only, such as ALTER TABLE ... DISABLE
    TRIGGER, which needs the table owner. Under FORCE RLS a non-superuser owner sees no rows here."""
    with psycopg.connect(db_url, autocommit=True) as c:
        c.execute("SET search_path = mb, public")
        yield c


@pytest.fixture
def client(db_url):
    from fastapi.testclient import TestClient

    from medbridge.saas.app import create_app

    app = create_app()
    with TestClient(app) as tc:
        tc.app_ref = app
        yield tc


def as_user(conn, user: str, tenant: str, aal: str = "aal1", break_glass: str = ""):
    conn.execute("RESET ROLE")
    conn.execute("SET ROLE mb_app")
    conn.execute(
        "SELECT set_config('app.user_id', %s, false), set_config('app.tenant_id', %s, false), set_config('app.aal', %s, false), set_config('app.break_glass', %s, false)",
        (user, tenant, aal, break_glass),
    )


def refresh_cookie_of(r) -> str:
    """The mb_refresh value from a Set-Cookie header (the test client is http, so Secure cookies
    are not replayed by its jar; tests send them explicitly)."""
    for h in r.headers.get_list("set-cookie"):
        if h.startswith("mb_refresh="):
            return h.split(";", 1)[0].split("=", 1)[1]
    raise AssertionError("no mb_refresh cookie")


def refresh_call(client, raw: str, csrf: str | None):
    h = {"Cookie": f"mb_refresh={raw}"}
    if csrf:
        h["X-MB-CSRF"] = csrf
    return client.post("/api/v2/auth/refresh", headers=h)


class Session:
    """Signs a synthetic user in through the real API (dev mailbox + TOTP)."""

    def __init__(self, client, who: str, tenant: str | None = None):
        self.c, self.who, self.email = client, who, EMAIL.get(who, who)
        self.tenant = tenant
        self.secret: str | None = None
        self.last_step = 0
        self.tokens = self._otp()

    def _otp(self) -> dict:
        r = self.c.post("/api/v2/auth/otp/start", json={"email": self.email})
        assert r.status_code == 200, r.text
        code = self.c.get("/api/v2/dev/mailbox", params={"email": self.email}).json()["code"]
        r = self.c.post("/api/v2/auth/otp/verify", json={"challenge_id": r.json()["challenge_id"], "code": code, "device_label": f"pytest {self.who}"})
        assert r.status_code == 200, r.text
        return self._keep(r)

    def _keep(self, r) -> dict:
        """Token response: access token + CSRF in the body, refresh token only in its cookie (S7)."""
        data = r.json()
        assert "refresh_token" not in data
        self.refresh_cookie = refresh_cookie_of(r)
        self.csrf = data["csrf_token"]
        return data

    def refresh(self, raw: str | None = None, csrf: str | None = None):
        return refresh_call(self.c, raw or self.refresh_cookie, csrf if csrf is not None else self.csrf)

    def h(self, tenant: str | None = None, **extra) -> dict:
        h = {"Authorization": f"Bearer {self.tokens['access_token']}"}
        t = tenant or self.tenant
        if t:
            h["X-MB-Tenant"] = t
        h.update(extra)
        return h

    def totp_code(self) -> str:
        # M2 flake fix: a code for the PREVIOUS step fails if a 30 s boundary passes before the
        # server checks it (window is -1..+1). The current step survives one boundary.
        step = max(totp.current_step(), self.last_step + 1)
        self.last_step = step
        return totp.code_at(self.secret, step)

    def mfa(self) -> Session:
        if self.secret is None:
            r = self.c.post("/api/v2/auth/mfa/enrol", headers=self.h())
            assert r.status_code == 200, r.text
            self.secret = r.json()["secret"]
        r = self.c.post("/api/v2/auth/mfa/verify", json={"code": self.totp_code()}, headers=self.h())
        assert r.status_code == 200, r.text
        self.tokens = self._keep(r)
        return self

    def reauth(self) -> Session:
        """M9: confirm it is you (authenticator code when set up, else a new code to the account's email)."""
        r = self.post("/api/v2/auth/reauth/start")
        assert r.status_code == 200, r.text
        if r.json()["method"] == "authenticator":
            v = self.post("/api/v2/auth/reauth/verify", {"code": self.totp_code()})
        else:
            code = self.c.get("/api/v2/dev/mailbox", params={"email": self.email}).json()["code"]
            v = self.post("/api/v2/auth/reauth/verify", {"challenge_id": r.json()["challenge_id"], "code": code})
        assert v.status_code == 200, v.text
        return self

    def get(self, path, **kw):
        return self.c.get(path, headers=self.h(kw.pop("tenant", None), **kw.pop("headers", {})), **kw)

    def post(self, path, json=None, **kw):
        return self.c.post(path, json=json, headers=self.h(kw.pop("tenant", None), **kw.pop("headers", {})), **kw)


@pytest.fixture
def login(client):
    def _login(who: str, tenant: str | None = None, mfa: bool = False) -> Session:
        s = Session(client, who, tenant)
        return s.mfa() if mfa else s

    return _login
