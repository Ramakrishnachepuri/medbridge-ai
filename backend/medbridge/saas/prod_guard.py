"""PROD-B1: MedBridge's own first-party sign-in (AUTH_PROVIDER=local) on production, fail closed.

The approved production design (PROD-DESIGN.md section 4) runs AUTH_PROVIDER=local: MedBridge's own M10
sign-in (password, passkeys, Google OIDC, step-up, first-party refresh cookie). Until M10 the local
provider was a dev-only provider (email codes into an in-process mailbox), so M1 refused it in prod
outright (af3609a, "the local/dev auth provider cannot run in prod"). That blanket refusal is replaced by
this check: in prod the local provider starts ONLY when every production safeguard below holds, and the
API refuses to start otherwise, naming every safeguard that is missing.

  C1 cookies    SAAS_COOKIE_SAMESITE strict or lax (one site, never none); the refresh cookie the code
                really writes is Secure + HttpOnly + SameSite + Path=/api/v2/auth with no Domain (host
                only), and the CSRF cookie Secure + SameSite (readable by the page, by design)
  C2 host       SAAS_ALLOWED_ORIGINS names the production web host: https origins on a DNS name only
                (no localhost, no IP address, no wildcard)
  C3 keys       SAAS_JWT_SECRET, SAAS_TOTP_KEY and SAAS_FIELD_KEY present, strong, all different, and none
                is a dev, test or example default (the dev-only labels, printable test keys, low entropy)
  C4 limits     every sign-in rate limit is on (each bucket present, at least 1 event, sane ceilings and
                windows) and the client IP used for them cannot be forged (no trust of 0.0.0.0/0 or ::/0)
  C5 passwords  the password policy refuses short, common, low-variety and email-name passwords, and every
                password field is capped at 128 characters (scrypt cost bound)
  C6 step-up    a fresh identity check window of 1 to 15 minutes; a password or Google sign-in alone never
                counts as fresh; sessions end after at most 12 hours and 60 idle minutes
  C7 dev paths  no review bootstrap or enrolment token, no fake Google issuer, no seed clock, no mock email
                or payment adapter, no capture mailbox (the email-code and dev-mailbox routes are closed in
                prod in app.py; this check refuses the settings that would open the review/dev ones)
  C8 seed       no synthetic seed: MB_SEED_NOW unset here; at start-up app.py also refuses a database that
                holds synthetic seed users (`synthetic_problem`)
  C9 sign-up    public registration OFF unless the owner's approval is named (SAAS_PUBLIC_REGISTRATION_APPROVAL);
                the default is off
  C10 db role   the login role of SAAS_DATABASE_URL is not a superuser, has no BYPASSRLS, is not directly or
                indirectly a member of a role that has either (Neon's neon_superuser), and owns
                current_database() (`check_database_role`; live finding 2026-12-20: Neon's default URL,
                neondb_owner on neondb, ran the migrations into the wrong database and would bypass FORCE
                RLS). Checked by the API start (app.py), migrate, bootstrap and verification on SAAS_ENV=prod;
                scripts/prod/platform-tenant.sql repeats it in SQL

`require()` returns a Clearance that LocalDevAuthProvider needs in prod: no other code path can build the
local provider on production without passing this check.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import ipaddress
from collections.abc import Mapping
from dataclasses import dataclass
from urllib.parse import urlsplit

DEV_KEY_LABELS = (b"medbridge-dev-only-totp-key", b"medbridge-dev-only-field-key")
WEAK_SECRET_MARKERS = ("dev-only", "change-me", "changeme", "test-secret", "review-test", "example", "password", "secret-key", "medbridge")
DEV_ONLY_ENV = (
    "REVIEW_BOOTSTRAP_TOKEN",  # review enrolment page (review.py)
    "REVIEW_ENROL_FARAH",  # review single-use enrolment (review_farah.py)
    "SAAS_GOOGLE_ISSUER",  # fake Google issuer (tests)
    "SAAS_GOOGLE_JWKS_URL",
    "MB_SEED_NOW",  # synthetic seed clock
)
REQUIRED_LIMITS = (
    "otp_verify_ip",
    "totp_user",
    "pw_login_ip",
    "pw_login_email",
    "reg_start_email",
    "reg_start_ip",
    "forgot_email",
    "forgot_ip",
    "flow_code_send",
    "code_verify_ip",
    "google_ip",
    "passkey_ip",
    "recovery_user",
    "admin_reset_actor",
    "invite_actor",
    "application_ip",
    "application_email",
    "open_pilot_ip",
)


class ProdStartRefused(RuntimeError):
    """Production start-up refused: a safeguard for the local (first-party) sign-in is missing."""


@dataclass(frozen=True)
class Clearance:
    """Proof that `require()` passed for this exact settings object."""

    settings_id: int


def _b64_32(name: str, v: str) -> tuple[bytes | None, str | None]:
    if not v:
        return None, f"C3 {name} is not set"
    try:
        k = base64.b64decode(v, validate=True)
    except (binascii.Error, ValueError):
        return None, f"C3 {name} is not base64"
    if len(k) != 32:
        return None, f"C3 {name} must decode to 32 bytes"
    return k, None


def _weak_key(k: bytes) -> bool:
    if any(k == hashlib.sha256(lbl).digest() for lbl in DEV_KEY_LABELS):
        return True
    if all(32 <= b < 127 for b in k):  # typed test keys ("0123456789abcdef...", "field-key-for-tests...")
        return True
    return len(set(k)) < 16  # a random 32-byte key has about 30 distinct bytes


def key_problems(s) -> list[str]:
    """C3, on the settings alone (also called by SaasSettings in prod, so migrate refuses weak keys too)."""
    out: list[str] = []
    jwt = s.jwt_secret or ""
    if len(jwt) < 32:
        out.append("C3 SAAS_JWT_SECRET must be at least 32 characters")
    low = jwt.lower()
    if any(m in low for m in WEAK_SECRET_MARKERS):
        out.append("C3 SAAS_JWT_SECRET is a dev, test or example value")
    if len(set(jwt)) < 16:
        out.append("C3 SAAS_JWT_SECRET has too little variety (use a generated value)")
    keys = {}
    for name, v in (("SAAS_TOTP_KEY", s.totp_key_b64), ("SAAS_FIELD_KEY", s.field_key_b64)):
        k, err = _b64_32(name, v or "")
        if err:
            out.append(err)
        elif _weak_key(k):
            out.append(f"C3 {name} is a dev, test or low-entropy key (use a generated value)")
        else:
            keys[name] = k
    if s.totp_key_b64 and s.totp_key_b64 == s.field_key_b64:
        out.append("C3 SAAS_TOTP_KEY and SAAS_FIELD_KEY must be different keys")
    for name, v in (("SAAS_TOTP_KEY", s.totp_key_b64), ("SAAS_FIELD_KEY", s.field_key_b64)):
        if v and (jwt == v or jwt.encode() == keys.get(name)):
            out.append(f"C3 SAAS_JWT_SECRET must differ from {name}")
    return out


def _cookie_problems(s) -> list[str]:
    from . import cookies

    out: list[str] = []
    if s.cookie_samesite not in ("strict", "lax"):
        out.append("C1 SAAS_COOKIE_SAMESITE must be strict or lax on production (one site; none is for split sites)")
        return out
    resp = cookies.token_response(s, {"access_token": "x", "refresh_token": "prod-guard-self-test"})
    got: dict[str, set[str]] = {}
    for k, v in resp.raw_headers:
        if k == b"set-cookie":
            parts = [p.strip().lower() for p in v.decode().split(";")]
            got[parts[0].split("=", 1)[0]] = set(parts[1:])
    want = f"samesite={s.cookie_samesite}"
    r, c = got.get(cookies.REFRESH_COOKIE, set()), got.get(cookies.CSRF_COOKIE, set())
    if not {"secure", "httponly", want, f"path={cookies.REFRESH_PATH}"} <= r:
        out.append("C1 the refresh cookie is not Secure + HttpOnly + SameSite + Path=/api/v2/auth")
    if not {"secure", want} <= c:
        out.append("C1 the CSRF cookie is not Secure + SameSite")
    if any(a.startswith("domain=") for a in r | c):
        out.append("C1 the session cookies must be host-only (no Domain)")
    return out


def _host_problems(s) -> list[str]:
    if not s.allowed_origins:
        return ["C2 SAAS_ALLOWED_ORIGINS must name the production web origin (https://medbridge.rsprsai.com)"]
    out = []
    for o in s.allowed_origins:
        u = urlsplit(o)
        host = (u.hostname or "").lower()
        ip = True
        try:
            ipaddress.ip_address(host)
        except ValueError:
            ip = False
        if u.scheme != "https" or not host or ip or host == "localhost" or host.endswith(".localhost") or "." not in host or u.path or u.query:
            out.append(f"C2 SAAS_ALLOWED_ORIGINS {o!r}: production allows only https origins on a DNS name")
    return out


def _limit_problems(s) -> list[str]:
    from . import auth

    out = []
    table = {**auth.LIMITS, **auth.M10_LIMITS}
    for k in REQUIRED_LIMITS:
        v = table.get(k)
        if not v:
            out.append(f"C4 rate limit {k} is missing")
            continue
        mx, window = v
        if not (1 <= mx <= 50 and 60 <= window <= 7 * 86400):
            out.append(f"C4 rate limit {k} = {v} is outside the production bounds (1..50 events, 1 minute..7 days)")
    if auth.LocalDevAuthProvider._limit.__qualname__ != "LocalDevAuthProvider._limit":
        out.append("C4 the rate limiter was replaced")
    for n in s.client_ip.trusted:
        net = ipaddress.ip_network(n)
        if net.prefixlen < (8 if net.version == 4 else 32):
            out.append(f"C4 SAAS_TRUSTED_PROXIES {n} trusts too much of the internet (anyone could forge their IP)")
    if s.client_ip.header and not s.client_ip.trusted:
        out.append("C4 SAAS_CLIENT_IP_HEADER needs SAAS_TRUSTED_PROXIES")
    # Static-site rewrite (docs/security/client-ip.md): Render's outbound ranges only, never broad or private
    for n in s.client_ip.rewrite:
        net = ipaddress.ip_network(n)
        if net.prefixlen < (16 if net.version == 4 else 32) or not net.is_global:
            out.append(f"C4 SAAS_REWRITE_PROXIES {n} is broader than a provider's outbound range (a /16 at most, public)")
        for t in s.client_ip.trusted:
            if net.overlaps(ipaddress.ip_network(t)):
                out.append(f"C4 SAAS_REWRITE_PROXIES {n} overlaps SAAS_TRUSTED_PROXIES {t}")
    if s.client_ip.rewrite and not s.client_ip.header:
        out.append("C4 SAAS_REWRITE_PROXIES needs SAAS_CLIENT_IP_HEADER")
    # the aggregate bucket through the rewrite: every per-IP kind has one, above its per-IP max, at most 25 times
    # it and 1000 events, same window
    from . import client_ip, rxnotify

    for agg, base in ((auth.REWRITE_LIMITS, table), (rxnotify.REWRITE_LIMITS, rxnotify.LIMITS)):
        for k, v in agg.items():
            mx, window = base[k]
            amx, awin = v
            if not (mx < amx <= min(25 * mx, 1000)) or awin != window:
                out.append(f"C4 rewrite aggregate limit {k} = {v} is outside the production bounds (more than {mx}, at most 25 x and 1000, window {window})")
    for k in auth.IP_KINDS:
        if k not in auth.REWRITE_LIMITS:
            out.append(f"C4 rewrite aggregate limit {k} is missing")
    if client_ip.limit_buckets.__module__ != "medbridge.saas.client_ip":
        out.append("C4 the rewrite aggregate was replaced")
    return out


def _password_problems() -> list[str]:
    from . import accounts

    out = []
    pp = accounts.password_problem
    email = "probe.person@example.test"
    refused = ["Ab1!xyz", "abcdefghi", "a" * 16, "probe.person-2027", *sorted(accounts.COMMON)]
    if any(pp(x, email) is None for x in refused):
        out.append("C5 the password policy accepts a short, common, low-variety or email-name password")
    if pp("Tamarind river 2027 lamp", email) is not None:
        out.append("C5 the password policy refuses a long passphrase")
    from pydantic import BaseModel

    models = [m for m in vars(accounts).values() if isinstance(m, type) and issubclass(m, BaseModel) and m is not BaseModel]
    for model in models:
        for name, f in model.model_fields.items():
            if "password" in name:
                mx = next((m.max_length for m in f.metadata if getattr(m, "max_length", None) is not None), None)
                if mx is None or mx > 128:
                    out.append(f"C5 {model.__name__}.{name} has no 128-character cap")
    return out


def _stepup_problems(s) -> list[str]:
    from . import stepup

    out = []
    if not 60 <= s.step_up_window_s <= 900:
        out.append("C6 the step-up window must be 1 to 15 minutes")
    if {"password", "google"} & set(stepup.FACTOR_METHODS):
        out.append("C6 a password or Google sign-in alone must never count as a fresh identity check")
    if s.session_max_s > 12 * 3600 or s.session_idle_s > 3600:
        out.append("C6 sessions must end after at most 12 hours and 60 idle minutes")
    return out


def _dev_path_problems(s, flags, env: Mapping[str, str]) -> list[str]:
    out = [f"C7 {k} must not be set on production" for k in DEV_ONLY_ENV if env.get(k, "").strip()]
    if s.email_adapter == "mock" or s.payment_adapter == "mock":
        out.append("C7 the mock email or payment adapter cannot run on production")
    if flags.email_sender == "capture":
        out.append("C7 SAAS_EMAIL_SENDER=capture is for tests only")
    return out


def _signup_problems(flags) -> list[str]:
    if flags.registration != "off" and len(flags.registration_approval) < 6:
        return [f"C9 SAAS_FLAG_PUBLIC_REGISTRATION={flags.registration} on production needs the owner's approval (SAAS_PUBLIC_REGISTRATION_APPROVAL)"]
    return []


def problems(s, flags, env: Mapping[str, str]) -> list[str]:
    """Every missing safeguard, in order (empty = the local provider may run on production)."""
    return (
        _cookie_problems(s)
        + _host_problems(s)
        + key_problems(s)
        + _limit_problems(s)
        + _password_problems()
        + _stepup_problems(s)
        + _dev_path_problems(s, flags, env)
        + _signup_problems(flags)
    )


def require(s, flags, env: Mapping[str, str]) -> Clearance:
    if s.env != "prod":
        raise ProdStartRefused("prod_guard.require is for SAAS_ENV=prod")
    if s.auth_provider != "local":
        raise ProdStartRefused(f"prod_guard covers AUTH_PROVIDER=local, not {s.auth_provider!r}")
    found = problems(s, flags, env)
    if found:
        raise ProdStartRefused("production start refused: AUTH_PROVIDER=local runs on production only with every safeguard on. Missing: " + "; ".join(found))
    return Clearance(id(s))


def synthetic_problem(cur, allowed_emails: tuple[str, ...] = ()) -> str | None:
    """C8 at start-up: a production database never holds the synthetic seed. Read as mb_auth (the same read
    the review bootstrap uses). `allowed_emails`: the D5 verification accounts, only while that flag is on."""
    cur.execute(
        "SELECT count(*) AS n FROM mb.users WHERE is_synthetic AND NOT (email::text = ANY(%s))",
        (list(allowed_emails),),
    )
    n = cur.fetchone()["n"]
    if n:
        return f"production start refused: the database holds {n} synthetic seed user(s); production never loads the synthetic seed (C8)"
    return None


# ---------------------------------------------------------------- C10: the production database role
# The login role (session_user: a later SET ROLE does not change it), its own attributes, every role it is a
# member of directly or through other roles (whatever the grant's INHERIT or SET options: a member can take
# them up) that is a superuser or has BYPASSRLS, and whether it owns the database it is connected to.
ROLE_FACTS_SQL = """
WITH RECURSIVE me AS (SELECT oid, rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = session_user),
up(oid) AS (
  SELECT m.roleid FROM pg_auth_members m JOIN me ON m.member = me.oid
  UNION
  SELECT m.roleid FROM pg_auth_members m JOIN up ON m.member = up.oid
)
SELECT me.rolname::text AS role, current_database()::text AS database, me.rolsuper, me.rolbypassrls,
       coalesce((SELECT array_agg(r.rolname::text ORDER BY r.rolname) FROM pg_roles r
                 WHERE r.oid IN (SELECT oid FROM up) AND (r.rolsuper OR r.rolbypassrls)), '{}') AS privileged,
       (SELECT d.datdba = me.oid FROM pg_database d WHERE d.datname = current_database()) AS owns_database
FROM me
"""


def role_facts(cur) -> dict:
    """What C10 decides on, read on an open connection (any role may read these catalogs)."""
    from psycopg.rows import dict_row

    with cur.connection.cursor(row_factory=dict_row) as c:
        c.execute(ROLE_FACTS_SQL)
        row = c.fetchone()
    if row is None:  # session_user always exists; fail closed all the same
        return {"role": "?", "database": "?", "rolsuper": True, "rolbypassrls": True, "privileged": [], "owns_database": False}
    return {**row, "privileged": list(row["privileged"] or []), "owns_database": bool(row["owns_database"])}


def role_problems(f: Mapping) -> list[str]:
    found = []
    if f["rolsuper"]:
        found.append("the role is a superuser")
    if f["rolbypassrls"]:
        found.append("the role has BYPASSRLS")
    for r in f["privileged"]:
        found.append(f"the role is a member of {r} (superuser or BYPASSRLS)")
    if not f["owns_database"]:
        found.append(f"the role does not own database {f['database']}")
    return found


def role_refusal(f: Mapping, setting: str = "SAAS_DATABASE_URL") -> str | None:
    """The refusal text, or None. Names the setting, the role and the database (not secrets), never the URL."""
    found = role_problems(f)
    if not found:
        return None
    return (
        f"production database role refused: {setting} connects as role {f['role']} to database {f['database']}: "
        + "; ".join(found)
        + ". Use the mb_owner connection string for database medbridge (PRODUCTION-CUTOVER.md N4), never Neon's default"
        " neondb_owner on neondb. Check with: psql \"$URL\" -Atc 'SELECT current_user, current_database()'"
    )


def check_database_role(cur, setting: str = "SAAS_DATABASE_URL") -> str | None:
    """C10 on an open production connection: None when the role is safe, else the refusal text."""
    return role_refusal(role_facts(cur), setting)


def require_database_role(url: str, setting: str = "SAAS_DATABASE_URL") -> None:
    """C10 for the command line entry points (migrate, bootstrap, verification): raises ProdStartRefused."""
    import psycopg

    with psycopg.connect(url, autocommit=True) as conn, conn.cursor() as cur:
        msg = check_database_role(cur, setting)
    if msg:
        raise ProdStartRefused(msg)
