"""External integrations used by the Clinic and Admin workspace (M4), each behind an adapter chosen by
an environment variable. M4 shipped the mock adapters; M6 adds the free functional email adapters
(``outbox``, ``smtp``, in medbridge.saas.integrations.email). Every adapter passes the same contract
tests (backend/tests_saas/test_adapters.py, test_integrations.py). Switching: docs/handover/PROVIDERS.md.

    SAAS_EMAIL_ADAPTER    mock (default outside prod) | outbox | smtp     staff invitation emails
    SAAS_PAYMENT_ADAPTER  mock (default outside prod)                     refunds of test-mode payments
                          (payments stay mock only: no live payment provider is wired)

Fail closed (acceptance L5): an unknown name, or a mock adapter in prod, raises at start-up instead of
silently pretending to send email or move money. Outside prod the mock email adapter delivers only to
@example.test addresses, so synthetic data can never reach a real inbox.
"""

from __future__ import annotations

import hashlib
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Protocol


class AdapterConfigError(RuntimeError):
    """The environment names an adapter that does not exist or may not run here."""


class AdapterRefused(RuntimeError):
    """The adapter refused this call (for example a non-synthetic address outside prod)."""


# ---------------- email ----------------
class EmailAdapter(Protocol):
    name: str

    def accepts(self, to: str) -> bool:
        """Whether send() would take this address (checked before anything is written)."""
        ...

    def send(self, to: str, subject: str, text: str) -> str:
        """Send one plain-text email. Returns the provider's message id."""
        ...


@dataclass
class MockEmail:
    """Keeps messages in memory (dev and test read them at /api/v2/dev/outbox)."""

    name: str = "mock"
    synthetic_only: bool = True
    outbox: list[dict] = field(default_factory=list)
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def accepts(self, to: str) -> bool:
        to = to.strip().lower()
        return "@" in to and len(to) <= 254 and (not self.synthetic_only or to.endswith("@example.test"))

    def send(self, to: str, subject: str, text: str) -> str:
        to = to.strip().lower()
        if "@" not in to or len(to) > 254:
            raise AdapterRefused("invalid_address")
        if self.synthetic_only and not to.endswith("@example.test"):
            raise AdapterRefused("synthetic_only")
        if not subject or len(subject) > 200 or len(text) > 5000:
            raise AdapterRefused("invalid_message")
        mid = "msg_mock_" + uuid.uuid4().hex[:16]
        with self._lock:
            self.outbox.append({"id": mid, "to": to, "subject": subject, "text": text, "at": time.time()})
            del self.outbox[:-200]  # keep the newest 200
        return mid

    def latest(self, to: str) -> dict | None:
        with self._lock:
            for m in reversed(self.outbox):
                if m["to"] == to.strip().lower():
                    return m
        return None


# ---------------- payments ----------------
@dataclass(frozen=True)
class RefundResult:
    provider_refund_id: str
    status: str  # processed | failed


class PaymentAdapter(Protocol):
    name: str
    providers: tuple[str, ...]  # payments.provider values this adapter can refund

    def refund(self, provider_payment_id: str, amount_paise: int, idempotency_key: str) -> RefundResult: ...


@dataclass
class MockPayments:
    """Deterministic test-mode refunds: the same idempotency key always gives the same refund id."""

    name: str = "mock"
    providers: tuple[str, ...] = ("mock",)

    def refund(self, provider_payment_id: str, amount_paise: int, idempotency_key: str) -> RefundResult:
        if not provider_payment_id or not provider_payment_id.startswith("pay_"):
            raise AdapterRefused("unknown_payment")
        if not isinstance(amount_paise, int) or amount_paise <= 0:
            raise AdapterRefused("invalid_amount")
        if not idempotency_key or len(idempotency_key) < 8:
            raise AdapterRefused("idempotency_key_required")
        h = hashlib.sha256(f"{provider_payment_id}|{amount_paise}|{idempotency_key}".encode()).hexdigest()[:20]
        return RefundResult(provider_refund_id=f"rfnd_mock_{h}", status="processed")


EMAIL_ADAPTERS = {"mock": MockEmail}
PAYMENT_ADAPTERS = {"mock": MockPayments}


def make_email(name: str, env: str) -> EmailAdapter:
    if name in ("outbox", "smtp"):  # M6 free functional adapters (imported lazily: no import cycle)
        from .integrations import email as m6_email

        return m6_email.OutboxEmail(synthetic_only=env != "prod") if name == "outbox" else m6_email.make_smtp(env)
    cls = EMAIL_ADAPTERS.get(name)
    if cls is None:
        raise AdapterConfigError(f"SAAS_EMAIL_ADAPTER: unknown adapter {name!r}")
    if env == "prod" and name == "mock":
        raise AdapterConfigError("SAAS_EMAIL_ADAPTER: the mock adapter cannot run in prod")
    return cls(synthetic_only=env != "prod")


def make_payments(name: str, env: str) -> PaymentAdapter:
    cls = PAYMENT_ADAPTERS.get(name)
    if cls is None:
        raise AdapterConfigError(f"SAAS_PAYMENT_ADAPTER: unknown adapter {name!r}")
    if env == "prod" and name == "mock":
        raise AdapterConfigError("SAAS_PAYMENT_ADAPTER: the mock adapter cannot run in prod")
    return cls()
