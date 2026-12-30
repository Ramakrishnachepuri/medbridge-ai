"""Service 1 (ai_models), adapter ``openai``: the OpenAI ChatModel, READY BUT DISABLED.

Same call shape as every F0 model adapter (``complete_json(messages, schema, max_tokens)`` returning a
``ModelResult``), so the gateway, the fallback chain and the P5 pipeline need no change to use it.

Off by default, in every environment. It can be built only when BOTH are present:

* ``SAAS_FLAG_AI_OPENAI=on`` (pinned off in render.production.yaml), and
* ``SAAS_OPENAI_API_KEY`` (host secret store only; never in the repository, logs, status or errors).

Start-up refuses (``AdapterConfigError``): the flag on without a key (any environment); a key present while the
flag is off in prod (a half-done activation); an unknown model; a base URL other than the OpenAI API; settings out
of range. Even when active:

* synthetic data only: every call must say ``data_class="synthetic"``; anything else is refused before a byte is
  sent (the same rule and wording as ``medical.pipeline.guard_model_use``). The capability ``phi_approvable`` is
  False, so the gateway's personal-data register refuses an ``ai_models:openai`` entry at start-up; personal data
  needs a code change after the owner's written approval, signed data terms (zero data retention) and the P5
  evaluation. No BAA-equivalent is claimed.
* identifiers are redacted from every message (e-mail, phone, ABHA, Aadhaar-like numbers and labelled patient
  names and record numbers) before the request is built;
* JSON schema output (Chat Completions ``response_format: json_schema``) and the reply is checked against the
  schema's required keys (``parse_json_reply``);
* a timeout on every call, transient failures (timeout, 429, 5xx) raised as ``ProviderTransient`` so the gateway
  may retry once and then fall back to the next adapter (the rules floor answers when the model fails);
* cost and limits: a per-call output-token cap, an input-size cap, a daily call budget in the gateway
  (``SAAS_PROVIDER_BUDGET_AI_MODELS_OPENAI=<daily>/<monthly>``; 0/0 by default, so nothing can be spent until the
  owner sets it) and an estimated cost per call from the token counts;
* one audit row per call with no content: model, outcome, latency, token counts, estimated cost.

Tests inject ``transport`` (no socket is opened); ``default_transport`` is the only code that talks to the network.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import time
from collections.abc import Callable
from dataclasses import dataclass

from .base import AdapterConfigError, ProviderError, ProviderTransient
from .models import ModelResult, parse_json_reply

log = logging.getLogger("medbridge.ai.openai")

FLAG = "SAAS_FLAG_AI_OPENAI"
KEY = "SAAS_OPENAI_API_KEY"
BASE_URL = "https://api.openai.com/v1"
ALLOWED_BASE_URLS = (BASE_URL,)
# USD per 1M tokens (input, output), read 2026-12-29 from the OpenAI model pages and pricing page:
#   https://developers.openai.com/api/docs/models/gpt-4o-mini   (0.15 / 0.60; deprecated, shutdown 2027-01-14)
#   https://developers.openai.com/api/docs/models/gpt-4.1-mini  (0.40 / 1.60; deprecated, shutdown 2027-01-14)
#   https://developers.openai.com/api/docs/pricing              (gpt-6-luna 0.10 / 0.50 short context, Standard)
# Re-read before activation; SAAS_OPENAI_PRICE_IN_PER_M / _OUT_PER_M override them.
PRICES = {"gpt-6-luna": (0.10, 0.50), "gpt-4o-mini": (0.15, 0.60), "gpt-4.1-mini": (0.40, 1.60)}
DEPRECATED = {"gpt-4o-mini": "2027-01-14", "gpt-4.1-mini": "2027-01-14"}
DEFAULT_MODEL = "gpt-6-luna"
SYNTHETIC_ONLY = "model adapters are allowed for synthetic data only; personal data never goes to a model"

Transport = Callable[[str, dict, bytes, float], tuple[int, bytes]]


def _flag_on() -> bool:
    v = os.environ.get(FLAG, "").strip().lower()
    if v in ("on", "true", "1", "yes"):
        return True
    if v in ("", "off", "false", "0", "no"):
        return False
    raise AdapterConfigError(f"{FLAG}: use on or off")


def _int(name: str, default: int, lo: int, hi: int) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    if not raw.isdigit() or not lo <= int(raw) <= hi:
        raise AdapterConfigError(f"{name}: a whole number from {lo} to {hi}")
    return int(raw)


def _price(name: str, default: float) -> float:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        v = float(raw)
    except ValueError:
        raise AdapterConfigError(f"{name}: a price in USD per 1M tokens") from None
    if not 0 <= v <= 1000:
        raise AdapterConfigError(f"{name}: a price in USD per 1M tokens")
    return v


@dataclass(frozen=True)
class OpenAIConfig:
    enabled: bool
    model: str
    base_url: str
    timeout_s: float
    max_output_tokens: int
    max_input_chars: int
    price_in_per_m: float
    price_out_per_m: float

    @classmethod
    def from_env(cls, env: str) -> OpenAIConfig:
        on = _flag_on()
        has_key = bool(os.environ.get(KEY, "").strip())
        if on and not has_key:
            raise AdapterConfigError(f"{FLAG}=on needs {KEY} in the host secret store")
        if env == "prod" and has_key and not on:
            raise AdapterConfigError(f"{KEY} is set but {FLAG} is off: remove the key or finish the activation (docs/handover/AI-OPENAI.md)")
        model = (os.environ.get("SAAS_OPENAI_MODEL", "").strip() or DEFAULT_MODEL).lower()
        if model not in PRICES:
            raise AdapterConfigError(f"SAAS_OPENAI_MODEL: {model!r} is not on the evaluated list ({', '.join(PRICES)})")
        base = (os.environ.get("SAAS_OPENAI_BASE_URL", "").strip() or BASE_URL).rstrip("/")
        if base not in ALLOWED_BASE_URLS:
            raise AdapterConfigError("SAAS_OPENAI_BASE_URL: only the OpenAI API URL is allowed")
        pin, pout = PRICES[model]
        return cls(
            enabled=on and has_key,
            model=model,
            base_url=base,
            timeout_s=float(_int("SAAS_OPENAI_TIMEOUT_S", 20, 1, 60)),
            max_output_tokens=_int("SAAS_OPENAI_MAX_OUTPUT_TOKENS", 700, 16, 2000),
            max_input_chars=_int("SAAS_OPENAI_MAX_INPUT_CHARS", 12000, 500, 60000),
            price_in_per_m=_price("SAAS_OPENAI_PRICE_IN_PER_M", pin),
            price_out_per_m=_price("SAAS_OPENAI_PRICE_OUT_PER_M", pout),
        )

    def cost_usd(self, tokens_in: int, tokens_out: int) -> float:
        return round(tokens_in * self.price_in_per_m / 1e6 + tokens_out * self.price_out_per_m / 1e6, 6)


def activation_problem(env: str) -> str | None:
    """None when the adapter may be built here; otherwise why not (no secret in the text)."""
    try:
        cfg = OpenAIConfig.from_env(env)
    except AdapterConfigError as e:
        return str(e)
    if not cfg.enabled:
        return f"openai is disabled ({FLAG} is off)"
    return None


def validate_startup(env: str) -> None:
    """Called by providers.validate_startup: refuses a half-done or wrong OpenAI configuration in any environment."""
    OpenAIConfig.from_env(env)


# -- identifiers out before anything leaves the server --
_EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_ABHA = re.compile(r"(?<!\d)\d{2}-?\d{4}-?\d{4}-?\d{4}(?!\d)")
_AADHAAR = re.compile(r"(?<!\d)\d{4}[\s-]\d{4}[\s-]\d{4}(?!\d)")
_PHONE = re.compile(r"(?<![\d])(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?![\d])|(?<![\d])0\d{2,4}[\s-]\d{3,4}[\s-]\d{3,4}(?![\d])")
_LABELLED = re.compile(
    r"(?im)\b(patient\s*name|name\s+of\s+patient|patient|name|uhid|mrn|ip\s*no\.?|op\s*no\.?|patient\s*id|sample\s*id|registration\s*no\.?|reg\.?\s*no\.?)"
    r"(\s*[:#-]\s*)([^\n|]{1,60}?)(?=\s{2,}|\s*\||\s*$|\s+(?:age|sex|gender|date)\b)"
)


def redact(text: str) -> str:
    text = _EMAIL.sub("[email]", text)
    text = _ABHA.sub("[id]", text)
    text = _AADHAAR.sub("[id]", text)
    text = _PHONE.sub("[phone]", text)
    return _LABELLED.sub(lambda m: f"{m.group(1)}{m.group(2)}[redacted]", text)


def default_transport(url: str, headers: dict, body: bytes, timeout: float) -> tuple[int, bytes]:  # pragma: no cover - network
    import httpx

    try:
        r = httpx.post(url, headers=headers, content=body, timeout=httpx.Timeout(timeout, connect=min(5.0, timeout)))
    except httpx.TimeoutException:
        raise ProviderTransient("timeout") from None
    except httpx.HTTPError as e:
        raise ProviderTransient("network", e.__class__.__name__) from None
    return r.status_code, r.content


def log_audit(row: dict) -> None:
    log.info("openai.call %s", json.dumps(row, sort_keys=True))


class OpenAIChatModel:
    """``ai_models:openai``. Build it only through ``providers.make`` (checks) or with an injected transport in tests."""

    name = "openai"

    def __init__(self, env: str, *, transport: Transport | None = None, audit: Callable[[dict], None] | None = None, config: OpenAIConfig | None = None):
        self.env = env
        self.cfg = config or OpenAIConfig.from_env(env)
        if not self.cfg.enabled:
            raise AdapterConfigError(f"openai is disabled ({FLAG} is off or {KEY} is missing)")
        self._transport = transport or default_transport
        self._audit = audit or log_audit

    def health(self) -> tuple[bool, str]:
        return True, ""  # no network call from the status page

    def _body(self, messages: list[dict], schema: dict, max_tokens: int) -> dict:
        clean, used = [], 0
        for m in messages:
            if m.get("role") not in ("system", "user", "assistant") or not isinstance(m.get("content"), str):
                raise ProviderError("bad_message")
            c = redact(m["content"])
            used += len(c)
            clean.append({"role": m["role"], "content": c})
        if used > self.cfg.max_input_chars:
            raise ProviderError("input_too_large")
        strict = schema.get("additionalProperties") is False
        return {
            "model": self.cfg.model,
            "messages": clean,
            "temperature": 0,
            "max_completion_tokens": min(int(max_tokens), self.cfg.max_output_tokens),
            "response_format": {"type": "json_schema", "json_schema": {"name": "medbridge_answer", "schema": schema, "strict": strict}},
            "store": False,
        }

    def complete_json(self, messages: list[dict], schema: dict, max_tokens: int = 700, *, data_class: str | None = None) -> ModelResult:
        if data_class != "synthetic":
            raise ProviderError("synthetic_only", SYNTHETIC_ONLY)
        if not messages:
            raise ProviderError("no_messages")
        body = json.dumps(self._body(messages, schema, max_tokens)).encode()
        headers = {"Authorization": "Bearer " + os.environ.get(KEY, "").strip(), "Content-Type": "application/json"}
        row = {"provider": "openai", "model": self.cfg.model, "data_class": data_class, "request_sha256": hashlib.sha256(body).hexdigest()[:16]}
        t0 = time.perf_counter()
        outcome, tin, tout = "error", 0, 0
        try:
            status, raw = self._transport(f"{self.cfg.base_url}/chat/completions", headers, body, self.cfg.timeout_s)
            if status == 429:
                outcome = "rate_limited"
                raise ProviderTransient("rate_limited")
            if status >= 500:
                outcome = "provider_5xx"
                raise ProviderTransient("provider_error", f"status_{status}")
            if status in (401, 403):
                outcome = "auth_failed"
                raise ProviderError("auth_failed")
            if status != 200:
                outcome = f"status_{status}"
                raise ProviderError("bad_request", f"status_{status}")
            try:
                d = json.loads(raw)
                choice = d["choices"][0]
                msg = choice["message"]
            except (ValueError, KeyError, IndexError, TypeError):
                outcome = "reply_not_json"
                raise ProviderError("reply_not_json") from None
            u = d.get("usage") or {}
            tin, tout = int(u.get("prompt_tokens") or 0), int(u.get("completion_tokens") or 0)
            if msg.get("refusal"):
                outcome = "refused"
                raise ProviderError("refused")
            if choice.get("finish_reason") == "length":
                outcome = "truncated"
                raise ProviderError("reply_truncated")
            try:
                out = parse_json_reply(msg.get("content") or "", schema)
            except ProviderError as e:
                outcome = e.code
                raise
            outcome = "ok"
            return ModelResult(out, "openai", self.cfg.model, d.get("model") or self.cfg.model)
        except ProviderTransient as e:
            if outcome == "error":
                outcome = e.code
            raise
        finally:
            row.update(outcome=outcome, ms=int((time.perf_counter() - t0) * 1000), tokens_in=tin, tokens_out=tout, est_cost_usd=self.cfg.cost_usd(tin, tout))
            try:
                self._audit(row)
            except Exception:  # noqa: BLE001 - an audit sink failure never hides the call's own result
                log.warning("openai audit sink failed")


def make(name: str, env: str, **kw) -> OpenAIChatModel:
    return OpenAIChatModel(env, **kw)
