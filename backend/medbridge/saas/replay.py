"""UAT 2026-12-19 (owner item 2): a repeated create is answered once.

Bookings carry an Idempotency-Key and the database refuses a second live visit for one time (0014, 0022);
family and member invitations refuse a second open invitation; a cancel or a withdrawal only changes a
state once. The creates below had no such guard, so a double press, a retry after a lost reply, or a
second tab could add the same report, medicine or profile twice:

  POST /patient/{pid}/reports, /patient/{pid}/medicines, /patient/{pid}/medicines/save (new medicine),
  /patient/profiles.

`once(...)` keys the request on the signed-in user, the route and the Idempotency-Key header when the
browser sends one. A hash of the exact request body is used instead ONLY on routes where two identical creates
inside WINDOW_S can never be intended (a report or a medicine with every field the same); a profile create is
keyed on the Idempotency-Key alone, because a deliberate second create must reach the server and get its own
answer (409 for a second own profile), never a replay of the first. A delete by the same person forgets that
person's remembered answers, so deleting a row and adding it again is written again. While the first request with that key runs, a
second one waits for it; for WINDOW_S seconds (8) after it succeeded, the same request gets the same answer
again (with `replayed: true` added), and nothing is written twice. A failed request is not remembered, so
the person can correct and try again at once. The memory is per API process: the review and production API
run one uvicorn worker (render.*.yaml), and a restart only shortens the window. Nothing about the request
is kept except the hash and the answer the person already received, and only for WINDOW_S seconds.
"""

from __future__ import annotations

import hashlib
import json
import os
import threading
import time
from collections.abc import Callable
from typing import Any

WINDOW_S = 8.0
_lock = threading.Lock()
_done: dict[str, tuple[float, Any]] = {}
_running: dict[str, threading.Lock] = {}


_owner: dict[str, str] = {}  # key -> user id, for forget_user


def key_of(user_id: str, route: str, body: Any, idem: str = "", *, body_dedupe: bool = True) -> str | None:
    """None: no guard (no Idempotency-Key and the route does not allow body dedupe)."""
    has_key = bool(idem and idem.strip())
    if not has_key and not body_dedupe:
        return None
    raw = idem.strip()[:80] if has_key else json.dumps(body, sort_keys=True, default=str)
    # the database too: a test or a restore that starts a new database never sees an earlier answer
    db = hashlib.sha256(os.environ.get("SAAS_DATABASE_URL", "").encode()).hexdigest()[:16]
    k = hashlib.sha256(f"{db}\x00{user_id}\x00{route}\x00{'k' if has_key else 'b'}\x00{raw}".encode()).hexdigest()
    with _lock:
        _owner[k] = f"{db}\x00{user_id}"
    return k


def _sweep(now: float) -> None:
    for k in [k for k, (t, _) in _done.items() if now - t > WINDOW_S]:
        _done.pop(k, None)
        _owner.pop(k, None)
        lk = _running.get(k)
        if lk is not None and not lk.locked():
            _running.pop(k, None)


def once(key: str | None, f: Callable[[], Any]) -> Any:
    if key is None:
        return f()
    with _lock:
        _sweep(time.monotonic())
        lk = _running.setdefault(key, threading.Lock())
    with lk:
        with _lock:
            hit = _done.get(key)
        if hit is not None and time.monotonic() - hit[0] <= WINDOW_S:
            v = hit[1]
            return {**v, "replayed": True} if isinstance(v, dict) else v
        v = f()  # raises: nothing remembered
        with _lock:
            _done[key] = (time.monotonic(), v)
        return v


def forget_user(user_id: str) -> None:
    """After a delete: the person's next identical create is a new row, not a replay."""
    db = hashlib.sha256(os.environ.get("SAAS_DATABASE_URL", "").encode()).hexdigest()[:16]
    who = f"{db}\x00{user_id}"
    with _lock:
        for k in [k for k, o in _owner.items() if o == who]:
            _done.pop(k, None)
            _owner.pop(k, None)


def reset() -> None:
    """Tests only."""
    with _lock:
        _owner.clear()
        _done.clear()
        _running.clear()
