"""SMS / WhatsApp messaging (SAAS_MESSAGING_ADAPTER): mock only.

There is no $0 SMS gateway, and the WhatsApp Cloud API test number needs a Meta developer sign-up
(m3/free-integrations.md), so no live adapter is built. The mock (demo/test only) records messages in
memory; in prod the kind is "none" and any send fails closed. Patients get in-app notices instead
(notify.py). Messages use the same fixed templates as in-app notices (no clinical detail).
"""

from __future__ import annotations

import re
import threading
import uuid
from dataclasses import dataclass, field

from ..adapters import AdapterRefused
from .notify import render

_E164 = re.compile(r"^\+[1-9][0-9]{7,14}$")
# Synthetic numbers only: the reserved fictional range +91 99999 0xxxx used by the seed.
_SYNTHETIC = re.compile(r"^\+9199999[0-9]{5}$")


@dataclass
class MockMessaging:
    name: str = "mock"
    sent: list[dict] = field(default_factory=list)
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def accepts(self, phone: str) -> bool:
        return bool(_E164.match(phone)) and bool(_SYNTHETIC.match(phone))

    def send(self, phone: str, template: str, variables: dict[str, str] | None = None) -> str:
        if not _E164.match(phone):
            raise AdapterRefused("invalid_phone")
        if not _SYNTHETIC.match(phone):
            raise AdapterRefused("synthetic_only")
        _, body = render(template, variables)
        mid = "sms_mock_" + uuid.uuid4().hex[:16]
        with self._lock:
            self.sent.append({"id": mid, "to": phone, "template": template, "text": body})
            del self.sent[:-200]
        return mid


def make(name: str, env: str):
    return MockMessaging()
