"""Document seals (SAAS_ESIGN_ADAPTER). Not a legal electronic signature.

A seal lets MedBridge prove later that an issued document (for example a prescription PDF) is the
exact one it issued: ``seal(sha256)`` returns a reference, ``verify(sha256, ref)`` checks it.

* ``hmac_seal`` (functional, opt-in): HMAC-SHA256 over the document hash with a server key
  (SAAS_ESIGN_KEY, base64, at least 32 bytes, kept outside the database). Tamper-evident against
  anyone without the key. It is not an Aadhaar eSign or a DSC signature under the IT Act; a licensed
  eSign provider needs a contract and fees, so it is future work only (PROVIDERS.md).
* ``mock`` (demo/test only): the existing "demo_hash" idea, a plain SHA-256 that anyone can recompute.
The clinical signing flow in M2 (clinical.py, rx_issue_demo) is unchanged; wiring a seal into it is a
later step.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import os
import re
from dataclasses import dataclass, field

from ..adapters import AdapterConfigError, AdapterRefused

_HEX64 = re.compile(r"^[0-9a-f]{64}$")


def _doc(sha256_hex: str) -> bytes:
    if not isinstance(sha256_hex, str) or not _HEX64.match(sha256_hex):
        raise AdapterRefused("invalid_hash")
    return bytes.fromhex(sha256_hex)


@dataclass
class HmacSeal:
    key: bytes = field(repr=False)
    name: str = "hmac_seal"
    legal_signature: bool = False

    def seal(self, sha256_hex: str) -> str:
        return "hmac1:" + hmac.new(self.key, b"mb-seal-v1|" + _doc(sha256_hex), hashlib.sha256).hexdigest()

    def verify(self, sha256_hex: str, ref: str) -> bool:
        return isinstance(ref, str) and hmac.compare_digest(self.seal(sha256_hex), ref)


@dataclass
class MockSeal:
    name: str = "mock"
    legal_signature: bool = False

    def seal(self, sha256_hex: str) -> str:
        return "demo_hash:" + hashlib.sha256(b"demo|" + _doc(sha256_hex)).hexdigest()

    def verify(self, sha256_hex: str, ref: str) -> bool:
        return isinstance(ref, str) and hmac.compare_digest(self.seal(sha256_hex), ref)


def make(name: str, env: str):
    if name == "mock":
        return MockSeal()
    raw = os.environ.get("SAAS_ESIGN_KEY", "")
    try:
        key = base64.b64decode(raw, validate=True)
    except ValueError as e:
        raise AdapterConfigError("SAAS_ESIGN_KEY must be base64") from e
    if len(key) < 32:
        raise AdapterConfigError("SAAS_ESIGN_ADAPTER=hmac_seal needs SAAS_ESIGN_KEY (base64, at least 32 bytes)")
    for other in ("SAAS_FIELD_KEY", "SAAS_TOTP_KEY"):
        if raw and os.environ.get(other, "") == raw:
            raise AdapterConfigError(f"SAAS_ESIGN_KEY must differ from {other}")
    return HmacSeal(key)
