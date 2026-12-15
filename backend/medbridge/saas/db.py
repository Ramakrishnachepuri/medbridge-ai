"""Per-request transactions with the RLS context set by SET LOCAL (architecture.md 6.3)."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field

import psycopg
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


def connect(url: str | None = None) -> psycopg.Connection:
    # M9-TZ: the session zone is pinned to UTC, so nothing the database returns or compares depends on the
    # server's configured zone. Every calendar day is taken in a named zone in SQL (0027 zone_day/ctx_today).
    return psycopg.connect(url or get_saas_settings().database_url, row_factory=dict_row, options="-c TimeZone=UTC")


@contextmanager
def tx(role: str = "mb_app", ctx: DbContext | None = None, url: str | None = None) -> Iterator[psycopg.Cursor]:
    """One transaction as a non-owner role. RLS is FORCED, so the role never bypasses policies."""
    if role not in APP_ROLES:
        raise ValueError("unknown database role")
    ctx = ctx or DbContext()
    with connect(url) as conn:
        cur = conn.cursor()
        try:
            cur.execute(f"SET LOCAL ROLE {role}")  # role is from a fixed allow-list above
            cur.execute("SET LOCAL search_path = mb, public")
            cur.execute(
                "SELECT set_config('app.user_id', %s, true), set_config('app.tenant_id', %s, true),"
                " set_config('app.roles', %s, true), set_config('app.aal', %s, true),"
                " set_config('app.break_glass', %s, true), set_config('app.signup', %s, true), set_config('app.step_up', %s, true)",
                (ctx.user_id, ctx.tenant_id, ",".join(ctx.roles), ctx.aal, ctx.break_glass, "on" if ctx.signup else "off", "on" if ctx.step_up else "off"),
            )
            yield cur
        except CommitAndRaise:
            conn.commit()  # refusals keep their audit rows (D3); handlers raise before any other write
            raise
        except BaseException:
            conn.rollback()
            raise
        else:
            conn.commit()
