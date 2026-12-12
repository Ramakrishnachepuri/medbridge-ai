"""HS256 JWT with the standard library (no new dependency) plus opaque refresh tokens."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time


class TokenError(Exception):
    pass


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _unb64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def sign(claims: dict, secret: str) -> str:
    head = _b64(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    body = _b64(json.dumps(claims, separators=(",", ":"), sort_keys=True).encode())
    sig = hmac.new(secret.encode(), f"{head}.{body}".encode(), hashlib.sha256).digest()
    return f"{head}.{body}.{_b64(sig)}"


def verify(token: str, secret: str, *, env: str, typ: str = "access", now: float | None = None) -> dict:
    try:
        head, body, sig = token.split(".")
        header = json.loads(_unb64(head))
    except Exception as e:  # noqa: BLE001
        raise TokenError("malformed") from e
    if header.get("alg") != "HS256":
        raise TokenError("bad_alg")
    want = hmac.new(secret.encode(), f"{head}.{body}".encode(), hashlib.sha256).digest()
    if not hmac.compare_digest(want, _unb64(sig)):
        raise TokenError("bad_signature")
    claims = json.loads(_unb64(body))
    if claims.get("typ") != typ:
        raise TokenError("wrong_type")
    if claims.get("env") != env:
        raise TokenError("wrong_environment")
    if (now or time.time()) >= claims.get("exp", 0):
        raise TokenError("expired")
    return claims


def new_refresh_token() -> tuple[str, bytes]:
    raw = secrets.token_urlsafe(32)
    return raw, hashlib.sha256(raw.encode()).digest()


def hash_refresh(raw: str) -> bytes:
    return hashlib.sha256(raw.encode()).digest()
