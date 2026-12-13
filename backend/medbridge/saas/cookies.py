"""Refresh token in an httpOnly cookie, with a CSRF header token (security backlog S7).

The refresh token never appears in a JSON body. Token-issuing endpoints set:
  mb_refresh  httpOnly, Secure, SameSite (strict by default), Path=/api/v2/auth
  mb_csrf     Secure, SameSite, Path=/ (readable by same-origin JavaScript; not httpOnly)
and return the same CSRF value as `csrf_token` in the JSON body (for a web app on another origin,
which cannot read the API's cookies). POST /api/v2/auth/refresh needs the cookie AND an
`X-MB-CSRF` header equal to HMAC(SAAS_JWT_SECRET, refresh token). A cross-site page can make the
browser send the cookie but can never compute or read that header value.
"""

from __future__ import annotations

import base64
import hashlib
import hmac

from fastapi import Request
from fastapi.responses import JSONResponse

from .settings import SaasSettings

REFRESH_COOKIE = "mb_refresh"
CSRF_COOKIE = "mb_csrf"
CSRF_HEADER = "X-MB-CSRF"
REFRESH_PATH = "/api/v2/auth"


class CookieError(Exception):
    def __init__(self, status: int, code: str, message: str = ""):
        super().__init__(code)
        self.status, self.code, self.message = status, code, message or code


def csrf_for(s: SaasSettings, refresh_raw: str) -> str:
    mac = hmac.new(s.jwt_secret.encode(), b"mb-csrf|" + refresh_raw.encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(mac).rstrip(b"=").decode()


def _max_age(s: SaasSettings) -> int:
    return s.session_max_s


def token_response(s: SaasSettings, data: dict, status: int = 200) -> JSONResponse:
    """Move the refresh token out of the body into the cookie; add the CSRF token."""
    body = dict(data)
    raw = body.pop("refresh_token", None)
    if not raw:
        return JSONResponse(body, status_code=status)
    csrf = csrf_for(s, raw)
    body["csrf_token"] = csrf
    resp = JSONResponse(body, status_code=status)
    resp.set_cookie(REFRESH_COOKIE, raw, max_age=_max_age(s), path=REFRESH_PATH, secure=True, httponly=True, samesite=s.cookie_samesite)
    resp.set_cookie(CSRF_COOKIE, csrf, max_age=_max_age(s), path="/", secure=True, httponly=False, samesite=s.cookie_samesite)
    return resp


def clear(s: SaasSettings, resp: JSONResponse) -> JSONResponse:
    resp.delete_cookie(REFRESH_COOKIE, path=REFRESH_PATH, secure=True, httponly=True, samesite=s.cookie_samesite)
    resp.delete_cookie(CSRF_COOKIE, path="/", secure=True, httponly=False, samesite=s.cookie_samesite)
    return resp


def refresh_from(s: SaasSettings, request: Request) -> str:
    """The refresh token from the cookie, only with a matching CSRF header."""
    raw = request.cookies.get(REFRESH_COOKIE, "")
    if not raw or len(raw) > 200:
        raise CookieError(401, "invalid_refresh", "Please sign in again.")
    given = request.headers.get(CSRF_HEADER, "")
    if not given or not hmac.compare_digest(given.encode(), csrf_for(s, raw).encode()):
        raise CookieError(403, "csrf_failed", "This request was refused. Please sign in again.")
    return raw
