"""Per-request transactions with the RLS context set by SET LOCAL (architecture.md 6.3)."""

from __future__ import annotations

import os
import sys
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field

import psycopg
from psycopg.pq import TransactionStatus
from psycopg.rows import dict_row

from .settings import get_saas_settings

APP_ROLES = ("mb_app", "mb_auth", "mb_ai", "mb_job")


class CommitAndRaise(Exception):  # noqa: N818
    """Raise inside tx() to refuse a request but keep what was written (the audit row)."""


@dataclass(frozen=True)
class DbContext:
    user_id: str = ""
    tenant_id: str = ""
    roles: tuple[str, ...] = field(default_factory=tuple)
    aal: str = "aal1"
    break_glass: str = ""
    signup: bool = False
    step_up: bool = False  # fresh authenticator code within the step-up window (M2)


CONNECT_TIMEOUT_S = 10  # a stuck connect fails with a clear error instead of hanging (login latency, 2026-12-27)


def connect(url: str | None = None) -> psycopg.Connection:
    # M9-TZ: the session zone is pinned to UTC, so nothing the database returns or compares depends on the
    # server's configured zone. Every calendar day is taken in a named zone in SQL (0027 zone_day/ctx_today).
    return psycopg.connect(url or get_saas_settings().database_url, row_factory=dict_row, options="-c TimeZone=UTC", connect_timeout=CONNECT_TIMEOUT_S)


# ---------------------------------------------------------------- connection reuse (login latency, 2026-12-27)
# Every tx() used to open (and close) its own connection: on Neon direct that is a TLS + SCRAM handshake, about
# 80 ms each, several per request. Now:
#   * request scope: one connection per HTTP request (RequestScope middleware), opened lazily by the first tx()
#     and reused by the later tx() blocks of that request. Each block is still its own transaction: SET LOCAL
#     ROLE, SET LOCAL search_path and set_config(..., true) are transaction-scoped and end at its commit or
#     rollback, so no role or app.* setting can pass from one block to the next. A block that finds the
#     request's connection busy (a nested tx(), or another thread) gets a connection of its own, as before.
#   * a small idle pool: at the end of a request a healthy, idle connection is kept for at most POOL_IDLE_S
#     seconds (at most POOL_MAX of them) so the next call of the same sign-in skips the handshake. Nothing pings
#     the database: an idle connection is closed by a local timer, so Neon free can still suspend its compute.
#     SAAS_DB_POOL_MAX=0 turns the pool off (request scope stays).
POOL_MAX = max(0, min(5, int(os.environ.get("SAAS_DB_POOL_MAX", "5") or 0)))
POOL_IDLE_S = max(1.0, min(60.0, float(os.environ.get("SAAS_DB_POOL_IDLE_S", "60") or 60)))


class _Pool:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._idle: list[tuple[str, float, psycopg.Connection]] = []
        self._timer: threading.Timer | None = None

    @staticmethod
    def _healthy(conn: psycopg.Connection) -> bool:
        return not conn.closed and not conn.broken and conn.info.transaction_status == TransactionStatus.IDLE

    def take(self, url: str) -> psycopg.Connection | None:
        stale: list[psycopg.Connection] = []
        got = None
        now = time.monotonic()
        with self._lock:
            keep = []
            for item in self._idle:
                u, at, c = item
                if now - at > POOL_IDLE_S or not self._healthy(c):
                    stale.append(c)
                elif got is None and u == url:
                    got = c
                else:
                    keep.append(item)
            self._idle = keep
        for c in stale:
            _close(c)
        return got

    def give(self, url: str, conn: psycopg.Connection) -> None:
        if POOL_MAX == 0 or not self._healthy(conn):
            _close(conn)
            return
        extra = None
        with self._lock:
            self._idle.append((url, time.monotonic(), conn))
            if len(self._idle) > POOL_MAX:
                extra = self._idle.pop(0)[2]
            self._arm()
        if extra is not None:
            _close(extra)

    def _arm(self) -> None:  # under the lock
        if self._timer is None and self._idle:
            self._timer = threading.Timer(POOL_IDLE_S + 0.5, self._reap)
            self._timer.daemon = True
            self._timer.start()

    def _reap(self) -> None:
        now = time.monotonic()
        with self._lock:
            self._timer = None
            old = [c for _u, at, c in self._idle if now - at > POOL_IDLE_S]
            self._idle = [i for i in self._idle if now - i[1] <= POOL_IDLE_S]
            self._arm()
        for c in old:
            _close(c)

    def drop_url(self, url: str) -> None:
        """Close every idle connection to this database (one was found dead: the others likely died with it,
        e.g. Neon suspended its compute or the database was dropped and made again)."""
        with self._lock:
            gone = [c for u, _at, c in self._idle if u == url]
            self._idle = [i for i in self._idle if i[0] != url]
        for c in gone:
            _close(c)

    def clear(self) -> None:
        with self._lock:
            items, self._idle = self._idle, []
            if self._timer is not None:
                self._timer.cancel()
                self._timer = None
        for _u, _at, c in items:
            _close(c)

    def size(self) -> int:
        with self._lock:
            return len(self._idle)


def _close(conn: psycopg.Connection) -> None:
    try:
        conn.close()
    except Exception:  # noqa: BLE001 - closing a dead connection
        pass


POOL = _Pool()


def pool_clear() -> None:
    """Close every idle pooled connection (tests that drop a database; shutdown)."""
    POOL.clear()


class _Scope:
    """The connection of one HTTP request."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.conns: dict[str, psycopg.Connection] = {}
        self.busy: set[str] = set()
        self.closed = False

    def acquire(self, url: str) -> tuple[psycopg.Connection, bool] | None:
        """(connection, reused) for this request, or None when it is busy or the request is over."""
        with self.lock:
            if self.closed or url in self.busy:
                return None
            self.busy.add(url)
            conn = self.conns.get(url)
        if conn is not None and not conn.closed and not conn.broken:
            return conn, True
        try:
            pooled = POOL.take(url)
            conn = pooled or connect(url)
        except BaseException:
            with self.lock:
                self.busy.discard(url)
            raise
        with self.lock:
            self.conns[url] = conn
        return conn, pooled is not None

    def release(self, url: str, drop: bool) -> None:
        with self.lock:
            self.busy.discard(url)
            conn = self.conns.pop(url, None) if drop else None
        if conn is not None:
            _close(conn)

    def finish(self) -> None:
        with self.lock:
            self.closed = True
            conns, self.conns = self.conns, {}
        for url, c in conns.items():
            POOL.give(url, c)


_SCOPE: ContextVar[_Scope | None] = ContextVar("mb_db_scope", default=None)


@contextmanager
def request_scope() -> Iterator[None]:
    """One database connection for everything in this block (one HTTP request)."""
    sc = _Scope()
    token = _SCOPE.set(sc)
    try:
        yield
    finally:
        _SCOPE.reset(token)
        sc.finish()


class RequestScope:
    """ASGI middleware: request_scope() around each HTTP request (added outermost in create_app)."""

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        sc = _Scope()
        token = _SCOPE.set(sc)
        try:
            return await self.app(scope, receive, send)
        finally:
            _SCOPE.reset(token)
            sc.finish()


def _setup(cur: psycopg.Cursor, role: str, ctx: DbContext) -> None:
    cur.execute(f"SET LOCAL ROLE {role}")  # role is from a fixed allow-list above
    cur.execute("SET LOCAL search_path = mb, public")
    cur.execute(
        "SELECT set_config('app.user_id', %s, true), set_config('app.tenant_id', %s, true),"
        " set_config('app.roles', %s, true), set_config('app.aal', %s, true),"
        " set_config('app.break_glass', %s, true), set_config('app.signup', %s, true), set_config('app.step_up', %s, true)",
        (ctx.user_id, ctx.tenant_id, ",".join(ctx.roles), ctx.aal, ctx.break_glass, "on" if ctx.signup else "off", "on" if ctx.step_up else "off"),
    )


@contextmanager
def _txn(conn: psycopg.Connection, role: str, ctx: DbContext) -> Iterator[psycopg.Cursor]:
    """One transaction on `conn`: the RLS context first, then commit, or rollback on any error."""
    cur = conn.cursor()
    try:
        _setup(cur, role, ctx)
        yield cur
    except CommitAndRaise:
        conn.commit()  # refusals keep their audit rows (D3); handlers raise before any other write
        raise
    except BaseException:
        if not conn.closed:
            try:
                conn.rollback()
            except psycopg.Error:
                pass  # a dead connection: it is dropped by the caller
        raise
    else:
        conn.commit()


@contextmanager
def tx(role: str = "mb_app", ctx: DbContext | None = None, url: str | None = None) -> Iterator[psycopg.Cursor]:
    """One transaction as a non-owner role. RLS is FORCED, so the role never bypasses policies."""
    if role not in APP_ROLES:
        raise ValueError("unknown database role")
    ctx = ctx or DbContext()
    sc = _SCOPE.get()
    got = None
    if sc is not None:
        key = url or get_saas_settings().database_url
        got = sc.acquire(key)
    if got is None:  # no request scope (jobs, scripts), a nested block, or another thread: its own connection
        with connect(url) as conn, _txn(conn, role, ctx) as cur:
            yield cur
        return
    conn, reused = got
    try:
        cm = _txn(conn, role, ctx)
        try:
            cur = cm.__enter__()
        except psycopg.OperationalError:
            if not reused:
                raise
            # an idle pooled connection the server closed: nothing of this block ran on it, so open a new one
            # (and drop the other idle ones to this database, which most likely died at the same moment)
            sc.release(key, True)
            POOL.drop_url(key)
            got = sc.acquire(key)
            if got is None:  # pragma: no cover - this url was just released
                raise
            conn = got[0]
            cm = _txn(conn, role, ctx)
            cur = cm.__enter__()
        try:
            yield cur
        except BaseException:
            if not cm.__exit__(*sys.exc_info()):
                raise
        else:
            cm.__exit__(None, None, None)
    finally:
        # kept for the next block only when the transaction ended cleanly (committed or rolled back)
        try:
            drop = conn.closed or conn.broken or conn.info.transaction_status != TransactionStatus.IDLE
        except Exception:  # noqa: BLE001
            drop = True
        sc.release(key, drop)
