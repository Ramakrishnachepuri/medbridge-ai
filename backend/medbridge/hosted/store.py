"""Where rate-limit and quota counters are persisted, so limits survive a restart.

Render's free plan has no disk, so the in-process counters in limits.py are the working copy and a
CounterStore keeps a durable copy of them:

* MemoryStore   - default. Nothing leaves the process; counters reset on restart.
* UpstashStore  - Upstash Redis over its REST API (UPSTASH_REDIS_REST_URL / _TOKEN). Free tier,
                  no payment method. Used for counters and cooldown marks ONLY.

What may be written (enforced by `_check_key`): keys under `rl:ip:<HMAC-SHA256 of IP>:...`,
`quota:<provider>:<model>:...` and `cooldown:<provider>:<model>`, integer values only, and every
key gets a TTL. Never question text, answers, report/profile data or raw IP addresses.

Reads happen once per counter group per process (hydration after a restart); after that the
in-memory copy answers every check and the store only receives increments. Commands per call are
kept low because Upstash's free tier counts every command (500K per month): a pipeline of N
commands costs N, EXPIRE is only sent when a key was just created (its INCRBY returned the amount).

Write-behind (UPSTASH_WRITE_BEHIND, default on in production via build_store): increments and
cooldown marks are queued and sent by one background thread, merged into as few pipelines as
possible (increments of the same key are summed), so a chat request never waits for an Upstash
round trip. The in-process counters are the working copy either way, so limits are enforced
exactly as before; only the durable copy may lag by a fraction of a second. `flush()` waits for the
queue (used at shutdown and in tests). Objects created directly default to synchronous writes.

If Upstash is unreachable, slow (> UPSTASH_TIMEOUT_S, default 0.3 s) or errors, the store logs the
error class (never the token or URL), switches to "degraded" for UPSTASH_RETRY_S seconds and the API
keeps working from memory (fail open). /api/v1/health shows the store, its state and the last error.
"""

from __future__ import annotations

import logging
import re
import threading
import time
from collections import deque
from datetime import UTC, datetime
from typing import Protocol

import httpx

from . import timing
from .quota import PACIFIC

log = logging.getLogger("medbridge.hosted.store")

_ALLOWED_KEY = re.compile(
    r"^(rl:ip:[0-9a-f]{32}:(m:\d{1,12}|d:\d{4}-\d{2}-\d{2})|quota:[a-z]{2,10}:[A-Za-z0-9._/-]{1,60}:(d:\d{4}-\d{2}-\d{2}|m:\d{1,12}):(req|tok)|cooldown:[a-z]{2,10}:[A-Za-z0-9._/-]{1,60})$"
)


class StoreError(RuntimeError):
    pass


def _check_key(key: str) -> str:
    if not _ALLOWED_KEY.match(key):
        raise ValueError("key outside the allowed counter namespaces")
    return key


class CounterStore(Protocol):
    name: str

    def incr_many(self, items: list[tuple[str, int, int]]) -> list[int] | None: ...

    def get_many(self, keys: list[str]) -> list[int | None] | None: ...

    def set_many(self, items: list[tuple[str, int, int]]) -> bool: ...

    def status(self) -> dict: ...


class MemoryStore:
    """No durable copy: the in-process counters are all there is."""

    name = "memory"
    durable = False

    def incr_many(self, items):
        return None

    def get_many(self, keys):
        return None

    def set_many(self, items):
        return False

    def flush(self, timeout: float = 2.0) -> bool:
        return True

    def status(self) -> dict:
        return {
            "store": "memory",
            "durable": False,
            "degraded": True,
            "degraded_reason": "no durable store configured (UPSTASH_REDIS_REST_URL / _TOKEN not set)",
            "note": "Counters are kept in memory and reset when the server restarts.",
        }


class UpstashStore:
    """Upstash Redis REST store with fail-open to memory."""

    name = "upstash"
    durable = True

    def __init__(
        self,
        url: str,
        token: str,
        timeout_s: float = 0.3,
        retry_s: float = 30.0,
        daily_command_budget: int = 15000,
        client: httpx.Client | None = None,
        clock=time.time,
        write_behind: bool = False,
    ):
        self._url = url.rstrip("/")
        self._token = token
        self._timeout = timeout_s
        self._retry_s = retry_s
        self._daily_budget = daily_command_budget
        self._http = client or httpx.Client(timeout=httpx.Timeout(timeout_s), trust_env=False)
        self._clock = clock
        self._lock = threading.Lock()
        self._down_until = 0.0
        self.last_error_class: str | None = None
        self.last_error_at: str | None = None
        self.last_ok_at: str | None = None
        self._cmd_day = ""
        self.commands_today = 0
        self.write_behind = write_behind
        self._q: deque = deque()  # ("incr", items) | ("set", items)
        self._cv = threading.Condition()
        self._busy = False
        self._worker: threading.Thread | None = None

    # ── plumbing ──────────────────────────────────────────────────────────
    def _today(self) -> str:
        return datetime.fromtimestamp(self._clock(), PACIFIC).date().isoformat()

    def _usable(self, n_cmds: int) -> bool:
        now = self._clock()
        with self._lock:
            if self._cmd_day != self._today():
                self._cmd_day, self.commands_today = self._today(), 0
            if now < self._down_until:
                return False
            if self._daily_budget and self.commands_today + n_cmds > self._daily_budget:
                self._fail("daily_command_budget", log_it=self.last_error_class != "daily_command_budget", until=now + 3600)
                return False
            self.commands_today += n_cmds
            return True

    def _fail(self, cls: str, log_it: bool = True, until: float | None = None) -> None:
        self.last_error_class = cls
        self.last_error_at = datetime.now(UTC).isoformat(timespec="seconds")
        self._down_until = until if until is not None else self._clock() + self._retry_s
        if log_it:
            log.warning("counter store degraded, using memory: %s", cls)

    def _pipeline(self, cmds: list[list]) -> list | None:
        if not cmds or not self._usable(len(cmds)):
            return None
        t0 = time.perf_counter()
        try:
            return self._pipeline_send(cmds)
        finally:
            timing.add("upstash", (time.perf_counter() - t0) * 1000)  # only when called on a request's own thread

    def _pipeline_send(self, cmds: list[list]) -> list | None:
        try:
            r = self._http.post(f"{self._url}/pipeline", headers={"Authorization": f"Bearer {self._token}"}, json=cmds, timeout=self._timeout)
        except httpx.HTTPError as exc:
            with self._lock:
                self._fail(exc.__class__.__name__)
            return None
        if r.status_code != 200:
            with self._lock:
                self._fail(f"http {r.status_code}")
            return None
        try:
            body = r.json()
            out = []
            for item in body:
                if "error" in item:
                    raise StoreError("command error")
                out.append(item.get("result"))
        except Exception:
            with self._lock:
                self._fail("bad_response")
            return None
        with self._lock:
            self.last_ok_at = datetime.now(UTC).isoformat(timespec="seconds")
        return out

    # ── write-behind queue ────────────────────────────────────────────────
    def _enqueue(self, kind: str, items: list) -> None:
        with self._cv:
            self._q.append((kind, items))
            if self._worker is None or not self._worker.is_alive():
                self._worker = threading.Thread(target=self._run, name="upstash-writer", daemon=True)
                self._worker.start()
            self._cv.notify()

    def _run(self) -> None:
        while True:
            with self._cv:
                while not self._q:
                    self._busy = False
                    self._cv.notify_all()
                    self._cv.wait()
                self._busy = True
                batch = list(self._q)
                self._q.clear()
            incr: dict[str, list[int]] = {}
            sets: dict[str, tuple[int, int]] = {}
            for kind, items in batch:
                if kind == "incr":
                    for k, a, ttl in items:
                        cur = incr.setdefault(k, [0, 0])
                        cur[0] += a
                        cur[1] = max(cur[1], ttl)
                else:
                    for k, v, ttl in items:
                        sets[k] = (v, ttl)
            try:
                if incr:
                    self._incr_now([(k, a, ttl) for k, (a, ttl) in incr.items() if a])
                if sets:
                    self._set_now([(k, v, ttl) for k, (v, ttl) in sets.items()])
            except Exception as exc:  # pragma: no cover - the writer must never die
                with self._lock:
                    self._fail(f"writer {exc.__class__.__name__}")

    def flush(self, timeout: float = 2.0) -> bool:
        """Wait until every queued write was sent (or failed). True when the queue is empty."""
        end = time.monotonic() + timeout
        with self._cv:
            while self._q or self._busy:
                left = end - time.monotonic()
                if left <= 0:
                    return False
                self._cv.wait(left)
        return True

    # ── CounterStore ──────────────────────────────────────────────────────
    def incr_many(self, items: list[tuple[str, int, int]]) -> list[int] | None:
        """INCRBY each key; EXPIRE only keys this call created. Returns the new values or None
        (always None in write-behind mode: the write happens later, off the request)."""
        items = [(_check_key(k), int(a), int(ttl)) for k, a, ttl in items]
        if self.write_behind:
            if items:
                self._enqueue("incr", items)
            return None
        return self._incr_now(items)

    def _incr_now(self, items: list[tuple[str, int, int]]) -> list[int] | None:
        res = self._pipeline([["INCRBY", k, a] for k, a, _ in items])
        if res is None:
            return None
        vals = [int(v) for v in res]
        new = [["EXPIRE", k, ttl] for (k, a, ttl), v in zip(items, vals) if v == a]
        if new:
            self._pipeline(new)
        return vals

    def get_many(self, keys: list[str]) -> list[int | None] | None:
        keys = [_check_key(k) for k in keys]
        if not keys:
            return []
        res = self._pipeline([["MGET", *keys]])
        if res is None:
            return None
        out = []
        for v in res[0] or []:
            try:
                out.append(int(v) if v is not None else None)
            except (TypeError, ValueError):
                out.append(None)
        return out

    def set_many(self, items: list[tuple[str, int, int]]) -> bool:
        items = [(_check_key(k), int(v), int(ttl)) for k, v, ttl in items]
        if self.write_behind:
            if items:
                self._enqueue("set", items)
            return True
        return self._set_now(items)

    def _set_now(self, items: list[tuple[str, int, int]]) -> bool:
        cmds = [["SET", k, v, "EX", max(1, ttl)] for k, v, ttl in items]
        return self._pipeline(cmds) is not None

    def status(self) -> dict:
        now = self._clock()
        degraded = now < self._down_until
        return {
            "store": "upstash",
            "durable": True,
            "degraded": degraded,
            "fallback_in_use": "memory" if degraded else None,
            "last_error_class": self.last_error_class,
            "last_error_at": self.last_error_at,
            "last_ok_at": self.last_ok_at,
            "commands_today_this_process": self.commands_today,
            "write_behind": self.write_behind,
            "daily_command_budget": self._daily_budget,
            "note": "Rate limits, budgets and cooldowns are persisted in Upstash Redis and survive restarts; counters only, with TTLs."
            if not degraded
            else "Upstash is unreachable right now; counting in memory until it answers again.",
        }


def build_store(s) -> MemoryStore | UpstashStore:
    url = (s.upstash_redis_rest_url or "").strip()
    token = s.upstash_redis_rest_token.get_secret_value().strip()
    if url and token:
        if not url.startswith("https://"):
            log.warning("UPSTASH_REDIS_REST_URL must start with https://; using memory counters")
            return MemoryStore()
        return UpstashStore(url, token, s.upstash_timeout_s, s.upstash_retry_s, s.upstash_daily_command_budget, write_behind=getattr(s, "upstash_write_behind", False))
    return MemoryStore()
