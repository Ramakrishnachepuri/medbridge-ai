"""Continue with Google: server-side verification of a Google ID token (M10 Phase 3, FR-01).

The browser gets the ID token from Google Identity Services (scopes openid email profile only) with a
nonce this server issued. Here, before anything else happens:

* the JWT header must be RS256 with a key id found in Google's published keys (JWKS, cached for the
  time Google's Cache-Control allows, refetched at most once a minute for an unknown key id);
* the RSA signature must verify;
* iss must be accounts.google.com or https://accounts.google.com; aud must be exactly our client id
  (and azp, when present); exp in the future and iat not in the future (60 seconds of clock skew);
* email_verified must be true, sub and email present;
* the nonce must match (the caller checks it against the single-use nonce it stored).

Nothing from the token decides a role: roles stay in MedBridge (FR-05/FR-18). The account is keyed on
Google's `sub`, never on the email address. No new dependency: `cryptography` is already pinned.
Tests use a local fake issuer and JWKS (dev/test only, flags.py).
"""

from __future__ import annotations

import base64
import json
import threading
import time
from dataclasses import dataclass, field

import httpx
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding, rsa

SKEW_S = 60
MAX_TOKEN = 4096


class GoogleTokenError(Exception):
    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


def _b64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _key(jwk: dict) -> rsa.RSAPublicKey:
    n = int.from_bytes(_b64(jwk["n"]), "big")
    e = int.from_bytes(_b64(jwk["e"]), "big")
    if n.bit_length() < 2048:
        raise GoogleTokenError("weak_key")
    return rsa.RSAPublicNumbers(e, n).public_key()


@dataclass
class GoogleVerifier:
    client_id: str
    issuers: tuple[str, ...]
    jwks_url: str
    transport: httpx.BaseTransport | None = None
    _keys: dict[str, rsa.RSAPublicKey] = field(default_factory=dict)
    _expires: float = 0.0
    _last_fetch: float = 0.0
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def _fetch(self, now: float) -> None:
        try:
            with httpx.Client(transport=self.transport, timeout=5.0) as h:
                r = h.get(self.jwks_url)
            r.raise_for_status()
            data = r.json()
        except (httpx.HTTPError, ValueError) as e:
            raise GoogleTokenError("jwks_unavailable") from e
        keys = {}
        for k in data.get("keys", []):
            if k.get("kty") == "RSA" and k.get("kid") and k.get("alg", "RS256") == "RS256" and k.get("use", "sig") == "sig":
                keys[str(k["kid"])] = _key(k)
        max_age = 3600
        for part in r.headers.get("cache-control", "").split(","):
            part = part.strip()
            if part.startswith("max-age="):
                try:
                    max_age = max(60, min(int(part[8:]), 24 * 3600))
                except ValueError:
                    pass
        self._keys, self._expires, self._last_fetch = keys, now + max_age, now

    def _key_for(self, kid: str, now: float) -> rsa.RSAPublicKey:
        with self._lock:
            if now >= self._expires or (kid not in self._keys and now - self._last_fetch >= 60):
                self._fetch(now)
            k = self._keys.get(kid)
        if k is None:
            raise GoogleTokenError("unknown_key")
        return k

    def verify(self, token: str, now: float | None = None) -> dict:
        now = time.time() if now is None else now
        if not token or len(token) > MAX_TOKEN or token.count(".") != 2:
            raise GoogleTokenError("malformed")
        h64, p64, s64 = token.split(".")
        try:
            header = json.loads(_b64(h64))
            claims = json.loads(_b64(p64))
            sig = _b64(s64)
        except (ValueError, json.JSONDecodeError) as e:
            raise GoogleTokenError("malformed") from e
        if not isinstance(header, dict) or not isinstance(claims, dict):
            raise GoogleTokenError("malformed")
        if header.get("alg") != "RS256" or not header.get("kid"):
            raise GoogleTokenError("bad_alg")
        key = self._key_for(str(header["kid"]), now)
        try:
            key.verify(sig, f"{h64}.{p64}".encode(), padding.PKCS1v15(), hashes.SHA256())
        except InvalidSignature as e:
            raise GoogleTokenError("bad_signature") from e
        if claims.get("iss") not in self.issuers:
            raise GoogleTokenError("bad_issuer")
        aud = claims.get("aud")
        if aud != self.client_id:  # Google issues a single audience string
            raise GoogleTokenError("bad_audience")
        if "azp" in claims and claims["azp"] != self.client_id:
            raise GoogleTokenError("bad_audience")
        try:
            exp, iat = float(claims["exp"]), float(claims["iat"])
        except (KeyError, TypeError, ValueError) as e:
            raise GoogleTokenError("bad_time") from e
        if exp <= now - SKEW_S:
            raise GoogleTokenError("expired")
        if iat > now + SKEW_S or exp - iat > 24 * 3600:
            raise GoogleTokenError("bad_time")
        if claims.get("email_verified") not in (True, "true"):
            raise GoogleTokenError("email_not_verified")
        sub, email = claims.get("sub"), claims.get("email")
        if not isinstance(sub, str) or not sub or len(sub) > 255 or not isinstance(email, str) or "@" not in email:
            raise GoogleTokenError("missing_claims")
        if not isinstance(claims.get("nonce"), str) or not claims["nonce"]:
            raise GoogleTokenError("bad_nonce")
        return {"sub": sub, "email": email.strip().lower(), "nonce": claims["nonce"], "name": str(claims.get("name") or "")[:80]}
