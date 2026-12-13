"""AES-256-GCM for small secrets at rest (TOTP seeds). Key from SAAS_TOTP_KEY; dev and test use a
fixed, clearly-labelled derived key so tests are reproducible (refused in demo and prod by settings)."""

from __future__ import annotations

import base64
import hashlib
import os

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from .settings import SaasSettings

VERSION = b"v1"


def _key(s: SaasSettings) -> bytes:
    if s.totp_key_b64:
        k = base64.b64decode(s.totp_key_b64)
        if len(k) != 32:
            raise ValueError("SAAS_TOTP_KEY must decode to 32 bytes")
        return k
    if s.env not in ("dev", "test"):
        raise ValueError("SAAS_TOTP_KEY is required outside dev and test")
    return hashlib.sha256(b"medbridge-dev-only-totp-key").digest()


def seal(s: SaasSettings, plaintext: str, aad: str) -> bytes:
    nonce = os.urandom(12)
    return VERSION + nonce + AESGCM(_key(s)).encrypt(nonce, plaintext.encode(), aad.encode())


def open_(s: SaasSettings, blob: bytes, aad: str) -> str:
    blob = bytes(blob)
    if blob[:2] != VERSION:
        raise ValueError("unknown secret format")
    return AESGCM(_key(s)).decrypt(blob[2:14], blob[14:], aad.encode()).decode()
