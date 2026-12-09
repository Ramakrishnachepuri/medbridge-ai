"""Per-request stage timings for /api/v1/chat (no content, no identifiers).

One `Timings` object lives for one chat request. app.py creates it and makes it the current one
(a context variable, so chat.py, providers.py and store.py can add to it without new arguments),
then sends it back two ways:

* a `Server-Timing` header, e.g.
  `rate_limit;dur=2.1, retrieval;dur=41.0, llm;dur=1630.4, a1_answer;dur=1622.0;desc="gemini:gemini-3.5-flash-lite ok tok=2210", total;dur=1702.9`
  (the JSON body is not changed: API contract v1 keeps exactly its fields);
* the metadata-only log line of the request.

Each provider attempt is recorded as purpose (rewrite | answer), provider, model, outcome
(ok | quota | error | skipped:<why>), a short error class, and milliseconds. Error classes are the
same short codes /api/v1/health already shows; never request text, answer text, keys or IPs.

The request also carries a deadline for LLM work (CHAT_LLM_DEADLINE_S): providers shorten their
timeout to what is left, and the pool stops trying more providers when too little time is left,
so a slow or failing provider chain ends in a retrieval-only answer instead of a minute's wait.
Outside a request (unit tests, scripts) nothing is recorded and there is no deadline.
"""

from __future__ import annotations

import contextvars
import re
import time
from contextlib import contextmanager

_current: contextvars.ContextVar[Timings | None] = contextvars.ContextVar("medbridge_timings", default=None)
_NAME = re.compile(r"[^a-z0-9_]")
_CLS = re.compile(r"[^A-Za-z0-9_.:= -]")
_DESC = re.compile(r"[^A-Za-z0-9_.:=/ -]")


class Timings:
    def __init__(self, deadline_s: float | None = None, clock=time.perf_counter):
        self.clock = clock
        self.t0 = clock()
        self.deadline = self.t0 + deadline_s if deadline_s else None
        self.stages: dict[str, float] = {}
        self.counts: dict[str, int] = {}
        self.attempts: list[dict] = []
        self.cached = False
        self.meta: dict[str, int] = {}  # counts only: sentences removed, private lane, LLM calls

    # ── recording ─────────────────────────────────────────────────────────
    def add(self, name: str, ms: float) -> None:
        name = _NAME.sub("_", name.lower())[:32]
        self.stages[name] = self.stages.get(name, 0.0) + ms
        self.counts[name] = self.counts.get(name, 0) + 1

    @contextmanager
    def stage(self, name: str):
        t = self.clock()
        try:
            yield
        finally:
            self.add(name, (self.clock() - t) * 1000)

    def attempt(self, purpose: str, provider: str, model: str, outcome: str, ms: float, error_class: str | None = None) -> None:
        row = {"purpose": purpose, "provider": provider, "model": model, "outcome": outcome, "ms": round(ms, 1)}
        if error_class:
            row["error_class"] = _CLS.sub("", error_class)[:80]
        self.attempts.append(row)

    # ── deadline ──────────────────────────────────────────────────────────
    def left_s(self) -> float | None:
        return None if self.deadline is None else self.deadline - self.clock()

    # ── output ────────────────────────────────────────────────────────────
    def total_ms(self) -> float:
        return (self.clock() - self.t0) * 1000

    def as_dict(self) -> dict:
        return {
            "total_ms": round(self.total_ms(), 1),
            "cached": self.cached,
            "stages": {k: round(v, 1) for k, v in self.stages.items()},
            "attempts": list(self.attempts),
        }

    def header(self) -> str:
        parts = [f"{k};dur={v:.1f}" for k, v in self.stages.items()]
        for i, a in enumerate(self.attempts, 1):
            desc = f"{a['provider']}:{a['model']} {a['outcome']}"
            if a.get("tokens") is not None:
                desc += f" tok={a['tokens']}"
            if a.get("error_class"):
                desc += f" err={a['error_class']}"
            parts.append(f'a{i}_{a["purpose"]};dur={a["ms"]:.1f};desc="{_DESC.sub("", desc)[:120]}"')
        for k, v in self.meta.items():
            parts.append(f'{_NAME.sub("_", k)};desc="{int(v)}"')
        if self.cached:
            parts.append('cache_hit;desc="cached"')
        parts.append(f"total;dur={self.total_ms():.1f}")
        return ", ".join(parts)

    def log_line(self) -> str:
        st = " ".join(f"{k}={v:.0f}" for k, v in self.stages.items())
        at = " ".join(f"{a['purpose']}:{a['provider']}:{a['outcome']}:{a['ms']:.0f}" for a in self.attempts)
        return f"stages[{st}] attempts[{at}]"


def current() -> Timings | None:
    return _current.get()


def activate(t: Timings | None):
    return _current.set(t)


def reset(token) -> None:
    _current.reset(token)


@contextmanager
def stage(name: str):
    """Times a block into the current request's timings; a no-op outside a request."""
    t = _current.get()
    if t is None:
        yield
        return
    with t.stage(name):
        yield


def add(name: str, ms: float) -> None:
    t = _current.get()
    if t is not None:
        t.add(name, ms)


def left_s() -> float | None:
    t = _current.get()
    return None if t is None else t.left_s()
