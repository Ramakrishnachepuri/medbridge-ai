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
import re
import sys
from dataclasses import dataclass

import psycopg
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from psycopg.rows import dict_row
from pydantic import BaseModel, Field

from . import client_ip, cookies, fieldcrypt, prod_guard, secretbox, totp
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


# ---------------------------------------------------------------- D5 writes (PROD_VERIFICATION_WRITES)
# The only writes a verification session may make while PROD_VERIFICATION_WRITES=on: the five-workspace
# workflows the owner's verification run needs (verify-production.py), nothing about the account itself (no
# password, factor, passkey, Google link, profile, invitation, export or erasure) and no platform action.
_U = r"[0-9a-f-]{36}"
WRITE_PATHS = tuple(
    re.compile(p)
    for p in (
        r"/api/v2/auth/mfa/verify",  # the authenticator check before signing (step-up)
        r"/api/v2/auth/reauth/(start|verify)",
        rf"/api/v2/patient/{PATIENT}/appointments",  # the verification patient books (pt_book with prod_verification)
        rf"/api/v2/patient/appointments/{_U}/(cancel|rebook)",
        r"/api/v2/admin/schedules(/exceptions)?",
        rf"/api/v2/admin/schedules/({_U}|generate|exceptions/{_U})",
        rf"/api/v2/admin/schedules/{_U}/(open-times|remove)",  # UAT fix track B (0048): one-step hours, remove a session
        rf"/api/v2/admin/slots/{_U}/block",
        rf"/api/v2/admin/appointments/{_U}/(check-in|status)",
        r"/api/v2/encounters",
        rf"/api/v2/encounters/{_U}/(notes|note-draft|care-plan|close|recording-consent|recording-consent/withdraw|transcript|vitals|problems|rx-draft)",
        rf"/api/v2/notes/{_U}(/approve|/amend)?",
        rf"/api/v2/care-plan/{_U}(/status)?",
        r"/api/v2/prescriptions",
        rf"/api/v2/prescriptions/{_U}(/approve|/issue|/review|/items|/items/{_U}|/items/{_U}/review)?",
    )
)
WRITE_TENANTS = (TENANT, PLATFORM_TENANT)  # X-MB-Tenant a verification write may name (platform: patient/family only, context_allowed)


def write_refusal(flags, method: str, path: str, tenant_header: str, now: float | None = None) -> tuple[str, str] | None:
    """None when a verification session may make this write, else (error, message). Reads are never asked.
    Fail closed: flag off, window over, an unknown path or any tenant but the Verification Clinic (or the
    platform tenant, which context_allowed opens only to the patient and family roles) is refused."""
    import time

    if not getattr(flags, "verification_writes", False):
        return ("verification_read_only", "Verification accounts can only read.")
    until = float(getattr(flags, "verification_writes_until", 0.0) or 0.0)
    if until <= (time.time() if now is None else now):
        return ("verification_writes_expired", "The verification write window is over. Verification accounts can only read.")
    if tenant_header and tenant_header.strip().lower() not in WRITE_TENANTS:
        return ("verification_scope", "Verification accounts can only work in the MedBridge Verification Clinic.")
    # care-plan/{id}: UAT fix track A, remove a follow-up while its note is unsigned (the API refuses it once signed)
    if method == "DELETE" and not re.fullmatch(rf"/api/v2/(prescriptions/{_U}/items/{_U}|admin/schedules/exceptions/{_U}|care-plan/{_U})", path):
        return ("verification_scope", "Verification accounts cannot delete this.")
    if not any(rx.fullmatch(path) for rx in WRITE_PATHS):
        return ("verification_scope", "Verification accounts cannot change this.")
    return None


def booking_env(env: str, flags, email: str | None) -> str:
    """The environment name pt_slots / pt_book see. A verification session with writes on sees ONLY the
    verification doctor (pt_listed 'prod_verification', migration 0051); everyone else sees exactly what they
    saw before ('prod': real doctors only)."""
    if env == "prod" and getattr(flags, "verification_accounts", False) and getattr(flags, "verification_writes", False) and is_verification(email):
        import time

        if float(getattr(flags, "verification_writes_until", 0.0) or 0.0) > time.time():
            return "prod_verification"
    return env


# ---------------------------------------------------------------- owner script
def _connect(url: str, repeatable: bool = False):
    conn = psycopg.connect(url, autocommit=False, row_factory=dict_row, options="-c TimeZone=UTC")
    if repeatable:  # remove: one snapshot, so the before and after counts of real rows compare like for like
        conn.isolation_level = psycopg.IsolationLevel.REPEATABLE_READ
    su = conn.execute("SELECT rolsuper FROM pg_roles WHERE rolname = current_user").fetchone()["rolsuper"]
    has_definer = conn.execute("SELECT 1 AS x FROM pg_roles WHERE rolname = 'mb_definer'").fetchone()
    if has_definer and (repeatable or not su):
        # remove runs as mb_definer also for a superuser: the 0021 erasure rule (prescription items) names that role
        conn.execute("SET ROLE mb_definer")  # FORCE RLS applies to a non-superuser owner (0010), as for the seed
    conn.execute("SET search_path = mb, public")
    return conn


def _audit(cur, action: str, details: dict) -> None:
    cur.execute(
        "INSERT INTO mb.audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, outcome, details) VALUES (%s, NULL, %s, 'tenant', %s, 'success', %s::jsonb)",
        (TENANT, action, TENANT, json.dumps(details)),
    )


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


# ---------------------------------------------------------------- scope: every row the verification run made
# The verification scope is computed from the catalog, not from a hand-kept list, so a table added later is
# covered without a code change: a row is in scope when it is in the verification tenant, belongs to one of
# the six accounts, or (transitively, through any foreign key) points at a row in scope. The audit log and
# the revocation ledger are append-only by design and are kept (they hold ids and counts, never a secret or
# health detail); everything else in scope is deleted by `remove`, and `status` reports it table by table.
KEPT = ("mb.audit_log", "mb.revocation_records")
# Sign-in rate-limit counters (keyed by a hash of the IP or account, no FK): they change with any traffic,
# so they are left out of the real-row comparison (never deleted by remove; they expire on their own).
COUNTERS = ("mb_auth.attempts",)
SCHEMAS = ("mb", "mb_auth")


def _catalog(cur) -> tuple[dict, list]:
    cur.execute(
        "SELECT table_schema || '.' || table_name AS t, array_agg(column_name::text) AS cols FROM information_schema.columns"
        " WHERE table_schema = ANY(%s) AND table_name IN (SELECT table_name FROM information_schema.tables WHERE table_schema = ANY(%s) AND table_type = 'BASE TABLE')"
        " GROUP BY 1",
        (list(SCHEMAS), list(SCHEMAS)),
    )
    tables = {r["t"]: set(r["cols"]) for r in cur.fetchall()}
    cur.execute(
        "SELECT cn.nspname || '.' || cc.relname AS child, a.attname::text AS col, pn.nspname || '.' || pc.relname AS parent, pa.attname::text AS pcol"
        " FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]"
        " JOIN pg_attribute pa ON pa.attrelid = c.confrelid AND pa.attnum = c.confkey[1]"
        " JOIN pg_class cc ON cc.oid = c.conrelid JOIN pg_namespace cn ON cn.oid = cc.relnamespace"
        " JOIN pg_class pc ON pc.oid = c.confrelid JOIN pg_namespace pn ON pn.oid = pc.relnamespace"
        " WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1 AND c.connamespace::regnamespace::text = ANY(%s)",
        (list(SCHEMAS),),
    )
    fks = [r for r in cur.fetchall() if r["child"] in tables and r["parent"] in tables]
    return tables, fks


def _skey(t: str) -> str:
    return "s_" + t.replace(".", "_")


def _scope(cur) -> tuple[dict, dict, dict]:
    """Computes the ids of every in-scope row (tables with an id column) and returns (tables, predicates,
    params): predicates[t] is the SQL condition for t, run with params (%(t)s, %(u)s and one uuid array per
    table, %(s_<schema>_<table>)s, of the in-scope ids found). No temp table: production revokes TEMPORARY on
    the database from PUBLIC (scripts/prod/neon-owner.sql) and mb_definer, which status and remove run as,
    may not create one; the ids are held here and passed as arrays, in the caller's own transaction."""
    tables, fks = _catalog(cur)
    preds: dict[str, str] = {}
    for t, cols in tables.items():
        if t in KEPT:
            continue
        ors = []
        if t == "mb.tenants":
            ors.append("id = %(t)s::uuid")
        if t == "mb.users":
            ors.append("id = ANY(%(u)s::uuid[])")
        if "tenant_id" in cols:
            ors.append("tenant_id = %(t)s::uuid")
        for f in fks:
            if f["child"] != t:
                continue
            if f["parent"] == "mb.users":
                ors.append(f"{f['col']} = ANY(%(u)s::uuid[])")
            elif f["parent"] == "mb.tenants":
                ors.append(f"{f['col']} = %(t)s::uuid")
            if f["pcol"] == "id" and "id" in tables.get(f["parent"], ()) and f["parent"] not in KEPT:
                ors.append(f"{f['col']} = ANY(%({_skey(f['parent'])})s::uuid[])")
        if ors:
            preds[t] = "(" + " OR ".join(ors) + ")"
    found: dict[str, set] = {t: set() for t in tables}
    p: dict = {"t": TENANT, "u": list(USER_IDS)}
    for _ in range(20):  # fixed point: children of in-scope rows are in scope
        p.update({_skey(t): sorted(ids) for t, ids in found.items()})
        added = 0
        for t, w in preds.items():
            if "id" not in tables[t]:
                continue
            cur.execute(f"SELECT id FROM {t} WHERE {w}", p)  # noqa: S608 - catalog names
            new = {r["id"] for r in cur.fetchall()} - found[t]
            found[t] |= new
            added += len(new)
        if not added:
            break
    p.update({_skey(t): sorted(ids) for t, ids in found.items()})
    return tables, preds, p


def _counts(cur, preds: dict, p: dict) -> dict[str, int]:
    out = {}
    for t, w in sorted(preds.items()):
        cur.execute(f"SELECT count(*) AS n FROM {t} WHERE {w}", p)  # noqa: S608 - catalog names
        out[t] = cur.fetchone()["n"]
    return out


def _totals(cur, tables: dict) -> dict[str, int]:
    out = {}
    for t in sorted(tables):
        if t in KEPT or t in COUNTERS:
            continue
        cur.execute(f"SELECT count(*) AS n FROM {t}")  # noqa: S608 - catalog names
        out[t] = cur.fetchone()["n"]
    return out


def _real_in_scope(cur, tables: dict, preds: dict, p: dict) -> list[str]:
    """Rows in scope that are not the verification run's own: a real tenant's row, or a non-synthetic
    user, patient, doctor or tenant. Any of these means a real row points at the verification clinic."""
    p = {**p, "pt": PLATFORM_TENANT}
    bad = []
    for t, w in preds.items():
        cols = tables[t]
        conds = []
        if "tenant_id" in cols:
            conds.append("tenant_id IS NOT NULL AND tenant_id <> %(t)s::uuid AND tenant_id <> %(pt)s::uuid")
        if "is_synthetic" in cols:
            conds.append("NOT is_synthetic")
        if t == "mb.users":
            conds.append("NOT (id = ANY(%(u)s::uuid[]))")
        for cnd in conds:
            cur.execute(f"SELECT count(*) AS n FROM {t} WHERE {w} AND ({cnd})", p)  # noqa: S608 - catalog names
            if cur.fetchone()["n"]:
                bad.append(t)
                break
    return sorted(set(bad))


def residue(cur) -> dict[str, int]:
    """Brute force, independent of the foreign keys: every uuid column of every table (but the kept
    append-only ones) checked for the six account ids, the tenant, clinic, doctor and patient ids."""
    ids = [TENANT, CLINIC, DOCTOR, PATIENT, CONSENT, FAMILY_LINK, *USER_IDS]
    cur.execute(
        "SELECT table_schema || '.' || table_name AS t, column_name::text AS c FROM information_schema.columns WHERE table_schema = ANY(%s) AND udt_name = 'uuid'"
        " AND table_name IN (SELECT table_name FROM information_schema.tables WHERE table_schema = ANY(%s) AND table_type = 'BASE TABLE')",
        (list(SCHEMAS), list(SCHEMAS)),
    )
    out: dict[str, int] = {}
    for r in cur.fetchall():
        if r["t"] in KEPT:
            continue
        cur.execute(f"SELECT count(*) AS n FROM {r['t']} WHERE {r['c']} = ANY(%s::uuid[])", (ids,))  # noqa: S608 - catalog names
        n = cur.fetchone()["n"]
        if n:
            out[f"{r['t']}.{r['c']}"] = n
    return out


def status(url: str) -> dict:
    """Read-only. Per-table counts of in-scope rows (all zero after `remove`), the residue scan, whether the
    accounts can sign in, open sessions, and the real-row totals (for the owner's before/after check)."""
    with _connect(url) as conn, conn.cursor() as cur:
        t = conn.execute("SELECT name, is_synthetic, status::text AS status FROM mb.tenants WHERE id = %s", (TENANT,)).fetchone()
        n = conn.execute("SELECT count(*) AS n FROM mb.users WHERE id = ANY(%s::uuid[])", (list(USER_IDS),)).fetchone()["n"]
        active = conn.execute("SELECT count(*) AS n FROM mb.users WHERE id = ANY(%s::uuid[]) AND status = 'active'", (list(USER_IDS),)).fetchone()["n"]
        live = conn.execute(
            "SELECT count(*) AS n FROM mb_auth.sessions WHERE user_id = ANY(%s::uuid[]) AND revoked_at IS NULL AND expires_at > now()", (list(USER_IDS),)
        ).fetchone()["n"]
        tables, preds, sp = _scope(cur)
        counts = _counts(cur, preds, sp)
        totals = _totals(cur, tables)
        real = {k: totals[k] - counts.get(k, 0) for k in totals}
        res = residue(cur)
        conn.rollback()
    nonzero = {k: v for k, v in counts.items() if v}
    return {
        "tenant": bool(t),
        "tenant_synthetic": bool(t and t["is_synthetic"]),
        "accounts": n,
        "accounts_active": active,
        "open_sessions": live,
        "rows_in_scope": sum(counts.values()),
        "tables_with_rows": nonzero,
        "residue": res,
        "real_rows_total": sum(real.values()),
        "real_rows_by_table": real,
    }


def disable(url: str) -> dict:
    """Sign-in off and every session ended NOW (separate from remove). The six accounts are set suspended (the
    verification sign-in and every token check need status active), every session, refresh token and device
    of theirs is revoked. Idempotent; audited with counts."""
    with _connect(url) as conn, conn.cursor() as cur:
        u = list(USER_IDS)
        cur.execute("UPDATE mb.users SET status = 'suspended' WHERE id = ANY(%s::uuid[]) AND is_synthetic AND status <> 'suspended'", (u,))
        users = cur.rowcount
        cur.execute("UPDATE mb_auth.sessions SET revoked_at = now() WHERE user_id = ANY(%s::uuid[]) AND revoked_at IS NULL", (u,))
        sessions = cur.rowcount
        cur.execute("UPDATE mb.user_devices SET revoked_at = now() WHERE user_id = ANY(%s::uuid[]) AND revoked_at IS NULL", (u,))
        devices = cur.rowcount
        out = {"accounts_disabled": users, "sessions_revoked": sessions, "devices_revoked": devices}
        if conn.execute("SELECT 1 AS x FROM mb.tenants WHERE id = %s", (TENANT,)).fetchone():
            _audit(cur, "verification.accounts.disable", out)
        conn.commit()
    return out


def revoke_sessions(url: str) -> dict:
    """Every session and device of the six accounts ends now; sign-in itself stays as it is."""
    with _connect(url) as conn, conn.cursor() as cur:
        u = list(USER_IDS)
        cur.execute("UPDATE mb_auth.sessions SET revoked_at = now() WHERE user_id = ANY(%s::uuid[]) AND revoked_at IS NULL", (u,))
        sessions = cur.rowcount
        cur.execute("UPDATE mb.user_devices SET revoked_at = now() WHERE user_id = ANY(%s::uuid[]) AND revoked_at IS NULL", (u,))
        out = {"sessions_revoked": sessions, "devices_revoked": cur.rowcount}
        if conn.execute("SELECT 1 AS x FROM mb.tenants WHERE id = %s", (TENANT,)).fetchone():
            _audit(cur, "verification.sessions.revoke", out)
        conn.commit()
    return out


def remove(url: str) -> dict:
    """Deletes EVERY row the verification run made (signed notes and amendments, prescriptions and items, PDF
    documents and check codes, follow-ups, bookings, slots, schedules, notifications, uploads, consents,
    sessions, devices, factors, the accounts and the tenant), in one transaction. Refuses and changes
    nothing when a real row points at the verification clinic, or when any row outside the scope would
    change. The immutability rules for real data stay exactly as they are: signed prescription items may
    only be deleted by mb_definer for the patient named in app.erasing (0021), which here is the synthetic
    verification patient alone."""
    with _connect(url, repeatable=True) as conn, conn.cursor() as cur:
        cur.execute("SELECT 1 AS x FROM mb.tenants WHERE id = %s", (TENANT,))
        if not cur.fetchone():
            conn.rollback()
            return {"removed": {}, "note": "nothing to remove"}
        cur.execute("SELECT count(*) AS n FROM mb.users WHERE id = ANY(%s::uuid[]) AND NOT is_synthetic", (list(USER_IDS),))
        if cur.fetchone()["n"]:
            conn.rollback()
            raise VerificationError("refusing: a verification account id belongs to a real user")
        cur.execute("SELECT is_synthetic FROM mb.tenants WHERE id = %s", (TENANT,))
        if not cur.fetchone()["is_synthetic"]:
            conn.rollback()
            raise VerificationError("refusing: the verification tenant is not marked synthetic")
        tables, preds, sp = _scope(cur)
        bad = _real_in_scope(cur, tables, preds, sp)
        if bad:
            conn.rollback()
            raise VerificationError(f"refusing: real rows point at the verification clinic ({', '.join(bad)}); nothing was removed")
        before = _counts(cur, preds, sp)
        totals = _totals(cur, tables)
        real_before = {k: totals[k] - before.get(k, 0) for k in totals}
        cur.execute("SELECT set_config('app.erasing', %s, true)", (PATIENT,))  # rx_item_guard (0021): this synthetic patient only
        removed: dict[str, int] = {}
        pending = [t for t, n in before.items() if n]
        for _ in range(len(pending) + 2):  # children first: retry a table a foreign key still holds
            if not pending:
                break
            left = []
            for t in pending:
                cur.execute("SAVEPOINT v")
                try:
                    cur.execute(f"DELETE FROM {t} WHERE {preds[t]}", sp)  # noqa: S608 - catalog names
                    removed[t] = removed.get(t, 0) + cur.rowcount
                    cur.execute("RELEASE SAVEPOINT v")
                except psycopg.errors.ForeignKeyViolation:
                    cur.execute("ROLLBACK TO SAVEPOINT v")
                    left.append(t)
            if left == pending:
                conn.rollback()
                raise VerificationError(f"refusing: other rows still use the verification clinic ({', '.join(left)}); nothing was removed")
            pending = left
            # the scope may shrink as rows go; re-read it so a later pass sees what is left
            tables, preds, sp = _scope(cur)
        if pending:
            conn.rollback()
            raise VerificationError("refusing: could not remove every verification row; nothing was removed")
        cur.execute("SELECT set_config('app.erasing', '', true)")
        after = _counts(cur, preds, sp)
        totals = _totals(cur, tables)
        real_after = {k: totals[k] - after.get(k, 0) for k in totals}
        res = residue(cur)
        if any(after.values()) or res or real_after != real_before:
            conn.rollback()
            raise VerificationError("refusing: the removal would leave verification rows or change a real row; nothing was removed")
        # per table, what went (including rows a foreign key's ON DELETE CASCADE took with their parent)
        removed = {k: n for k, n in sorted(before.items()) if n}
        _audit(cur, "verification.accounts.remove", {"rows": sum(removed.values()), "tables": removed})
        conn.commit()
    return {"removed": removed, "real_rows_unchanged": sum(real_before.values())}


# ---------------------------------------------------------------- HTTP (only with PROD_VERIFICATION_ACCOUNTS=on)
class VerificationLogin(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=12, max_length=128)
    code: str = Field(min_length=6, max_length=8)
    device_label: str = Field(default="post-production-check", max_length=80)


def router(provider, s: SaasSettings) -> APIRouter:
    from .review import hash_password, needs_rehash, password_ok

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
                if step is None:
                    provider._totp_failed(cur, uid)  # SEC-01: counts toward the 24-hour wrong-code cap
                provider._audit(cur, "verification.login", uid, "denied")
            return deny
        tokens = provider._new_session(uid, body.device_label, ip, method="password+totp")
        with tx("mb_auth") as cur:
            cur.execute("UPDATE mb_auth.totp_factors SET last_used_step = %s WHERE user_id = %s AND last_used_step < %s", (step, uid, step))
            if cur.rowcount != 1:
                return deny
            if needs_rehash(row["password_hash"]):  # SEC-03: only with SAAS_FLAG_ARGON2_REHASH on: legacy scrypt -> argon2id
                cur.execute(
                    "UPDATE mb_auth.review_accounts SET password_hash = %s WHERE user_id = %s AND password_hash = %s",
                    (hash_password(body.password), uid, row["password_hash"]),
                )
            sid = provider.authenticate(tokens["access_token"]).session_id
            cur.execute("UPDATE mb_auth.sessions SET aal = 'aal2', mfa_at = now() WHERE id = %s", (sid,))
            provider._audit(cur, "verification.login", uid, details={"factors": ["password", "totp"], "read_only": True})
            out = provider._issue(cur, sid, uid, "aal2")
        return cookies.token_response(s, out)

    return r


# ---------------------------------------------------------------- CLI
def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m medbridge.saas.verification")
    ap.add_argument("action", choices=("create", "status", "disable", "revoke-sessions", "remove"))
    ap.add_argument("--out", help="create: file for the six passwords and authenticator keys (0600, must not exist)")
    ap.add_argument("--confirm", default="", help=f'type "{NAME}" to create or remove')
    a = ap.parse_args(argv)
    s = get_saas_settings()
    if s.env != "prod":
        print("the verification clinic is for production only (SAAS_ENV=prod)", file=sys.stderr)
        return 2
    try:
        prod_guard.require_database_role(s.database_url)  # C10: mb_owner on its own database only
    except prod_guard.ProdStartRefused as e:
        print(str(e), file=sys.stderr)
        return 2
    try:
        if a.action == "status":
            print(json.dumps(status(s.database_url)))
            return 0
        if a.action == "revoke-sessions":
            print(json.dumps(revoke_sessions(s.database_url)))
            return 0
        if a.action == "disable":  # only takes access away: no --confirm needed
            print(json.dumps(disable(s.database_url)))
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
