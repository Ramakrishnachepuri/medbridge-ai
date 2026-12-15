"""Application-level AES-256-GCM for the *_enc columns (security backlog S6).

The database only ever sees ciphertext: b"f1" + 12-byte nonce + ciphertext+tag. The key comes from
SAAS_FIELD_KEY (base64, 32 bytes), required in demo, review and prod; dev and test use a fixed,
clearly-labelled derived key so test databases are reproducible (refused elsewhere by settings).

Associated data binds each value to its column and its patient ("mb-field|<table.column>|<patient
id>"), so a value copied into another column or onto another patient's row no longer decrypts.

The synthetic seed files write `mb_seal('<table.column>', '<patient uuid>', '<text>')`; migrate.py
replaces each call with the ciphertext literal before the file runs (seeds never hold a key and the
database never sees the plaintext). See seal_seed_sql().
"""

from __future__ import annotations

import base64
import hashlib
import os
import re

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from .settings import SaasSettings

VERSION = b"f1"
COLUMNS = (
    "patients.display_name_enc",
    "patients.abha_number_enc",
    "patients.notes_enc",  # M9 restore 0020: conditions and notes of a profile
    "appointments.reason_enc",
    "appointments.video_ref_enc",
    "encounters.provisional_diagnosis_enc",
    "clinical_notes.body_enc",
    "prescriptions.diagnosis_enc",
    "prescriptions.advice_enc",
    "scribe_transcripts.segments_enc",
)


class FieldCryptoError(ValueError):
    pass


def _key(s: SaasSettings) -> bytes:
    if s.field_key_b64:
        k = base64.b64decode(s.field_key_b64)
        if len(k) != 32:
            raise FieldCryptoError("SAAS_FIELD_KEY must decode to 32 bytes")
        return k
    if s.env not in ("dev", "test"):
        raise FieldCryptoError("SAAS_FIELD_KEY is required outside dev and test")
    return hashlib.sha256(b"medbridge-dev-only-field-key").digest()


def _aad(column: str, patient_id: str) -> bytes:
    if column not in COLUMNS:
        raise FieldCryptoError(f"unknown encrypted column {column!r}")
    return f"mb-field|{column}|{str(patient_id).lower()}".encode()


def seal(s: SaasSettings, column: str, patient_id: str, text: str) -> bytes:
    nonce = os.urandom(12)
    return VERSION + nonce + AESGCM(_key(s)).encrypt(nonce, text.encode("utf-8"), _aad(column, patient_id))


def seal_opt(s: SaasSettings, column: str, patient_id: str, text: str | None) -> bytes | None:
    """Empty text is stored as NULL (nullable columns), like the earlier nullif(convert_to(...))."""
    return seal(s, column, patient_id, text) if text else None


def open_(s: SaasSettings, column: str, patient_id: str, blob: bytes | memoryview | None) -> str:
    if blob is None:
        return ""
    b = bytes(blob)
    if not b:
        return ""  # an emptied value (a discarded AI draft)
    if b[:2] != VERSION or len(b) < 2 + 12 + 16:
        raise FieldCryptoError("value is not in the encrypted field format")
    return AESGCM(_key(s)).decrypt(b[2:14], b[14:], _aad(column, patient_id)).decode("utf-8")


def reseal(s: SaasSettings, column: str, patient_id: str, text: str | None, old: bytes | memoryview | None, optional: bool = True) -> bytes | None:
    """Keep the stored ciphertext when the text did not change (GCM uses a fresh nonce, so a re-save
    would otherwise look like a change to the database's 'unchanged content' rules)."""
    if old is not None and open_(s, column, patient_id, old) == (text or ""):
        return bytes(old)
    return seal_opt(s, column, patient_id, text) if optional else seal(s, column, patient_id, text or "")


_SEED_CALL = re.compile(r"mb_seal\(\s*'([a-z_]+\.[a-z_]+)'\s*,\s*'([0-9a-fA-F-]{36})'\s*,\s*'((?:[^']|'')*)'\s*\)")


def seal_seed_sql(s: SaasSettings, sql: str) -> str:
    """Replace every mb_seal('<table.column>', '<patient uuid>', '<text>') with a bytea literal of
    its ciphertext. Any mb_seal( left over (a malformed call) is refused."""

    def rep(m: re.Match) -> str:
        text = m.group(3).replace("''", "'")
        return "'\\x" + seal(s, m.group(1), m.group(2), text).hex() + "'::bytea"

    out = _SEED_CALL.sub(rep, sql)
    if "mb_seal(" in out:
        raise FieldCryptoError("malformed mb_seal(...) call in a seed file")
    return out
