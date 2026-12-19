"""Continue with Google by redirect: the OpenID Connect authorization code flow (M10 final, INTEG track).

Used when SAAS_FLAG_GOOGLE_SIGNIN is on AND SAAS_GOOGLE_SIGNIN_REDIRECT_URI is set (flags.py). The page
sends the person to Google's own sign-in page (a top-level navigation, so the page loads no Google script
and its Content-Security-Policy needs no Google entry), Google sends them back to the MedBridge callback
page with a one-time code, and the server exchanges that code for an ID token. Protections:

* PKCE S256 (RFC 7636): the code_verifier never leaves the server (sealed in mb_auth.google_oidc_states).
* state: 32 random bytes, single use, 10 minutes, stored as a hash and bound to an httpOnly cookie of the
  browser that started (a state carried to another browser is refused): login CSRF.
* nonce: stored as a hash; the ID token must carry it (replay of an ID token from another attempt).
* The ID token from the token endpoint is still verified in full (idtoken.py: RS256 from Google's JWKS,
  iss, aud, azp, exp/iat, email_verified).
* Scopes: openid email profile only. No offline access, no refresh token; the access token is discarded.

The client secret is read from the environment when the code is exchanged, never logged or stored.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from urllib.parse import urlencode

import httpx

SCOPES = ("openid", "email", "profile")
# What Google may report back for those three scopes (it expands email/profile to their URL forms)
GRANTED_OK = {"openid", "email", "profile", "https://www.googleapis.com/auth/userinfo.email", "https://www.googleapis.com/auth/userinfo.profile"}


class OidcError(Exception):
    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


@dataclass
class GoogleOidc:
    client_id: str
    redirect_uri: str
    auth_endpoint: str
    token_endpoint: str
    transport: httpx.BaseTransport | None = None  # tests point it at a local fake Google

    def auth_url(self, state: str, nonce: str, code_challenge: str) -> str:
        q = {
            "client_id": self.client_id,
            "redirect_uri": self.redirect_uri,
            "response_type": "code",
            "scope": " ".join(SCOPES),
            "state": state,
            "nonce": nonce,
            "code_challenge": code_challenge,
            "code_challenge_method": "S256",
            "prompt": "select_account",
            "include_granted_scopes": "false",
        }
        return f"{self.auth_endpoint}?{urlencode(q)}"

    def exchange(self, code: str, verifier: str) -> str:
        """The ID token for a one-time code (raises OidcError; never returns or keeps an access token)."""
        secret = os.environ.get("SAAS_GOOGLE_CLIENT_SECRET", "")  # read when used, never logged
        try:
            with httpx.Client(transport=self.transport, timeout=10.0) as h:
                r = h.post(
                    self.token_endpoint,
                    data={
                        "code": code,
                        "client_id": self.client_id,
                        "client_secret": secret,
                        "redirect_uri": self.redirect_uri,
                        "grant_type": "authorization_code",
                        "code_verifier": verifier,
                    },
                    headers={"Accept": "application/json"},
                )
        except httpx.HTTPError:
            raise OidcError("token_unreachable") from None
        if r.status_code != 200:
            raise OidcError("token_exchange_failed")
        try:
            d = r.json()
        except ValueError:
            raise OidcError("token_exchange_failed") from None
        granted = set(str(d.get("scope", "")).split())
        if granted - GRANTED_OK:
            raise OidcError("scope_mismatch")  # never more than openid, email, profile
        tok = d.get("id_token")
        if not isinstance(tok, str) or tok.count(".") != 2 or len(tok) > 4096:
            raise OidcError("no_id_token")
        return tok
