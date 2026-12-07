"""In-memory rate limiting, daily LLM budget and a short answer cache.

Single process (Render free runs one instance, one worker), so plain dicts with a lock are
enough and nothing is written to disk. Counters reset when the service restarts; that is
acceptable for a free demo and is documented.

* per IP: RATE_PER_MIN requests per rolling minute, RATE_PER_DAY per rolling 24 h -> 429
* per provider: ProviderBudget keeps each free-tier model under its RPM / RPD / TPM / TPD limits
  (daily counters reset at midnight America/Los_Angeles). When every provider is out of budget
  the API still answers, from retrieval only (mode="fallback").
* cache: identical questions (same language, no history, no personal context) for CACHE_TTL_S.
"""

from __future__ import annotations

import hashlib
import threading
import time
from collections import OrderedDict, deque
from datetime import datetime
from zoneinfo import ZoneInfo

_PACIFIC = ZoneInfo("America/Los_Angeles")


class RateLimiter:
    def __init__(self, per_min: int, per_day: int, clock=time.monotonic):
        self.per_min = per_min
        self.per_day = per_day
        self.clock = clock
        self._hits: dict[str, deque[float]] = {}
        self._lock = threading.Lock()
        self._last_prune = clock()

    def check(self, key: str) -> int | None:
        """Records a request. Returns None when allowed, else seconds to wait."""
        now = self.clock()
        with self._lock:
            if now - self._last_prune > 3600:
                self._prune(now)
            q = self._hits.setdefault(key, deque())
            while q and now - q[0] >= 86400:
                q.popleft()
            if len(q) >= self.per_day:
                return max(1, int(86400 - (now - q[0])) + 1)
            recent = [t for t in q if now - t < 60]
            if len(recent) >= self.per_min:
                return max(1, int(60 - (now - recent[0])) + 1)
            q.append(now)
            return None

    def _prune(self, now: float) -> None:
        for k in [k for k, q in self._hits.items() if not q or now - q[-1] >= 86400]:
            del self._hits[k]
        self._last_prune = now


class TTLCache:
    def __init__(self, ttl_s: int, max_entries: int, clock=time.monotonic):
        self.ttl = ttl_s
        self.max = max_entries
        self.clock = clock
        self._d: OrderedDict[str, tuple[float, dict]] = OrderedDict()
        self._lock = threading.Lock()

    @staticmethod
    def key(question: str, language: str) -> str:
        norm = " ".join(question.lower().split()).strip(" ?.!।")
        return hashlib.sha256(f"{language}|{norm}".encode()).hexdigest()

    def get(self, k: str) -> dict | None:
        with self._lock:
            item = self._d.get(k)
            if not item:
                return None
            if self.clock() - item[0] > self.ttl:
                del self._d[k]
                return None
            self._d.move_to_end(k)
            return item[1]

    def put(self, k: str, v: dict) -> None:
        if self.ttl <= 0:
            return
        with self._lock:
            self._d[k] = (self.clock(), v)
            self._d.move_to_end(k)
            while len(self._d) > self.max:
                self._d.popitem(last=False)


class ProviderBudget:
    """Free-tier budget for one provider/model, kept below the provider's published limits.

    rpm/tpm: rolling 60 s windows. rpd/tpd: per Pacific-time day (Gemini's RPD resets at
    midnight America/Los_Angeles; Groq's daily limits are tracked the same way, which errs on the
    safe side). A limit of 0 means "no limit". Token use is estimated before a call (prompt chars / 3
    + max output tokens) and corrected with the provider's reported usage afterwards.
    Counters live in memory and reset when the process restarts.
    """

    def __init__(self, rpm: int = 0, rpd: int = 0, tpm: int = 0, tpd: int = 0, clock=time.monotonic, today=lambda: datetime.now(_PACIFIC).date().isoformat()):
        self.rpm, self.rpd, self.tpm, self.tpd = rpm, rpd, tpm, tpd
        self.clock, self.today = clock, today
        self._minute: deque[tuple[float, int]] = deque()  # (time, tokens)
        self._day = today()
        self._day_requests = 0
        self._day_tokens = 0
        self._lock = threading.Lock()

    def _roll(self, now: float) -> None:
        d = self.today()
        if d != self._day:
            self._day, self._day_requests, self._day_tokens = d, 0, 0
        while self._minute and now - self._minute[0][0] >= 60:
            self._minute.popleft()

    def reserve(self, est_tokens: int) -> int | None:
        """Reserve one request. Returns a ticket index or None when it would exceed a budget."""
        now = self.clock()
        with self._lock:
            self._roll(now)
            m_req = len(self._minute)
            m_tok = sum(t for _, t in self._minute)
            if (self.rpm and m_req + 1 > self.rpm) or (self.rpd and self._day_requests + 1 > self.rpd):
                return None
            if (self.tpm and m_tok + est_tokens > self.tpm) or (self.tpd and self._day_tokens + est_tokens > self.tpd):
                return None
            self._minute.append((now, est_tokens))
            self._day_requests += 1
            self._day_tokens += est_tokens
            return len(self._minute) - 1

    def settle(self, est_tokens: int, actual_tokens: int | None) -> None:
        """Replace the estimate with the provider's reported token count."""
        if actual_tokens is None or actual_tokens == est_tokens:
            return
        with self._lock:
            delta = actual_tokens - est_tokens
            self._day_tokens = max(0, self._day_tokens + delta)
            for i in range(len(self._minute) - 1, -1, -1):
                t, tok = self._minute[i]
                if tok == est_tokens:
                    self._minute[i] = (t, max(0, actual_tokens))
                    break

    def exhaust_minute(self) -> None:
        """After a 429, treat the current minute as used up."""
        with self._lock:
            now = self.clock()
            pad = max(0, (self.rpm or 1) - len(self._minute))
            self._minute.extend((now, 0) for _ in range(pad))

    def remaining(self) -> dict:
        now = self.clock()
        with self._lock:
            self._roll(now)
            m_tok = sum(t for _, t in self._minute)

            def left(limit, used):
                return None if not limit else max(0, limit - used)

            return {
                "requests_per_minute_left": left(self.rpm, len(self._minute)),
                "requests_per_day_left": left(self.rpd, self._day_requests),
                "tokens_per_minute_left": left(self.tpm, m_tok),
                "tokens_per_day_left": left(self.tpd, self._day_tokens),
                "day": self._day,
            }
