"""LLM providers for the hosted API, all on free tiers.

Order for general questions:  Gemini (GEMINI_MODEL) -> Gemini (GEMINI_FALLBACK_MODEL) -> Groq (GROQ_MODEL)
Order for requests carrying the user's own report data:  Groq only (no retention by default,
Zero Data Retention can be switched on). The Gemini free tier may use prompts to improve
Google products, so personal report data is never sent there.

A provider that answers 429 / quota exhausted is skipped for PROVIDER_COOLDOWN_S seconds.
When every provider fails, the caller answers from retrieval only (mode="fallback").
Keys come from env vars only and never appear in logs or error messages.
"""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass
from typing import Protocol

import httpx

from .limits import ProviderBudget
from .settings import HostedSettings, get_settings, redact

log = logging.getLogger("medbridge.hosted.llm")


class ProviderError(RuntimeError):
    def __init__(self, message: str, quota: bool = False, status: int | None = None):
        super().__init__(redact(message))
        self.quota = quota
        self.status = status


@dataclass
class LLMResult:
    text: str
    provider: str
    model: str
    ms: int
    tokens: int | None = None  # total tokens reported by the provider


class Provider(Protocol):
    name: str
    model: str
    private_ok: bool  # may receive the user's own report data

    def generate(self, system: str, messages: list[dict], json_mode: bool = True, max_tokens: int = 900, temperature: float = 0.2) -> LLMResult: ...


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

            self._client = genai.Client(api_key=self._key, http_options={"timeout": int(self._s.llm_timeout_s * 1000)})
        return self._client

    def generate(self, system: str, messages: list[dict], json_mode: bool = True, max_tokens: int = 900, temperature: float = 0.2) -> LLMResult:
        from google.genai import errors, types

        t0 = time.perf_counter()
        contents = [types.Content(role="model" if m["role"] == "assistant" else "user", parts=[types.Part(text=m["content"])]) for m in messages]
        cfg = dict(system_instruction=system, temperature=temperature, max_output_tokens=max_tokens)
        if json_mode:
            cfg["response_mime_type"] = "application/json"
        if self._s.gemini_thinking_level:
            cfg["thinking_config"] = types.ThinkingConfig(thinking_level=self._s.gemini_thinking_level)
        try:
            r = self._c().models.generate_content(model=self.model, contents=contents, config=types.GenerateContentConfig(**cfg))
        except errors.APIError as exc:
            code = getattr(exc, "code", None)
            raise ProviderError(f"gemini {self.model} error {code}", quota=code == 429, status=code) from None
        except Exception as exc:  # network, timeout
            raise ProviderError(f"gemini {self.model} failed: {exc.__class__.__name__}") from None
        text = (r.text or "").strip()
        if not text:
            raise ProviderError(f"gemini {self.model} returned no text")
        usage = getattr(r, "usage_metadata", None)
        total = getattr(usage, "total_token_count", None) if usage else None
        return LLMResult(text, self.name, self.model, int((time.perf_counter() - t0) * 1000), total if isinstance(total, int) else None)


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
                timeout=self._s.llm_timeout_s,
            )
        except httpx.HTTPError as exc:
            raise ProviderError(f"groq request failed: {exc.__class__.__name__}") from None
        if r.status_code != 200:
            raise ProviderError(f"groq {self.model} error {r.status_code}", quota=r.status_code == 429, status=r.status_code)
        try:
            d = r.json()
            text = (d["choices"][0]["message"]["content"] or "").strip()
        except (ValueError, KeyError, IndexError, TypeError):
            raise ProviderError("groq returned an unexpected body") from None
        if not text:
            raise ProviderError("groq returned no text")
        total = (d.get("usage") or {}).get("total_tokens")
        return LLMResult(text, self.name, self.model, int((time.perf_counter() - t0) * 1000), total if isinstance(total, int) else None)


def estimate_tokens(system: str, messages: list[dict], max_tokens: int) -> int:
    """Rough upper estimate: about 3 characters per token for mixed English/Indic text, plus the output cap."""
    chars = len(system) + sum(len(m.get("content", "")) for m in messages)
    return chars // 3 + max_tokens


class ProviderPool:
    """Ordered providers, each with its own free-tier budget and a cooldown after 429s."""

    def __init__(self, providers: list[Provider], cooldown_s: int = 90, budgets: dict[str, ProviderBudget] | None = None):
        self.providers = providers
        self.cooldown_s = cooldown_s
        self.budgets = budgets or {}
        self._until: dict[str, float] = {}
        self._lock = threading.Lock()

    @staticmethod
    def key(p: Provider) -> str:
        return f"{p.name}:{p.model}"

    def lane(self, private: bool) -> list[Provider]:
        now = time.monotonic()
        with self._lock:
            return [p for p in self.providers if (p.private_ok or not private) and self._until.get(self.key(p), 0) <= now]

    def cool_down(self, p: Provider) -> None:
        with self._lock:
            self._until[self.key(p)] = time.monotonic() + self.cooldown_s
        b = self.budgets.get(self.key(p))
        if b:
            b.exhaust_minute()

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
        now = time.monotonic()
        out = []
        for p in self.providers:
            b = self.budgets.get(self.key(p))
            out.append(
                {
                    "provider": p.name,
                    "model": p.model,
                    "used_for_personal_data": p.private_ok,
                    "cooling_down": self._until.get(self.key(p), 0) > now,
                    **(b.remaining() if b else {}),
                }
            )
        return out

    def generate(self, system: str, messages: list[dict], private: bool, max_tokens: int = 900, **kw) -> tuple[LLMResult | None, list[str], str | None]:
        """Try each provider in the lane within its budget.

        Returns (result, failure notes, reason). reason is None on success, "budget" when every
        provider was skipped because its budget is used up, "error" otherwise.
        """
        failures: list[str] = []
        tried = 0
        est = estimate_tokens(system, messages, max_tokens)
        for p in self.lane(private):
            b = self.budgets.get(self.key(p))
            if b is not None and b.reserve(est) is None:
                failures.append(f"{self.key(p)} budget used up")
                continue
            tried += 1
            try:
                r = p.generate(system, messages, max_tokens=max_tokens, **kw)
            except ProviderError as exc:
                failures.append(str(exc))
                log.warning("provider failed: %s (quota=%s)", exc, exc.quota)
                if exc.quota or exc.status in (401, 403) or (exc.status is not None and exc.status >= 500):
                    self.cool_down(p)
                continue
            if b is not None:
                b.settle(est, r.tokens)
            return r, failures, None
        return None, failures, ("budget" if tried == 0 and failures else "error")


def build_pool(s: HostedSettings | None = None) -> ProviderPool:
    s = s or get_settings()
    providers: list[Provider] = []
    budgets: dict[str, ProviderBudget] = {}

    def gemini_budget() -> ProviderBudget:
        return ProviderBudget(s.gemini_rpm_budget, s.gemini_rpd_budget, s.gemini_tpm_budget, s.gemini_tpd_budget)

    gkey = s.gemini_api_key.get_secret_value().strip()
    if gkey:
        providers.append(GeminiProvider(gkey, s.gemini_model, s))
        if s.gemini_fallback_model and s.gemini_fallback_model != s.gemini_model:
            providers.append(GeminiProvider(gkey, s.gemini_fallback_model, s))
    qkey = s.groq_api_key.get_secret_value().strip()
    if qkey:
        providers.append(GroqProvider(qkey, s.groq_model, s))
    for p in providers:
        budgets[ProviderPool.key(p)] = gemini_budget() if p.name == "gemini" else ProviderBudget(s.groq_rpm_budget, s.groq_rpd_budget, s.groq_tpm_budget, s.groq_tpd_budget)
    return ProviderPool(providers, s.provider_cooldown_s, budgets)
