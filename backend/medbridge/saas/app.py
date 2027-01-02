"""MedBridge AI SaaS API v2 (M1 foundation). Run: uvicorn medbridge.saas.app:create_app --factory

Two walls on every data request: (1) the API checks membership, workspace permission, MFA
and family/grant scope; (2) PostgreSQL RLS, with app.user_id / app.tenant_id / app.roles /
app.aal / app.break_glass set by SET LOCAL inside the request transaction.
"""

from __future__ import annotations

import json
import logging
import time
import uuid
from contextlib import asynccontextmanager
from dataclasses import dataclass

import psycopg
from fastapi import Depends, FastAPI, Header, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from . import client_ip, cookies, fieldcrypt, stepup
from . import flags as m10_flags
from .auth import PLATFORM_TENANT, AuthError, MockMailbox, Principal, make_provider
from .db import CommitAndRaise, DbContext, RequestScope, pool_clear, tx
from .logredact import RedactingFilter  # noqa: F401 - kept importable from app (P5.S moved it)
from .logredact import install as _install_log_redaction
from .settings import SaasSettings, get_saas_settings

WORKSPACES = ("patient", "family", "doctor", "admin")
FAMILY_SCOPES = {
    "view_summary",
    "view_reports",
    "view_medicines",
    "view_prescriptions",
    "view_appointments",
    "manage_records",
    "manage_medicines",
    "book_appointments",
    "pay",
    "join_consult",
    "receive_notifications",
    "ask_ai_on_behalf",
    "message_doctors",  # Message a Doctor 0062: a family member writes to the person's doctors only with this
}
CONSENT_PURPOSES = {"health_record_storage", "family_sharing", "telemedicine_consult"}
NOTICE_VERSION = "2026-12-m1"  # English notices (unchanged); other languages: see notice_version()
AI_NOTICE_MARK = "AI-written, not medically or legally reviewed"


class Problem(CommitAndRaise):
    def __init__(self, status: int, code: str, message: str = ""):
        self.status, self.code, self.message = status, code, message or code


@dataclass(frozen=True)
class Ctx:
    p: Principal
    tenant_id: str
    roles: tuple[str, ...]
    mfa_required: bool
    break_glass: str = ""

    def db(self) -> DbContext:
        return DbContext(user_id=self.p.user_id, tenant_id=self.tenant_id, roles=self.roles, aal=self.p.aal, break_glass=self.break_glass)


# ---------------- request models ----------------
class OtpStart(BaseModel):
    email: str = Field(max_length=254)


class OtpVerify(BaseModel):
    challenge_id: str = Field(max_length=64)
    code: str = Field(max_length=12)
    device_label: str = Field(default="Browser", max_length=80)


class CodeIn(BaseModel):
    code: str = Field(max_length=12)


class ConsentIn(BaseModel):
    patient_id: uuid.UUID
    purpose: str
    scopes: list[str] = []
    language: str = "en"
    tenant_id: uuid.UUID | None = None


class FamilyInvite(BaseModel):
    patient_id: uuid.UUID
    member_email: str = Field(max_length=254)
    relationship: str = Field(max_length=40)
    scopes: list[str]
    is_nri: bool = False


class ScopesIn(BaseModel):
    scopes: list[str]


class BreakGlassIn(BaseModel):
    patient_id: uuid.UUID
    reason: str = Field(min_length=20, max_length=500)


def _uuid(v: str) -> str:
    try:
        return str(uuid.UUID(v))
    except (ValueError, TypeError) as e:
        raise Problem(404, "not_found") from e


def create_app(settings: SaasSettings | None = None, mailbox: MockMailbox | None = None, _tester: dict | None = None) -> FastAPI:
    s = settings or get_saas_settings()
    # M10 Phase 3: feature flags (all OFF by default) and the account email sender. A bad flag stops the start.
    # Named testers (0071, testers.py): `_tester` builds the tester app beside the normal one (tester flags, every CA-1
    # area shown, the normal app's provider and mailer). Only create_app itself passes it.
    from . import testers as named_testers

    tester_mode = _tester is not None
    base_flags = m10_flags.load(s.env)
    testers_master = named_testers.master_on()
    flags = _tester["flags"] if tester_mode else base_flags
    # CA-1 (WS6): clinical approvals per area; a value that does not match the reviewed files stops the start
    from . import clinical_gate

    clinical_approvals = clinical_gate.load()
    base_clinical_public = clinical_approvals.public()
    if tester_mode:
        clinical_approvals = _tester["approvals"]
    clearance = None
    if s.env == "prod" and s.auth_provider == "local":
        # PROD-B1: MedBridge's own sign-in on production only with every safeguard on (prod_guard.py).
        import os

        from . import prod_guard

        clearance = prod_guard.require(s, flags, os.environ)
    provider = _tester["provider"] if tester_mode else make_provider(s, mailbox, clearance)
    from . import verification

    # D5 (owner decision, off): the six MedBridge Verification Clinic accounts, read-only, production only.
    verify_on = s.env == "prod" and flags.verification_accounts
    from .mailer import Mailer

    mailer = _tester["mailer"] if tester_mode else Mailer(flags, s.env)
    if not tester_mode:  # the normal app installs the log redaction once
        for h in logging.getLogger().handlers + logging.getLogger("medbridge").handlers:
            h.addFilter(RedactingFilter())
        logging.getLogger("medbridge").addFilter(RedactingFilter())
    _install_log_redaction()  # P5.S row 10.22: every record, any logger or handler, redacted at creation
    # M9 (tracker 11): the API schema and docs only on local dev/test servers, never on review or prod.
    local_docs = s.env in ("dev", "test")  # "local" removed in RC: SaasSettings (frozen) refuses any env outside ENVIRONMENTS
    # M9 revoke (0024): a database restored from a backup is sealed until scripts/review-replay.sh has
    # replayed every deletion and revocation since that backup. Open is final for this process (a new
    # database means a new deploy); sealed or unknown is checked again on the next request.
    gate = {"open": False}
    synthetic = {"problem": None}
    role = {"problem": None}

    def gate_state() -> str:
        """'open', 'sealed', 'synthetic' (prod: the database holds the synthetic seed), 'role' (prod: the
        login role of SAAS_DATABASE_URL is unsafe or not the database owner, prod_guard C10) or 'unknown'
        (database unreachable or not migrated)."""
        if gate["open"]:
            return "open"
        try:
            with tx("mb_auth") as cur:
                if s.env == "prod":
                    from . import prod_guard as _pg

                    role["problem"] = _pg.check_database_role(cur)
                    if role["problem"]:
                        return "role"
                cur.execute("SELECT mb.restore_gate_open() AS open")
                is_open = bool(cur.fetchone()["open"])
                if is_open and s.env == "prod":  # PROD-B1 C8: production never serves the synthetic seed
                    from .prod_guard import synthetic_problem

                    synthetic["problem"] = synthetic_problem(cur, verification.EMAILS if verify_on else ())
                    if synthetic["problem"]:
                        return "synthetic"
                gate["open"] = is_open
        except Exception:  # noqa: BLE001 - fail closed, never leak
            return "unknown"
        return "open" if gate["open"] else "sealed"

    def verification_missing() -> bool:
        try:
            with tx("mb_auth") as cur:
                cur.execute("SELECT count(*) AS n FROM mb.users WHERE id = ANY(%s::uuid[]) AND is_synthetic", (list(verification.USER_IDS),))
                return cur.fetchone()["n"] == 0
        except Exception:  # noqa: BLE001 - database not reachable: the gate fails closed per request
            return False

    def role_refused() -> str | None:
        """prod_guard C10 on a plain connection (no SET ROLE, no schema needed): the refusal text or None. An
        unreachable database does not stop the start (the per-request check fails closed)."""
        import psycopg

        from . import prod_guard as _pg

        try:
            with psycopg.connect(s.database_url, autocommit=True, connect_timeout=15) as conn, conn.cursor() as cur:
                return _pg.check_database_role(cur)
        except psycopg.Error:
            return None

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        if s.env == "prod":
            # C10: never start on Neon's default neondb_owner/neondb or any role that bypasses FORCE RLS
            refused = await run_in_threadpool(role_refused)
            if refused:
                raise RuntimeError(refused)
        # Refuse to start on a sealed database: nothing of a restored backup is served before the replay.
        # An unreachable database does not stop the start (the per-request check below fails closed).
        st = await run_in_threadpool(gate_state)
        if st == "sealed":
            raise RuntimeError(
                "restore_pending: this database was restored from a backup and is sealed; run scripts/review-replay.sh with the newest ledger, then start the API again"
            )
        if st == "synthetic":
            raise RuntimeError(str(synthetic["problem"]))
        if st == "role":
            raise RuntimeError(str(role["problem"]))
        if verify_on and flags.verification_writes:
            # D5 writes: refuse to start once the verification clinic was removed (a stale switch left on)
            gone = await run_in_threadpool(verification_missing)
            if gone:
                raise RuntimeError("PROD_VERIFICATION_WRITES is on but the verification clinic does not exist (removed): set PROD_VERIFICATION_WRITES=off")
        try:
            yield
        finally:
            pool_clear()  # login latency (2026-12-27): no idle database connection outlives the app

    app = FastAPI(
        lifespan=lifespan,
        title="MedBridge AI SaaS API (M1, synthetic data only)",
        version="2.0.0-m1",
        docs_url="/api/v2/docs" if local_docs else None,
        redoc_url=None,
        openapi_url="/openapi.json" if local_docs else None,
    )
    app.state.provider = provider
    app.state.settings = s
    app.state.flags = flags
    app.state.mailer = mailer

    @app.exception_handler(Problem)
    async def _problem(_: Request, e: Problem):
        # P5.L: a refusal may name a safe id (the file already in the library), never content
        return JSONResponse({"error": e.code, "message": e.message, **(getattr(e, "extra", None) or {})}, status_code=e.status)

    def _protected_refused(request: Request) -> None:
        route = getattr(request.scope.get("route"), "path", "") or ""
        with tx("mb_auth") as cur:
            cur.execute(
                "INSERT INTO mb.audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, outcome, details) VALUES (%s, NULL, 'protected.refused', 'route', NULL, 'denied', %s::jsonb)",
                (PLATFORM_TENANT, json.dumps({"route": route[:120], "method": request.method})),
            )

    @app.exception_handler(psycopg.errors.RaiseException)
    async def _db_refused(request: Request, e: psycopg.errors.RaiseException):
        """GAPS (b): a write the owner-id lock refused in the database (0058, 0070: "protected: ...") on a path that did
        not check first is answered 409 protected_account and audited (outcome denied, the route only, never values).
        Any other database refusal is not handled here and fails as before."""
        if not str(e.diag.message_primary or "").startswith("protected:"):
            raise e
        await run_in_threadpool(_protected_refused, request)
        return JSONResponse({"error": "protected_account", "message": "This account is protected. It can only be changed from the owner's terminal."}, status_code=409)

    @app.exception_handler(AuthError)
    async def _auth(_: Request, e: AuthError):
        return JSONResponse({"error": e.code, "message": e.message}, status_code=e.status)

    @app.exception_handler(cookies.CookieError)
    async def _cookie(_: Request, e: cookies.CookieError):
        return JSONResponse({"error": e.code, "message": e.message}, status_code=e.status)

    @app.middleware("http")
    async def _restore_gate(request: Request, call_next):
        # Registered before _headers, so the security headers (and CORS, added later) wrap this reply too.
        if request.url.path != "/api/v2/health" and request.method != "OPTIONS":
            st = "open" if gate["open"] else await run_in_threadpool(gate_state)
            if st != "open":
                code = {"sealed": "restore_pending", "synthetic": "synthetic_data_refused", "role": "database_role_refused"}.get(st, "database_unavailable")
                return JSONResponse({"error": code, "message": "The service is not open yet. Please try again later."}, status_code=503)
        if flags.professional_onboarding and not flags.onboarding_open and request.url.path.startswith("/api/v2/onboarding"):
            # M14: the onboarding window (SAAS_ONBOARDING_UNTIL) is over while the API keeps running: the
            # applicant routes answer as if the flag were off (platform admins still review in Applications)
            return JSONResponse({"error": "not_found", "message": "not_found"}, status_code=404)
        if verify_on and request.method not in ("GET", "HEAD", "OPTIONS") and request.url.path not in verification.WRITE_ALLOW:
            # D5: a verification session is read-only unless PROD_VERIFICATION_WRITES is on, and then may write
            # only on the allow-list, in the Verification Clinic, until PROD_VERIFICATION_WRITES_UNTIL
            # (verification.write_refusal). Inside _headers, so the refusal carries the headers too.
            auth = request.headers.get("authorization", "")
            if auth.lower().startswith("bearer "):
                try:
                    who = await run_in_threadpool(provider.authenticate, auth[7:].strip())
                except Exception:  # noqa: BLE001 - not signed in: the route answers 401 itself
                    who = None
                if who is not None and verification.is_verification(who.email):
                    no = verification.write_refusal(flags, request.method, request.url.path, request.headers.get("x-mb-tenant", ""))
                    if no:
                        return JSONResponse({"error": no[0], "message": no[1]}, status_code=403)
        return await call_next(request)

    @app.middleware("http")
    async def _headers(request: Request, call_next):
        resp = await call_next(request)
        resp.headers["Cache-Control"] = "no-store"
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["X-Frame-Options"] = "DENY"
        resp.headers["Referrer-Policy"] = "no-referrer"
        if not local_docs:  # M9: HTTPS-only deployments (review, prod) also pin HTTPS for the API origin
            resp.headers["Strict-Transport-Security"] = "max-age=31536000"
        # a page that sets its own stricter-for-its-purpose CSP keeps it (review enrolment page)
        resp.headers.setdefault("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
        if s.robots_noindex:
            resp.headers["X-Robots-Tag"] = "noindex, nofollow"
        return resp

    if s.allowed_origins:
        # Added after the header middleware, so it runs first: preflights are answered here. Only the
        # listed origins, with credentials (the refresh cookie on /api/v2/auth), never "*".
        from fastapi.middleware.cors import CORSMiddleware

        app.add_middleware(
            CORSMiddleware,
            allow_origins=list(s.allowed_origins),
            allow_credentials=True,
            # UAT QA D6: PATCH was missing, so a cross-origin browser refused every PATCH at the preflight
            # (doctor messaging settings, record folder rename, document edit: "We couldn't reach MedBridge").
            allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
            # Every header the web app sends. M9: Idempotency-Key (book, rebook, refund) was missing, so a
            # cross-origin browser refused those POSTs at the preflight ("Failed to fetch"). The list is
            # checked against the frontend sources by tests_saas/test_m9_cors_frontend.py.
            # WS4: X-MB-Meta (record upload details) and X-MB-Query (record search words) from records/api.ts were
            # missing, so a cross-origin upload or search failed at the preflight ("We couldn't reach MedBridge").
            allow_headers=["Authorization", "Content-Type", "X-MB-Tenant", "X-MB-Break-Glass", cookies.CSRF_HEADER, "Idempotency-Key", "X-MB-Meta", "X-MB-Query"],
            max_age=600,
        )

    def origin_ok(request: Request) -> None:
        """Defence in depth for cookie-carrying calls: a browser Origin must be on the allow-list (or,
        with no allow-list, be the API's own origin). A missing Origin passes here (the CSRF header is
        the control); the CSRF bootstrap (/auth/session) requires one."""
        if not cookies.origin_allowed(s, request, required=False):
            raise Problem(403, "origin_not_allowed", "This site may not call the API.")

    @app.get("/api/v2/emergency/service")
    def emergency_service():
        """UAT 2026-12-19 (owner item 5): the configured service country and its emergency numbers, for the
        emergency line of the staff workspaces. Public facts (data/emergency.json), no sign-in, no person."""
        from . import emergency as _em

        c = _em.service_country()
        return {"country": c, "numbers": _em.numbers(c), "source": "service"}

    @app.get("/api/v2/emergency/detect")
    def emergency_detect(request: Request):
        """M16 UAT-02 (owner, 2026-12-24): a SUGGESTED country for the emergency numbers, from the edge's
        CF-IPCountry request header (Cloudflare's country of the caller's IP; never GPS, never stored, nothing
        logged). Only a country of data/emergency.json counts, and never when the request came through the web
        site's /api/* rewrite (client_ip.ViaRewrite): the edge then saw Render's outbound address, so its country
        says nothing about the visitor. The browser asks the person to confirm or change it before any number is
        shown; with no answer here it falls back to the browser time zone hint, else asks the person to choose."""
        from . import emergency as _em

        raw = (request.headers.get("cf-ipcountry") or "").strip().upper()
        raw = raw if len(raw) == 2 and raw.isalpha() else ""  # exactly an ISO 3166 alpha-2 code, never a cut-down value
        via = getattr(ip_of(request), "via_rewrite", False)
        c = raw if raw and not via and raw in _em.table()["countries"] else None
        return {"country": c, "source": "edge" if c else None}

    @app.get("/api/v2/health")
    def health():
        """Cheap liveness + database read for the host's health check. Writes nothing, no auth."""
        try:
            with tx("mb_auth") as cur:
                cur.execute("SELECT 1 AS ok")
                ok = cur.fetchone()["ok"] == 1
        except Exception:  # noqa: BLE001 - report, never leak
            ok = False
        if ok and gate_state() == "role":  # C10: never served on an unsafe database role (names nothing)
            return JSONResponse({"status": "refused", "env": s.env, "database": "role_refused"}, status_code=503)
        if ok and gate_state() != "open":  # M9 revoke: a sealed restored database is not healthy yet
            return JSONResponse({"status": "restore_pending", "env": s.env, "database": "sealed"}, status_code=503)
        body = {"status": "ok" if ok else "degraded", "env": s.env, "database": "ok" if ok else "unavailable"}
        return JSONResponse(body, status_code=200 if ok else 503)

    def name_of(pid, blob) -> str:
        return fieldcrypt.open_lenient(s, "patients.display_name_enc", str(pid), blob, "patient")[0]  # M10 final: an older row reads blank, never a 500

    def notice_version(cur, purpose: str, lang: str) -> str:
        """The version of the notice the person was shown: the newest one for that language."""
        cur.execute("SELECT max(version) AS v FROM consent_notices WHERE purpose = %s AND language = %s", (purpose, lang))
        return (cur.fetchone() or {}).get("v") or NOTICE_VERSION

    def ip_of(request: Request) -> str:
        return client_ip.of(request, s)

    def principal(authorization: str = Header(default="")) -> Principal:
        if not authorization.lower().startswith("bearer "):
            raise Problem(401, "unauthenticated")
        p = provider.authenticate(authorization[7:].strip())
        if tester_mode and not named_testers.tester_access(testers_master, p.user_id, p.aal):
            # the tester app re-checks every request: access revoked or expired since the dispatcher's cached answer
            raise Problem(403, "tester_access_ended", "Tester access has ended. Please reload the page.")
        return p

    def context(p: Principal = Depends(principal), x_mb_tenant: str = Header(default=""), x_mb_break_glass: str = Header(default="")) -> Ctx:
        tenant = _uuid(x_mb_tenant) if x_mb_tenant else PLATFORM_TENANT
        with tx("mb_auth") as cur:  # membership lookup before the RLS context exists
            cur.execute(
                "SELECT m.role_code, r.requires_mfa, t.is_demo, t.is_synthetic, t.status::text AS tenant_status FROM memberships m JOIN roles r ON r.code = m.role_code JOIN tenants t ON t.id = %s"
                " WHERE m.user_id = %s AND m.status = 'active' AND (m.tenant_id = %s OR (m.scope = 'subtree' AND m.tenant_id = t.parent_tenant_id))",
                (tenant, p.user_id, tenant),
            )
            rows = cur.fetchall()
            cur.execute("SELECT bool_or(r.requires_mfa) AS need FROM memberships m JOIN roles r ON r.code = m.role_code WHERE m.user_id = %s AND m.status = 'active'", (p.user_id,))
            need = bool(cur.fetchone()["need"])
            notice = s.env == "prod" and pilot.notice_required(cur, p.user_id)  # M15: the pilot notice comes first
        if notice:
            raise Problem(403, "pilot_notice_required", "Please read and accept the pilot notice first.")
        if not rows:
            raise Problem(403, "not_a_member", "You are not a member of this organisation.")
        if any(r["tenant_status"] != "active" for r in rows):  # M4: a suspended organisation is closed to its members
            raise Problem(403, "tenant_suspended", "This organisation is suspended. Please contact the MedBridge team.")
        if any(r["is_demo"] for r in rows) != (s.env == "demo"):
            raise Problem(403, "environment_mismatch")
        if verify_on and verification.is_verification(p.email):
            # D5: a verification session stays in the verification tenant (verification.context_allowed).
            if not verification.context_allowed(tenant, rows):
                raise Problem(403, "environment_mismatch")
        # M2: synthetic tenants never in prod; real tenants only in prod (no mixing).
        elif any(bool(r["is_synthetic"]) != (s.env != "prod") for r in rows):
            raise Problem(403, "environment_mismatch")
        bg = _uuid(x_mb_break_glass) if x_mb_break_glass else ""
        return Ctx(p, tenant, tuple(sorted({r["role_code"] for r in rows})), need, bg)

    def invitee_context(p: Principal = Depends(principal), x_mb_tenant: str = Header(default=""), x_mb_break_glass: str = Header(default="")) -> Ctx:
        """/me/invitations only: an account that holds no role yet (made from a MedBridge staff invitation) can
        see and accept the clinic's member invitation, which gives it the role. Anyone with a role goes
        through context() exactly as before."""
        with tx("mb_auth") as cur:
            cur.execute("SELECT 1 FROM memberships WHERE user_id = %s AND status = 'active' LIMIT 1", (p.user_id,))
            has_role = cur.fetchone() is not None
            notice = not has_role and s.env == "prod" and pilot.notice_required(cur, p.user_id)
        if has_role:
            return context(p, x_mb_tenant, x_mb_break_glass)
        if notice:
            raise Problem(403, "pilot_notice_required", "Please read and accept the pilot notice first.")
        return Ctx(p, PLATFORM_TENANT, (), False)

    def fresh_identity(c: Ctx, action: str) -> None:
        """M10 (FR-19): consent changes and exports need a fresh identity check (stepup.py)."""
        stepup.require(provider, c.p, s.step_up_window_s, action)

    def require_mfa(c: Ctx) -> None:
        if c.mfa_required and c.p.aal != "aal2":
            raise Problem(403, "mfa_required", "Please finish two-step sign-in first.")

    def can(cur, c: Ctx, perm: str) -> str | None:
        cur.execute("SELECT qualifier FROM role_permissions WHERE permission_code = %s AND role_code = ANY(%s) ORDER BY qualifier = 'Y' DESC LIMIT 1", (perm, list(c.roles)))
        r = cur.fetchone()
        return r["qualifier"] if r else None

    def need(cur, c: Ctx, perm: str) -> str:
        q = can(cur, c, perm)
        if not q:
            audit(cur, c, f"{perm}.denied", "permission", perm, outcome="denied")
            raise Problem(403, "forbidden", "You do not have access to this.")
        return q

    def audit(cur, c: Ctx, action: str, entity_type: str, entity_id: str | None, patient_id: str | None = None, outcome: str = "success", details: dict | None = None) -> None:
        cur.execute(
            "INSERT INTO audit_log (tenant_id, actor_user_id, actor_roles, action, entity_type, entity_id, patient_id, break_glass_id, outcome, details)"
            " VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s::jsonb)",
            (c.tenant_id, c.p.user_id, ",".join(c.roles), action, entity_type, entity_id, patient_id, c.break_glass or None, outcome, json.dumps(details or {})),
        )

    def patient_or_404(cur, c: Ctx, pid: str) -> None:
        """A patient the caller has no relation to looks exactly like one that does not exist."""
        cur.execute(
            "SELECT is_owner(%s) OR EXISTS (SELECT 1 FROM family_links f WHERE f.patient_id = %s AND f.member_user_id = ctx_user() AND f.status = 'active')"
            " OR EXISTS (SELECT 1 FROM access_grants g WHERE g.patient_id = %s AND g.grantee_user_id = ctx_user() AND g.tenant_id = ctx_tenant() AND g.status = 'active')"
            " OR break_glass_ok(%s) AS rel",
            (pid, pid, pid, pid),
        )
        if not cur.fetchone()["rel"]:
            audit(cur, c, "patient.read", "patient", pid, pid, outcome="denied")
            raise Problem(404, "not_found")

    # ---------------- auth ----------------
    def no_email_codes_on_review() -> None:
        # review has no mail delivery: the only sign-in there is password + authenticator (review.py).
        # PROD-B1: production neither (these codes go to the in-process dev mailbox, and an unknown address
        # would become an account): production signs in through accounts.py and passkeys/Google (flags).
        if s.env in ("review", "prod"):
            raise Problem(404, "not_found")

    @app.post("/api/v2/auth/otp/start")
    def otp_start(body: OtpStart, request: Request):
        no_email_codes_on_review()
        return provider.start_otp(body.email, ip_of(request))

    @app.post("/api/v2/auth/otp/verify")
    def otp_verify(body: OtpVerify, request: Request):
        no_email_codes_on_review()
        return cookies.token_response(s, provider.verify_otp(body.challenge_id, body.code, ip_of(request), body.device_label))

    @app.post("/api/v2/auth/refresh")
    def refresh(request: Request):
        """S7: refresh token only from the httpOnly cookie, and only with the CSRF header."""
        origin_ok(request)
        try:
            return cookies.token_response(s, provider.refresh(cookies.refresh_from(s, request)))
        except AuthError as e:
            # the session is over: tell the browser to drop the cookies too
            return cookies.clear(s, JSONResponse({"error": e.code, "message": e.message}, status_code=e.status))

    @app.post("/api/v2/auth/resume")
    def resume(request: Request):
        """Login latency (2026-12-27): /auth/session and /auth/refresh in one call after a page load, with the
        same controls. The Origin check is the strict one of /auth/session (a missing or foreign Origin is
        refused); /auth/session hands the CSRF value to exactly such a request, so a caller that passes here
        could always make both calls, and one that fails here could make neither. The refresh token still comes
        only from the httpOnly cookie, rotates as on /auth/refresh (reuse detection, idle and absolute limits),
        and a refused resume clears the cookies the same way. The answer adds `me` (GET /me for the new token)."""
        cookies.csrf_bootstrap(s, request)  # strict Origin check, and a refresh cookie must be there (raises)
        raw = request.cookies.get(cookies.REFRESH_COOKIE, "")
        try:
            out = provider.refresh(raw)
        except AuthError as e:
            return cookies.clear(s, JSONResponse({"error": e.code, "message": e.message}, status_code=e.status))
        me_now = me_for_tokens(out)
        if me_now is not None:
            out = {**out, "me": me_now}
        return cookies.token_response(s, out)

    @app.post("/api/v2/auth/session")
    def session_bootstrap(request: Request):
        """M9 DEC-7: after a page reload the web app has no CSRF value (memory only). This returns the
        value for the refresh cookie the browser holds, only to an allow-listed Origin (a missing Origin
        is refused), and nothing else: no token, no user. The page then calls /auth/refresh with it."""
        return {"csrf_token": cookies.csrf_bootstrap(s, request)}

    @app.post("/api/v2/auth/mfa/enrol")
    def mfa_enrol(p: Principal = Depends(principal)):
        # M10 (FR-19): adding an authenticator is a factor change and needs a fresh identity check, except
        # a staff account's first factor (it cannot reach anything before it has one).
        with tx("mb_auth") as cur:
            cur.execute(
                "SELECT coalesce(bool_or(r.requires_mfa), false) AS staff FROM memberships m JOIN roles r ON r.code = m.role_code WHERE m.user_id = %s AND m.status = 'active'",
                (p.user_id,),
            )
            staff = bool(cur.fetchone()["staff"])
            cur.execute(
                "SELECT (SELECT count(*) FROM mb_auth.totp_factors WHERE user_id = %s AND confirmed_at IS NOT NULL)"
                " + (SELECT count(*) FROM mb_auth.webauthn_credentials WHERE user_id = %s AND revoked_at IS NULL) AS n",
                (p.user_id, p.user_id),
            )
            has_factor = cur.fetchone()["n"] > 0
        if not (staff and not has_factor):
            stepup.require(provider, p, s.step_up_window_s, "mfa.enrol")
        return provider.mfa_enrol(p)

    @app.post("/api/v2/auth/mfa/verify")
    def mfa_verify(body: CodeIn, p: Principal = Depends(principal)):
        return cookies.token_response(s, provider.mfa_verify(p, body.code))

    @app.post("/api/v2/auth/logout")
    def logout(request: Request, authorization: str = Header(default="")):
        """Ends the session server-side and clears both cookies. M9 DEC-7: works with the access token,
        or with the refresh cookie + CSRF header alone (an expired access token, a reloaded page), so a
        sign-out can never leave a session that a reload would bring back."""
        origin_ok(request)
        ended = False
        if authorization.lower().startswith("bearer "):
            try:
                provider.logout(provider.authenticate(authorization[7:].strip()))
                ended = True
            except AuthError:
                pass
        if request.cookies.get(cookies.REFRESH_COOKIE):
            try:
                ended = provider.logout_refresh(cookies.refresh_from(s, request)) or ended
            except cookies.CookieError:
                pass
        if not ended:
            return cookies.clear(s, JSONResponse({"error": "unauthenticated", "message": "unauthenticated"}, status_code=401))
        return cookies.clear(s, JSONResponse({"ok": True}))

    def recent_identity(p: Principal, action: str) -> None:
        """M9 DEC-7: account and security changes need the same fresh identity check as an irreversible
        delete: a code entered for this session within the step-up window (5 minutes), either at
        sign-in (mfa_at) or through /auth/reauth (reauth_at). A page reload does not refresh it."""
        last = max(p.reauth_at or 0.0, p.mfa_at or 0.0)
        if not last or time.time() - last > s.step_up_window_s:
            with tx("mb_auth") as cur:
                provider._audit(cur, action, p.user_id, "denied", {"reason": "step_up_required"})  # type: ignore[attr-defined]
            raise Problem(403, "step_up_required", "Please confirm it is you again first.")

    @app.get("/api/v2/devices")
    def devices(p: Principal = Depends(principal)):
        return {"items": provider.devices(p)}

    @app.post("/api/v2/devices/{device_id}/revoke")
    def revoke_device(device_id: str, p: Principal = Depends(principal)):
        recent_identity(p, "device.revoke")
        provider.revoke_device(p, _uuid(device_id))
        return {"ok": True}

    @app.post("/api/v2/auth/sessions/revoke-others")
    def revoke_other_sessions(p: Principal = Depends(principal)):
        """M9 DEC-7: sign out everywhere else. Every other session of this person ends at once (their
        access tokens stop working on the next call, their refresh cookies are refused)."""
        recent_identity(p, "session.revoke_others")
        return {"ok": True, "revoked": provider.revoke_other_sessions(p)}

    if s.env in ("dev", "test"):

        @app.get("/api/v2/dev/mailbox")
        def dev_mailbox(email: str):
            m = provider.mailbox.latest(email)  # type: ignore[attr-defined]
            if not m:
                raise Problem(404, "not_found")
            return {"subject": m["subject"], "code": m["code"], "note": "Dev mailbox. Test environments only."}

    # ---------------- me and workspaces ----------------
    @app.get("/api/v2/me")
    def me(p: Principal = Depends(principal)):
        return me_payload(p)

    def me_for_tokens(out: dict) -> dict | None:
        """Login latency (2026-12-27): what GET /me would answer for a token response that was just issued, so
        the web app needs no separate GET /me after a sign-in or a resume. The access token is checked exactly as
        GET /me checks it (provider.authenticate). Only for a finished sign-in (no authenticator step left)."""
        if out.get("mfa") not in ("done", "not_required") or not out.get("access_token"):
            return None
        return me_payload(provider.authenticate(str(out["access_token"])))

    app.state.me_for_tokens = me_for_tokens

    def me_payload(p: Principal) -> dict:
        with tx("mb_app", DbContext(user_id=p.user_id, tenant_id=PLATFORM_TENANT)) as cur:
            cur.execute(
                "SELECT m.tenant_id, t.name AS tenant_name, t.kind, m.role_code, m.scope, r.requires_mfa FROM memberships m JOIN roles r ON r.code = m.role_code"
                " JOIN LATERAL (SELECT name, kind FROM tenants WHERE id = m.tenant_id) t ON true WHERE m.user_id = %s AND m.status = 'active' ORDER BY 1, 4",
                (p.user_id,),
            )
            ms = cur.fetchall()
            cur.execute(
                "SELECT DISTINCT rp.permission_code FROM role_permissions rp JOIN memberships m ON m.role_code = rp.role_code WHERE m.user_id = %s AND m.status = 'active' AND rp.permission_code LIKE 'workspace.%%'",
                (p.user_id,),
            )
            ws = sorted(r["permission_code"].split(".")[1] for r in cur.fetchall())
            cur.execute("SELECT display_name FROM users WHERE id = %s", (p.user_id,))
            name = cur.fetchone()["display_name"]
            # P3 (assessment section 6, item 2): the person's own roles paused by their clinic, so the workspace list can
            # say "Paused for this role" instead of the role silently missing. Names only; it opens nothing (memberships
            # and workspaces above stay active-only, and the server still checks every request). The clinic's name shows only where
            # the tenant row is still readable to this person (tenants RLS); otherwise it is empty.
            cur.execute(
                "SELECT coalesce(t.name, '') AS tenant_name, m.role_code FROM memberships m LEFT JOIN LATERAL (SELECT name FROM tenants WHERE id = m.tenant_id) t ON true"
                " WHERE m.user_id = %s AND m.status = 'suspended' AND m.role_code IN ('patient','family_member','doctor','tenant_admin') ORDER BY 1, 2",
                (p.user_id,),
            )
            paused = cur.fetchall()
        mfa_needed = any(m["requires_mfa"] for m in ms)
        return {
            "user_id": p.user_id,
            "display_name": name,
            "aal": p.aal,
            "mfa_required": mfa_needed,
            "mfa_satisfied": (not mfa_needed) or p.aal == "aal2",
            "workspaces": ws,
            "memberships": [{"tenant_id": str(m["tenant_id"]), "tenant_name": m["tenant_name"], "tenant_kind": m["kind"], "role": m["role_code"], "scope": m["scope"]} for m in ms],
            "suspended_roles": [{"tenant_name": r["tenant_name"], "role": r["role_code"]} for r in paused],
            **({"tester": True, "tester_until": named_testers.until(p.user_id)} if tester_mode else {}),
        }

    @app.get("/api/v2/workspaces/{ws}")
    def workspace_home(ws: str, c: Ctx = Depends(context)):
        if ws not in WORKSPACES:
            raise Problem(404, "not_found")
        require_mfa(c)
        with tx("mb_app", c.db()) as cur:
            if not can(cur, c, f"workspace.{ws}"):
                audit(cur, c, f"workspace.{ws}.open", "workspace", ws, outcome="denied")
                raise Problem(403, "no_workspace_access", "You have no access to this workspace.")
            out: dict = {"workspace": ws, "tenant_id": c.tenant_id, "roles": list(c.roles)}
            if ws == "patient":
                cur.execute("SELECT id, display_name_enc, dob FROM patients WHERE is_owner(id) AND status = 'active' ORDER BY created_at")
                out["profiles"] = [{"id": r["id"], "name": name_of(r["id"], r["display_name_enc"]), "dob": r["dob"]} for r in cur.fetchall()]
                cur.execute("SELECT count(*) AS n FROM consents WHERE is_owner(patient_id) AND withdrawn_at IS NULL")
                out["active_consents"] = cur.fetchone()["n"]
            elif ws == "family":
                cur.execute(
                    "SELECT f.id, f.patient_id, f.relationship, f.scopes, f.status, f.is_nri FROM family_links f WHERE f.member_user_id = ctx_user() AND f.status IN ('invited','active') ORDER BY f.created_at"
                )
                out["people"] = cur.fetchall()
            elif ws == "doctor":
                cur.execute(
                    "SELECT g.patient_id, g.scopes, g.valid_until, g.source FROM access_grants g WHERE g.grantee_user_id = ctx_user() AND g.tenant_id = ctx_tenant() AND g.status = 'active' AND now() < g.valid_until AND has_grant(g.patient_id, 'demographics')"
                )
                out["patients"] = cur.fetchall()
            else:
                cur.execute("SELECT id, doctor_name, mode, status, kind, starts_at FROM v_appointments_admin WHERE tenant_id = %s ORDER BY starts_at", (c.tenant_id,))
                out["appointments"] = cur.fetchall()
                cur.execute("SELECT count(*) AS n FROM memberships WHERE tenant_id = %s", (c.tenant_id,))
                out["member_count"] = cur.fetchone()["n"]
            feats = []
            if flags.messaging and ws in ("patient", "doctor"):
                feats.append("messaging")  # Message a Doctor (0062): the web app shows its screens only then
            if flags.credits and ws in ("patient", "family"):
                feats.append("credits")  # P5.C (0064 to 0066): My Credits and Subscription only then
            if feats:
                out["features"] = feats
            audit(cur, c, f"workspace.{ws}.open", "workspace", ws)
            return out

    # ---------------- patients and clinical reads ----------------
    @app.get("/api/v2/patients/{pid}")
    def get_patient(pid: str, c: Ctx = Depends(context)):
        pid = _uuid(pid)
        require_mfa(c)
        with tx("mb_app", c.db()) as cur:
            need(cur, c, "profile.read")
            patient_or_404(cur, c, pid)
            cur.execute("SELECT id, display_name_enc, dob, sex, language FROM patients WHERE id = %s", (pid,))
            row = cur.fetchone()
            if row:
                row["name"] = name_of(row["id"], row.pop("display_name_enc"))
                row = {k: row[k] for k in ("id", "name", "dob", "sex", "language")}
            if not row:
                audit(cur, c, "patient.read", "patient", pid, pid, outcome="denied")
                raise Problem(403, "no_access", "You do not have access to this.")
            audit(cur, c, "patient.read", "patient", pid, pid)
            return row

    def _area(area: str, table_sql: str, perm: str):
        def handler(pid: str, c: Ctx = Depends(context)):
            pid_ = _uuid(pid)
            require_mfa(c)
            with tx("mb_app", c.db()) as cur:
                need(cur, c, perm)
                patient_or_404(cur, c, pid_)
                cur.execute("SELECT can_read(%s, %s) AS ok", (pid_, area))
                if not cur.fetchone()["ok"]:
                    audit(cur, c, f"{area}.read", area, None, pid_, outcome="denied")
                    raise Problem(403, "no_access", "You do not have access to this.")
                cur.execute(table_sql, (pid_,))
                items = cur.fetchall()
                audit(cur, c, "break_glass.read" if c.break_glass else f"{area}.read", area, None, pid_, details={"count": len(items)})
                return {"items": items}

        return handler

    app.get("/api/v2/patients/{pid}/reports")(
        _area("reports", "SELECT id, report_date, lab_name, source FROM reports WHERE patient_id = %s ORDER BY report_date DESC", "reports.read")
    )
    app.get("/api/v2/patients/{pid}/medicines")(_area("medicines", "SELECT id, name_as_written, schedule_text FROM patient_medications WHERE patient_id = %s", "medicines.read"))
    app.get("/api/v2/patients/{pid}/appointments")(
        _area(
            "appointments",
            "SELECT a.id, a.status, a.mode, s.starts_at FROM appointments a JOIN slots s ON s.id = a.slot_id WHERE a.patient_id = %s ORDER BY s.starts_at",
            "appointment.read",
        )
    )

    @app.get("/api/v2/patients/{pid}/access-history")
    def access_history(pid: str, c: Ctx = Depends(context)):
        pid = _uuid(pid)
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT is_owner(%s) AS own", (pid,))
            if not cur.fetchone()["own"]:
                raise Problem(404, "not_found")
            cur.execute(
                "SELECT occurred_at, action, outcome, actor_roles, (actor_user_id = ctx_user()) AS by_me FROM audit_log WHERE patient_id = %s ORDER BY id DESC LIMIT 200",
                (pid,),
            )
            return {"items": cur.fetchall()}

    # ---------------- consents ----------------
    @app.get("/api/v2/consent-notices")
    def notices(language: str = "en"):
        lang = language if language in ("en", "te", "hi") else "en"
        with tx("mb_app") as cur:
            cur.execute(
                "SELECT DISTINCT ON (purpose) version, purpose, language, title, body, ai_written, review_note FROM consent_notices WHERE language = %s ORDER BY purpose, version DESC",
                (lang,),
            )
            items = cur.fetchall()
        note = (
            None
            if lang == "en"
            else f"{AI_NOTICE_MARK}. This Telugu or Hindi notice was written with AI help and is not reviewed by a doctor, a translator or a lawyer yet. The English notice is the reference."
        )
        return {"items": items, "language_note": note}

    @app.get("/api/v2/consents")
    def list_consents(patient_id: str, c: Ctx = Depends(context)):
        pid = _uuid(patient_id)
        with tx("mb_app", c.db()) as cur:
            cur.execute(
                "SELECT id, tenant_id, purpose, scopes, notice_version, language, given_at, withdrawn_at FROM consents WHERE patient_id = %s ORDER BY given_at DESC", (pid,)
            )
            return {"items": cur.fetchall()}

    @app.post("/api/v2/consents", status_code=201)
    def give_consent(body: ConsentIn, c: Ctx = Depends(context)):
        fresh_identity(c, "consent.give")  # M10 step-up: consent change
        if body.purpose not in CONSENT_PURPOSES:
            raise Problem(422, "invalid_purpose")
        if body.purpose == "family_sharing" and not set(body.scopes) <= FAMILY_SCOPES:
            raise Problem(422, "invalid_scope")
        with tx("mb_app", c.db()) as cur:
            need(cur, c, "consent.manage")
            cur.execute("SELECT is_owner(%s) AS own", (str(body.patient_id),))
            if not cur.fetchone()["own"]:
                raise Problem(404, "not_found")
            lang = body.language if body.language in ("en", "te", "hi") else "en"
            version = notice_version(cur, body.purpose, lang)
            cur.execute(
                "INSERT INTO consents (tenant_id, patient_id, given_by_user_id, purpose, scopes, notice_version, language, method) VALUES (%s,%s,ctx_user(),%s,%s,%s,%s,'checkbox') RETURNING id, given_at",
                (str(body.tenant_id or PLATFORM_TENANT), str(body.patient_id), body.purpose, body.scopes, version, lang),
            )
            row = cur.fetchone()
            audit(cur, c, "consent.give", "consent", str(row["id"]), str(body.patient_id), details={"purpose": body.purpose, "scopes": body.scopes, "notice": version})
            return {"id": str(row["id"]), "given_at": row["given_at"], "notice_version": version}

    @app.post("/api/v2/consents/{cid}/withdraw")
    def withdraw(cid: str, c: Ctx = Depends(context)):
        fresh_identity(c, "consent.withdraw")  # M10 step-up: consent change
        cid = _uuid(cid)
        with tx("mb_app", c.db()) as cur:
            need(cur, c, "consent.manage")
            cur.execute("UPDATE consents SET withdrawn_at = now() WHERE id = %s AND withdrawn_at IS NULL AND is_owner(patient_id) RETURNING patient_id", (cid,))
            row = cur.fetchone()
            if not row:
                raise Problem(404, "not_found")
            audit(cur, c, "consent.withdraw", "consent", cid, str(row["patient_id"]))
            return {"ok": True}

    # ---------------- family delegation ----------------
    @app.post("/api/v2/family-links", status_code=201)
    def invite(body: FamilyInvite, c: Ctx = Depends(context)):
        fresh_identity(c, "family.invite")  # M10 step-up: consent change
        if not body.scopes or not set(body.scopes) <= FAMILY_SCOPES:
            raise Problem(422, "invalid_scope")
        member = provider.user_id_for_email(body.member_email)
        with tx("mb_app", c.db()) as cur:
            need(cur, c, "family.link.manage")
            pid = str(body.patient_id)
            cur.execute("SELECT is_owner(%s) AS own", (pid,))
            if not cur.fetchone()["own"]:
                raise Problem(404, "not_found")
            if not member or member == c.p.user_id:
                raise Problem(422, "member_not_found", "We could not find an account with that email. Ask them to sign up first.")
            cur.execute(
                "INSERT INTO consents (tenant_id, patient_id, given_by_user_id, purpose, scopes, notice_version, language, method) VALUES (%s,%s,ctx_user(),'family_sharing',%s,%s,'en','checkbox') RETURNING id",
                (PLATFORM_TENANT, pid, sorted(body.scopes), NOTICE_VERSION),
            )
            consent_id = str(cur.fetchone()["id"])
            cur.execute(
                "INSERT INTO family_links (tenant_id, patient_id, member_user_id, relationship, scopes, is_nri, status, consent_id) VALUES (%s,%s,%s,%s,%s,%s,'invited',%s) RETURNING id",
                (PLATFORM_TENANT, pid, member, body.relationship, sorted(body.scopes), body.is_nri, consent_id),
            )
            lid = str(cur.fetchone()["id"])
            audit(cur, c, "family.invite", "family_link", lid, pid, details={"scopes": sorted(body.scopes)})
            return {"id": lid, "status": "invited", "consent_id": consent_id}

    @app.post("/api/v2/family-links/{lid}/accept")
    def accept(lid: str, c: Ctx = Depends(context)):
        lid = _uuid(lid)
        with tx("mb_app", c.db()) as cur:
            cur.execute("UPDATE family_links SET status = 'active' WHERE id = %s AND member_user_id = ctx_user() AND status = 'invited' RETURNING patient_id", (lid,))
            row = cur.fetchone()
            if not row:
                raise Problem(404, "not_found")
            audit(cur, c, "family.accept", "family_link", lid, str(row["patient_id"]))
            return {"ok": True, "status": "active"}

    @app.post("/api/v2/family-links/{lid}/scopes")
    def change_scopes(lid: str, body: ScopesIn, c: Ctx = Depends(context)):
        fresh_identity(c, "family.scopes")  # M10 step-up: consent change
        lid = _uuid(lid)
        if not body.scopes or not set(body.scopes) <= FAMILY_SCOPES:
            raise Problem(422, "invalid_scope")
        with tx("mb_app", c.db()) as cur:
            need(cur, c, "family.link.manage")
            cur.execute("SELECT patient_id, consent_id, scopes FROM family_links WHERE id = %s AND is_owner(patient_id) AND status IN ('invited','active')", (lid,))
            link = cur.fetchone()
            if not link:
                raise Problem(404, "not_found")
            new = sorted(body.scopes)
            # a new consent records exactly the new scopes; the old one is withdrawn after the switch
            cur.execute(
                "INSERT INTO consents (tenant_id, patient_id, given_by_user_id, purpose, scopes, notice_version, language, method) VALUES (%s,%s,ctx_user(),'family_sharing',%s,%s,'en','checkbox') RETURNING id",
                (PLATFORM_TENANT, str(link["patient_id"]), new, NOTICE_VERSION),
            )
            new_consent = str(cur.fetchone()["id"])
            cur.execute("UPDATE family_links SET scopes = %s, consent_id = %s WHERE id = %s", (new, new_consent, lid))
            cur.execute("UPDATE consents SET withdrawn_at = now() WHERE id = %s AND withdrawn_at IS NULL", (str(link["consent_id"]),))
            audit(cur, c, "family.scopes", "family_link", lid, str(link["patient_id"]), details={"from": list(link["scopes"]), "to": new})
            return {"ok": True, "scopes": new}

    @app.post("/api/v2/family-links/{lid}/revoke")
    def revoke_link(lid: str, c: Ctx = Depends(context)):
        fresh_identity(c, "family.revoke")  # M10 step-up: consent change
        lid = _uuid(lid)
        with tx("mb_app", c.db()) as cur:
            cur.execute(
                "UPDATE family_links SET status = 'revoked', revoked_at = now() WHERE id = %s AND (is_owner(patient_id) OR member_user_id = ctx_user()) AND status IN ('invited','active') RETURNING patient_id",
                (lid,),
            )
            row = cur.fetchone()
            if not row:
                raise Problem(404, "not_found")
            audit(cur, c, "family.revoke", "family_link", lid, str(row["patient_id"]))
            return {"ok": True}

    # ---------------- doctor grants ----------------
    @app.post("/api/v2/grants/{gid}/revoke")
    def revoke_grant(gid: str, c: Ctx = Depends(context)):
        fresh_identity(c, "grant.revoke")  # M10 step-up: consent change
        gid = _uuid(gid)
        with tx("mb_app", c.db()) as cur:
            cur.execute(
                "UPDATE access_grants SET status = 'revoked', revoked_at = now() WHERE id = %s AND is_owner(patient_id) AND status IN ('pending','active') RETURNING patient_id",
                (gid,),
            )
            row = cur.fetchone()
            if not row:
                raise Problem(404, "not_found")
            audit(cur, c, "grant.revoke", "access_grant", gid, str(row["patient_id"]))
            return {"ok": True}

    # ---------------- break-glass (architecture.md 7.4) ----------------
    def step_up(c: Ctx) -> None:
        require_mfa(c)
        if c.p.aal != "aal2" or not c.p.mfa_at or time.time() - c.p.mfa_at > s.step_up_window_s:
            raise Problem(403, "step_up_required", "Please enter your authenticator code again.")

    @app.post("/api/v2/break-glass", status_code=201)
    def bg_request(body: BreakGlassIn, c: Ctx = Depends(context)):
        step_up(c)
        with tx("mb_app", c.db()) as cur:
            need(cur, c, "break_glass.request")
            cur.execute(
                "INSERT INTO break_glass_sessions (tenant_id, patient_id, requester_user_id, reason) VALUES (%s,%s,ctx_user(),%s) RETURNING id",
                (PLATFORM_TENANT, str(body.patient_id), body.reason),
            )
            bid = str(cur.fetchone()["id"])
            audit(cur, c, "break_glass.request", "break_glass", bid, str(body.patient_id))
            return {"id": bid, "status": "awaiting_second_approver"}

    @app.post("/api/v2/break-glass/{bid}/approve")
    def bg_approve(bid: str, c: Ctx = Depends(context)):
        bid = _uuid(bid)
        step_up(c)
        with tx("mb_app", c.db()) as cur:
            need(cur, c, "break_glass.request")
            cur.execute("SELECT requester_user_id, patient_id, approved_at, refused_at FROM break_glass_sessions WHERE id = %s", (bid,))
            row = cur.fetchone()
            if not row or row["approved_at"]:
                raise Problem(404, "not_found")
            if row["refused_at"]:  # M10 final (gap 3): the patient refused; the database trigger refuses it too
                audit(cur, c, "break_glass.approve", "break_glass", bid, str(row["patient_id"]), outcome="denied", details={"reason": "refused_by_patient"})
                raise Problem(409, "refused_by_patient", "The patient refused this emergency access request, so it cannot be approved.")
            if str(row["requester_user_id"]) == c.p.user_id:
                audit(cur, c, "break_glass.approve", "break_glass", bid, str(row["patient_id"]), outcome="denied")
                raise Problem(403, "second_approver_required", "A different admin must approve.")
            cur.execute(
                "UPDATE break_glass_sessions SET approver_user_id = ctx_user(), approved_at = now(), expires_at = now() + interval '60 minutes' WHERE id = %s RETURNING expires_at",
                (bid,),
            )
            exp = cur.fetchone()["expires_at"]
            audit(cur, c, "break_glass.approve", "break_glass", bid, str(row["patient_id"]))
            # Patient notification is Simulated in M1: recorded here, delivered by the M2 notifier.
            return {"ok": True, "expires_at": exp}

    # ---------------- D5 verification clinic (production, PROD_VERIFICATION_ACCOUNTS=on only) ----------------
    if verify_on:
        app.include_router(verification.router(provider, s))

    # ---------------- review environment (hardening; M3 prep design) ----------------
    if s.env == "review":
        from . import review

        app.include_router(review.router(provider, s))
        from . import review_farah  # single-use, doctor-only enrolment for Dr Farah (404 unless REVIEW_ENROL_FARAH is open)

        app.include_router(review_farah.router(provider, s))

    # ---------------- clinical workspace (M2) ----------------
    # M10 track RX (rxnotify): prescription notices, email link, verification, delivery status
    from . import clinical, rxnotify

    rxn = rxnotify.register(
        app, rxnotify.Helpers(s=s, flags=flags, mailer=mailer, provider=provider, context=context, require_mfa=require_mfa, audit=audit, fresh=fresh_identity, ip_of=ip_of)
    )
    app.state.rxnotify = rxn
    clinical.register(
        app,
        clinical.Helpers(
            s=s,
            context=context,
            require_mfa=require_mfa,
            need=need,
            audit=audit,
            patient_or_404=patient_or_404,
            step_up=step_up,
            rx_patient_notify=flags.rx_patient_notify,
            after_sign=rxn.after_sign,
        ),
    )

    # ---------------- clinic and admin workspace (M4) ----------------
    from . import admin

    hooks: dict = {}  # M15: filled once accounts.register has run (the Resend path of Members, Invite)

    def member_email(*a, **k):
        acct_hooks = hooks.get("acct")
        return acct_hooks.member_invite(*a, **k) if acct_hooks and acct_hooks.member_invite else None

    admin.register(
        app,
        admin.Helpers(
            s=s,
            context=context,
            require_mfa=require_mfa,
            audit=audit,
            step_up=step_up,
            invitee=invitee_context,
            member_email=member_email,
            email_sending=admin.email_sending_status(flags.email_sender, flags.email_from),
        ),
    )

    # ---------------- patient and family workspace (M5) ----------------
    from . import patient

    patient_helpers = patient.Helpers(
        s=s,
        context=context,
        audit=audit,
        fresh=fresh_identity,
        booking_env=lambda email: verification.booking_env(s.env, flags, email) if verify_on else s.env,
        who=principal,
        connected_history=flags.connected_history,
    )
    patient.register(app, patient_helpers)

    # ---------------- provider adapters / integrations (M6) ----------------
    from . import integrations_api

    integrations_api.register(app, integrations_api.Helpers(s=s, context=context, require_mfa=require_mfa, audit=audit, patient_or_404=patient_or_404, fresh=fresh_identity))

    # ---------------- M9 restore of the v1.1.1 patient features ----------------
    from . import restore

    restore.register(app, restore.Helpers(s=s, context=context, audit=audit, require_mfa=require_mfa, step_up=step_up, provider=provider))

    # ---------------- M10 Phase 3: accounts, Google, passkeys (flags), scheduling integrations ----------------
    from . import accounts, scheduling

    acct = accounts.register(app, accounts.Helpers(s=s, flags=flags, provider=provider, mailer=mailer, context=context, principal=principal, step_up=step_up, audit=audit))
    sched = scheduling.register(app, scheduling.Helpers(s=s, flags=flags, provider=provider, mailer=mailer, context=context, require_mfa=require_mfa))
    patient_helpers.sched = sched
    hooks["acct"] = acct

    # ---------------- M12: Work with Us / Partner with Us applications (flags, off by default) ----------------
    from . import applications

    applications.register(
        app, applications.Helpers(s=s, flags=flags, provider=provider, context=context, require_mfa=require_mfa, step_up=step_up, audit=audit, approved_invite=acct.approved_invite)
    )

    # ---------------- M13: Google-first doctor and clinic onboarding workspace (flag, off by default) ----------------
    from . import onboarding

    onboarding.register(app, onboarding.Helpers(s=s, flags=flags, provider=provider, principal=principal, is_verification=verification.is_verification))
    from . import onboarding_docs

    onboarding_docs.register(
        app, onboarding_docs.Helpers(s=s, flags=flags, principal=principal, context=context, require_mfa=require_mfa, is_verification=verification.is_verification)
    )

    # ---------------- M15: the invite-only pilot (notice, revoke; flag off by default) ----------------
    from . import pilot

    pilot.register(app, pilot.Helpers(s=s, flags=flags, provider=provider, principal=principal, context=context, require_mfa=require_mfa, step_up=step_up))

    # ---------------- P4.1: Platform Admin dashboards (lists, registration switch, provider status) ----------------
    from . import platform_admin

    platform_admin.register(app, platform_admin.Helpers(s=s, flags=flags, context=context, require_mfa=require_mfa, step_up=step_up, audit=audit))

    # ---------------- P5.2: Which Doctor to Consult? (flag off by default; migration 0063) ----------------
    from . import guidance_api

    app.state.clinical_approvals = clinical_approvals  # CA-1: read by guidance, voice and document intelligence
    guidance_api.register(app, guidance_api.Helpers(s=s, flags=flags, context=context, audit=audit))

    # ---------------- P5.V: Voice Health Assistant (flag off by default; migration 0069) ----------------
    from . import voice_api

    voice_api.register(app, guidance_api.Helpers(s=s, flags=flags, context=context, audit=audit))

    # ---------------- P5.L: My Health Records library (flag, off by default; migration 0060) ----------------
    from . import records

    records.register(app, records.Helpers(s=s, flags=flags, context=context, audit=audit, require_mfa=require_mfa, fresh=fresh_identity))

    # ---------------- wire-docs: document intelligence on stored records (flags off by default, pinned off) ----------------
    from . import doc_intel

    doc_intel.register(app, doc_intel.Helpers(s=s, flags=flags, context=context, audit=audit))
    clinical_gate.register(app, clinical_approvals, clinical_gate.Helpers(context=context, audit=audit))

    # ---------------- Message a Doctor (flag, off by default; migration 0062) ----------------
    from . import messaging

    messaging.register(
        app,
        messaging.Helpers(s=s, flags=flags, context=context, audit=audit, require_mfa=require_mfa, fresh=fresh_identity, mailer=mailer, env_for=patient_helpers.booking_env),
    )
    # ---------------- GAPS (d): real-user account deletion with a grace period (SAAS_FLAG_ACCOUNT_DELETION, off) ----------------
    from . import account_deletion

    account_deletion.register(app, account_deletion.Helpers(s=s, flags=flags, mailer=mailer, context=context, require_mfa=require_mfa, step_up=step_up, audit=audit))

    # ---------------- P5.C credits, plans and payments (flag, off by default; migrations 0064 to 0066) ----------------
    from . import credits as credits_mod

    credits_mod.register(app, credits_mod.Helpers(s=s, flags=flags, context=context, audit=audit, require_mfa=require_mfa, step_up=step_up))

    # ---------------- named testers (0071; master switch SAAS_NAMED_TESTERS, off by default, pinned off) ----------------
    tester_cache = _tester["cache"] if tester_mode else (named_testers.Cache() if testers_master else None)
    named_testers.register(app, named_testers.Helpers(s=s, master=testers_master, cache=tester_cache, context=context, require_mfa=require_mfa, step_up=step_up, audit=audit))

    # ---------------- admin ----------------
    @app.get("/api/v2/admin/appointments")
    def admin_appointments(c: Ctx = Depends(context)):
        require_mfa(c)
        with tx("mb_app", c.db()) as cur:
            need(cur, c, "appointment.read")
            if "tenant_admin" not in c.roles and "platform_admin" not in c.roles and "front_desk" not in c.roles:
                raise Problem(403, "forbidden")
            cur.execute("SELECT id, doctor_name, mode, status, kind, starts_at FROM v_appointments_admin WHERE tenant_id = %s ORDER BY starts_at", (c.tenant_id,))
            return {"items": cur.fetchall()}

    # Login latency (2026-12-27): added last, so it is the outermost layer: one database connection per request
    # (db.RequestScope), opened by the first tx() and reused by every later tx() of the same request.
    app.add_middleware(RequestScope)
    if tester_mode:
        app.state.tester_mode = True
        app.state.base_clinical_public = base_clinical_public
        app.state.tester_options = named_testers.options_hook(base_flags, _tester["features"], provider, testers_master)
    elif testers_master:
        # Named testers: the tester app beside this one, and the dispatcher as the outermost layer (added after
        # RequestScope). Only a verified tester's two-step bearer request goes there; everything else stays here.
        tflags, left_out = named_testers.tester_flags(flags, s)
        feats = tuple(k for k in named_testers.TESTER_FEATURES if getattr(tflags, k))
        tester_app = create_app(
            s,
            mailbox,
            _tester={"flags": tflags, "approvals": named_testers.tester_approvals(), "provider": provider, "mailer": mailer, "cache": tester_cache, "features": feats},
        )
        app.state.tester_app = tester_app
        app.state.tester_left_out = left_out
        app.add_middleware(named_testers.TesterDispatch, tester_app=tester_app, cache=tester_cache, secret=s.jwt_secret, env=s.env)
    return app
