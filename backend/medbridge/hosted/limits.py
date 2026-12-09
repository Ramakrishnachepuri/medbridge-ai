"""Rate limiting, free-tier LLM budgets and a short answer cache.

The process keeps a working copy of every counter in memory (Render free runs one instance, one
worker). When a durable CounterStore is configured (Upstash Redis, see store.py), each counter is
also written there and read back once after a restart, so limits survive restarts and redeploys.

* per IP: RATE_PER_MIN requests per rolling minute, RATE_PER_DAY per Pacific-time day -> 429.
  IPs are only ever handled as HMAC-SHA256(IP_HASH_SECRET, ip); the raw IP is never stored.
* per provider/model: ProviderBudget keeps each free-tier model under its RPM / RPD / TPM / TPD
  limits (daily counters reset at midnight America/Los_Angeles), and remembers cooldowns after a
  provider 429 until the provider's own reset. When every provider is out of budget the API still
  answers, from retrieval only (mode="fallback").
* conservative mode: when counters are NOT durable (no Upstash configured, or Upstash unreachable),
  per-IP limits and the providers' DAILY budgets are multiplied by MEMORY_BUDGET_FACTOR (default
  0.5), because a restart would forget what was already used. Per-minute provider budgets stay as
  they are: a restart cannot hide a minute's use (it takes about a minute) and the provider's 429s
  and rate-limit headers still guard them.
* global cap: GLOBAL_DAILY_LLM_CAP (default 250, 0 = no cap) LLM calls per Pacific-time day across
  every provider and model, counting each call actually sent to a provider (answers, the Telugu/Hindi
  query rewrite, and calls that then failed or fell through to the next provider). Checked before
  every provider call; once reached, no provider is called until Pacific midnight and the API answers
  from retrieval only, exactly as when the providers' own budgets are used up. Like the other daily
  limits it is multiplied by MEMORY_BUDGET_FACTOR while counters are not durable (250 -> 125).
* cache: identical questions (same language, no history, no personal context) for CACHE_TTL_S.

Store keys (all with a TTL that ends with their window, plus a small margin):
  rl:ip:<hmac>:m:<epoch minute>        per-IP minute bucket       TTL = to minute end + 10 s
  rl:ip:<hmac>:d:<YYYY-MM-DD PT>       per-IP day                 TTL = to PT midnight + 5 min
  quota:<provider>:<model>:m:<epoch minute>:req|tok               TTL = to minute end + 10 s
  quota:<provider>:<model>:d:<YYYY-MM-DD PT>:req|tok              TTL = to PT midnight + 5 min
  cooldown:<provider>:<model>          value = epoch seconds until usable again, TTL = until then
  quota:all:llm:d:<YYYY-MM-DD PT>:req  global LLM calls today       TTL = to PT midnight + 5 min
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import math
import secrets
import threading
import time
from collections import OrderedDict, deque
from datetime import datetime

from .quota import PACIFIC, seconds_to_pacific_midnight
from .store import MemoryStore

_PACIFIC = PACIFIC
log = logging.getLogger("medbridge.hosted.limits")
MINUTE_MARGIN_S = 10
DAY_MARGIN_S = 300


def pacific_today(now: float | None = None) -> str:
    return datetime.fromtimestamp(time.time() if now is None else now, PACIFIC).date().isoformat()


def minute_ttl(wall: float) -> int:
    return int(60 - (wall % 60)) + MINUTE_MARGIN_S


def day_ttl(wall: float) -> int:
    return int(seconds_to_pacific_midnight(wall)) + DAY_MARGIN_S


class IpHasher:
    """HMAC-SHA256 of the client IP with IP_HASH_SECRET. Only the first 32 hex chars are used."""

    def __init__(self, secret: str = ""):
        if not secret:
            secret = secrets.token_hex(32)
            log.warning("IP_HASH_SECRET is not set; using a random per-process secret (per-IP limits will not carry over a restart)")
            self.ephemeral = True
        else:
            self.ephemeral = False
        self._key = secret.encode()

    def __call__(self, ip: str) -> str:
        return hmac.new(self._key, ip.encode(), hashlib.sha256).hexdigest()[:32]


class Conservative:
    """Limit factor: 1.0 while counters are durable and healthy, MEMORY_BUDGET_FACTOR otherwise."""

    def __init__(self, store=None, factor: float = 0.5):
        self.store = store
        self.factor = factor

    def active(self) -> bool:
        if self.store is None or self.factor >= 1:
            return False
        st = self.store.status()
        return not st.get("durable") or bool(st.get("degraded"))

    def scale(self, limit: int) -> int:
        if not limit or not self.active():
            return limit
        return max(1, math.floor(limit * self.factor))


class RateLimiter:
    def __init__(self, per_min: int, per_day: int, clock=time.monotonic, store=None, hasher=None, wall=time.time, today=None, conservative: Conservative | None = None):
        self.per_min = per_min
        self.per_day = per_day
        self.clock = clock
        self.wall = wall
        self.today = today or (lambda: pacific_today(self.wall()))
        self.store = store or MemoryStore()
        self.hasher = hasher or IpHasher("medbridge-test-only")
        self.conservative = conservative or Conservative(None)
        self._min: dict[str, deque[float]] = {}
        self._day: dict[str, tuple[str, int]] = {}
        self._seen: set[str] = set()
        self._lock = threading.Lock()
        self._last_prune = clock()

    def _keys(self, h: str) -> tuple[str, str]:
        return f"rl:ip:{h}:m:{int(self.wall() // 60)}", f"rl:ip:{h}:d:{self.today()}"

    def _hydrate(self, h: str, now: float) -> None:
        if h in self._seen:
            return
        self._seen.add(h)
        vals = self.store.get_many(list(self._keys(h)))
        if not vals:
            return
        m, d = (v or 0 for v in vals)
        q = self._min.setdefault(h, deque())
        q.extend([now] * max(0, m - len(q)))
        day = self.today()
        cur = self._day.get(h, (day, 0))
        self._day[h] = (day, max(d, cur[1] if cur[0] == day else 0))

    def check(self, ip: str) -> int | None:
        """Records a request. Returns None when allowed, else seconds to wait."""
        h = self.hasher(ip)
        now = self.clock()
        per_min, per_day = self.conservative.scale(self.per_min), self.conservative.scale(self.per_day)
        with self._lock:
            if now - self._last_prune > 3600:
                self._prune(now)
            self._hydrate(h, now)
            q = self._min.setdefault(h, deque())
            while q and now - q[0] >= 60:
                q.popleft()
            day = self.today()
            dname, dcount = self._day.get(h, (day, 0))
            if dname != day:
                dcount = 0
            if per_day and dcount >= per_day:
                return max(61, int(seconds_to_pacific_midnight(self.wall())) + 1)
            if per_min and len(q) >= per_min:
                return max(1, int(60 - (now - q[0])) + 1)
            q.append(now)
            self._day[h] = (day, dcount + 1)
            keys = self._keys(h)
        w = self.wall()
        self.store.incr_many([(keys[0], 1, minute_ttl(w)), (keys[1], 1, day_ttl(w))])
        return None

    def _prune(self, now: float) -> None:
        day = self.today()
        for k in [k for k, q in self._min.items() if not q or now - q[-1] >= 60]:
            if self._day.get(k, (day, 0))[0] != day or k not in self._day:
                self._min.pop(k, None)
                self._day.pop(k, None)
                self._seen.discard(k)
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
    + max output tokens) and corrected with the provider's reported usage afterwards. Groq's
    x-ratelimit-* headers raise the counters to the provider's real numbers (sync_from_provider).
    With a durable store the counters and cooldowns survive restarts.
    """

    def __init__(
        self,
        rpm: int = 0,
        rpd: int = 0,
        tpm: int = 0,
        tpd: int = 0,
        clock=time.monotonic,
        today=None,
        store=None,
        key: str | None = None,
        wall=time.time,
        conservative: Conservative | None = None,
    ):
        self.rpm, self.rpd, self.tpm, self.tpd = rpm, rpd, tpm, tpd
        self.clock, self.wall = clock, wall
        self.today = today or (lambda: pacific_today(self.wall()))
        self.store = store or MemoryStore()
        self.key = key  # "provider:model"; None = never persisted
        self.conservative = conservative or Conservative(None)
        self._minute: deque[tuple[float, int]] = deque()  # (time, tokens)
        self._day = self.today()
        self._day_requests = 0
        self._day_tokens = 0
        self._blocked_until_wall = 0.0
        self.block_reason: str | None = None
        self.reported: dict = {}
        self._hydrated = False
        self._lock = threading.Lock()

    # ── persistence ───────────────────────────────────────────────────────
    def _k(self, kind: str, what: str) -> str:
        prov, model = self.key.split(":", 1)
        if kind == "m":
            return f"quota:{prov}:{model}:m:{int(self.wall() // 60)}:{what}"
        return f"quota:{prov}:{model}:d:{self._day}:{what}"

    def _cooldown_key(self) -> str:
        prov, model = self.key.split(":", 1)
        return f"cooldown:{prov}:{model}"

    def hydrate(self) -> None:
        """Read the durable copy once per process (after a restart)."""
        if self._hydrated or not self.key:
            self._hydrated = True
            return
        self._hydrated = True
        vals = self.store.get_many([self._k("m", "req"), self._k("m", "tok"), self._k("d", "req"), self._k("d", "tok"), self._cooldown_key()])
        if not vals:
            return
        m_req, m_tok, d_req, d_tok, cool = (v or 0 for v in vals)
        now = self.clock()
        with self._lock:
            have = len(self._minute)
            if m_req > have:
                per = m_tok // max(1, m_req)
                self._minute.extend((now, per) for _ in range(m_req - have))
            self._day_requests = max(self._day_requests, d_req)
            self._day_tokens = max(self._day_tokens, d_tok)
            if cool > self.wall():
                self._blocked_until_wall = max(self._blocked_until_wall, float(cool))
                self.block_reason = self.block_reason or "restored after restart"

    def _persist(self, req: int, tok: int) -> None:
        if not self.key or (not req and not tok):
            return
        w = self.wall()
        items = []
        if req:
            items += [(self._k("m", "req"), req, minute_ttl(w)), (self._k("d", "req"), req, day_ttl(w))]
        if tok:
            items += [(self._k("m", "tok"), tok, minute_ttl(w)), (self._k("d", "tok"), tok, day_ttl(w))]
        self.store.incr_many(items)

    # ── budget ────────────────────────────────────────────────────────────
    def _limits(self) -> tuple[int, int, int, int]:
        # Only the DAILY budgets shrink in conservative mode: a restart can forget a day's usage,
        # but not a minute's (a Render restart takes about a minute, and the provider's own 429 /
        # rate-limit headers still apply). Per-IP limits shrink in both windows (RateLimiter).
        c = self.conservative
        return self.rpm, c.scale(self.rpd), self.tpm, c.scale(self.tpd)

    def _roll(self, now: float) -> None:
        d = self.today()
        if d != self._day:
            self._day, self._day_requests, self._day_tokens = d, 0, 0
        while self._minute and now - self._minute[0][0] >= 60:
            self._minute.popleft()

    def blocked_for(self) -> float:
        """Seconds until this model may be used again after a provider quota error (0 = usable)."""
        self.hydrate()
        return max(0.0, self._blocked_until_wall - self.wall())

    def block(self, seconds: float, reason: str) -> None:
        """Mark the model unusable until the provider's reset (persisted when a store is configured)."""
        seconds = max(1.0, float(seconds))
        until = self.wall() + seconds
        with self._lock:
            if until <= self._blocked_until_wall:
                return
            self._blocked_until_wall = until
            self.block_reason = reason
        if self.key:
            self.store.set_many([(self._cooldown_key(), int(math.ceil(until)), int(math.ceil(seconds)))])

    def reserve(self, est_tokens: int) -> int | None:
        """Reserve one request. Returns a ticket index or None when it would exceed a budget."""
        self.hydrate()
        now = self.clock()
        rpm, rpd, tpm, tpd = self._limits()
        with self._lock:
            self._roll(now)
            m_req = len(self._minute)
            m_tok = sum(t for _, t in self._minute)
            if (rpm and m_req + 1 > rpm) or (rpd and self._day_requests + 1 > rpd):
                return None
            if (tpm and m_tok + est_tokens > tpm) or (tpd and self._day_tokens + est_tokens > tpd):
                return None
            self._minute.append((now, est_tokens))
            self._day_requests += 1
            self._day_tokens += est_tokens
            ticket = len(self._minute) - 1
        self._persist(1, est_tokens)
        return ticket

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
        self._persist(0, delta)

    def sync_from_provider(self, used_day_requests: int | None = None, used_minute_tokens: int | None = None) -> None:
        """Raise our counters to what the provider reports as already used (never lowers them)."""
        add_req = add_tok = 0
        now = self.clock()
        with self._lock:
            self._roll(now)
            if used_day_requests is not None and used_day_requests > self._day_requests:
                add_req = used_day_requests - self._day_requests
                self._day_requests = used_day_requests
            if used_minute_tokens is not None:
                m_tok = sum(t for _, t in self._minute)
                if used_minute_tokens > m_tok:
                    add_tok = used_minute_tokens - m_tok
                    self._minute.append((now, add_tok))
        if self.key and (add_req or add_tok):
            w = self.wall()
            items = []
            if add_req:
                items.append((self._k("d", "req"), add_req, day_ttl(w)))
            if add_tok:
                items.append((self._k("m", "tok"), add_tok, minute_ttl(w)))
            self.store.incr_many(items)

    def exhaust_minute(self) -> None:
        """After a 429, treat the current minute as used up."""
        with self._lock:
            now = self.clock()
            pad = max(0, (self._limits()[0] or 1) - len(self._minute))
            self._minute.extend((now, 0) for _ in range(pad))

    def remaining(self) -> dict:
        self.hydrate()
        now = self.clock()
        rpm, rpd, tpm, tpd = self._limits()
        with self._lock:
            self._roll(now)
            m_tok = sum(t for _, t in self._minute)

            def left(limit, used):
                return None if not limit else max(0, limit - used)

            return {
                "requests_per_minute_left": left(rpm, len(self._minute)),
                "requests_per_day_left": left(rpd, self._day_requests),
                "tokens_per_minute_left": left(tpm, m_tok),
                "tokens_per_day_left": left(tpd, self._day_tokens),
                "day": self._day,
            }


class GlobalLLMCap:
    """GLOBAL_DAILY_LLM_CAP: one counter of LLM calls per Pacific-time day across all providers.

    It sits in the same counter store as the provider budgets (Upstash when configured, memory
    otherwise) under quota:all:llm:d:<day>:req, is read back once per process and day (after a
    restart), and shrinks by MEMORY_BUDGET_FACTOR in conservative mode like every other daily limit.
    cap = 0 means no cap (calls are still counted in memory for /health).
    """

    def __init__(self, cap: int = 0, store=None, conservative: Conservative | None = None, wall=time.time, today=None):
        self.cap = max(0, int(cap or 0))
        self.wall = wall
        self.today = today or (lambda: pacific_today(self.wall()))
        self.store = store or MemoryStore()
        self.conservative = conservative or Conservative(None)
        self._day = self.today()
        self._used = 0
        self._hydrated_day: str | None = None
        self._lock = threading.Lock()

    def _key(self, day: str) -> str:
        return f"quota:all:llm:d:{day}:req"

    def limit(self) -> int:
        """Today's cap after the conservative-mode factor (0 = no cap)."""
        return self.conservative.scale(self.cap)

    def _roll(self) -> None:
        d = self.today()
        if d != self._day:
            self._day, self._used = d, 0

    def hydrate(self) -> None:
        """Read today's durable count once per process and Pacific day."""
        with self._lock:
            self._roll()
            day = self._day
            if self._hydrated_day == day or not self.cap:
                self._hydrated_day = day
                return
            self._hydrated_day = day
        vals = self.store.get_many([self._key(day)])
        if vals and vals[0]:
            with self._lock:
                if self._day == day:
                    self._used = max(self._used, int(vals[0]))

    def exhausted(self) -> bool:
        self.hydrate()
        lim = self.limit()
        with self._lock:
            self._roll()
            return bool(lim) and self._used >= lim

    def acquire(self) -> bool:
        """Count one LLM call about to be sent. False (and nothing counted) when the cap is reached."""
        self.hydrate()
        lim = self.limit()
        with self._lock:
            self._roll()
            if lim and self._used >= lim:
                return False
            self._used += 1
            key = self._key(self._day)
        if self.cap:
            self.store.incr_many([(key, 1, day_ttl(self.wall()))])
        return True

    def status(self) -> dict:
        self.hydrate()
        lim = self.limit()
        with self._lock:
            self._roll()
            used, day = self._used, self._day
        return {
            "enforced": bool(self.cap),
            "configured_cap": self.cap or None,
            "cap_today": lim or None,
            "used_today": used,
            "left_today": max(0, lim - used) if lim else None,
            "reached": bool(lim) and used >= lim,
            "reduced_for_memory_counters": bool(self.cap) and lim < self.cap,
            "day": day,
            "resets": "midnight America/Los_Angeles",
        }
