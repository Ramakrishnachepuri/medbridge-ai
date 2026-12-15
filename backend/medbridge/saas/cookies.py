"""Refresh token in an httpOnly cookie, with a CSRF header token (security backlog S7, M9 DEC-7).

The refresh token never appears in a JSON body. Token-issuing endpoints set:
  mb_refresh  httpOnly, Secure, SameSite (strict by default), Path=/api/v2/auth, Max-Age = idle window
  mb_csrf     Secure, SameSite, Path=/ (readable by same-origin JavaScript; not httpOnly)
and return the same CSRF value as `csrf_token` in the JSON body (for a web app on another origin,
which cannot read the API's cookies). POST /api/v2/auth/refresh needs the cookie AND an
`X-MB-CSRF` header equal to HMAC(SAAS_JWT_SECRET, refresh token). A cross-site page can make the
browser send the cookie but can never compute or read that header value.

M9 DEC-7 (stay signed in after a page reload): the web app keeps the access token and the CSRF value
in memory only, so a reload loses both. POST /api/v2/auth/session (credentialed, cookie on its path)
hands the CSRF value for the current cookie back, but only to a request whose Origin is on the
allow-list (SAAS_ALLOWED_ORIGINS) or, with no allow-list (one-origin deployments), is the API's own
origin. A missing Origin is refused there. CORS lets only those origins read the answer, so a
cross-site page (including another *.onrender.com site: onrender.com is on the Public Suffix List, so
every subdomain is its own site) can neither get the value nor use the cookie.

With SAAS_COOKIE_SAMESITE=none (web and API on different sites) the cookies are also `Partitioned`
(CHIPS): the browser keys them to the web app's site, which is the only place they are used, and a
browser that blocks unpartitioned third-party cookies still keeps them.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
from urllib.parse import urlsplit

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
    # The cookie lives as long as the idle window: every rotation sets it again, so an idle browser drops
    # it on its own at the same moment the server stops accepting it. The session's absolute limit
    # (12 hours) is enforced by the server on every refresh.
    return s.session_idle_s


def _partitioned(s: SaasSettings) -> bool:
    return s.cookie_samesite == "none"


def _mark_partitioned(s: SaasSettings, resp: JSONResponse) -> None:
    """Add the `Partitioned` attribute to the Set-Cookie header just written (Starlette's own
    partitioned= needs Python 3.14; the API runs 3.12)."""
    if not _partitioned(s):
        return
    k, v = resp.raw_headers[-1]
    assert k == b"set-cookie"
    resp.raw_headers[-1] = (k, v + b"; Partitioned")


def _set(s: SaasSettings, resp: JSONResponse, name: str, value: str, path: str, httponly: bool) -> None:
    resp.set_cookie(name, value, max_age=_max_age(s), path=path, secure=True, httponly=httponly, samesite=s.cookie_samesite)
    _mark_partitioned(s, resp)


def token_response(s: SaasSettings, data: dict, status: int = 200) -> JSONResponse:
    """Move the refresh token out of the body into the cookie; add the CSRF token."""
    body = dict(data)
    raw = body.pop("refresh_token", None)
    if not raw:
        return JSONResponse(body, status_code=status)
    csrf = csrf_for(s, raw)
    body["csrf_token"] = csrf
    resp = JSONResponse(body, status_code=status)
    _set(s, resp, REFRESH_COOKIE, raw, REFRESH_PATH, True)
    _set(s, resp, CSRF_COOKIE, csrf, "/", False)
    return resp


def clear(s: SaasSettings, resp: JSONResponse) -> JSONResponse:
    resp.delete_cookie(REFRESH_COOKIE, path=REFRESH_PATH, secure=True, httponly=True, samesite=s.cookie_samesite)
    _mark_partitioned(s, resp)
    resp.delete_cookie(CSRF_COOKIE, path="/", secure=True, httponly=False, samesite=s.cookie_samesite)
    _mark_partitioned(s, resp)
    return resp


def _own_origin_ok(origin: str, request: Request) -> bool:
    """One-origin deployments (no allow-list, e.g. docker/nginx-saas.conf): the Origin's host must be
    the host the request was sent to (nginx forwards Host unchanged)."""
    try:
        o = urlsplit(origin)
    except ValueError:
        return False
    host = request.headers.get("host", "")
    return bool(o.scheme in ("http", "https") and o.netloc and host and o.netloc.lower() == host.lower())


def origin_allowed(s: SaasSettings, request: Request, *, required: bool) -> bool:
    """Is this browser Origin allowed to use the session cookie? `required`: a missing Origin is refused
    (the CSRF bootstrap); otherwise a missing Origin passes (non-browser clients; the CSRF header is the
    control there) and only a present, foreign Origin is refused."""
    o = request.headers.get("origin")
    if not o:
        return not required
    if s.allowed_origins:
        return o in s.allowed_origins
    return _own_origin_ok(o, request)


def csrf_bootstrap(s: SaasSettings, request: Request) -> str:
    """POST /api/v2/auth/session: the CSRF value for the refresh cookie this browser holds, after the
    strict Origin check. The value alone is useless: it only pairs with that cookie, which JavaScript
    can never read."""
    if not origin_allowed(s, request, required=True):
        raise CookieError(403, "origin_not_allowed", "This site may not call the API.")
    raw = request.cookies.get(REFRESH_COOKIE, "")
    if not raw or len(raw) > 200:
        raise CookieError(401, "no_session", "Please sign in.")
    return csrf_for(s, raw)


def refresh_from(s: SaasSettings, request: Request) -> str:
    """The refresh token from the cookie, only with a matching CSRF header."""
    raw = request.cookies.get(REFRESH_COOKIE, "")
    if not raw or len(raw) > 200:
        raise CookieError(401, "invalid_refresh", "Please sign in again.")
    given = request.headers.get(CSRF_HEADER, "")
    if not given or not hmac.compare_digest(given.encode(), csrf_for(s, raw).encode()):
        raise CookieError(403, "csrf_failed", "This request was refused. Please sign in again.")
    return raw
