"""LLM providers for the hosted API, all on free tiers.

Order for general questions:  Groq (GROQ_MODEL). Since v1.1.1 Gemini is off by default (MB_DISABLE_GEMINI=true)
even when GEMINI_API_KEY is set; only with MB_DISABLE_GEMINI=false and a key is the order
Gemini (GEMINI_MODEL) -> Gemini (GEMINI_FALLBACK_MODEL) -> Groq.
Order for requests carrying the user's own report data:  none by default since v1.1.1
(MB_PRIVATE_NO_LLM / MB_REPORT_VALUES_NO_LLM: answered without any model); with both flags off, Groq only
(no retention by default, Zero Data Retention can be switched on). The Gemini free tier may use prompts to improve
Google products, so personal report data is never sent there.

A provider that answers 429 is skipped until the reset the provider names: a per-day quota (Gemini
quotaId "...PerDay...", Groq "(RPD)"/"(TPD)") until midnight America/Los_Angeles (Groq: its own
retry-after / x-ratelimit-reset-requests when given), a per-minute one for retryDelay / retry-after
seconds (else PROVIDER_COOLDOWN_S). 401/403/404 and local config errors skip the model for 10 min,
other 400s for 5 min, 5xx/timeouts for PROVIDER_COOLDOWN_S. Groq's x-ratelimit-* headers on every
response raise our counters to Groq's real numbers. Cooldowns are persisted with the counters.
Each provider's last error class/time (no content) is shown on /api/v1/health.
When every provider fails, the caller answers from retrieval only (mode="fallback").
GLOBAL_DAILY_LLM_CAP (limits.GlobalLLMCap) counts every call sent to any provider per Pacific day and
is checked before each call; once reached no provider is called and the result is "quota", so the
caller answers from retrieval exactly as when the per-model budgets are used up.
Keys come from env vars only and never appear in logs or error messages.

Latency (fix-latency-style): every attempt is timed into the request's timings (timing.py) with its
purpose, model, outcome and error class. Gemini calls time out after GEMINI_TIMEOUT_S (Groq after
LLM_TIMEOUT_S), shortened to what is left of the request's CHAT_LLM_DEADLINE_S; no new attempt is
started with less than LLM_MIN_ATTEMPT_S left, and the caller then answers from retrieval.
"""

from __future__ import annotations

import logging
import re
import threading
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Protocol

import httpx

from . import timing
from .limits import GlobalLLMCap, ProviderBudget
from .quota import gemini_error_info, gemini_message_tag, gemini_quota_scope, groq_limit_hit, groq_rate_headers, seconds_to_pacific_midnight
from .settings import HostedSettings, get_settings, redact

log = logging.getLogger("medbridge.hosted.llm")


_SAFE = re.compile(r"[^A-Za-z0-9_.:=/ -]")


def safe_class(text: str) -> str:
    """Keep an error class short and free of anything but codes and enum names."""
    return _SAFE.sub("", redact(text))[:120]


class ProviderError(RuntimeError):
    """A provider call failed.

    error_class: short diagnostic (type / HTTP status / provider enum such as RESOURCE_EXHAUSTED or
      API_KEY_INVALID, finish reason). Never request content, response text or keys.
    scope: for quota errors, "minute" or "day" when the provider said which limit was hit.
    retry_after_s: seconds until the provider says to retry, when it said so.
    """

    def __init__(
        self,
        message: str,
        quota: bool = False,
        status: int | None = None,
        error_class: str | None = None,
        scope: str | None = None,
        retry_after_s: float | None = None,
        rate: dict | None = None,
    ):
        super().__init__(redact(message))
        self.quota = quota
        self.status = status
        self.error_class = safe_class(error_class or message)
        self.scope = scope
        self.retry_after_s = retry_after_s
        self.rate = rate or {}


@dataclass
class LLMResult:
    text: str
    provider: str
    model: str
    ms: int
    tokens: int | None = None  # total tokens reported by the provider
    rate: dict = field(default_factory=dict)  # provider-reported remaining limits (Groq headers)


class Provider(Protocol):
    name: str
    model: str
    private_ok: bool  # may receive the user's own report data

    def generate(self, system: str, messages: list[dict], json_mode: bool = True, max_tokens: int = 900, temperature: float = 0.2) -> LLMResult: ...


def call_timeout(own: float) -> float:
    """This call's timeout: its own limit, or what is left of the request's LLM deadline if less."""
    left = timing.left_s()
    return own if left is None else max(1.0, min(own, left))


class GeminiProvider:
    private_ok = False

    def __init__(self, api_key: str, model: str, s: HostedSettings, label: str = "gemini"):
        self.name = label
        self.model = model
        self._key = api_key
        self._s = s
        self._client = None

    def _c(self):
        if self._client is None:
            from google import genai

            self._client = genai.Client(api_key=self._key, http_options={"timeout": int(self._own_timeout() * 1000)})
        return self._client

    def _own_timeout(self) -> float:
        return float(getattr(self._s, "gemini_timeout_s", 0) or self._s.llm_timeout_s)

    def warm(self) -> None:
        """Import the SDK and build the client before the first question (seconds on a 0.1 CPU)."""
        from google.genai import types  # noqa: F401

        self._c()

    def generate(self, system: str, messages: list[dict], json_mode: bool = True, max_tokens: int = 900, temperature: float = 0.2) -> LLMResult:
        from google.genai import errors, types

        t0 = time.perf_counter()
        try:
            contents = [types.Content(role="model" if m["role"] == "assistant" else "user", parts=[types.Part(text=m["content"])]) for m in messages]
            cfg = dict(system_instruction=system, temperature=temperature, max_output_tokens=max_tokens)
            if json_mode:
                cfg["response_mime_type"] = "application/json"
            if self._s.gemini_thinking_level:
                cfg["thinking_config"] = types.ThinkingConfig(thinking_level=self._s.gemini_thinking_level)
            cfg["http_options"] = types.HttpOptions(timeout=int(call_timeout(self._own_timeout()) * 1000))
            config = types.GenerateContentConfig(**cfg)
        except Exception as exc:  # bad local config (e.g. an unknown thinking level)
            raise ProviderError(f"gemini {self.model} config error", error_class=f"config {exc.__class__.__name__}") from None
        try:
            r = self._c().models.generate_content(model=self.model, contents=contents, config=config)
        except errors.APIError as exc:
            raise gemini_error(self.model, exc) from None
        except Exception as exc:  # network, timeout, SDK problems
            raise ProviderError(f"gemini {self.model} failed: {exc.__class__.__name__}", error_class=f"{exc.__class__.__name__}") from None
        text = (getattr(r, "text", None) or "").strip()
        if not text:
            raise ProviderError(f"gemini {self.model} returned no text", error_class=f"empty_text {_gemini_finish(r)}")
        usage = getattr(r, "usage_metadata", None)
        total = getattr(usage, "total_token_count", None) if usage else None
        return LLMResult(text, self.name, self.model, int((time.perf_counter() - t0) * 1000), total if isinstance(total, int) else None)


def _gemini_finish(r) -> str:
    """finish_reason / block_reason of an empty Gemini response (enum names only)."""
    bits = []
    try:
        pf = getattr(r, "prompt_feedback", None)
        br = getattr(pf, "block_reason", None) if pf else None
        if br:
            bits.append(f"block={getattr(br, 'name', br)}")
        cands = getattr(r, "candidates", None) or []
        if not cands:
            bits.append("no_candidates")
        for c in cands[:1]:
            fr = getattr(c, "finish_reason", None)
            bits.append(f"finish={getattr(fr, 'name', fr)}")
    except Exception:  # pragma: no cover - diagnostics must never raise
        pass
    return " ".join(bits)


def gemini_error(model: str, exc) -> ProviderError:
    code = getattr(exc, "code", None)
    info = gemini_error_info(getattr(exc, "details", None))
    status = info["status"] or getattr(exc, "status", None)
    status = status if isinstance(status, str) and status.isupper() else None
    tag = gemini_message_tag(getattr(exc, "details", None)) if code != 429 else None
    extra = " ".join(
        x
        for x in [
            *(f"reason={r}" for r in info["reasons"][:2]),
            *([f"msg={tag}"] if tag and not info["reasons"] else []),
            *(f"quota={q}" for q in info["quota_ids"][:2]),
            *(f"field={f}" for f in info["fields"][:2]),
        ]
        if x
    )
    cls = f"APIError {code} {status or ''} {extra}".strip()
    quota = code == 429
    return ProviderError(
        f"gemini {model} error {code}",
        quota=quota,
        status=code,
        error_class=cls,
        scope=gemini_quota_scope(info) if quota else None,
        retry_after_s=info["retry_after_s"],
    )


class GroqProvider:
    """Groq through its OpenAI-compatible endpoint (plain httpx, no extra SDK in memory)."""

    name = "groq"
    private_ok = True

    def __init__(self, api_key: str, model: str, s: HostedSettings):
        self.model = model
        self._key = api_key
        self._s = s

    def generate(self, system: str, messages: list[dict], json_mode: bool = True, max_tokens: int = 900, temperature: float = 0.2) -> LLMResult:
        t0 = time.perf_counter()
        body: dict = {"model": self.model, "messages": [{"role": "system", "content": system}, *messages], "temperature": temperature, "max_completion_tokens": max_tokens}
        if json_mode:
            body["response_format"] = {"type": "json_object"}
        if self.model.startswith("openai/gpt-oss") and self._s.groq_reasoning_effort:
            body["reasoning_effort"] = self._s.groq_reasoning_effort
        try:
            r = httpx.post(
                f"{self._s.groq_base_url.rstrip('/')}/chat/completions",
                headers={"Authorization": f"Bearer {self._key}"},
                json=body,
                timeout=call_timeout(self._s.llm_timeout_s),
            )
        except httpx.HTTPError as exc:
            raise ProviderError(f"groq request failed: {exc.__class__.__name__}", error_class=exc.__class__.__name__) from None
        rate = groq_rate_headers(getattr(r, "headers", None))
        if r.status_code != 200:
            hit = None
            if r.status_code == 429:
                try:
                    hit = groq_limit_hit(r.json())
                except Exception:
                    hit = None
            scope = ("day" if hit in ("RPD", "TPD") else "minute") if r.status_code == 429 else None
            raise ProviderError(
                f"groq {self.model} error {r.status_code}",
                quota=r.status_code == 429,
                status=r.status_code,
                error_class=f"http {r.status_code}" + (f" limit={hit}" if hit else ""),
                scope=scope,
                retry_after_s=rate.get("retry_after_s"),
                rate=rate,
            )
        try:
            d = r.json()
            text = (d["choices"][0]["message"]["content"] or "").strip()
        except (ValueError, KeyError, IndexError, TypeError):
            raise ProviderError("groq returned an unexpected body", error_class="bad_body", rate=rate) from None
        if not text:
            raise ProviderError("groq returned no text", error_class="empty_text", rate=rate)
        total = (d.get("usage") or {}).get("total_tokens")
        return LLMResult(text, self.name, self.model, int((time.perf_counter() - t0) * 1000), total if isinstance(total, int) else None, rate)


def estimate_tokens(system: str, messages: list[dict], max_tokens: int) -> int:
    """Rough upper estimate: about 3 characters per token for mixed English/Indic text, plus the output cap."""
    chars = len(system) + sum(len(m.get("content", "")) for m in messages)
    return chars // 3 + max_tokens


def _iso(ts: float | None) -> str | None:
    return datetime.fromtimestamp(ts, UTC).isoformat(timespec="seconds") if ts else None


class ProviderPool:
    """Ordered providers, each with its own free-tier budget, cooldowns that follow the provider's
    own reset times, and per-provider diagnostics (error class and time only) for /health."""

    CONFIG_BLOCK_S = 600  # 401/403/404 or a local config error: wrong key, model or setting
    BAD_REQUEST_BLOCK_S = 300  # other 400s: retrying every question would only waste time

    def __init__(
        self,
        providers: list[Provider],
        cooldown_s: int = 90,
        budgets: dict[str, ProviderBudget] | None = None,
        wall=time.time,
        global_cap: GlobalLLMCap | None = None,
    ):
        self.providers = providers
        self.global_cap = global_cap
        self.cooldown_s = cooldown_s
        self.budgets = budgets or {}
        self.wall = wall
        self._until: dict[str, float] = {}  # wall-clock block for providers without a budget object
        self._reason: dict[str, str] = {}
        self._diag: dict[str, dict] = {}
        self._lock = threading.Lock()
        self.min_attempt_s = 0.0  # set from LLM_MIN_ATTEMPT_S by build_pool

    @staticmethod
    def key(p: Provider) -> str:
        return f"{p.name}:{p.model}"

    def blocked_for(self, p: Provider) -> float:
        k = self.key(p)
        b = self.budgets.get(k)
        own = max(0.0, self._until.get(k, 0) - self.wall())
        return max(own, b.blocked_for() if b else 0.0)

    def lane(self, private: bool) -> list[Provider]:
        if self.global_cap is not None and self.global_cap.exhausted():
            return []
        return [p for p in self.providers if (p.private_ok or not private) and self.blocked_for(p) <= 0]

    def block(self, p: Provider, seconds: float, reason: str) -> None:
        k = self.key(p)
        b = self.budgets.get(k)
        if b is not None:
            b.block(seconds, reason)
        with self._lock:
            self._until[k] = max(self._until.get(k, 0), self.wall() + max(1.0, seconds))
            self._reason[k] = reason

    def cool_down(self, p: Provider) -> None:  # kept for callers/tests of v1
        self.block(p, self.cooldown_s, "cooldown")
        b = self.budgets.get(self.key(p))
        if b:
            b.exhaust_minute()

    def _block_for_error(self, p: Provider, exc: ProviderError) -> None:
        b = self.budgets.get(self.key(p))
        if exc.quota:
            if exc.scope == "day":
                secs = seconds_to_pacific_midnight(self.wall())
                if p.name == "groq":  # Groq says when its own daily window frees up
                    hint = max(exc.retry_after_s or 0, exc.rate.get("reset_requests_s") or 0)
                    secs = hint or secs
                self.block(p, secs, "quota_day")
            else:
                secs = exc.retry_after_s or exc.rate.get("reset_tokens_s") or self.cooldown_s
                self.block(p, min(max(secs, 1.0), 3600), "quota_minute")
                if b:
                    b.exhaust_minute()
        elif exc.status in (401, 403, 404) or exc.error_class.startswith("config") or "FAILED_PRECONDITION" in exc.error_class:
            self.block(p, self.CONFIG_BLOCK_S, f"error {exc.status or 'config'}")
        elif exc.status == 400:
            self.block(p, self.BAD_REQUEST_BLOCK_S, "error 400")
        elif (exc.status is not None and exc.status >= 500) or "Timeout" in exc.error_class or "Connect" in exc.error_class:
            self.block(p, self.cooldown_s, f"error {exc.status or exc.error_class.split()[0]}")

    def _sync_rate(self, p: Provider, rate: dict) -> None:
        """Groq x-ratelimit-* headers: requests = per day, tokens = per minute."""
        if not rate:
            return
        b = self.budgets.get(self.key(p))
        lim_r, rem_r = rate.get("limit_requests_day"), rate.get("remaining_requests_day")
        lim_t, rem_t = rate.get("limit_tokens_minute"), rate.get("remaining_tokens_minute")
        if b is not None:
            b.reported = {k: v for k, v in rate.items() if k != "retry_after_s"} | {"at": _iso(self.wall())}
            b.sync_from_provider(
                used_day_requests=(lim_r - rem_r) if lim_r is not None and rem_r is not None else None,
                used_minute_tokens=(lim_t - rem_t) if lim_t is not None and rem_t is not None else None,
            )
        if rem_r == 0:
            self.block(p, rate.get("reset_requests_s") or seconds_to_pacific_midnight(self.wall()), "quota_day (provider headers)")

    def _note(self, p: Provider, ok: bool, cls: str | None = None) -> None:
        d = self._diag.setdefault(self.key(p), {"last_error_class": None, "last_error_at": None, "last_ok_at": None, "errors_since_ok": 0})
        now = _iso(self.wall())
        if ok:
            d["last_ok_at"], d["errors_since_ok"] = now, 0
        else:
            d["last_error_class"], d["last_error_at"] = cls, now
            d["errors_since_ok"] += 1

    @property
    def available(self) -> bool:
        return bool(self.providers)

    def primary_name(self) -> str:
        return self.providers[0].name if self.providers else "none"

    def has_budget(self, private: bool = False) -> bool:
        for p in self.lane(private):
            b = self.budgets.get(self.key(p))
            r = b.remaining() if b else {}
            if all(v is None or v > 0 for k, v in r.items() if k != "day"):
                return True
        return False

    def status(self) -> list[dict]:
        out = []
        for p in self.providers:
            k = self.key(p)
            b = self.budgets.get(k)
            wait = self.blocked_for(p)
            d = self._diag.get(k, {})
            row = {
                "provider": p.name,
                "model": p.model,
                "used_for_personal_data": p.private_ok,
                "cooling_down": wait > 0,
                "cooldown_until": _iso(self.wall() + wait) if wait > 0 else None,
                "cooldown_reason": ((b.block_reason if b and b.blocked_for() > 0 else None) or self._reason.get(k)) if wait > 0 else None,
                "last_error_class": d.get("last_error_class"),
                "last_error_at": d.get("last_error_at"),
                "last_ok_at": d.get("last_ok_at"),
                **(b.remaining() if b else {}),
            }
            if b is not None and b.reported:
                row["provider_reported"] = b.reported
            out.append(row)
        return out

    def warm(self) -> None:
        for p in self.providers:
            w = getattr(p, "warm", None)
            if w is None:
                continue
            try:
                w()
            except Exception as exc:  # warming is best effort
                log.warning("provider warmup failed: %s:%s %s", p.name, p.model, exc.__class__.__name__)

    def generate(self, system: str, messages: list[dict], private: bool, max_tokens: int = 900, purpose: str = "answer", **kw) -> tuple[LLMResult | None, list[str], str | None]:
        """Try each provider in the lane within its budget.

        Returns (result, failure notes, reason). reason is None on success; "quota" when every
        provider was skipped or refused because a free-tier limit was reached (our budget or the
        provider's 429); "error" otherwise.
        """
        failures: list[str] = []
        quota_only = True
        est = estimate_tokens(system, messages, max_tokens)
        tm = timing.current()
        deadline_hit = False
        for p in self.lane(private):
            b = self.budgets.get(self.key(p))
            if self.global_cap is not None and self.global_cap.exhausted():
                failures.append("global daily LLM cap reached")
                break
            left = timing.left_s()
            if left is not None and left < max(self.min_attempt_s, 0.5):
                # Not enough of the request's LLM deadline left for another call: answer from retrieval.
                failures.append("request LLM deadline reached")
                deadline_hit = True
                if tm:
                    tm.attempt(purpose, p.name, p.model, "skipped:deadline", 0.0)
                break
            if b is not None and b.reserve(est) is None:
                failures.append(f"{self.key(p)} budget used up")
                if tm:
                    tm.attempt(purpose, p.name, p.model, "skipped:budget", 0.0)
                continue
            if self.global_cap is not None and not self.global_cap.acquire():
                failures.append("global daily LLM cap reached")
                break
            t_call = time.perf_counter()
            try:
                r = p.generate(system, messages, max_tokens=max_tokens, **kw)
            except ProviderError as exc:
                if tm:
                    tm.attempt(purpose, p.name, p.model, "quota" if exc.quota else "error", (time.perf_counter() - t_call) * 1000, exc.error_class)
                failures.append(str(exc))
                quota_only = quota_only and exc.quota
                log.warning("provider failed: %s:%s %s (quota=%s)", p.name, p.model, exc.error_class, exc.quota)
                self._note(p, False, exc.error_class)
                self._sync_rate(p, exc.rate)
                self._block_for_error(p, exc)
                continue
            except Exception as exc:  # a provider bug must never turn into a 500
                quota_only = False
                cls = safe_class(f"unexpected {exc.__class__.__name__}")
                if tm:
                    tm.attempt(purpose, p.name, p.model, "error", (time.perf_counter() - t_call) * 1000, cls)
                failures.append(cls)
                log.warning("provider failed: %s:%s %s", p.name, p.model, cls)
                self._note(p, False, cls)
                continue
            self._note(p, True)
            if tm:
                tm.attempt(purpose, p.name, p.model, "ok", (time.perf_counter() - t_call) * 1000)
                if r.tokens is not None:
                    tm.attempts[-1]["tokens"] = r.tokens
            if b is not None:
                b.settle(est, r.tokens)
            self._sync_rate(p, r.rate)
            return r, failures, None
        eligible = [p for p in self.providers if (p.private_ok or not private)]
        if not eligible or deadline_hit:
            return None, failures, "error"
        if self.global_cap is not None and self.global_cap.exhausted():
            # GLOBAL_DAILY_LLM_CAP reached: a free-tier limit like any budget, so the same "resting" answer.
            if "global daily LLM cap reached" not in failures:
                failures.append("global daily LLM cap reached")
            return None, failures, "quota"
        if not self.lane(private):
            # Everything is cooling down: say "quota" only if the cooldowns came from quota limits.
            reasons = [self._reason.get(self.key(p), "") for p in self.providers if (p.private_ok or not private)]
            quota_only = quota_only and all(r.startswith("quota") or r == "cooldown" for r in reasons if r)
        return None, failures, ("quota" if quota_only and (failures or not self.lane(private)) else "error")


def build_pool(s: HostedSettings | None = None, store=None, conservative=None) -> ProviderPool:
    s = s or get_settings()
    providers: list[Provider] = []
    budgets: dict[str, ProviderBudget] = {}
    gkey = s.gemini_api_key.get_secret_value().strip()
    if gkey and not s.mb_disable_gemini:
        providers.append(GeminiProvider(gkey, s.gemini_model, s))
        if s.gemini_fallback_model and s.gemini_fallback_model != s.gemini_model:
            providers.append(GeminiProvider(gkey, s.gemini_fallback_model, s))
    qkey = s.groq_api_key.get_secret_value().strip()
    if qkey:
        providers.append(GroqProvider(qkey, s.groq_model, s))
    for p in providers:
        k = ProviderPool.key(p)
        lim = (
            (s.gemini_rpm_budget, s.gemini_rpd_budget, s.gemini_tpm_budget, s.gemini_tpd_budget)
            if p.name == "gemini"
            else (s.groq_rpm_budget, s.groq_rpd_budget, s.groq_tpm_budget, s.groq_tpd_budget)
        )
        budgets[k] = ProviderBudget(*lim, store=store, key=k, conservative=conservative)
    cap = GlobalLLMCap(s.global_daily_llm_cap, store=store, conservative=conservative)
    pool = ProviderPool(providers, s.provider_cooldown_s, budgets, global_cap=cap)
    pool.min_attempt_s = s.llm_min_attempt_s
    return pool
