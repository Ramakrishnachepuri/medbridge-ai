"""Login latency (owner, 2026-12-27): database connection reuse, fewer calls after Verify, a bounded and refunded
code email, idempotent code sends, double Verify, and the warm-up call. Production-shaped app (SAAS_ENV=prod, a
fake Resend), a real PostgreSQL, synthetic @example.test addresses only.

Connection reuse: one connection per HTTP request (db.RequestScope) and a small idle pool (at most 5, closed after
at most 60 s by a local timer, no pings). Each tx() block stays its own transaction, so the role, search_path and
every app.* setting end at its commit or rollback: a reused connection never carries one block's RLS context into
the next (checked here on the same backend pid, with tenant-scoped rows, after an error and after a rollback)."""

from __future__ import annotations

import time
import uuid

import httpx
import psycopg
import pytest

from medbridge.saas import db as dbmod
from medbridge.saas import totp
from medbridge.saas.db import DbContext, request_scope, tx

from .access_support import PLATFORM
from .conftest import ADMIN_URL
from .m10_support import GOOD_PW
from .test_pilot_email_code import PAT, _client, _code, _first, _person
from .test_prod_local_auth import ORIGIN, _db, prod_db, prod_template  # noqa: F401

PADM = "latency.padmin@example.test"


class Count:
    """Counts new database connections (db.connect), as the latency probe does."""

    def __init__(self, monkeypatch):
        self.n = 0
        orig = dbmod.connect

        def counted(url=None):
            self.n += 1
            return orig(url)

        monkeypatch.setattr(dbmod, "connect", counted)

    def take(self) -> int:
        n, self.n = self.n, 0
        return n


def _pid(cur) -> int:
    cur.execute("SELECT pg_backend_pid() AS p")
    return int(cur.fetchone()["p"])


def _ctx_seen(cur) -> dict:
    cur.execute(
        "SELECT current_user AS u, current_setting('app.user_id', true) AS uid, current_setting('app.tenant_id', true) AS tid,"
        " current_setting('app.roles', true) AS roles, current_setting('app.step_up', true) AS su, current_setting('search_path') AS sp"
    )
    return dict(cur.fetchone())


@pytest.fixture
def scoped(prod_db, monkeypatch):  # noqa: F811
    monkeypatch.setenv("SAAS_DATABASE_URL", prod_db)
    from medbridge.saas import settings

    settings.get_saas_settings.cache_clear()
    dbmod.pool_clear()
    yield prod_db
    dbmod.pool_clear()
    settings.get_saas_settings.cache_clear()


# ------------------------------------------------------------------ request-scoped connection and RLS
def test_one_connection_per_request_and_no_rls_context_passes_between_blocks(scoped, monkeypatch):
    other_tenant = str(uuid.uuid4())
    uid = _person(scoped, "rls.one@example.test", "patient")
    cnt = Count(monkeypatch)
    with request_scope():
        with tx("mb_app", DbContext(user_id=uid, tenant_id=PLATFORM, roles=("patient",), step_up=True)) as cur:
            pid1 = _pid(cur)
            seen = _ctx_seen(cur)
            assert seen["u"] == "mb_app" and seen["uid"] == uid and seen["tid"] == PLATFORM and seen["roles"] == "patient" and seen["su"] == "on"
            cur.execute("SELECT count(*) AS n FROM memberships")
            mine = cur.fetchone()["n"]
        with tx("mb_auth") as cur:  # a different role, no context: nothing of the block before is left
            assert _pid(cur) == pid1  # the same connection
            seen = _ctx_seen(cur)
            assert seen["u"] == "mb_auth" and seen["uid"] == "" and seen["tid"] == "" and seen["roles"] == "" and seen["su"] == "off"
        with tx("mb_app", DbContext(user_id=str(uuid.uuid4()), tenant_id=other_tenant)) as cur:
            assert _pid(cur) == pid1
            cur.execute("SELECT count(*) AS n FROM memberships")
            assert cur.fetchone()["n"] == 0  # another person and tenant see none of the first person's rows
        with tx("mb_app", DbContext(user_id=uid, tenant_id=PLATFORM)) as cur:
            cur.execute("SELECT count(*) AS n FROM memberships")
            assert cur.fetchone()["n"] == mine == 1
    assert cnt.take() == 1  # four blocks, one connection
    with tx("mb_auth") as cur:  # outside a request: its own connection, as before
        assert _ctx_seen(cur)["u"] == "mb_auth"
    assert cnt.take() == 1


def test_an_error_rolls_back_only_its_own_block_and_the_connection_stays_usable(scoped, monkeypatch):
    cnt = Count(monkeypatch)
    marker = "latency-" + uuid.uuid4().hex[:8]
    with request_scope():
        with pytest.raises(RuntimeError), tx("mb_auth") as cur:
            pid1 = _pid(cur)
            cur.execute("INSERT INTO mb_auth.attempts (bucket) VALUES (%s)", (marker,))
            raise RuntimeError("boom")
        with tx("mb_auth") as cur:
            assert _pid(cur) == pid1
            cur.execute("SELECT count(*) AS n FROM mb_auth.attempts WHERE bucket = %s", (marker,))
            assert cur.fetchone()["n"] == 0  # rolled back
            assert _ctx_seen(cur)["u"] == "mb_auth"
        with pytest.raises(psycopg.errors.UndefinedTable), tx("mb_app", DbContext(user_id=str(uuid.uuid4()))) as cur:
            cur.execute("SELECT * FROM no_such_table_here")  # a failed statement aborts the transaction
        with tx("mb_auth") as cur:  # and the next block starts clean on the same connection
            assert _pid(cur) == pid1 and _ctx_seen(cur)["uid"] == ""
            cur.execute("INSERT INTO mb_auth.attempts (bucket) VALUES (%s)", (marker,))
    assert cnt.take() == 1
    with _db(scoped, autocommit=True) as conn:
        assert conn.execute("SELECT count(*) FROM mb_auth.attempts WHERE bucket = %s", (marker,)).fetchone()[0] == 1


def test_commit_and_raise_keeps_the_audit_row_on_a_reused_connection(scoped):
    marker = "keep-" + uuid.uuid4().hex[:8]
    with request_scope():
        with tx("mb_auth") as cur:
            pid1 = _pid(cur)
        with pytest.raises(dbmod.CommitAndRaise), tx("mb_auth") as cur:
            assert _pid(cur) == pid1
            cur.execute("INSERT INTO mb_auth.attempts (bucket) VALUES (%s)", (marker,))
            raise dbmod.CommitAndRaise()
    with _db(scoped, autocommit=True) as conn:
        assert conn.execute("SELECT count(*) FROM mb_auth.attempts WHERE bucket = %s", (marker,)).fetchone()[0] == 1


def test_a_nested_block_gets_its_own_connection(scoped, monkeypatch):
    cnt = Count(monkeypatch)
    with request_scope():
        with tx("mb_app", DbContext(user_id=str(uuid.uuid4()))) as outer:
            p1 = _pid(outer)
            with tx("mb_auth") as inner:
                assert _pid(inner) != p1 and _ctx_seen(inner)["u"] == "mb_auth"
            assert _ctx_seen(outer)["u"] == "mb_app"
    assert cnt.take() == 2


def test_idle_pool_reuses_then_closes_after_the_idle_limit_without_pinging(scoped, monkeypatch):
    monkeypatch.setattr(dbmod, "POOL_IDLE_S", 0.6)
    cnt = Count(monkeypatch)
    with request_scope(), tx("mb_auth") as cur:
        p1 = _pid(cur)
    assert dbmod.POOL.size() == 1
    with request_scope(), tx("mb_app", DbContext(user_id=str(uuid.uuid4()))) as cur:
        assert _pid(cur) == p1  # the next request reuses it
        assert _ctx_seen(cur)["u"] == "mb_app"
    assert cnt.take() == 1
    deadline = time.monotonic() + 5
    while dbmod.POOL.size() and time.monotonic() < deadline:
        time.sleep(0.1)
    assert dbmod.POOL.size() == 0  # closed by the local timer
    with _db(scoped, autocommit=True) as conn:
        assert conn.execute("SELECT count(*) FROM pg_stat_activity WHERE pid = %s", (p1,)).fetchone()[0] == 0


def test_pool_is_bounded_and_can_be_turned_off(scoped, monkeypatch):
    import threading

    gate = threading.Barrier(7)

    def one():
        with request_scope(), tx("mb_auth") as cur:
            _pid(cur)
            gate.wait(10)

    ts = [threading.Thread(target=one) for _ in range(6)]
    for t in ts:
        t.start()
    gate.wait(10)
    for t in ts:
        t.join(10)
    assert dbmod.POOL.size() == 5  # six parallel requests, at most five idle connections kept
    dbmod.pool_clear()
    monkeypatch.setattr(dbmod, "POOL_MAX", 0)
    with request_scope(), tx("mb_auth"):
        pass
    assert dbmod.POOL.size() == 0


def test_a_pooled_connection_closed_by_the_server_is_replaced(scoped, monkeypatch):
    with request_scope(), tx("mb_auth") as cur:
        p1 = _pid(cur)
    with psycopg.connect(ADMIN_URL, autocommit=True) as conn:  # as when Neon suspends its compute (the owner login)
        conn.execute("SELECT pg_terminate_backend(%s)", (p1,))
    time.sleep(0.2)
    with request_scope(), tx("mb_auth") as cur:
        assert _pid(cur) != p1 and _ctx_seen(cur)["u"] == "mb_auth"


def test_every_pooled_connection_cut_off_at_once_is_replaced(scoped):
    """CI #293 (review e2e): the harness restores the database with DROP DATABASE ... WITH (FORCE) between tests,
    which cuts off every idle pooled connection at once; the next request must still answer (not 503)."""
    import threading

    gate = threading.Barrier(4)
    pids: list[int] = []

    def one():
        with request_scope(), tx("mb_auth") as cur:
            pids.append(_pid(cur))
            gate.wait(10)

    ts = [threading.Thread(target=one) for _ in range(3)]
    for t in ts:
        t.start()
    gate.wait(10)
    for t in ts:
        t.join(10)
    assert dbmod.POOL.size() == 3
    with psycopg.connect(ADMIN_URL, autocommit=True) as conn:  # the owner login, as conftest's drop uses
        conn.execute("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = %s AND pid = ANY(%s)", (scoped.rsplit("/", 1)[1], pids))
    time.sleep(0.2)
    with request_scope(), tx("mb_auth") as cur:
        assert _pid(cur) not in pids and _ctx_seen(cur)["u"] == "mb_auth"
    assert dbmod.POOL.size() == 1  # the dead ones are gone; only the new one is kept


def test_connect_timeout_is_set():
    assert dbmod.CONNECT_TIMEOUT_S == 10
    assert dbmod.POOL_MAX <= 5 and dbmod.POOL_IDLE_S <= 60


# ------------------------------------------------------------------ the sign-in chain over HTTP
def _admin_with_totp(c, url: str) -> tuple[str, str]:
    uid = _person(url, PADM, "platform_admin")
    with _db(url, autocommit=True) as conn:
        conn.execute("UPDATE mb.users SET display_name = 'Latency Admin' WHERE id = %s", (uid,))
    return uid, PADM


def _refresh_cookie(r) -> str:
    for h in r.headers.get_list("set-cookie"):
        if h.startswith("mb_refresh="):
            return h.split(";", 1)[0].split("=", 1)[1]
    return ""


def test_verify_answers_with_me_and_resume_replaces_session_refresh_and_me(prod_db, monkeypatch):  # noqa: F811
    c, box, _g = _client(monkeypatch)
    cnt = Count(monkeypatch)
    try:
        _person(prod_db, PAT, "patient")
        step = _first(c, PAT)
        assert c.post("/api/v2/auth/login/email-code", json={"flow_id": step["flow_id"]}).status_code == 200
        dbmod.pool_clear()
        monkeypatch.setattr(dbmod, "POOL_MAX", 0)  # count per request without the pool
        cnt.take()
        v = c.post("/api/v2/auth/login/verify", json={"flow_id": step["flow_id"], "method": "email_code", "code": _code(box, PAT)})
        assert v.status_code == 200, v.text
        assert cnt.take() == 1  # was 2 (one per tx)
        body = v.json()
        h = {"Authorization": f"Bearer {body['access_token']}"}
        me = c.get("/api/v2/me", headers=h).json()
        assert cnt.take() == 1  # was 2
        assert body["me"] == me and me["workspaces"] == ["patient"]
        assert "refresh_token" not in body and body["csrf_token"]
        rc = _refresh_cookie(v)
        c.cookies.clear()
        # resume: the strict Origin rule of /auth/session
        assert c.post("/api/v2/auth/resume", headers={"Cookie": f"mb_refresh={rc}"}).json()["error"] == "origin_not_allowed"
        assert c.post("/api/v2/auth/resume", headers={"Origin": "https://evil.example.test", "Cookie": f"mb_refresh={rc}"}).status_code == 403
        assert c.post("/api/v2/auth/resume", headers={"Origin": ORIGIN}).json()["error"] == "no_session"
        cnt.take()
        r = c.post("/api/v2/auth/resume", headers={"Origin": ORIGIN, "Cookie": f"mb_refresh={rc}"})
        assert r.status_code == 200, r.text
        assert cnt.take() == 1  # was /auth/session 0 + /auth/refresh 1 + /me 2
        assert r.json()["me"] == me and r.json()["aal"] == "aal2" and r.json()["mfa"] == "done"
        new = _refresh_cookie(r)
        assert new and new != rc
        assert any(h.startswith("mb_csrf=") for h in r.headers.get_list("set-cookie"))
        # the old cookie again is a reuse: the whole session ends and the cookies are cleared, as on /auth/refresh
        c.cookies.clear()
        again = c.post("/api/v2/auth/resume", headers={"Origin": ORIGIN, "Cookie": f"mb_refresh={rc}"})
        assert again.status_code == 401 and again.json()["error"] == "refresh_reused"
        assert any(h.startswith("mb_refresh=") and "Max-Age=0" in h for h in again.headers.get_list("set-cookie"))
        c.cookies.clear()
        assert c.post("/api/v2/auth/resume", headers={"Origin": ORIGIN, "Cookie": f"mb_refresh={new}"}).status_code == 401
    finally:
        c.__exit__(None, None, None)


def test_totp_verify_needs_one_connection_and_a_second_verify_is_refused_cleanly(prod_db, monkeypatch):  # noqa: F811
    c, box, _g = _client(monkeypatch)
    cnt = Count(monkeypatch)
    try:
        uid, email = _admin_with_totp(c, prod_db)
        s = _first(c, email)
        c.post("/api/v2/auth/login/email-code", json={"flow_id": s["flow_id"]})
        v = c.post("/api/v2/auth/login/verify", json={"flow_id": s["flow_id"], "method": "email_code", "code": _code(box, email)})
        h = {"Authorization": f"Bearer {v.json()['access_token']}"}
        secret = c.post("/api/v2/auth/mfa/enrol", headers=h).json()["secret"]
        assert c.post("/api/v2/auth/mfa/verify", json={"code": totp.code_at(secret, totp.current_step())}, headers=h).status_code == 200
        with _db(prod_db, autocommit=True) as conn:
            conn.execute("UPDATE mb_auth.totp_factors SET last_used_step = 0 WHERE user_id = %s", (uid,))
            conn.execute("DELETE FROM mb_auth.attempts")
        step = _first(c, email)
        assert "totp" in step["methods"]
        dbmod.pool_clear()
        monkeypatch.setattr(dbmod, "POOL_MAX", 0)
        cnt.take()
        code = totp.code_at(secret, totp.current_step())
        v = c.post("/api/v2/auth/login/verify", json={"flow_id": step["flow_id"], "method": "totp", "code": code})
        assert v.status_code == 200 and v.json()["me"]["workspaces"] == ["admin"], v.text
        assert cnt.take() == 1
        # a second press of Verify (same flow, same code): a clean 400 flow_invalid, no second session
        again = c.post("/api/v2/auth/login/verify", json={"flow_id": step["flow_id"], "method": "totp", "code": code})
        assert again.status_code == 400 and again.json()["error"] == "flow_invalid"
        with _db(prod_db, autocommit=True) as conn:
            n = conn.execute("SELECT count(*) FROM mb_auth.sessions WHERE user_id = %s AND auth_method = 'password+totp'", (uid,)).fetchone()[0]
        assert n == 1
    finally:
        c.__exit__(None, None, None)


def test_health_is_the_warm_up_and_touches_the_database_once(prod_db, monkeypatch):  # noqa: F811
    c, _box, _g = _client(monkeypatch)
    cnt = Count(monkeypatch)
    try:
        dbmod.pool_clear()
        cnt.take()
        r = c.get("/api/v2/health")
        assert r.status_code == 200 and r.json() == {"status": "ok", "env": "prod", "database": "ok"}
        assert cnt.take() == 1  # one new connection (it wakes Neon) and nothing written
        r = c.get("/api/v2/health")
        assert r.status_code == 200 and cnt.take() == 0  # warm: the pooled connection
    finally:
        c.__exit__(None, None, None)


# ------------------------------------------------------------------ the code email: idempotent, bounded, refunded
def _quota(url: str) -> int:
    with _db(url, autocommit=True) as conn:
        r = conn.execute("SELECT coalesce(sum(sent), 0) FROM mb_auth.email_quota").fetchone()
    return int(r[0])


def _audits(url: str, action: str) -> list[dict]:
    with _db(url, autocommit=True) as conn:
        rows = conn.execute("SELECT outcome, details FROM mb.audit_log WHERE action = %s ORDER BY id", (action,)).fetchall()
    return [{"outcome": r[0], "details": r[1]} for r in rows]


@pytest.mark.parametrize("failure", ["status_500", "timeout", "connect_error", "resend_429"])
def test_a_failed_code_email_is_refunded_audited_and_resend_works_at_once(prod_db, monkeypatch, failure):  # noqa: F811
    c, box, _g = _client(monkeypatch)
    try:
        _person(prod_db, PAT, "patient")
        step = _first(c, PAT)
        before = _quota(prod_db)

        def broken(req: httpx.Request) -> httpx.Response:
            if failure == "timeout":
                raise httpx.ReadTimeout("slow", request=req)
            if failure == "connect_error":
                raise httpx.ConnectError("down", request=req)
            return httpx.Response(429 if failure == "resend_429" else 500, json={})

        c.app.state.mailer.transport = httpx.MockTransport(broken)
        t0 = time.perf_counter()
        r = c.post("/api/v2/auth/login/email-code", json={"flow_id": step["flow_id"]})
        assert time.perf_counter() - t0 < 6
        assert r.status_code == 503 and r.json()["error"] == "code_send_failed", r.text
        assert _quota(prod_db) == before  # the budget is given back
        failed = _audits(prod_db, "email.send_failed")
        reason = {"status_500": "status_500", "timeout": "timeout", "connect_error": "email_failed", "resend_429": "resend_429"}[failure]
        assert failed[-1]["outcome"] == "error" and failed[-1]["details"]["reason"] == reason and failed[-1]["details"]["refunded"] is True
        assert PAT not in str(failed[-1]["details"])  # no address in the audit row
        assert _audits(prod_db, "login.email_code")[-1]["details"]["reason"] == "code_send_failed"
        with _db(prod_db, autocommit=True) as conn:
            t = conn.execute("SELECT consumed_at, extra FROM mb_auth.email_tokens WHERE flow_id = %s", (step["flow_id"],)).fetchone()
        assert t[0] is not None and t[1]["send_failed"] is True  # the unsent code is withdrawn
        # Resend at once (no 60-second wait after a failed send) delivers a new code that works
        c.app.state.mailer.transport = httpx.MockTransport(box.handle)
        ok = c.post("/api/v2/auth/login/email-code", json={"flow_id": step["flow_id"]})
        assert ok.status_code == 200 and "already_sent" not in ok.json(), ok.text
        assert _quota(prod_db) == before + 1
        v = c.post("/api/v2/auth/login/verify", json={"flow_id": step["flow_id"], "method": "email_code", "code": _code(box, PAT)})
        assert v.status_code == 200, v.text
    finally:
        c.__exit__(None, None, None)


def test_idempotent_send_inside_60_seconds_but_a_locked_code_still_waits(prod_db, monkeypatch):  # noqa: F811
    c, box, _g = _client(monkeypatch)
    try:
        _person(prod_db, PAT, "patient")
        step = _first(c, PAT)
        assert c.post("/api/v2/auth/login/email-code", json={"flow_id": step["flow_id"]}).status_code == 200
        q = _quota(prod_db)
        for _ in range(3):  # a triple press: one email, one budget unit, no rate-limit use
            r = c.post("/api/v2/auth/login/email-code", json={"flow_id": step["flow_id"]})
            assert r.status_code == 200 and r.json()["already_sent"] is True
        assert len([m for m in box.sent if m["to"] == [PAT]]) == 1 and _quota(prod_db) == q
        code = _code(box, PAT)
        bad = "000000" if code != "000000" else "111111"
        for _ in range(5):
            c.post("/api/v2/auth/login/verify", json={"flow_id": step["flow_id"], "method": "email_code", "code": bad})
        # the flow itself is locked after 5 wrong tries (unchanged); a fresh flow shows the code rule
        step2 = _first(c, PAT)
        assert c.post("/api/v2/auth/login/email-code", json={"flow_id": step2["flow_id"]}).status_code == 200
        with _db(prod_db, autocommit=True) as conn:
            conn.execute("UPDATE mb_auth.email_tokens SET attempts = 5 WHERE flow_id = %s", (step2["flow_id"],))
        r = c.post("/api/v2/auth/login/email-code", json={"flow_id": step2["flow_id"]})
        assert r.status_code == 429 and r.json()["error"] == "code_wait"  # a locked code gives no early new one
    finally:
        c.__exit__(None, None, None)


def test_resend_client_is_shared_with_keep_alive_and_bounded_timeouts():
    from medbridge.saas import mailer

    t = mailer.RESEND_TIMEOUT
    assert (t.connect, t.read, t.write, t.pool) == (3.0, 3.0, 3.0, 1.0)
    m = mailer.Mailer.__new__(mailer.Mailer)
    m.transport = None
    m._lock = __import__("threading").Lock()
    a, b = m._client(), m._client()
    assert a is b  # one client per process
    tr = httpx.MockTransport(lambda r: httpx.Response(200, json={}))
    m.transport = tr
    own = m._client()
    assert own is not a and m._client() is own


def test_password_sign_in_still_neutral_and_session_cookie_rules_unchanged(prod_db, monkeypatch):  # noqa: F811
    c, _box, _g = _client(monkeypatch)
    try:
        r = c.post("/api/v2/auth/password/login", json={"email": "nobody.latency@example.test", "password": GOOD_PW})
        assert r.status_code == 400 and r.json()["error"] == "login_invalid"
        assert c.post("/api/v2/auth/session", headers={"Origin": ORIGIN}).json()["error"] == "no_session"
    finally:
        c.__exit__(None, None, None)
