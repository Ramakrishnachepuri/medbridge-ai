"""D5 (owner decision, OFF by default): the MedBridge Verification Clinic on production.

Production refuses synthetic data (app.py, prod_guard C8) while real patient onboarding is off, so the
post-production checks can only test signed-out behaviour. If the owner approves D5, this module gives
production ONE clearly labelled synthetic tenant, "MedBridge Verification Clinic", with six @example.test
accounts, so the post-production checks can also sign in and READ each of the five workspaces.

Rules (each one is tested in tests_saas/test_prod_local_auth.py):
* Nothing exists until the owner runs the one-time script below; nothing signs in unless the API also
  has PROD_VERIFICATION_ACCOUNTS=on (flags.py, production only, default off).
* The tenant and every row in it are synthetic (is_synthetic, @example.test, names marked "verification").
  The database already keeps synthetic and real data apart (0009): no record, grant or booking crosses
  the boundary, and on production the doctor directory and booking list only real doctors (pt_listed),
  so real people never find, search or book the verification doctor.
* Sign-in: email + password + authenticator code, only for these six accounts (route 404 with the flag off).
* Read-only: any request other than GET from a verification session is refused (403
  verification_read_only), except signing out and the session cookie calls.
* A verification session can use only the verification tenant (and, for the patient and family roles the
  schema keeps on the platform tenant, the platform tenant), never a real clinic. The platform workspace
  probe account holds NO platform role: a synthetic account never gets platform power on production, so
  the check proves the platform API refuses it (403).
* Removable: `remove` deletes every row the script made (and the sessions and devices of the six
  accounts). Audit: `verification.accounts.create` / `.remove` rows (counts only, never a secret); the
  audit log itself is append-only and keeps them.

Owner-run (production, after approval; SAAS_DATABASE_URL = the mb_owner URL, the API's SAAS_TOTP_KEY and
SAAS_FIELD_KEY from the owner's offline copy):
    python -m medbridge.saas.verification create --out ~/medbridge-verification.json --confirm "MedBridge Verification Clinic"
    python -m medbridge.saas.verification status
    python -m medbridge.saas.verification remove --confirm "MedBridge Verification Clinic"
`create` writes the six passwords and authenticator keys ONCE to the --out file (mode 0600, refused if
the file exists) and prints only the account addresses. Nothing secret is printed or logged.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from dataclasses import dataclass

import psycopg
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from psycopg.rows import dict_row
from pydantic import BaseModel, Field

from . import client_ip, cookies, fieldcrypt, secretbox, totp
from .settings import SaasSettings, get_saas_settings

NAME = "MedBridge Verification Clinic"
SLUG = "medbridge-verification-clinic"
TENANT = "0000000f-0000-4000-8000-0000000000c1"
CLINIC = "0000001f-0000-4000-8000-0000000000c1"
DOCTOR = "0000004f-0000-4000-8000-0000000000c1"
PATIENT = "0000002f-0000-4000-8000-000000000001"
CONSENT = "0000003f-0000-4000-8000-000000000001"
FAMILY_LINK = "0000003f-0000-4000-8000-000000000002"
PLATFORM_TENANT = "00000000-0000-0000-0000-000000000001"
# Patient and family memberships live on the platform tenant (membership_shape_guard, 0013); their RECORDS
# (patient, consent, family link) live in the synthetic verification tenant, so the 0009 boundary holds.
PERSON_ROLES = ("patient", "family_member")
PERSON_TENANT = {r: PLATFORM_TENANT for r in PERSON_ROLES}
LABEL = "verification:"  # mb_auth.review_accounts.label prefix (the table's synthetic-only guard applies)


@dataclass(frozen=True)
class Account:
    key: str
    user_id: str
    email: str
    name: str
    workspace: str
    role: str | None  # membership role in the verification tenant (None: no membership)


ACCOUNTS = (
    Account("patient", "0000000f-0000-4000-8000-000000000001", "verify.patient@example.test", "Verification patient (synthetic)", "patient", "patient"),
    Account("family", "0000000f-0000-4000-8000-000000000002", "verify.family@example.test", "Verification family member (synthetic)", "family", "family_member"),
    Account("doctor", "0000000f-0000-4000-8000-000000000003", "verify.doctor@example.test", "Dr Verification (synthetic)", "doctor", "doctor"),
    Account("clinic_admin", "0000000f-0000-4000-8000-000000000004", "verify.clinicadmin@example.test", "Verification clinic admin (synthetic)", "clinic-admin", "tenant_admin"),
    Account("front_desk", "0000000f-0000-4000-8000-000000000005", "verify.frontdesk@example.test", "Verification front desk (synthetic)", "clinic-admin", "front_desk"),
    Account("platform_probe", "0000000f-0000-4000-8000-000000000006", "verify.platform@example.test", "Verification platform probe (synthetic)", "platform-admin", None),
)
EMAILS = tuple(a.email for a in ACCOUNTS)
USER_IDS = tuple(a.user_id for a in ACCOUNTS)
# Non-GET calls a read-only verification session may still make (sign out, cookie refresh, CSRF bootstrap).
WRITE_ALLOW = ("/api/v2/auth/logout", "/api/v2/auth/refresh", "/api/v2/auth/session", "/api/v2/auth/verification/login")


class VerificationError(RuntimeError):
    pass


def is_verification(email: str | None) -> bool:
    return (email or "").strip().lower() in EMAILS


def context_allowed(tenant: str, rows: list[dict]) -> bool:
    """D5: which tenant a verification session may act in. The verification tenant (synthetic rows only),
    or the platform tenant for the patient and family roles alone (their own records are synthetic and in
    the verification tenant; read-only). Never a real clinic, and never a staff role on the platform."""
    if tenant == TENANT:
        return bool(rows) and all(r["is_synthetic"] for r in rows)
    if tenant == PLATFORM_TENANT:
        return bool(rows) and all(r["role_code"] in PERSON_ROLES for r in rows)
    return False


# ---------------------------------------------------------------- owner script
def _connect(url: str):
    conn = psycopg.connect(url, autocommit=False, row_factory=dict_row, options="-c TimeZone=UTC")
    su = conn.execute("SELECT rolsuper FROM pg_roles WHERE rolname = current_user").fetchone()["rolsuper"]
    has_definer = conn.execute("SELECT 1 AS x FROM pg_roles WHERE rolname = 'mb_definer'").fetchone()
    if not su and has_definer:
        conn.execute("SET ROLE mb_definer")  # FORCE RLS applies to a non-superuser owner (0010), as for the seed
    conn.execute("SET search_path = mb, public")
    return conn


def _audit(cur, action: str, details: dict) -> None:
    cur.execute(
        "INSERT INTO mb.audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, outcome, details) VALUES (%s, NULL, %s, 'tenant', %s, 'success', %s::jsonb)",
        (TENANT, action, TENANT, json.dumps(details)),
    )


def status(url: str) -> dict:
    with _connect(url) as conn:
        t = conn.execute("SELECT name, is_synthetic, status::text AS status FROM mb.tenants WHERE id = %s", (TENANT,)).fetchone()
        n = conn.execute("SELECT count(*) AS n FROM mb.users WHERE id = ANY(%s::uuid[])", (list(USER_IDS),)).fetchone()["n"]
        conn.rollback()
    return {"tenant": bool(t), "tenant_synthetic": bool(t and t["is_synthetic"]), "accounts": n}


def create(url: str, s: SaasSettings) -> list[dict]:
    """One-time: the tenant, its clinic, the six accounts and their factors. Returns the secrets (the CLI
    writes them to the owner's file; nothing else ever sees them)."""
    if s.env != "prod":
        raise VerificationError("the verification clinic is for production only (SAAS_ENV=prod)")
    if not s.totp_key_b64 or not s.field_key_b64:
        raise VerificationError("set the API's SAAS_TOTP_KEY and SAAS_FIELD_KEY (the owner's offline copy)")
    out: list[dict] = []
    with _connect(url) as conn, conn.cursor() as cur:
        cur.execute("SELECT 1 AS x FROM mb.tenants WHERE id = %s OR slug = %s", (TENANT, SLUG))
        if cur.fetchone():
            raise VerificationError("the verification clinic already exists (one-time script: run remove first)")
        cur.execute("SELECT count(*) AS n FROM mb.users WHERE email = ANY(%s) OR id = ANY(%s::uuid[])", (list(EMAILS), list(USER_IDS)))
        if cur.fetchone()["n"]:
            raise VerificationError("a verification account address is already taken; nothing was created")
        cur.execute("SELECT is_synthetic FROM mb.tenants WHERE id = %s", (PLATFORM_TENANT,))
        if not cur.fetchone():
            raise VerificationError("the platform tenant does not exist yet (PROD-G10: scripts/prod/platform-tenant.sql first)")
        cur.execute(
            "INSERT INTO mb.tenants (id, kind, parent_tenant_id, name, slug, is_synthetic) VALUES (%s, 'clinic', NULL, %s, %s, true)",
            (TENANT, NAME, SLUG),
        )
        cur.execute("INSERT INTO mb.clinics (id, tenant_id, name, city, state_code) VALUES (%s, %s, %s, 'Verification', 'TG')", (CLINIC, TENANT, NAME))
        for a in ACCOUNTS:
            cur.execute(
                "INSERT INTO mb.users (id, idp_subject, email, display_name, is_synthetic, mfa_enrolled) VALUES (%s, %s, %s, %s, true, true)",
                (a.user_id, f"verification:{a.key}", a.email, a.name),
            )
            if a.role:  # the schema keeps patient and family memberships on the platform tenant (0013)
                cur.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES (%s, %s, %s)", (PERSON_TENANT.get(a.role, TENANT), a.user_id, a.role))
        by = {a.key: a for a in ACCOUNTS}
        cur.execute(
            "INSERT INTO mb.doctors (id, tenant_id, user_id, display_name, council, registration_number, specialties, languages, status, verified_at, is_synthetic)"
            " VALUES (%s, %s, %s, %s, 'SYNTH-VERIFY', 'VERIFY-1', '{General Medicine}', '{en,te,hi}', 'verified', now(), true)",
            (DOCTOR, TENANT, by["doctor"].user_id, by["doctor"].name),
        )
        cur.execute("INSERT INTO mb.clinic_doctors (tenant_id, clinic_id, doctor_id) VALUES (%s, %s, %s)", (TENANT, CLINIC, DOCTOR))
        cur.execute(
            "INSERT INTO mb.patients (id, tenant_id, owner_user_id, display_name_enc, dob, sex, language, is_synthetic) VALUES (%s, %s, %s, %s, '1960-01-01', 'other', 'en', true)",
            (PATIENT, TENANT, by["patient"].user_id, fieldcrypt.seal(s, "patients.display_name_enc", PATIENT, "Verification patient (synthetic)")),
        )
        scopes = ["view_summary", "view_reports", "view_appointments"]
        cur.execute(
            "INSERT INTO mb.consents (id, tenant_id, patient_id, given_by_user_id, purpose, scopes, notice_version, language, method)"
            " VALUES (%s, %s, %s, %s, 'family_sharing', %s, '2026-12-m1', 'en', 'checkbox')",
            (CONSENT, TENANT, PATIENT, by["patient"].user_id, scopes),
        )
        cur.execute(
            "INSERT INTO mb.family_links (id, tenant_id, patient_id, member_user_id, relationship, scopes, status, consent_id) VALUES (%s, %s, %s, %s, 'relative', %s, 'invited', %s)",
            (FAMILY_LINK, TENANT, PATIENT, by["family"].user_id, scopes, CONSENT),
        )
        cur.execute("UPDATE mb.family_links SET status = 'active' WHERE id = %s", (FAMILY_LINK,))
        from .review import hash_password, new_password

        for a in ACCOUNTS:
            secret, password = totp.new_secret(), new_password()
            cur.execute(
                "INSERT INTO mb_auth.totp_factors (user_id, secret_enc, secret_b32, confirmed_at, last_used_step) VALUES (%s, %s, NULL, now(), 0)",
                (a.user_id, secretbox.seal(s, secret, a.user_id)),
            )
            cur.execute(
                "INSERT INTO mb_auth.review_accounts (user_id, label, issued_at, issued_count, password_hash) VALUES (%s, %s, now(), 1, %s)",
                (a.user_id, (LABEL + a.key)[:60], hash_password(password)),
            )
            out.append({"account": a.key, "workspace": a.workspace, "email": a.email, "password": password, "totp_secret": secret})
        _audit(cur, "verification.accounts.create", {"accounts": len(ACCOUNTS), "tenant": NAME})
        conn.commit()
    return out


# (table, column) rows to delete for the six accounts / the tenant, children first.
_REMOVE = (
    ("mb_auth.refresh_tokens", "session_id IN (SELECT id FROM mb_auth.sessions WHERE user_id = ANY(%(u)s::uuid[]))"),
    ("mb_auth.sessions", "user_id = ANY(%(u)s::uuid[])"),
    ("mb.user_devices", "user_id = ANY(%(u)s::uuid[])"),
    ("mb_auth.review_accounts", "user_id = ANY(%(u)s::uuid[])"),
    ("mb_auth.totp_factors", "user_id = ANY(%(u)s::uuid[])"),
    ("mb.family_links", "tenant_id = %(t)s"),
    ("mb.consents", "tenant_id = %(t)s"),
    ("mb.patients", "tenant_id = %(t)s"),
    ("mb.clinic_doctors", "tenant_id = %(t)s"),
    ("mb.doctors", "tenant_id = %(t)s"),
    ("mb.clinics", "tenant_id = %(t)s"),
    ("mb.memberships", "user_id = ANY(%(u)s::uuid[]) OR tenant_id = %(t)s"),
    ("mb.users", "id = ANY(%(u)s::uuid[])"),
    ("mb.tenants", "id = %(t)s"),
)


def remove(url: str) -> dict:
    """Deletes every row `create` made plus the six accounts' sessions and devices. Refuses (and changes
    nothing) if any other row still points at the verification tenant or its accounts."""
    removed: dict[str, int] = {}
    with _connect(url) as conn, conn.cursor() as cur:
        cur.execute("SELECT 1 AS x FROM mb.tenants WHERE id = %s", (TENANT,))
        if not cur.fetchone():
            conn.rollback()
            return {"removed": {}, "note": "nothing to remove"}
        cur.execute("SELECT count(*) AS n FROM mb.users WHERE id = ANY(%s::uuid[]) AND NOT is_synthetic", (list(USER_IDS),))
        if cur.fetchone()["n"]:
            raise VerificationError("refusing: a verification account id belongs to a real user")
        p = {"u": list(USER_IDS), "t": TENANT}
        try:
            for table, where in _REMOVE:
                cur.execute(f"DELETE FROM {table} WHERE {where}", p)  # noqa: S608 - fixed table names
                removed[table] = cur.rowcount
        except psycopg.Error as e:
            conn.rollback()
            raise VerificationError(f"refusing: other rows still use the verification clinic ({type(e).__name__}); nothing was removed") from e
        _audit(cur, "verification.accounts.remove", {"rows": sum(removed.values())})
        conn.commit()
    return {"removed": removed}


# ---------------------------------------------------------------- HTTP (only with PROD_VERIFICATION_ACCOUNTS=on)
class VerificationLogin(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=12, max_length=128)
    code: str = Field(min_length=6, max_length=8)
    device_label: str = Field(default="post-production-check", max_length=80)


def router(provider, s: SaasSettings) -> APIRouter:
    from .review import password_ok

    r = APIRouter()

    @r.post("/api/v2/auth/verification/login")
    def verification_login(body: VerificationLogin, request: Request):
        """email + password + authenticator code -> aal2 session, only for the six verification accounts.
        The same refusal for every failure."""
        ip = client_ip.of(request, s)
        email = body.email.strip().lower()
        deny = JSONResponse({"error": "login_invalid", "message": "That email, password or code is not right."}, 400)
        from .db import tx

        with tx("mb_auth") as cur:
            provider._limit(cur, "otp_verify_ip", ip)
            row = None
            if is_verification(email):
                cur.execute(
                    "SELECT u.id, f.secret_enc, f.last_used_step, ra.password_hash FROM mb.users u JOIN mb_auth.review_accounts ra ON ra.user_id = u.id"
                    " JOIN mb_auth.totp_factors f ON f.user_id = u.id WHERE u.email = %s AND u.id = ANY(%s::uuid[]) AND u.is_synthetic AND u.status = 'active'"
                    " AND ra.label LIKE 'verification:%%' AND f.confirmed_at IS NOT NULL FOR UPDATE OF f",
                    (email, list(USER_IDS)),
                )
                row = cur.fetchone()
            if row:
                provider._limit(cur, "totp_user", str(row["id"]))
        pw_ok = password_ok(body.password, row["password_hash"] if row else None)  # same work for unknown accounts
        if not row:
            return deny
        uid = str(row["id"])
        step = totp.match(secretbox.open_(s, row["secret_enc"], uid), body.code.strip(), row["last_used_step"])
        if step is None or not pw_ok:
            with tx("mb_auth") as cur:
                provider._audit(cur, "verification.login", uid, "denied")
            return deny
        tokens = provider._new_session(uid, body.device_label, ip, method="password+totp")
        with tx("mb_auth") as cur:
            cur.execute("UPDATE mb_auth.totp_factors SET last_used_step = %s WHERE user_id = %s AND last_used_step < %s", (step, uid, step))
            if cur.rowcount != 1:
                return deny
            sid = provider.authenticate(tokens["access_token"]).session_id
            cur.execute("UPDATE mb_auth.sessions SET aal = 'aal2', mfa_at = now() WHERE id = %s", (sid,))
            provider._audit(cur, "verification.login", uid, details={"factors": ["password", "totp"], "read_only": True})
            out = provider._issue(cur, sid, uid, "aal2")
        return cookies.token_response(s, out)

    return r


# ---------------------------------------------------------------- CLI
def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m medbridge.saas.verification")
    ap.add_argument("action", choices=("create", "status", "remove"))
    ap.add_argument("--out", help="create: file for the six passwords and authenticator keys (0600, must not exist)")
    ap.add_argument("--confirm", default="", help=f'type "{NAME}" to create or remove')
    a = ap.parse_args(argv)
    s = get_saas_settings()
    if s.env != "prod":
        print("the verification clinic is for production only (SAAS_ENV=prod)", file=sys.stderr)
        return 2
    try:
        if a.action == "status":
            print(json.dumps(status(s.database_url)))
            return 0
        if a.confirm != NAME:
            print(f'refusing: add --confirm "{NAME}"', file=sys.stderr)
            return 2
        if a.action == "remove":
            print(json.dumps(remove(s.database_url)))
            return 0
        if not a.out:
            print("refusing: create needs --out FILE (the secrets are written there once, never printed)", file=sys.stderr)
            return 2
        fd = os.open(a.out, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)  # refuses an existing file
        try:
            creds = create(s.database_url, s)
        except BaseException:
            os.close(fd)
            os.unlink(a.out)
            raise
        with os.fdopen(fd, "w") as f:
            json.dump({"tenant": NAME, "accounts": creds}, f, indent=2)
        print("created the verification clinic; accounts:", ", ".join(c["email"] for c in creds), f"(secrets in {a.out}, mode 0600)")
        return 0
    except VerificationError as e:
        print(f"verification: {e}", file=sys.stderr)
        return 3


if __name__ == "__main__":
    raise SystemExit(main())
