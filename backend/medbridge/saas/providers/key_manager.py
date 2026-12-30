"""Service 7 (part of authentication and encryption): the ``KeyManager`` interface for envelope encryption.

``env_key`` (working, default): a key-encryption key derived with HKDF-SHA256 from the existing field key
(SAAS_FIELD_KEY; dev and test use fieldcrypt's labelled dev key), one derived key per purpose. No new secret and
no production setting is needed. Data keys are wrapped with AES-256-GCM bound to the caller's associated data.
``aws_kms``, ``gcp_kms``: needs paid activation (code), disabled stubs.
"""

from __future__ import annotations

import os

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from .. import fieldcrypt
from ..settings import SaasSettings, get_saas_settings
from .base import NotActivated

PURPOSES = ("blob",)
WRAP_VERSION = b"k1"


class EnvKeyManager:
    name = "env_key"

    def __init__(self, s: SaasSettings | None = None):
        self._s = s  # None: the process settings, read at first use (status pages build adapters without keys)

    def key_ref(self, purpose: str) -> str:
        return f"env_key:{purpose}:v1"

    def _kek(self, purpose: str) -> bytes:
        if purpose not in PURPOSES:
            raise ValueError(f"unknown key purpose {purpose!r}")
        root = fieldcrypt._key(self._s or get_saas_settings())  # noqa: SLF001 - same root key and the same refusal outside dev/test
        return HKDF(algorithm=hashes.SHA256(), length=32, salt=b"medbridge-f0-kek", info=f"mb-kek|{purpose}|v1".encode()).derive(root)

    def wrap(self, purpose: str, data_key: bytes, aad: bytes) -> tuple[bytes, str]:
        nonce = os.urandom(12)
        return WRAP_VERSION + nonce + AESGCM(self._kek(purpose)).encrypt(nonce, data_key, aad), self.key_ref(purpose)

    def unwrap(self, purpose: str, wrapped: bytes, key_ref: str, aad: bytes) -> bytes:
        if key_ref != self.key_ref(purpose) or wrapped[:2] != WRAP_VERSION:
            raise ValueError("unknown wrapped key format")
        return AESGCM(self._kek(purpose)).decrypt(wrapped[2:14], wrapped[14:], aad)


class StubKeyManager:
    def __init__(self, name: str):
        self.name = name

    def key_ref(self, purpose: str) -> str:
        raise NotActivated(self.name)

    def wrap(self, *a, **k):
        raise NotActivated(self.name)

    def unwrap(self, *a, **k):
        raise NotActivated(self.name)


def make(name: str, env: str, s: SaasSettings | None = None):
    if name == "env_key":
        return EnvKeyManager(s)
    return StubKeyManager(name)
