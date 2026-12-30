"""Production bootstrap: the FIRST real platform admin (the owner). Owner-run, one time.

A production database starts with migrations and the platform tenant only (scripts/prod/platform-tenant.sql,
runbook R6a): no account at all, registration off, real patient onboarding off. Somebody has to be the first
platform admin, and that cannot happen through the web (nobody could approve it). So the owner runs this once,
from their own terminal, with the production owner URL:

    python -m medbridge.saas.bootstrap create-owner --email owner@example.com --name "R Chepuri" \\
        --base-url https://medbridge.rsprsai.com --confirm "create the first platform admin"
    python -m medbridge.saas.bootstrap status

`create-owner`:
* refuses unless SAAS_ENV=prod, the platform tenant exists, NO platform admin exists yet (active or not)
  and the address has no account; refuses @example.test (synthetic) addresses;
* creates the account (real, not synthetic) with the platform_admin role on the platform tenant, with NO
  password and NO second step yet;
* makes a one-time setup link (24 hours, single use, stored only as a SHA-256 hash, like a staff reset link)
  and prints it ONCE to this terminal. It is never logged or written anywhere else;
* writes an audit row `platform.bootstrap_owner` (the address's domain only).

The owner opens the link, sets a password (admin.html#/setup), signs in with it, and MedBridge then asks
them to add an authenticator app before anything else (a platform admin always needs the second step).
A second run refuses ("a platform admin already exists"): later admins come from the platform's own
Members screen, with a fresh second step.

`new-setup-link` (same --email, --base-url, --confirm): only when the link expired or was lost BEFORE it was
used. It works only while the one platform admin is the account this bootstrap made, for that address, and
it has never set a password, added an authenticator or passkey, or signed in. Any earlier link stops working.
Once the owner has set a password it refuses (a forgotten password then goes through another admin).

`recover-platform-admin` (M14 break-glass, --email, --base-url, --reason, --confirm "recover a platform admin"):
only when a platform admin cannot sign in AND no other platform admin can use Members, Reset sign-in for them
(the normal path). It needs the production owner URL (mb_owner), which no web role has. For an active platform
admin on the platform tenant it removes the password, the authenticator and every passkey, ends every session,
known browser and sign-in step, stops any earlier setup or reset link and makes a new one-time setup link
(24 hours, single use, stored as a SHA-256 hash) printed ONCE to this terminal. The person then sets a new
password and MUST add an authenticator before any screen opens (the second step is never skipped). Audited as
`platform.break_glass_reset` (reason length, how many other platform admins exist; never the reason text, the
link or the address).

`add-platform-admin` (M14, --email, --name, --base-url, --lang en|te|hi, --confirm "add a second platform admin"):
the only way to add the SECOND platform admin on production (Members, Invite needs an invitation email
adapter production does not have, and an existing account). Refuses unless exactly ONE active platform admin
exists and the address has no account; refuses @example.test. Creates the account (no password, no second
step) with the platform_admin role, makes a single-use 24-hour setup link (SHA-256 hash only), sends it to
that address through the Resend sender when the owner's terminal has it set up (SAAS_EMAIL_SENDER=resend and
the key), and prints it ONCE either way. The new admin must add an authenticator before any platform screen
opens (a platform admin always needs the second step). Audited as `platform.add_admin` (domain only, whether
the email went out; never the link or the address). Then two different platform admins can verify a doctor.

`protect-platform-admins` (P4.2, migration 0058, --confirm "protect the platform admin accounts"): locks Platform
Admin to the owner's two accounts BY USER ID. Refuses unless exactly two active platform admins (active accounts,
not synthetic) exist on the platform tenant. Records their user ids as protected in mb.admin_record_state (no
address is read from the command line or stored) and removes protection from any other id. From then on the
database refuses a third platform admin (invitation, reactivation, role change, insert), and no web role can
suspend, archive, re-address or delete a protected account or end its platform admin role; only this terminal
(the production owner URL, mb_owner) can. Audited as `platform.protect_admins` (the count only).
`unprotect-platform-admins` (--confirm "remove platform admin protection"): the owner's way back (for example
before replacing an account): clears the protection, which also disarms the lock. Audited as
`platform.unprotect_admins`.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import secrets
import sys
import uuid

from . import prod_guard
from .accounts import sha as _sha  # the same hash the setup page's staff-reset/complete checks
from .settings import get_saas_settings
from .verification import PLATFORM_TENANT, _connect

CONFIRM = "create the first platform admin"
CONFIRM_RECOVER = "recover a platform admin"
CONFIRM_ADD = "add a second platform admin"
CONFIRM_PROTECT = "protect the platform admin accounts"
CONFIRM_UNPROTECT = "remove platform admin protection"
SETUP_HOURS = 24
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class BootstrapError(RuntimeError):
    """The bootstrap refused; nothing was changed."""


def status(url: str) -> dict:
    with _connect(url) as conn:
        t = conn.execute("SELECT 1 AS x FROM mb.tenants WHERE id = %s", (PLATFORM_TENANT,)).fetchone()
        n = conn.execute("SELECT count(*) AS n FROM mb.memberships WHERE tenant_id = %s AND role_code = 'platform_admin'", (PLATFORM_TENANT,)).fetchone()["n"]
        p = conn.execute("SELECT to_regclass('mb.admin_record_state') IS NOT NULL AS x").fetchone()["x"]
        protected = conn.execute("SELECT count(*) AS n FROM mb.admin_record_state WHERE protected").fetchone()["n"] if p else 0
        conn.rollback()
    return {"platform_tenant": bool(t), "platform_admins": n, "protected_admins": protected}


def create_owner(url: str, email: str, name: str, base_url: str) -> str:
    """Creates the first platform admin; returns the one-time setup link (the CLI prints it once)."""
    email = email.strip().lower()
    if not _EMAIL.match(email) or len(email) > 254:
        raise BootstrapError("please give a valid email address")
    if email.endswith("@example.test"):
        raise BootstrapError("a synthetic @example.test address cannot be the production owner")
    name = " ".join(name.split())[:80]
    if not name:
        raise BootstrapError("please give the owner's name (--name)")
    base = base_url.strip().rstrip("/")
    if not re.match(r"^https://[a-z0-9.-]+\.[a-z]{2,}$", base):
        raise BootstrapError("--base-url must be the production web origin, for example https://medbridge.rsprsai.com")
    token = secrets.token_urlsafe(32)
    uid = str(uuid.uuid4())
    with _connect(url) as conn, conn.cursor() as cur:
        cur.execute("LOCK TABLE mb.memberships IN SHARE ROW EXCLUSIVE MODE")  # two runs at once cannot both pass
        cur.execute("SELECT 1 AS x FROM mb.tenants WHERE id = %s", (PLATFORM_TENANT,))
        if not cur.fetchone():
            raise BootstrapError("the platform tenant does not exist yet (PROD-G10: run scripts/prod/platform-tenant.sql first)")
        cur.execute("SELECT count(*) AS n FROM mb.memberships WHERE role_code = 'platform_admin'")
        if cur.fetchone()["n"]:
            raise BootstrapError("a platform admin already exists; this one-time bootstrap is closed (invite more admins from the platform workspace)")
        cur.execute("SELECT 1 AS x FROM mb.users WHERE email = %s", (email,))
        if cur.fetchone():
            raise BootstrapError("that address already has an account; nothing was created")
        cur.execute(
            "INSERT INTO mb.users (id, idp_subject, email, display_name, is_synthetic, mfa_enrolled) VALUES (%s, %s, %s, %s, false, false)",
            (uid, f"local:{uid}", email, name),
        )
        cur.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES (%s, %s, 'platform_admin')", (PLATFORM_TENANT, uid))
        cur.execute(
            "INSERT INTO mb_auth.email_tokens (purpose, email, user_id, link_hash, expires_at, extra)"
            " VALUES ('staff_reset', %s, %s, %s, now() + make_interval(hours => %s), %s::jsonb)",
            (email, uid, _sha(token), SETUP_HOURS, json.dumps({"by": "bootstrap"})),
        )
        cur.execute(
            "INSERT INTO mb.audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, outcome, details)"
            " VALUES (%s, NULL, 'platform.bootstrap_owner', 'user', %s, 'success', %s::jsonb)",
            (PLATFORM_TENANT, uid, json.dumps({"email_domain": email.split("@", 1)[1], "setup_hours": SETUP_HOURS, "by": "owner terminal"})),
        )
        conn.commit()
    return f"{base}/admin.html#/setup?t={token}"


def new_setup_link(url: str, email: str, base_url: str) -> str:
    """A fresh one-time setup link for the bootstrapped owner who never used the first one (expired or lost)."""
    email = email.strip().lower()
    base = base_url.strip().rstrip("/")
    if not re.match(r"^https://[a-z0-9.-]+\.[a-z]{2,}$", base):
        raise BootstrapError("--base-url must be the production web origin, for example https://medbridge.rsprsai.com")
    token = secrets.token_urlsafe(32)
    with _connect(url) as conn, conn.cursor() as cur:
        cur.execute("LOCK TABLE mb.memberships IN SHARE ROW EXCLUSIVE MODE")
        cur.execute("SELECT user_id FROM mb.memberships WHERE role_code = 'platform_admin'")
        admins = [str(r["user_id"]) for r in cur.fetchall()]
        cur.execute("SELECT id FROM mb.users WHERE email = %s", (email,))
        u = cur.fetchone()
        uid = str(u["id"]) if u else ""
        if len(admins) != 1 or admins[0] != uid:
            raise BootstrapError("that address is not the only, bootstrapped platform admin; nothing was changed")
        cur.execute("SELECT 1 AS x FROM mb.audit_log WHERE action = 'platform.bootstrap_owner' AND entity_id = %s", (uid,))
        made_here = cur.fetchone()
        cur.execute(
            "SELECT (SELECT count(*) FROM mb_auth.passwords WHERE user_id = %(u)s) + (SELECT count(*) FROM mb_auth.totp_factors WHERE user_id = %(u)s)"
            " + (SELECT count(*) FROM mb_auth.webauthn_credentials WHERE user_id = %(u)s) + (SELECT count(*) FROM mb_auth.sessions WHERE user_id = %(u)s) AS n",
            {"u": uid},
        )
        if not made_here or cur.fetchone()["n"]:
            raise BootstrapError("the owner already set up this account; a new setup link is not needed (nothing was changed)")
        cur.execute("UPDATE mb_auth.email_tokens SET consumed_at = now() WHERE purpose = 'staff_reset' AND user_id = %s AND consumed_at IS NULL", (uid,))
        cur.execute(
            "INSERT INTO mb_auth.email_tokens (purpose, email, user_id, link_hash, expires_at, extra)"
            " VALUES ('staff_reset', %s, %s, %s, now() + make_interval(hours => %s), %s::jsonb)",
            (email, uid, _sha(token), SETUP_HOURS, json.dumps({"by": "bootstrap"})),
        )
        cur.execute(
            "INSERT INTO mb.audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, outcome, details)"
            " VALUES (%s, NULL, 'platform.bootstrap_link', 'user', %s, 'success', %s::jsonb)",
            (PLATFORM_TENANT, uid, json.dumps({"setup_hours": SETUP_HOURS, "by": "owner terminal"})),
        )
        conn.commit()
    return f"{base}/admin.html#/setup?t={token}"


def recover_platform_admin(url: str, email: str, base_url: str, reason: str) -> str:
    """M14 break-glass: a fresh one-time setup link for a platform admin who cannot sign in (see the module docstring)."""
    email = email.strip().lower()
    base = base_url.strip().rstrip("/")
    if not re.match(r"^https://[a-z0-9.-]+\.[a-z]{2,}$", base):
        raise BootstrapError("--base-url must be the production web origin, for example https://medbridge.rsprsai.com")
    if len(" ".join(reason.split())) < 10:
        raise BootstrapError("please say why in --reason (at least 10 characters; only its length is recorded)")
    token = secrets.token_urlsafe(32)
    with _connect(url) as conn, conn.cursor() as cur:
        # GAPS step 3: this is the owner's terminal, the only recovery of a protected platform admin (0070 refuses any
        # change of its sign-in elsewhere); the flag is local to this transaction
        cur.execute("SELECT set_config('app.owner_terminal', 'on', true)")
        cur.execute("SET LOCAL ROLE mb_definer")  # owner of the guarded sign-in rows (FORCE RLS: zz_definer_all)
        cur.execute("LOCK TABLE mb.memberships IN SHARE ROW EXCLUSIVE MODE")
        cur.execute(
            "SELECT u.id FROM mb.users u JOIN mb.memberships m ON m.user_id = u.id AND m.tenant_id = %s AND m.role_code = 'platform_admin' AND m.status = 'active'"
            " WHERE u.email = %s AND u.status = 'active'",
            (PLATFORM_TENANT, email),
        )
        u = cur.fetchone()
        if not u:
            raise BootstrapError("that address is not an active platform admin; nothing was changed")
        uid = str(u["id"])
        cur.execute(
            "SELECT count(DISTINCT m.user_id) AS n FROM mb.memberships m JOIN mb.users u ON u.id = m.user_id"
            " WHERE m.tenant_id = %s AND m.role_code = 'platform_admin' AND m.status = 'active' AND u.status = 'active' AND m.user_id <> %s",
            (PLATFORM_TENANT, uid),
        )
        others = cur.fetchone()["n"]
        cur.execute("DELETE FROM mb_auth.totp_factors WHERE user_id = %s", (uid,))
        cur.execute("DELETE FROM mb_auth.passwords WHERE user_id = %s", (uid,))
        cur.execute("UPDATE mb_auth.webauthn_credentials SET revoked_at = now() WHERE user_id = %s AND revoked_at IS NULL", (uid,))
        cur.execute("UPDATE mb.users SET mfa_enrolled = false WHERE id = %s", (uid,))
        cur.execute("UPDATE mb_auth.sessions SET revoked_at = now() WHERE user_id = %s AND revoked_at IS NULL", (uid,))
        cur.execute("UPDATE mb_auth.known_devices SET revoked_at = now() WHERE user_id = %s AND revoked_at IS NULL", (uid,))
        cur.execute("UPDATE mb_auth.login_flows SET consumed_at = now() WHERE user_id = %s AND consumed_at IS NULL", (uid,))
        cur.execute("UPDATE mb_auth.email_tokens SET consumed_at = now() WHERE purpose IN ('staff_reset', 'reset') AND user_id = %s AND consumed_at IS NULL", (uid,))
        cur.execute(
            "INSERT INTO mb_auth.email_tokens (purpose, email, user_id, link_hash, expires_at, extra)"
            " VALUES ('staff_reset', %s, %s, %s, now() + make_interval(hours => %s), %s::jsonb)",
            (email, uid, _sha(token), SETUP_HOURS, json.dumps({"by": "break_glass"})),
        )
        cur.execute(
            "INSERT INTO mb.audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, outcome, details)"
            " VALUES (%s, NULL, 'platform.break_glass_reset', 'user', %s, 'success', %s::jsonb)",
            (PLATFORM_TENANT, uid, json.dumps({"by": "owner terminal", "reason_len": len(reason.strip()), "other_platform_admins": others, "setup_hours": SETUP_HOURS})),
        )
        conn.commit()
    return f"{base}/admin.html#/setup?t={token}"


def _send_setup_email(conn, email: str, link: str, lang: str) -> str:
    """Sends the setup link with the API's own Resend sender (same template rules and quota table). Returns
    "sent", or the reason it was not sent ("email_off", "email_busy", "email_failed"); never raises."""
    from . import flags as flags_mod
    from . import mailer

    try:
        f = flags_mod.load("prod")
    except Exception:  # noqa: BLE001 - a flag problem in the owner's terminal only means "not emailed"
        return "email_off"
    if f.email_sender != "resend":
        return "email_off"
    template = mailer.localized("platform_admin_setup", lang)
    try:
        subject, text = mailer.render(template, {"link": link, "hours": SETUP_HOURS})
        row = conn.execute(
            "INSERT INTO mb_auth.email_quota AS q (day, sent) VALUES ((now() AT TIME ZONE 'UTC')::date, 1)"
            " ON CONFLICT (day) DO UPDATE SET sent = q.sent + 1 WHERE q.sent < %s RETURNING sent",
            (f.email_daily_cap,),
        ).fetchone()
        conn.commit()
        if row is None:
            return "email_busy"
        mailer.Mailer(f, "prod")._resend(email, subject, text)
    except mailer.EmailUnavailable as e:
        return e.code
    return "sent"


def add_platform_admin(url: str, email: str, name: str, base_url: str, lang: str = "en", send=None) -> tuple[str, str]:
    """M14: the second platform admin (see the module docstring). Returns (one-time setup link, email outcome)."""
    email = email.strip().lower()
    if not _EMAIL.match(email) or len(email) > 254:
        raise BootstrapError("please give a valid email address")
    if email.endswith("@example.test"):
        raise BootstrapError("a synthetic @example.test address cannot be a production platform admin")
    name = " ".join(name.split())[:80]
    if not name:
        raise BootstrapError("please give the new admin's name (--name)")
    if lang not in ("en", "te", "hi"):
        raise BootstrapError("--lang must be en, te or hi")
    base = base_url.strip().rstrip("/")
    if not re.match(r"^https://[a-z0-9.-]+\.[a-z]{2,}$", base):
        raise BootstrapError("--base-url must be the production web origin, for example https://medbridge.rsprsai.com")
    token = secrets.token_urlsafe(32)
    uid = str(uuid.uuid4())
    with _connect(url) as conn, conn.cursor() as cur:
        cur.execute("LOCK TABLE mb.memberships IN SHARE ROW EXCLUSIVE MODE")  # two runs at once cannot both pass
        cur.execute(
            "SELECT count(DISTINCT m.user_id) AS n FROM mb.memberships m JOIN mb.users u ON u.id = m.user_id"
            " WHERE m.tenant_id = %s AND m.role_code = 'platform_admin' AND m.status = 'active' AND u.status = 'active'",
            (PLATFORM_TENANT,),
        )
        active = cur.fetchone()["n"]
        cur.execute("SELECT count(*) AS n FROM mb.memberships WHERE role_code = 'platform_admin'")
        total = cur.fetchone()["n"]
        if active != 1 or total != 1:
            raise BootstrapError(f"this command works only while exactly one platform admin exists (found {total}); nothing was changed")
        cur.execute("SELECT 1 AS x FROM mb.users WHERE email = %s", (email,))
        if cur.fetchone():
            raise BootstrapError("that address already has an account; nothing was created")
        cur.execute(
            "INSERT INTO mb.users (id, idp_subject, email, display_name, is_synthetic, mfa_enrolled, language) VALUES (%s, %s, %s, %s, false, false, %s)",
            (uid, f"local:{uid}", email, name, lang),
        )
        cur.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES (%s, %s, 'platform_admin')", (PLATFORM_TENANT, uid))
        cur.execute(
            "INSERT INTO mb_auth.email_tokens (purpose, email, user_id, link_hash, expires_at, extra)"
            " VALUES ('staff_reset', %s, %s, %s, now() + make_interval(hours => %s), %s::jsonb)",
            (email, uid, _sha(token), SETUP_HOURS, json.dumps({"by": "add_platform_admin"})),
        )
        conn.commit()
        link = f"{base}/admin.html#/setup?t={token}"
        outcome = (send or _send_setup_email)(conn, email, link, lang)
        cur.execute(
            "INSERT INTO mb.audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, outcome, details)"
            " VALUES (%s, NULL, 'platform.add_admin', 'user', %s, 'success', %s::jsonb)",
            (PLATFORM_TENANT, uid, json.dumps({"email_domain": email.split("@", 1)[1], "setup_hours": SETUP_HOURS, "emailed": outcome == "sent", "by": "owner terminal"})),
        )
        conn.commit()
    return link, outcome


def protect_platform_admins(url: str, listed: tuple[str, ...] | None = None) -> int:
    """P4.2: protect the two active platform admins by user id (see the module docstring). Returns 2.
    GAPS (b): with SAAS_PROTECTED_ADMIN_IDS set (`listed`), those ids must be exactly the two active platform admins,
    or nothing is changed (the API refuses changes to the listed ids as well, so both layers name the same accounts)."""
    with _connect(url) as conn, conn.cursor() as cur:
        cur.execute("SET LOCAL search_path = mb, public")
        cur.execute("SELECT set_config('app.owner_terminal', 'on', true)")  # 0058: only this terminal may (un)protect
        cur.execute("LOCK TABLE mb.memberships IN SHARE ROW EXCLUSIVE MODE")  # nobody becomes an admin meanwhile
        # every active platform admin role (whatever the account's status), so no third one can come back later
        cur.execute(
            "SELECT DISTINCT m.user_id, u.status::text AS status, u.is_synthetic FROM mb.memberships m JOIN mb.users u ON u.id = m.user_id"
            " WHERE m.role_code = 'platform_admin' AND m.status = 'active'"
        )
        rows = cur.fetchall()
        ids = sorted(str(r["user_id"]) for r in rows)
        real = [r for r in rows if r["status"] == "active" and not r["is_synthetic"]]
        if len(ids) != 2 or len(real) != 2:
            raise BootstrapError(
                f"this needs exactly two active platform admin roles, both on active real accounts (found {len(ids)} roles, {len(real)} real); nothing was changed"
            )
        if listed and sorted(listed) != ids:
            raise BootstrapError("SAAS_PROTECTED_ADMIN_IDS does not name exactly the two active platform admins; nothing was changed")
        cur.execute("UPDATE mb.admin_record_state SET protected = false, protected_at = NULL, updated_at = now() WHERE protected AND NOT (entity_id = ANY(%s::uuid[]))", (ids,))
        for uid in ids:
            cur.execute(
                "INSERT INTO mb.admin_record_state (tenant_id, entity_kind, entity_id, protected, protected_at) VALUES (%s, 'account', %s, true, now())"
                " ON CONFLICT (entity_kind, entity_id) DO UPDATE SET protected = true, protected_at = coalesce(mb.admin_record_state.protected_at, now()),"
                " archived_at = NULL, archived_by = NULL, archive_reason = NULL, updated_at = now()",
                (PLATFORM_TENANT, uid),
            )
        cur.execute(
            "INSERT INTO mb.audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, outcome, details)"
            " VALUES (%s, NULL, 'platform.protect_admins', 'admin_record_state', NULL, 'success', %s::jsonb)",
            (PLATFORM_TENANT, json.dumps({"protected": len(ids), "by": "owner terminal"})),
        )
        conn.commit()
    return len(ids)


def unprotect_platform_admins(url: str) -> int:
    """P4.2: remove the protection (disarms the platform admin lock). Returns how many accounts it cleared."""
    with _connect(url) as conn, conn.cursor() as cur:
        cur.execute("SELECT set_config('app.owner_terminal', 'on', true)")
        cur.execute("UPDATE mb.admin_record_state SET protected = false, protected_at = NULL, updated_at = now() WHERE protected")
        n = cur.rowcount
        cur.execute(
            "INSERT INTO mb.audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, outcome, details)"
            " VALUES (%s, NULL, 'platform.unprotect_admins', 'admin_record_state', NULL, 'success', %s::jsonb)",
            (PLATFORM_TENANT, json.dumps({"cleared": n, "by": "owner terminal"})),
        )
        conn.commit()
    return n


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m medbridge.saas.bootstrap")
    ap.add_argument(
        "action", choices=("create-owner", "new-setup-link", "recover-platform-admin", "add-platform-admin", "protect-platform-admins", "unprotect-platform-admins", "status")
    )
    ap.add_argument("--email", default="")
    ap.add_argument("--name", default="")
    ap.add_argument("--base-url", default="")
    ap.add_argument("--reason", default="")
    ap.add_argument("--lang", default="en", help="add-platform-admin: the setup email language (en, te, hi)")
    ap.add_argument("--confirm", default="", help=f'type "{CONFIRM}" (recover-platform-admin: "{CONFIRM_RECOVER}"; add-platform-admin: "{CONFIRM_ADD}")')
    a = ap.parse_args(argv)
    s = get_saas_settings()
    if s.env != "prod":
        print("the bootstrap is for production only (SAAS_ENV=prod)", file=sys.stderr)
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
        if a.action == "protect-platform-admins":
            if a.confirm != CONFIRM_PROTECT:
                print(f'refusing: add --confirm "{CONFIRM_PROTECT}"', file=sys.stderr)
                return 2
            from .flags import FlagError, protected_ids

            try:
                listed = protected_ids(os.environ.get("SAAS_PROTECTED_ADMIN_IDS", ""))
            except FlagError as e:
                print(f"refusing: {e}", file=sys.stderr)
                return 2
            n = protect_platform_admins(s.database_url, listed or None)
            print(f"Platform admin is now locked to the {n} protected accounts (by user id). A third platform admin is refused by the database.")
            return 0
        if a.action == "unprotect-platform-admins":
            if a.confirm != CONFIRM_UNPROTECT:
                print(f'refusing: add --confirm "{CONFIRM_UNPROTECT}"', file=sys.stderr)
                return 2
            n = unprotect_platform_admins(s.database_url)
            print(f"Protection removed from {n} accounts; the platform admin lock is off until protect-platform-admins runs again.")
            return 0
        if a.action == "recover-platform-admin":
            if a.confirm != CONFIRM_RECOVER:
                print(f'refusing: add --confirm "{CONFIRM_RECOVER}"', file=sys.stderr)
                return 2
            link = recover_platform_admin(s.database_url, a.email, a.base_url, a.reason)
            print("Break-glass: the platform admin's password, authenticator and passkeys are removed and every device is signed out.")
            print("Give this one-time setup link (24 hours, works once) to that person over a channel you trust. It is shown only now:")
            print(link)
            print("They set a new password, then MedBridge asks them to add an authenticator app before anything else.")
            return 0
        if a.action == "add-platform-admin":
            if a.confirm != CONFIRM_ADD:
                print(f'refusing: add --confirm "{CONFIRM_ADD}"', file=sys.stderr)
                return 2
            link, outcome = add_platform_admin(s.database_url, a.email, a.name, a.base_url, a.lang)
            print("The second platform admin was created with no password and no authenticator yet.")
            print("The setup email was sent to that address." if outcome == "sent" else f"The setup email was NOT sent ({outcome}); give them the link over a channel you trust.")
            print("One-time setup link (24 hours, works once). It is shown only now:")
            print(link)
            print("They set a password, then MedBridge asks them to add an authenticator app before anything else.")
            return 0
        if a.confirm != CONFIRM:
            print(f'refusing: add --confirm "{CONFIRM}"', file=sys.stderr)
            return 2
        if a.action == "new-setup-link":
            link = new_setup_link(s.database_url, a.email, a.base_url)
            print("A new one-time setup link (24 hours; any earlier link no longer works). It is shown only now:")
            print(link)
            return 0
        link = create_owner(s.database_url, a.email, a.name, a.base_url)
    except BootstrapError as e:
        print(f"bootstrap: {e}", file=sys.stderr)
        return 3
    print("The first platform admin was created. Open this one-time setup link within 24 hours to set your password,")
    print("then sign in and add your authenticator app. It is shown only now and works once:")
    print(link)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
