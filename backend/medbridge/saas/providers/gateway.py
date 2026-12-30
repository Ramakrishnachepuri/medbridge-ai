"""F0 provider gateway: one wrapper for every provider call, so security and privacy controls are the same whichever
adapter runs (CRA 3.3). Adapters never decide these rules themselves.

``Gateway.call(ctx, chain, invoke)`` walks the fallback chain and, for each adapter:

1. purpose: must be a known purpose;
2. consent: personal and de-identified data need the person's consent for the purpose (``consent`` hook, given by
   the feature, which knows the patient and the consent rows); synthetic data does not;
3. PHI routing guard: personal or de-identified data may reach an ``external`` adapter only if it is in the
   approved-for-personal-data register (``providers.phi_register``); device and self-hosted adapters are always
   allowed; synthetic data may reach an external free adapter only in the environments that adapter may run in;
4. minimisation: text going to an external adapter has e-mail addresses, phone numbers and ABHA numbers removed
   (``minimise_text``) unless the caller says the task needs them;
5. budget: per adapter per UTC day and month (capabilities ``budget``; paid adapters default to 0, so they cannot
   make a bill until the owner sets SAAS_PROVIDER_BUDGET_<SLOT>_<ADAPTER>=<daily>/<monthly>);
6. resilience: a timeout per call, one more try only for an idempotent call that failed transiently, a circuit
   breaker (3 failures in a row open it for 60 seconds), then the next adapter;
7. audit: one row per call with slot, provider, data class, purpose, outcome, latency and what was tried; never
   content, never a key, never an address.

The result says which adapter answered and what was tried, so a feature can store provider and model with its output.
"""

from __future__ import annotations

import concurrent.futures as cf
import os
import re
import threading
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from typing import Any

from . import SLOTS, phi_register
from .base import NotActivated, ProviderError, ProviderTransient, RunsOnDevice

DATA_CLASSES = ("synthetic", "deidentified", "personal")
# Gateway purpose -> the consent purpose it needs. Existing consent purposes (app.CONSENT_PURPOSES) are reused;
# new ones are added with the consents migration of the phase that first calls them (marked).
PURPOSES = {
    "document_storage": "health_record_storage",
    "document_ocr": "document_ai_processing",  # new consent purpose, P5.L/P5.1 migration
    "document_ai_processing": "document_ai_processing",  # new consent purpose, P5.1 migration
    "voice_assistant": "voice_processing",  # new consent purpose, P5.V migration
    "drug_information": "",  # a medicine name only, no person: no consent needed
    "account_email": "",  # account service (codes and links): no consent purpose, as today
    "human_check": "",
    "payment": "",  # the person starts the payment
    "malware_scan": "",  # runs on MedBridge's own server
    "error_report": "",  # scrubbed: no personal data
    "backup": "",
}

_EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_ABHA = re.compile(r"(?<!\d)\d{2}-?\d{4}-?\d{4}-?\d{4}(?!\d)")
_PHONE = re.compile(r"(?<![\d])(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?![\d])")


def minimise_text(text: str) -> str:
    text = _EMAIL.sub("[email]", text)
    text = _ABHA.sub("[abha]", text)
    return _PHONE.sub("[phone]", text)


class GatewayRefused(RuntimeError):
    def __init__(self, code: str, tried: Sequence[str] = ()):
        super().__init__(code)
        self.code = code
        self.tried = list(tried)


@dataclass(frozen=True)
class CallContext:
    slot: str
    purpose: str
    data_class: str
    subject: str | None = None  # the patient's id (audit entity), never a name
    tenant_id: str = "00000000-0000-0000-0000-000000000001"
    actor_user_id: str | None = None
    minimise: bool = True


@dataclass(frozen=True)
class GatewayResult:
    value: Any
    provider: str
    tried: list[str]
    latency_ms: int
    directive: dict | None = None  # set when the adapter runs on the device


@dataclass
class Breaker:
    threshold: int = 3
    open_s: float = 60.0
    clock: Callable[[], float] = time.monotonic
    fails: dict[str, int] = field(default_factory=dict)
    until: dict[str, float] = field(default_factory=dict)
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def is_open(self, k: str) -> bool:
        with self._lock:
            return self.until.get(k, 0.0) > self.clock()

    def record(self, k: str, ok: bool) -> None:
        with self._lock:
            if ok:
                self.fails.pop(k, None)
                return
            self.fails[k] = self.fails.get(k, 0) + 1
            if self.fails[k] >= self.threshold:
                self.until[k], self.fails[k] = self.clock() + self.open_s, 0


def budget_for(slot: str, name: str) -> tuple[int, int] | None:
    raw = os.environ.get(f"SAAS_PROVIDER_BUDGET_{slot.upper()}_{name.upper()}", "").strip()
    if raw:
        m = re.fullmatch(r"(\d{1,7})/(\d{1,9})", raw)
        if not m:
            raise ValueError("provider budget must be <daily>/<monthly>")
        return int(m.group(1)), int(m.group(2))
    return SLOTS[slot].adapters[name].caps.budget


class DbAudit:
    """Writes one mb.audit_log row per provider call (the hash chain covers it). Details hold no content."""

    def __call__(self, ctx: CallContext, row: dict) -> None:
        import json

        from ..db import tx

        with tx("mb_auth") as cur:
            cur.execute(
                "INSERT INTO mb.audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, outcome, details)"
                " VALUES (%s, %s, 'provider.call', 'provider', %s, %s, %s::jsonb)",
                (ctx.tenant_id, ctx.actor_user_id, ctx.subject, "success" if row["outcome"] == "ok" else "error", json.dumps(row)),
            )


class Gateway:
    def __init__(
        self,
        env: str,
        *,
        consent: Callable[[str | None, str], bool] | None = None,
        audit: Callable[[CallContext, dict], None] | None = None,
        limiter=None,
        breaker: Breaker | None = None,
        register: frozenset[str] | None = None,
        timeout_s: float = 20.0,
    ):
        self.env = env
        self.consent = consent or (lambda subject, purpose: False)  # no hook: personal data is refused
        self.audit = audit or DbAudit()
        if limiter is None:
            from .rate_limit import PostgresRateLimiter

            limiter = PostgresRateLimiter()
        self.limiter = limiter
        self.breaker = breaker or Breaker()
        self.register = register if register is not None else phi_register(env)
        self.timeout_s = timeout_s
        self._pool = cf.ThreadPoolExecutor(max_workers=4, thread_name_prefix="mb-provider")

    # -- the rules --
    def _allowed(self, ctx: CallContext, name: str) -> str | None:
        a = SLOTS[ctx.slot].adapters.get(name)
        if a is None:
            return "unknown"
        if a.activation == "code":
            return "not_activated"
        if a.activation == "flag":
            from . import flag_activation_problem

            if flag_activation_problem(ctx.slot, name, self.env):
                return "not_activated"
        if a.status == "mock" and self.env == "prod":
            return "mock_in_prod"
        if self.env not in a.envs:
            return "env_refused"
        if a.caps.runs_on == "external" and ctx.data_class != "synthetic" and f"{ctx.slot}:{name}" not in self.register:
            return "phi_refused"
        return None

    def _budget(self, slot: str, name: str) -> str | None:
        b = budget_for(slot, name)
        if b is None:
            return None
        if b == (0, 0):
            return "budget_zero"
        over = self.limiter.take_calendar(f"provider_budget:{slot}:{name}", b[0], b[1])
        return f"budget_{over}" if over else None

    def _run(self, fn: Callable[[], Any]) -> Any:
        fut = self._pool.submit(fn)
        try:
            return fut.result(timeout=self.timeout_s)
        except cf.TimeoutError:
            fut.cancel()
            raise ProviderTransient("timeout") from None

    def call(self, ctx: CallContext, chain: Sequence[tuple[str, Any]], invoke: Callable[[Any, Any], Any], request: Any = None, *, idempotent: bool = False) -> GatewayResult:
        if ctx.slot not in SLOTS:
            raise GatewayRefused("unknown_slot")
        if ctx.purpose not in PURPOSES:
            raise GatewayRefused("unknown_purpose")
        if ctx.data_class not in DATA_CLASSES:
            raise GatewayRefused("unknown_data_class")
        need = PURPOSES[ctx.purpose]
        if ctx.data_class != "synthetic" and need and not self.consent(ctx.subject, need):
            self._audit(ctx, "", "consent_required", 0, [])
            raise GatewayRefused("consent_required")
        tried: list[str] = []
        t0 = time.monotonic()
        for name, adapter in chain:
            why = self._allowed(ctx, name)
            if why is None and self.breaker.is_open(f"{ctx.slot}:{name}"):
                why = "circuit_open"
            if why is None:
                why = self._budget(ctx.slot, name)
            if why:
                tried.append(f"{name}:{why}")
                continue
            req = request
            caps = SLOTS[ctx.slot].adapters[name].caps
            if ctx.minimise and caps.runs_on == "external" and ctx.data_class != "synthetic":
                req = (
                    minimise_text(req)
                    if isinstance(req, str)
                    else ({**req, "text": minimise_text(req["text"])} if isinstance(req, dict) and isinstance(req.get("text"), str) else req)
                )
            attempts = 2 if idempotent else 1
            for i in range(attempts):
                try:
                    value = self._run(lambda a=adapter, r=req: invoke(a, r))
                except RunsOnDevice as d:
                    self.breaker.record(f"{ctx.slot}:{name}", True)
                    ms = int((time.monotonic() - t0) * 1000)
                    self._audit(ctx, name, "device", ms, tried)
                    return GatewayResult(None, name, tried, ms, d.directive)
                except NotActivated:
                    tried.append(f"{name}:not_activated")
                    break
                except ProviderTransient as e:
                    if i + 1 < attempts:
                        again = self._budget(ctx.slot, name)  # a second try is a second request: counted too
                        if again is None:
                            continue
                        tried.append(f"{name}:{e.code}")
                        tried.append(f"{name}:{again}")
                        break
                    tried.append(f"{name}:{e.code}")
                    self.breaker.record(f"{ctx.slot}:{name}", False)
                    break
                except ProviderError as e:
                    tried.append(f"{name}:{e.code}")
                    self.breaker.record(f"{ctx.slot}:{name}", False)
                    break
                except Exception as e:  # noqa: BLE001 - any adapter failure moves to the next adapter
                    tried.append(f"{name}:{e.__class__.__name__}")
                    self.breaker.record(f"{ctx.slot}:{name}", False)
                    break
                else:
                    self.breaker.record(f"{ctx.slot}:{name}", True)
                    ms = int((time.monotonic() - t0) * 1000)
                    self._audit(ctx, name, "ok", ms, tried)
                    return GatewayResult(value, name, tried, ms)
        ms = int((time.monotonic() - t0) * 1000)
        self._audit(ctx, "", "no_provider", ms, tried)
        raise GatewayRefused("no_provider", tried)

    def _audit(self, ctx: CallContext, name: str, outcome: str, ms: int, tried: list[str]) -> None:
        a = SLOTS[ctx.slot].adapters.get(name) if name else None
        row = {
            "slot": ctx.slot,
            "provider": name or "none",
            "region": a.caps.region if a else "",
            "data_class": ctx.data_class,
            "purpose": ctx.purpose,
            "outcome": outcome,
            "latency_ms": ms,
            "tried": tried[:10],
        }
        self.audit(ctx, row)
