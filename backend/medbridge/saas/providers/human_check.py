"""Service 7 (part of authentication): the ``HumanCheck`` interface ("is this a person?").

F0 moves Cloudflare Turnstile behind this interface with identical behaviour: the open pilot still uses it only
when SAAS_TURNSTILE_SECRET is set, the steps that need it are unchanged (accounts.turnstile_check), and it still
fails closed (a missing or overlong token, a network error or any answer but success is a refusal).
``open_pilot.Turnstile`` is this class, so ``app.state.turnstile`` and the tests' fake siteverify are unchanged.

Adapters (SAAS_HUMAN_CHECK_ADAPTER, default ``turnstile``):
* ``turnstile``             working  Cloudflare Turnstile siteverify (free)
* ``mock``                  mock     accepts the token "pass" only (tests)
* ``hcaptcha``, ``recaptcha_enterprise``  needs paid activation (code): disabled stubs
"""

from __future__ import annotations

from typing import Protocol

import httpx

from ..flags import TURNSTILE_VERIFY_URL
from .base import NotActivated


class HumanCheck(Protocol):
    name: str

    def verify(self, secret: str, token: str, ip: str) -> bool: ...


class TurnstileHumanCheck:
    """Cloudflare Turnstile siteverify (free). Only used when SAAS_TURNSTILE_SECRET is set. Fails closed: a
    missing token, a network error or any answer but success is a refusal. Tests replace `transport`."""

    name = "turnstile"

    def __init__(self, url: str = TURNSTILE_VERIFY_URL):
        self.url = url
        self.transport: httpx.BaseTransport | None = None

    def verify(self, secret: str, token: str, ip: str) -> bool:
        token = (token or "").strip()
        if not secret or not token or len(token) > 2048:
            return False
        data = {"secret": secret, "response": token}
        if ip:
            data["remoteip"] = ip
        try:
            with httpx.Client(timeout=5.0, transport=self.transport) as c:
                r = c.post(self.url, data=data)
            return r.status_code == 200 and r.json().get("success") is True
        except (httpx.HTTPError, ValueError):
            return False


class MockHumanCheck:
    name = "mock"

    def verify(self, secret: str, token: str, ip: str) -> bool:
        return bool(secret) and (token or "").strip() == "pass"


class StubHumanCheck:
    def __init__(self, name: str):
        self.name = name

    def verify(self, secret: str, token: str, ip: str) -> bool:
        raise NotActivated(self.name)


def make(name: str, env: str) -> HumanCheck:
    if name == "turnstile":
        return TurnstileHumanCheck()
    if name == "mock":
        return MockHumanCheck()
    return StubHumanCheck(name)
