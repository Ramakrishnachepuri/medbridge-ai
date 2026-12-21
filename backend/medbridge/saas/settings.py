from __future__ import annotations

import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from .client_ip import ClientIp, parse_rewrite, parse_trusted

REPO_ROOT = Path(__file__).resolve().parents[3]
MIGRATIONS_DIR = REPO_ROOT / "db" / "migrations"
SEED_DIR = REPO_ROOT / "db" / "seed"

ENVIRONMENTS = ("dev", "test", "demo", "review", "prod")
DB_SSLMODES = ("require", "verify-ca", "verify-full")  # SAAS_DB_SSLMODE: modes that never fall back to plain text
_WEAK_SSLMODES = ("disable", "allow", "prefer")


def _sslmode_in(url: str) -> str:
    q = url.split("?", 1)[1] if "?" in url else ""
    for kv in q.split("&"):
        if kv.startswith("sslmode="):
            return kv[len("sslmode=") :]
    return ""


def with_db_sslmode(url: str, mode: str) -> str:
    """SAAS_DB_SSLMODE (review: require) forces an encrypted database connection: added to the URL
    when it has no sslmode, refused when the URL asks for a weaker one. Empty mode = URL unchanged."""
    if not mode:
        return url
    if mode not in DB_SSLMODES:
        raise ValueError(f"SAAS_DB_SSLMODE must be one of {DB_SSLMODES}")
    current = _sslmode_in(url)
    if current in _WEAK_SSLMODES:
        raise ValueError(f"SAAS_DATABASE_URL asks for sslmode={current} but SAAS_DB_SSLMODE={mode} requires an encrypted connection")
    if current:
        return url
    return url + ("&" if "?" in url else "?") + "sslmode=" + mode


REAL_SECRET_ENVS = ("demo", "review", "prod")  # a real JWT secret and real AES keys are required


@dataclass(frozen=True)
class SaasSettings:
    database_url: str
    env: str
    jwt_secret: str
    auth_provider: str
    access_ttl_s: int = 600  # 10 minutes
    session_max_s: int = 12 * 3600  # absolute session lifetime (architecture.md 4.2): sign in again after 12 hours
    # M9 DEC-7: idle expiry. A refresh token not used within this window ends its session (SAAS_SESSION_IDLE_S,
    # 5 minutes .. session_max_s). Every page load and every expired 10-minute access token refreshes, so
    # an active person never meets it; 30 minutes of no activity signs them out.
    session_idle_s: int = 30 * 60
    otp_ttl_s: int = 600
    otp_max_attempts: int = 5
    step_up_window_s: int = 300
    totp_key_b64: str = ""  # 32-byte AES key, base64; dev/test derive one from a fixed label
    # Refresh-token cookie (hardening S7): httpOnly + Secure always; SameSite strict by default.
    # "none" only when the web app and the API are on different sites (CSRF header still required).
    cookie_samesite: str = "strict"
    field_key_b64: str = ""  # S6: AES-256-GCM key for *_enc columns (SAAS_FIELD_KEY), base64 32 bytes
    # Browser origins allowed to call the API with credentials (SAAS_ALLOWED_ORIGINS, comma list).
    # Empty = no CORS at all (same-origin deployments).
    allowed_origins: tuple[str, ...] = ()
    robots_noindex: bool = False  # X-Robots-Tag: noindex on every response (SAAS_ROBOTS=noindex; always on review)
    # M4 adapters (medbridge.saas.adapters). Unset in prod means none: the call fails closed (L5).
    email_adapter: str = "mock"
    payment_adapter: str = "mock"
    # M9 security fix (forged X-Forwarded-For): whose forwarding headers count for the per-IP limits.
    # Default: nobody's (the TCP peer is the IP). medbridge/saas/client_ip.py; docs/security/client-ip.md.
    client_ip: ClientIp = ClientIp()

    def __post_init__(self) -> None:
        if self.env not in ENVIRONMENTS:
            raise ValueError(f"SAAS_ENV must be one of {ENVIRONMENTS}")
        if len(self.jwt_secret) < 32:
            raise ValueError("SAAS_JWT_SECRET must be at least 32 characters")
        if self.env in REAL_SECRET_ENVS and self.jwt_secret.startswith("dev-only"):
            raise ValueError("set a real SAAS_JWT_SECRET outside dev and test")
        if self.env in REAL_SECRET_ENVS and not self.totp_key_b64:
            raise ValueError("set SAAS_TOTP_KEY (base64, 32 bytes) outside dev and test")
        if self.env not in ("dev", "test") and not self.field_key_b64:
            raise ValueError("set SAAS_FIELD_KEY (base64, 32 bytes) outside dev and test")
        if self.field_key_b64 and self.field_key_b64 == self.totp_key_b64:
            raise ValueError("SAAS_FIELD_KEY and SAAS_TOTP_KEY must be different keys")
        for o in self.allowed_origins:
            if o == "*" or not (o.startswith("https://") or o.startswith("http://localhost") or o.startswith("http://127.0.0.1")) or o.endswith("/"):
                raise ValueError("SAAS_ALLOWED_ORIGINS: exact https origins only (no '*', no trailing slash)")
        if self.cookie_samesite not in ("strict", "lax", "none"):
            raise ValueError("SAAS_COOKIE_SAMESITE must be strict, lax or none")
        if not (300 <= self.session_idle_s <= self.session_max_s):
            raise ValueError("SAAS_SESSION_IDLE_S must be between 300 seconds and the 12-hour session limit")
        if self.env == "prod" and self.auth_provider == "local":
            # PROD-B1: MedBridge's own sign-in runs on production only with every safeguard on. The keys are
            # checked here (so migrate refuses weak keys too); the rest at start-up (prod_guard.require).
            from .prod_guard import key_problems

            weak = key_problems(self)
            if weak:
                raise ValueError("production start refused (AUTH_PROVIDER=local): " + "; ".join(weak))


@lru_cache
def get_saas_settings() -> SaasSettings:
    return SaasSettings(
        database_url=with_db_sslmode(
            os.environ.get("SAAS_DATABASE_URL", "postgresql://postgres@127.0.0.1:55432/medbridge_saas"),
            os.environ.get("SAAS_DB_SSLMODE", "").strip().lower(),
        ),
        env=os.environ.get("SAAS_ENV", "dev"),
        jwt_secret=os.environ.get("SAAS_JWT_SECRET", "dev-only-secret-change-me-0123456789abcdef"),
        auth_provider=os.environ.get("AUTH_PROVIDER", "local"),
        totp_key_b64=os.environ.get("SAAS_TOTP_KEY", ""),
        field_key_b64=os.environ.get("SAAS_FIELD_KEY", ""),
        session_idle_s=int(os.environ.get("SAAS_SESSION_IDLE_S", "1800").strip() or "1800"),
        cookie_samesite=os.environ.get("SAAS_COOKIE_SAMESITE", "strict").strip().lower(),
        allowed_origins=tuple(o.strip() for o in os.environ.get("SAAS_ALLOWED_ORIGINS", "").split(",") if o.strip()),
        robots_noindex=os.environ.get("SAAS_ROBOTS", "").strip().lower() == "noindex" or os.environ.get("SAAS_ENV", "dev") == "review",
        email_adapter=os.environ.get("SAAS_EMAIL_ADAPTER", "" if os.environ.get("SAAS_ENV", "dev") == "prod" else "mock").strip().lower(),
        payment_adapter=os.environ.get("SAAS_PAYMENT_ADAPTER", "" if os.environ.get("SAAS_ENV", "dev") == "prod" else "mock").strip().lower(),
        client_ip=ClientIp(
            trusted=parse_trusted(os.environ.get("SAAS_TRUSTED_PROXIES", "")),
            header=os.environ.get("SAAS_CLIENT_IP_HEADER", "").strip().lower(),
            hops=int(os.environ.get("SAAS_TRUSTED_PROXY_HOPS", "0").strip() or "0"),
            rewrite=parse_rewrite(os.environ.get("SAAS_REWRITE_PROXIES", "")),
        ),
    )
