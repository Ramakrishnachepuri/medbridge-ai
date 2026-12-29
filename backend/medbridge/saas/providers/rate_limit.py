"""Service 9, caching and rate limiting: the ``RateLimiter`` interface for P5 per-feature limits (uploads,
analyses, voice, messages) and the gateway's provider budgets.

``postgres`` (working, default): the same table and the same counting as the sign-in limits (auth._limit:
``mb_auth.attempts`` rows, counted inside the caller's transaction, so a limit holds across API processes). The
sign-in limits keep their own proven code path in auth.py; this adapter is for new callers. ``memory`` (mock,
tests). ``redis`` (Upstash or Render Key Value): needs paid activation (code), disabled stub.

``hit(bucket, limit, window_s)`` records one event and answers whether it was allowed (a refused hit is not
recorded). ``count_since(bucket, since_sql)`` reads a calendar-window count (UTC day or month) for budgets.
"""

from __future__ import annotations

import calendar
import re
import threading
import time
from collections.abc import Callable
from contextlib import AbstractContextManager

from .base import NotActivated

_BUCKET = re.compile(r"^[a-z0-9_:.\-]{3,120}$")
WINDOWS = {"day": "date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'", "month": "date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'"}


def _bucket(b: str) -> str:
    if not _BUCKET.match(b):
        raise ValueError("bad bucket name")
    return b


class PostgresRateLimiter:
    name = "postgres"

    def __init__(self, connect: Callable[[], AbstractContextManager] | None = None):
        if connect is None:
            from ..db import tx

            def connect():
                return tx("mb_auth")

        self.connect = connect

    def hit(self, bucket: str, limit: int, window_s: int, cur=None) -> bool:
        if cur is None:
            with self.connect() as c:
                return self.hit(bucket, limit, window_s, c)
        b = _bucket(bucket)
        cur.execute("SELECT count(*) AS n FROM mb_auth.attempts WHERE bucket = %s AND created_at > now() - make_interval(secs => %s)", (b, window_s))
        if cur.fetchone()["n"] >= limit:
            return False
        cur.execute("INSERT INTO mb_auth.attempts (bucket) VALUES (%s)", (b,))
        return True

    def take_calendar(self, bucket: str, daily: int, monthly: int, lock_key: int = 2026122803) -> str | None:
        """Budget take for UTC calendar windows: None when allowed (and recorded), else 'daily' or 'monthly'."""
        b = _bucket(bucket)
        with self.connect() as cur:
            cur.execute("SELECT pg_advisory_xact_lock(%s)", (lock_key,))
            cur.execute(
                f"SELECT count(*) FILTER (WHERE created_at >= {WINDOWS['day']}) AS d, count(*) AS m FROM mb_auth.attempts WHERE bucket = %s AND created_at >= {WINDOWS['month']}",
                (b,),
            )
            r = cur.fetchone()
            if r["m"] >= monthly:
                return "monthly"
            if r["d"] >= daily:
                return "daily"
            cur.execute("INSERT INTO mb_auth.attempts (bucket) VALUES (%s)", (b,))
        return None


class MemoryRateLimiter:
    name = "memory"

    def __init__(self, clock: Callable[[], float] = time.time):
        self.clock = clock
        self.events: dict[str, list[float]] = {}
        self._lock = threading.Lock()

    def hit(self, bucket: str, limit: int, window_s: int, cur=None) -> bool:
        b = _bucket(bucket)
        now = self.clock()
        with self._lock:
            ev = [t for t in self.events.get(b, []) if t > now - window_s]
            if len(ev) >= limit:
                self.events[b] = ev
                return False
            ev.append(now)
            self.events[b] = ev
            return True

    def take_calendar(self, bucket: str, daily: int, monthly: int, lock_key: int = 0) -> str | None:
        b = _bucket(bucket)
        now = self.clock()
        g = time.gmtime(now)
        day0, month0 = now - (now % 86400), calendar.timegm((g.tm_year, g.tm_mon, 1, 0, 0, 0))
        with self._lock:
            ev = self.events.setdefault(b, [])
            if sum(1 for t in ev if t >= month0) >= monthly:
                return "monthly"
            if sum(1 for t in ev if t >= day0) >= daily:
                return "daily"
            ev.append(now)
        return None


class StubRateLimiter:
    def __init__(self, name: str):
        self.name = name

    def hit(self, *a, **k) -> bool:
        raise NotActivated(self.name)

    def take_calendar(self, *a, **k):
        raise NotActivated(self.name)


def make(name: str, env: str, connect=None):
    if name == "postgres":
        return PostgresRateLimiter(connect)
    if name == "memory":
        return MemoryRateLimiter()
    return StubRateLimiter(name)
