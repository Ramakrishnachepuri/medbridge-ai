"""Service 6, email and OTP: the ``MessageSender`` interface for account email (SAAS_EMAIL_SENDER).

F0 moves the provider-specific part of ``mailer.Mailer`` (the Resend HTTP call and its error mapping) behind
this interface with identical behaviour. Everything provider-neutral stays in ``Mailer``: templates and their
fixed parameters, synthetic-only addresses outside prod, the daily and monthly budgets in
``mb_auth.email_quota``, the staff reserve, the refund of a failed send and its audit row, the shared keep-alive
client with bounded timeouts. A new provider is a new sender here plus a registry entry; Mailer does not change.

Adapters:
* ``resend``   working   Resend HTTP API (Free plan: 100 a day, 3,000 a month)
* ``capture``  mock      keeps messages in this process (dev and test only, flags.py)
* ``ses``, ``msg91_sms``  needs paid activation (code): disabled stubs, they never send

Resend Pro is the same ``resend`` sender on a paid plan (a plan change, no code). Staff invitation email keeps
its own M4/M6 path (SAAS_EMAIL_ADAPTER: mock, outbox, smtp); see integrations/__init__.py.
"""

from __future__ import annotations

import logging
import threading
import time
import uuid
from dataclasses import dataclass, field

import httpx

from .base import NotActivated

# Same logger name and the same messages as before F0 (never the key, never the address).
log = logging.getLogger("medbridge.saas.mailer")


class EmailUnavailable(RuntimeError):
    """Re-exported by mailer (same class object), so callers and tests are unchanged."""

    def __init__(self, code: str, detail: str = ""):
        super().__init__(code)
        self.code = code
        self.detail = detail or code  # e.g. "timeout" for an email_failed that timed out (audit only)


@dataclass
class ResendSender:
    """POST https://api.resend.com/emails. ``deliver`` takes the HTTP client from Mailer (one keep-alive client
    per process, bounded timeouts, a test transport when injected). No retry: a retry could send a code twice."""

    name: str = "resend"
    key_env: str = "RESEND_API_KEY"

    def deliver(self, client: httpx.Client, url: str, sender: str, to: str, subject: str, text: str, headers: dict | None, key: str) -> str:
        if not key:
            raise EmailUnavailable("email_off")
        try:
            r = client.post(
                url,
                headers={"Authorization": f"Bearer {key}", "Idempotency-Key": uuid.uuid4().hex, "User-Agent": "MedBridge"},
                json={"from": sender, "to": [to], "subject": subject, "text": text, **({"headers": headers} if headers else {})},
            )
        except httpx.TimeoutException as e:
            log.warning("resend send timed out: %s", e.__class__.__name__)  # never the key, never the address
            raise EmailUnavailable("email_failed", "timeout") from None
        except httpx.HTTPError as e:
            log.warning("resend send failed: %s", e.__class__.__name__)  # never the key, never the address
            raise EmailUnavailable("email_failed") from None
        if r.status_code == 429:
            log.warning("resend send refused: rate or daily limit")
            raise EmailUnavailable("email_busy", "resend_429")
        if r.status_code >= 300:
            log.warning("resend send refused: status %s", r.status_code)
            raise EmailUnavailable("email_failed", f"status_{r.status_code}")
        try:
            return str(r.json().get("id") or "")[:100] or "resend"
        except ValueError:
            return "resend"


@dataclass
class CaptureSender:
    """Dev and test only (flags.py refuses capture elsewhere): keeps the newest 300 messages in memory."""

    store: list[dict] = field(default_factory=list)
    lock: threading.Lock = field(default_factory=threading.Lock, repr=False)
    name: str = "capture"

    def capture(self, to: str, template: str, subject: str, text: str, params: dict, headers: dict) -> str:
        mid = "cap_" + uuid.uuid4().hex[:16]
        with self.lock:
            self.store.append({"id": mid, "to": to, "template": template, "subject": subject, "text": text, "params": dict(params), "headers": headers, "at": time.time()})
            del self.store[:-300]
        return mid


@dataclass
class StubSender:
    """A paid or later sender (Amazon SES, MSG91 SMS). Disabled: start-up refuses it; a call never sends."""

    name: str

    def deliver(self, *a, **k) -> str:
        raise NotActivated(self.name)


SENDERS = ("none", "resend", "capture")  # the values flags.py accepts for SAAS_EMAIL_SENDER (unchanged)


def make(name: str, env: str):
    if name == "resend":
        return ResendSender()
    if name == "capture":
        return CaptureSender()
    if name in ("ses", "msg91_sms"):
        return StubSender(name)
    raise ValueError(name)
