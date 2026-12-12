"""RFC 6238 TOTP (SHA-1, 30 s, 6 digits) with the standard library."""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import struct
import time
from urllib.parse import quote

STEP = 30


def new_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def code_at(secret_b32: str, step: int) -> str:
    key = base64.b32decode(secret_b32 + "=" * (-len(secret_b32) % 8))
    digest = hmac.new(key, struct.pack(">Q", step), hashlib.sha1).digest()
    off = digest[-1] & 0x0F
    n = (struct.unpack(">I", digest[off : off + 4])[0] & 0x7FFFFFFF) % 1_000_000
    return f"{n:06d}"


def current_step(now: float | None = None) -> int:
    return int((now or time.time()) // STEP)


def match(secret_b32: str, code: str, last_used_step: int, now: float | None = None) -> int | None:
    """Return the matched step (window +-1) if it is newer than last_used_step, else None."""
    if not (len(code) == 6 and code.isdigit()):
        return None
    cur = current_step(now)
    for step in (cur - 1, cur, cur + 1):
        if step > last_used_step and hmac.compare_digest(code_at(secret_b32, step), code):
            return step
    return None


def otpauth_uri(secret_b32: str, account: str) -> str:
    return f"otpauth://totp/MedBridge%20AI:{quote(account)}?secret={secret_b32}&issuer=MedBridge%20AI&digits=6&period=30"
