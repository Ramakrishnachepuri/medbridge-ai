"""Step-up: a fresh identity check before a sensitive action (FR-19, M10 Phase 3).

"Fresh" means one of these happened for THIS session within the step-up window (SaasSettings
.step_up_window_s, 5 minutes):

* an authenticator code or a passkey (with user verification) was entered (sessions.mfa_at);
* the person confirmed it is them again (/auth/reauth or /auth/passkeys/reauth; sessions.reauth_at);
* the sign-in itself verified a code or a passkey (sessions.auth_at with a verified-factor auth_method:
  email_code, totp or passkey). A password-only or Google-only sign-in does not count.

Used for: export of the whole record, consent changes (give, withdraw, family sharing invite / scope
change / revoke, a doctor's access revoke), email change, factor changes (add or remove a passkey or
authenticator, change password) and linking Google. Deletion keeps its own, stricter check (restore.py
`fresh`: authenticator or reauth only), and staff actions keep app.step_up (aal2 + authenticator).
The server decides; a page reload does not refresh it.
"""

from __future__ import annotations

import time

from .auth import AuthError, Principal
from .db import tx

FACTOR_METHODS = ("email_code", "totp", "passkey")


def signin_verified(p: Principal) -> bool:
    return any(m in (p.auth_method or "").split("+") for m in FACTOR_METHODS)


def last_check(p: Principal) -> float:
    last = max(p.mfa_at or 0.0, p.reauth_at or 0.0)
    if signin_verified(p):
        last = max(last, p.auth_at or 0.0)
    return last


def is_fresh(p: Principal, window_s: int, now: float | None = None) -> bool:
    last = last_check(p)
    return bool(last) and ((time.time() if now is None else now) - last) <= window_s


def require(provider, p: Principal, window_s: int, action: str) -> None:
    """403 step_up_required (audited) unless the identity check is fresh."""
    if is_fresh(p, window_s):
        return
    with tx("mb_auth") as cur:
        provider._audit(cur, action, p.user_id, "denied", {"reason": "step_up_required"})
    raise AuthError("step_up_required", 403, "Please confirm it is you again first.")
