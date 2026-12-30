"""Signed prescription: patient notice, secure email link, verifiable PDF code, delivery status (M10 batch,
track RX; plan m10/docfix/RX-NOTIFY-PLAN.md). Synthetic data only. Every flag is OFF by default (flags.py).

* At signing (clinical.rx_approve) the prescription is already in the patient's records (RLS, 0004). This
  module then, outside the signing transaction, records what the patient was told (mb_auth.rx_notifications:
  in-app notice when SAAS_FLAG_RX_PATIENT_NOTIFY is on, and one email row whose status says why no email
  went: email_off, opted_out, suppressed, email_busy, not_sent) and, only when SAAS_FLAG_EMAIL_NOTIFICATIONS
  is on, an email sender is configured (Resend needs RESEND_API_KEY from the environment), the patient gave
  the email_updates consent and did not opt out or bounce, queues one neutral email (mailer.py rx_ready*,
  EN/TE/HI: no doctor, clinic, medicine, diagnosis, not even the word "prescription") sent in a background
  task after the response. The signature never waits for or fails on email.
* The link in the email: https://<web>/patient.html#rx=<token>. The token is 32 random bytes (base64url),
  only its SHA-256 is stored, it opens one prescription for its patient for 72 hours, only after sign-in
  (and a fresh identity check when the session's last check is older than 5 minutes), only for an account
  that may see that prescription. Nothing about the prescription is in the URL, and the fragment never
  reaches a server log. Redeeming happens by POST (token in the body).
* One-tap opt-out (List-Unsubscribe, RFC 8058) with its own single-purpose token, no sign-in.
* Verification: each signed prescription gets an opaque random id (mb_auth.rx_verifications); the PDF and its
  QR code carry "<id>.<sig>", sig = HMAC-SHA256 of the id and the signed content hash under the server key
  (SAAS_RX_VERIFY_KEY, else derived from SAAS_FIELD_KEY). The public check (SAAS_FLAG_RX_PUBLIC_VERIFY) says
  only valid / replaced / withdrawn / invalid, the date, the doctor's name and registration, and the clinic.
  Never the patient, a medicine, the diagnosis or the advice.
* Delivery status: POST /api/v2/webhooks/resend (SAAS_FLAG_RESEND_WEBHOOKS) checks the Svix signature
  (svix-id, svix-timestamp, svix-signature; HMAC-SHA256 with RESEND_WEBHOOK_SECRET; 5-minute tolerance;
  constant-time compare), keeps every svix-id once (replay guard, idempotent) and moves the status forward
  only (queued < sent < delayed < delivered < bounced / complained / failed). A bounce or complaint stops
  prescription email to that patient until they turn it on again.
* Audit lines carry ids, channels, states and outcomes only: never an address, a token, a medicine.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol
from zoneinfo import ZoneInfo

from fastapi import BackgroundTasks, Depends, FastAPI, Request
from fastapi.responses import HTMLResponse, JSONResponse
from pydantic import BaseModel, Field

from . import client_ip, stepup
from .app import Ctx, Problem, _uuid
from .db import tx
from .flags import Flags
from .mailer import RX_TEMPLATES, EmailUnavailable, Mailer
from .settings import SaasSettings

log = logging.getLogger("medbridge.saas.rxnotify")
PLATFORM_TENANT = "00000000-0000-0000-0000-000000000001"
CLINIC_TZ = ZoneInfo("Asia/Kolkata")
LINK_HOURS = 72
OPTOUT_DAYS = 30
PER_PATIENT_DAY = 10  # prescription emails to one patient in 24 hours
WEBHOOK_TOLERANCE_S = 300
MAX_WEBHOOK_BYTES = 64 * 1024
LIMITS = {"rx_redeem_user": (10, 60), "rx_redeem_ip": (20, 60), "rx_verify_ip": (30, 60), "rx_optout_ip": (10, 60), "rx_webhook_ip": (600, 60)}
# Through a Render-hosted caller (client_ip.ViaRewrite) each per-IP kind also counts in "<kind>:rewrite"
# (client_ip.REWRITE_FACTOR times the per-IP max, at most 1000, same window; docs/security/client-ip.md).
REWRITE_LIMITS = {k: (min(LIMITS[k][0] * client_ip.REWRITE_FACTOR, 1000), LIMITS[k][1]) for k in ("rx_redeem_ip", "rx_verify_ip", "rx_optout_ip", "rx_webhook_ip")}
VERIFY_CODE = re.compile(r"^([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{16})$")
TOKEN = re.compile(r"^[A-Za-z0-9_-]{43}$")
SIGNED = ("signed", "issued", "revoked", "superseded")
# Resend event -> status, and the order a status may only move forward in
EVENTS = {
    "email.sent": "sent",
    "email.delivered": "delivered",
    "email.delivery_delayed": "delayed",
    "email.bounced": "bounced",
    "email.complained": "complained",
    "email.failed": "failed",
}
RANK_SQL = (
    "CASE {c} WHEN 'queued' THEN 0 WHEN 'sent' THEN 1 WHEN 'delayed' THEN 2 WHEN 'delivered' THEN 3 WHEN 'bounced' THEN 4 WHEN 'complained' THEN 4 WHEN 'failed' THEN 4 ELSE -1 END"
)
NEUTRAL_EXPIRED = "This link has expired. Sign in to MedBridge to see your records."


def b64u(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def token_hash(token: str) -> bytes:
    return hashlib.sha256(token.encode()).digest()


def verify_key(s: SaasSettings) -> bytes:
    """The server key that signs verification codes. SAAS_RX_VERIFY_KEY (base64, 32 bytes) when set,
    else derived from SAAS_FIELD_KEY (required outside dev and test), else a fixed dev/test label."""
    raw = os.environ.get("SAAS_RX_VERIFY_KEY", "").strip()
    if raw:
        k = base64.b64decode(raw)
        if len(k) != 32:
            raise RuntimeError("SAAS_RX_VERIFY_KEY must be base64 of 32 bytes")
        return k
    base = s.field_key_b64 or ("dev-only-rx-verify-key" if s.env in ("dev", "test") else "")
    if not base:
        raise RuntimeError("set SAAS_FIELD_KEY or SAAS_RX_VERIFY_KEY")
    return hmac.new(base.encode(), b"medbridge rx verify v1", hashlib.sha256).digest()


def sign_code(key: bytes, verify_id: str, signature_ref: str) -> str:
    mac = hmac.new(key, f"mbrx1|{verify_id}|{signature_ref}".encode(), hashlib.sha256).digest()[:12]
    return f"{verify_id}.{b64u(mac)}"


def svix_verify(secret: str, msg_id: str, ts: str, body: bytes, sig_header: str, now: float | None = None) -> bool:
    """Svix (Resend webhooks): base64 HMAC-SHA256 of "<id>.<timestamp>.<body>" with the base64 key after
    "whsec_"; the header lists one or more "v1,<sig>"; the timestamp must be within 5 minutes."""
    if not (secret.startswith("whsec_") and msg_id and ts.isdigit() and sig_header):
        return False
    if abs((time.time() if now is None else now) - int(ts)) > WEBHOOK_TOLERANCE_S:
        return False
    try:
        key = base64.b64decode(secret[len("whsec_") :])
    except ValueError:
        return False
    want = base64.b64encode(hmac.new(key, f"{msg_id}.{ts}.".encode() + body, hashlib.sha256).digest()).decode()
    ok = False
    for part in sig_header.split():
        ver, _, sig = part.partition(",")
        if ver == "v1" and hmac.compare_digest(sig, want):
            ok = True
    return ok


class EmailProvider(Protocol):
    """The email provider layer: Mailer (Resend over HTTPS, or capture in dev/test) or a test fake."""

    @property
    def enabled(self) -> bool: ...
    def accepts(self, to: str) -> bool: ...
    def send(self, to: str, template: str, params: dict, priority: str = "auth", headers: dict | None = None) -> str: ...


@dataclass
class FakeProvider:
    """Tests only: records what would be sent and answers like Resend (an id), or fails on purpose."""

    fail: str = ""
    sent: list | None = None

    @property
    def enabled(self) -> bool:
        return True

    def accepts(self, to: str) -> bool:
        return to.endswith("@example.test")

    def send(self, to, template, params, priority="auth", headers=None) -> str:
        if self.fail:
            raise EmailUnavailable(self.fail)
        if self.sent is None:
            self.sent = []
        mid = "fake_" + uuid.uuid4().hex[:16]
        self.sent.append({"id": mid, "to": to, "template": template, "params": dict(params), "headers": dict(headers or {})})
        return mid


class RedeemIn(BaseModel):
    token: str = Field(min_length=43, max_length=43)


class EmailPrefIn(BaseModel):
    on: bool
    language: str = Field(default="en", pattern="^(en|te|hi)$")


@dataclass
class Helpers:
    s: SaasSettings
    flags: Flags
    mailer: Mailer
    provider: object  # auth provider (step-up audit)
    context: Callable
    require_mfa: Callable
    audit: Callable
    fresh: Callable
    ip_of: Callable


class RxNotify:
    def __init__(self, h: Helpers):
        self.h = h
        self.email: EmailProvider = h.mailer
        self.key = verify_key(h.s)

    # ---------------- helpers (role mb_auth) ----------------
    @staticmethod
    def audit_auth(
        cur,
        action: str,
        entity_id: str | None,
        patient_id: str | None = None,
        tenant: str | None = None,
        actor: str | None = None,
        outcome: str = "success",
        details: dict | None = None,
    ) -> None:
        cur.execute(
            "INSERT INTO mb.audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, patient_id, outcome, details) VALUES (%s,%s,%s,'prescription',%s,%s,%s,%s::jsonb)",
            (tenant or PLATFORM_TENANT, actor, action, entity_id, patient_id, outcome, json.dumps(details or {})),
        )

    @staticmethod
    def allowed(kind: str, key: str) -> bool:
        """Per-window limiter on mb_auth.attempts (shared by all API processes); the try is counted even
        when it is refused, in its own committed transaction."""
        mx, window = LIMITS[kind]
        buckets = client_ip.limit_buckets(kind, key, mx, REWRITE_LIMITS)  # + "<kind>:rewrite" via the rewrite
        with tx("mb_auth") as cur:
            for bucket, m in buckets:
                cur.execute("SELECT count(*) AS n FROM mb_auth.attempts WHERE bucket = %s AND created_at > now() - make_interval(secs => %s)", (bucket, window))
                if cur.fetchone()["n"] >= m:
                    return False
            for bucket, _m in buckets:
                cur.execute("INSERT INTO mb_auth.attempts (bucket) VALUES (%s)", (bucket,))
        return True

    def limit(self, kind: str, key: str) -> None:
        if not self.allowed(kind, key):
            raise Problem(429, "rate_limited", "Too many tries. Please wait a minute and try again.")

    @staticmethod
    def verify_id(cur, rid: str) -> str:
        cur.execute(
            "INSERT INTO mb_auth.rx_verifications (prescription_id, verify_id) VALUES (%s, %s) ON CONFLICT (prescription_id) DO NOTHING", (rid, b64u(secrets.token_bytes(16)))
        )
        cur.execute("SELECT verify_id FROM mb_auth.rx_verifications WHERE prescription_id = %s", (rid,))
        return cur.fetchone()["verify_id"]

    @staticmethod
    def upsert(cur, tenant: str, rid: str, pid: str, channel: str, status: str) -> str:
        cur.execute(
            "INSERT INTO mb_auth.rx_notifications AS n (tenant_id, prescription_id, patient_id, channel, status) VALUES (%s,%s,%s,%s,%s)"
            " ON CONFLICT (prescription_id, channel) DO UPDATE SET status = EXCLUDED.status, provider_message_id = NULL, updated_at = now() RETURNING id",
            (tenant, rid, pid, channel, status),
        )
        return str(cur.fetchone()["id"])

    def new_link(self, cur, purpose: str, pid: str, rid: str | None, nid: str | None, hours: int) -> str:
        tok = b64u(secrets.token_bytes(32))
        cur.execute(
            "INSERT INTO mb_auth.rx_links (token_hash, purpose, patient_id, prescription_id, notification_id, expires_at) VALUES (%s,%s,%s,%s,%s, now() + make_interval(hours => %s))",
            (token_hash(tok), purpose, pid, rid, nid, hours),
        )
        return tok

    def email_decision(self, cur, facts: dict) -> str:
        f = self.h.flags
        if not (f.email_notifications and self.email.enabled):
            return "email_off"
        pid = str(facts["patient_id"])
        cur.execute("SELECT opted_out_at, suppressed_at FROM mb_auth.rx_email_settings WHERE patient_id = %s", (pid,))
        st = cur.fetchone() or {}
        if st.get("suppressed_at"):
            return "suppressed"
        if not facts.get("consent_live") or st.get("opted_out_at"):
            return "opted_out"
        if not facts.get("email") or not self.email.accepts(facts["email"]):
            return "not_sent"
        cur.execute(
            "SELECT count(*) FILTER (WHERE patient_id = %s AND created_at > now() - interval '24 hours') AS mine,"
            " count(*) FILTER (WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS today"
            " FROM mb_auth.rx_notifications WHERE channel = 'email' AND status IN ('queued','sent','delivered','delayed','bounced','complained')",
            (pid,),
        )
        n = cur.fetchone()
        if n["mine"] >= PER_PATIENT_DAY or n["today"] >= f.rx_email_daily_cap:
            return "email_busy"
        return "queued"

    # ---------------- at signing ----------------
    def after_sign(self, c: Ctx, rid: str, pid: str, in_app: dict | None, background: BackgroundTasks | None) -> None:
        """Never raises: the prescription is signed whatever happens here."""
        try:
            job = None
            with tx("mb_auth") as cur:
                cur.execute("SELECT mb.rx_notify_facts(%s) AS f", (rid,))
                facts = cur.fetchone()["f"] or {}
                if facts.get("status") not in SIGNED:
                    return
                tenant = str(facts["tenant_id"])
                self.verify_id(cur, rid)
                if in_app is not None:
                    nid = self.upsert(cur, tenant, rid, pid, "in_app", "sent" if in_app.get("sent") else "failed")
                    self.audit_auth(
                        cur, "rx.notify", rid, pid, tenant, c.p.user_id, details={"channel": "in_app", "status": "sent" if in_app.get("sent") else "failed", "notification_id": nid}
                    )
                status = self.email_decision(cur, facts)
                nid = self.upsert(cur, tenant, rid, pid, "email", status)
                self.audit_auth(cur, "rx.notify", rid, pid, tenant, c.p.user_id, details={"channel": "email", "status": status, "notification_id": nid})
                if status == "queued":
                    base = self.h.flags.app_base_url
                    link = f"{base}/patient.html#rx={self.new_link(cur, 'rx_view', pid, rid, nid, LINK_HOURS)}"
                    optout = f"{base}/api/v2/rx-email/optout?t={self.new_link(cur, 'email_optout', pid, None, nid, OPTOUT_DAYS * 24)}"
                    lang = facts.get("language") if facts.get("language") in RX_TEMPLATES else "en"
                    job = (nid, rid, pid, tenant, facts["email"], lang, link, optout)
            if job:
                if background is not None:
                    background.add_task(self.deliver, *job)
                else:
                    self.deliver(*job)
        except Exception as e:  # noqa: BLE001 - the signature never fails on a notice
            log.warning("rx notify after signing failed: %s", e.__class__.__name__)

    def deliver(self, nid: str, rid: str, pid: str, tenant: str, to: str, lang: str, link: str, optout: str) -> str:
        headers = {"List-Unsubscribe": f"<{optout}>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click"}
        mid, status = None, "sent"
        try:
            mid = self.email.send(to, RX_TEMPLATES[lang], {"link": link, "optout": optout}, "notice", headers)
        except EmailUnavailable as e:
            status = "email_busy" if e.code == "email_busy" else "failed"
        except Exception as e:  # noqa: BLE001
            log.warning("rx email send failed: %s", e.__class__.__name__)
            status = "failed"
        if mid is not None and not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", mid):
            mid = None
        try:
            with tx("mb_auth") as cur:
                cur.execute(
                    "UPDATE mb_auth.rx_notifications SET status = %s, provider_message_id = %s, updated_at = now() WHERE id = %s AND status = 'queued'",
                    (status, mid, nid),
                )
                self.audit_auth(
                    cur,
                    "rx.notify.send",
                    rid,
                    pid,
                    tenant,
                    None,
                    outcome="success" if status == "sent" else "error",
                    details={"channel": "email", "status": status, "notification_id": nid},
                )
        except Exception as e:  # noqa: BLE001
            log.warning("rx email status write failed: %s", e.__class__.__name__)
        return status


def register(app: FastAPI, h: Helpers) -> RxNotify:  # noqa: C901 - one place for the RX routes
    rx = RxNotify(h)
    ctx_dep = Depends(h.context)

    def readable(c: Ctx, rid: str) -> dict:
        """The prescription as the caller may see it (RLS as mb_app): patient, family with
        view_prescriptions, the doctor with a grant. Not visible = not found."""
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT id, patient_id, status::text AS status, signature_ref FROM prescriptions WHERE id = %s", (rid,))
            r = cur.fetchone()
            if not r or r["status"] not in SIGNED:
                h.audit(cur, c, "rx.verification.read", "prescription", rid, None, outcome="denied")
                raise Problem(404, "not_found")
            return r

    # ---------------- patient, family and doctor: the PDF's verification code ----------------
    @app.get("/api/v2/prescriptions/{rid}/verification")
    def verification(rid: str, c: Ctx = ctx_dep):
        rid = _uuid(rid)
        h.require_mfa(c)
        r = readable(c, rid)
        with tx("mb_auth") as cur:
            vid = rx.verify_id(cur, rid)
        with tx("mb_app", c.db()) as cur:
            h.audit(cur, c, "rx.verification.read", "prescription", rid, str(r["patient_id"]))
        return {
            "verify_code": sign_code(rx.key, vid, r["signature_ref"] or ""),
            "hash_prefix": (r["signature_ref"] or "")[:16],
            "status": r["status"],
            "public_verify": h.flags.rx_public_verify,
        }

    # ---------------- doctor: delivery status ----------------
    @app.get("/api/v2/prescriptions/{rid}/notify-status")
    def notify_status(rid: str, c: Ctx = ctx_dep):
        rid = _uuid(rid)
        h.require_mfa(c)
        if "doctor" not in c.roles:
            raise Problem(403, "forbidden", "Only doctors can do this.")
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT r.id, r.patient_id FROM prescriptions r JOIN doctors d ON d.id = r.doctor_id WHERE r.id = %s AND d.user_id = ctx_user()", (rid,))
            r = cur.fetchone()
            if not r:
                raise Problem(404, "not_found")
        with tx("mb_auth") as cur:
            cur.execute("SELECT channel, status, updated_at, last_event_at FROM mb_auth.rx_notifications WHERE prescription_id = %s", (rid,))
            rows = {x["channel"]: x for x in cur.fetchall()}
        e, i = rows.get("email"), rows.get("in_app")
        return {
            "in_app": i["status"] if i else None,
            "email": e["status"] if e else None,
            "updated_at": (e or i or {}).get("last_event_at") or (e or i or {}).get("updated_at"),
            "delivery_status": h.flags.resend_webhooks,
        }

    # ---------------- patient: open the prescription from the email link ----------------
    @app.post("/api/v2/rx-links/redeem")
    def redeem(body: RedeemIn, request: Request, c: Ctx = ctx_dep):
        h.require_mfa(c)
        rx.limit("rx_redeem_user", c.p.user_id)
        rx.limit("rx_redeem_ip", h.ip_of(request))
        stepup.require(h.provider, c.p, h.s.step_up_window_s, "rx.link.redeem")
        expired = Problem(404, "link_expired", NEUTRAL_EXPIRED)
        if not TOKEN.match(body.token):
            raise expired
        th = token_hash(body.token)
        with tx("mb_auth") as cur:
            cur.execute("SELECT prescription_id, patient_id FROM mb_auth.rx_links WHERE token_hash = %s AND purpose = 'rx_view' AND expires_at > now()", (th,))
            link = cur.fetchone()
            if not link:
                rx.audit_auth(cur, "rx.link.redeem", None, None, None, c.p.user_id, outcome="denied", details={"reason": "unknown_or_expired"})
        if not link:
            raise expired
        rid, pid = str(link["prescription_id"]), str(link["patient_id"])
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT id FROM prescriptions WHERE id = %s AND patient_id = %s", (rid, pid))
            ok = cur.fetchone() is not None
            h.audit(cur, c, "rx.link.redeem", "prescription", rid, pid, outcome="success" if ok else "denied", details={} if ok else {"reason": "not_this_account"})
        if not ok:
            raise expired
        with tx("mb_auth") as cur:
            cur.execute("UPDATE mb_auth.rx_links SET last_used_at = now() WHERE token_hash = %s", (th,))
        return {"prescription_id": rid, "patient_id": pid}

    # ---------------- patient settings: prescription email on / off ----------------
    @app.get("/api/v2/patient/{pid}/rx-email")
    def email_pref(pid: str, c: Ctx = ctx_dep):
        pid = _uuid(pid)
        with tx("mb_app", c.db()) as cur:
            try:
                cur.execute("SELECT mb.rx_email_consent_get(%s) AS s", (pid,))
            except Exception as e:  # noqa: BLE001 - pt_need: not the owner
                raise Problem(404, "not_found") from e
            st = cur.fetchone()["s"]
        return {**st, "available": bool(h.flags.email_notifications and h.mailer.enabled)}

    @app.put("/api/v2/patient/{pid}/rx-email")
    def email_pref_set(pid: str, body: EmailPrefIn, c: Ctx = ctx_dep):
        pid = _uuid(pid)
        h.fresh(c, "rx.email.consent")  # a consent change needs a fresh identity check
        with tx("mb_app", c.db()) as cur:
            try:
                with cur.connection.transaction():
                    cur.execute("SELECT mb.rx_email_consent_set(%s, %s, %s) AS s", (pid, body.on, body.language))
            except Exception as e:  # noqa: BLE001
                raise Problem(404, "not_found") from e
            st = cur.fetchone()["s"]
        return {**st, "available": bool(h.flags.email_notifications and h.mailer.enabled)}

    # ---------------- one-tap opt-out from the email (no sign-in) ----------------
    OPTOUT_PAGE = (
        "<!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width, initial-scale=1'>"
        "<meta name='robots' content='noindex'><title>MedBridge</title></head><body style=\"font-family:sans-serif;font-size:16px;max-width:560px;margin:40px auto;padding:0 16px;color:#1c1c1f\">"
        "<h1 style='color:#800020;font-size:24px'>MedBridge</h1>{body}</body></html>"
    )

    # SEC-06 (2026-12-30): the page sets its own CSP (the app default is the API's default-src 'none', which has no
    # form-action and blocks the page's inline styles): inline styles only, the form posts back to this origin only,
    # no base element, never framed. No script is allowed.
    OPTOUT_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"

    def optout_html(body: str, status: int = 200) -> HTMLResponse:
        return HTMLResponse(
            OPTOUT_PAGE.format(body=body),
            status_code=status,
            headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Content-Security-Policy": OPTOUT_CSP},
        )

    @app.get("/api/v2/rx-email/optout")
    def optout_form(t: str = ""):
        if not TOKEN.match(t):
            return optout_html("<p>This link has expired.</p><p>ఈ లింక్ గడువు ముగిసింది.</p><p>यह लिंक अब नहीं चलता।</p>", 404)
        return optout_html(
            "<p>Stop emails about new items in your MedBridge account?</p><p>MedBridge ఖాతాలో కొత్త అంశాల ఈమెయిల్స్ ఆపాలా?</p><p>MedBridge खाते में नई चीज़ों के ईमेल बंद करें?</p>"
            f"<form method='post' action='/api/v2/rx-email/optout?t={t}'><button type='submit' style='min-height:44px;min-width:44px;font-size:16px;background:#800020;color:#fff;border:0;border-radius:8px;padding:0 20px'>"
            "Stop these emails / ఆపండి / बंद करें</button></form>"
        )

    @app.post("/api/v2/rx-email/optout")
    def optout(request: Request, t: str = ""):
        if not rx.allowed("rx_optout_ip", h.ip_of(request)):
            return optout_html("<p>Too many tries. Please wait a minute.</p>", 429)
        done = optout_html(
            "<p>Done. You will not get these emails any more. You can turn them on again in MedBridge, Profile.</p><p>పూర్తయింది. ఇకపై ఈ ఈమెయిల్స్ రావు.</p><p>हो गया। अब ये ईमेल नहीं आएँगे।</p>"
        )
        if not TOKEN.match(t):
            return optout_html("<p>This link has expired.</p>", 404)
        with tx("mb_auth") as cur:
            cur.execute("SELECT patient_id FROM mb_auth.rx_links WHERE token_hash = %s AND purpose = 'email_optout' AND expires_at > now()", (token_hash(t),))
            row = cur.fetchone()
            if not row:
                rx.audit_auth(cur, "rx.email.optout", None, outcome="denied", details={"reason": "unknown_or_expired"})
                return optout_html("<p>This link has expired. You can stop these emails in MedBridge, Profile.</p>", 404)
            cur.execute("SELECT mb.rx_email_optout(%s)", (row["patient_id"],))
            cur.execute("UPDATE mb_auth.rx_links SET last_used_at = now() WHERE token_hash = %s", (token_hash(t),))
        return done

    # ---------------- public verification from the QR code ----------------
    @app.get("/api/v2/verify/rx/{code}")
    def public_verify(code: str, request: Request):
        if not h.flags.rx_public_verify:
            raise Problem(404, "not_found")
        rx.limit("rx_verify_ip", h.ip_of(request))
        invalid = {"result": "invalid", "demo": True}
        m = VERIFY_CODE.match(code)
        with tx("mb_auth") as cur:
            rid = None
            if m:
                cur.execute("SELECT prescription_id FROM mb_auth.rx_verifications WHERE verify_id = %s", (m.group(1),))
                row = cur.fetchone()
                rid = str(row["prescription_id"]) if row else None
            facts = None
            if rid:
                cur.execute("SELECT mb.rx_public_facts(%s) AS f", (rid,))
                facts = cur.fetchone()["f"]
            if not facts or not hmac.compare_digest(sign_code(rx.key, m.group(1), facts["signature_ref"] or ""), code):
                rx.audit_auth(cur, "rx.verify.public", rid, outcome="denied", details={"result": "invalid"})
                return invalid
            if facts["status"] == "revoked":
                result = "withdrawn"
            elif facts["status"] == "superseded" or facts["replaced_by_newer"]:
                result = "replaced"
            elif facts["intact"]:
                result = "valid"
            else:
                result = "invalid"
            rx.audit_auth(cur, "rx.verify.public", rid, outcome="success" if result != "invalid" else "denied", details={"result": result})
        if result == "invalid":
            return invalid
        signed = facts["signed_at"]
        day = datetime.fromisoformat(signed).astimezone(CLINIC_TZ).date().isoformat() if signed else None
        return {
            "result": result,
            "signed_on": day,
            "doctor": {"name": facts["doctor_name"], "council": facts["council"], "registration": facts["registration"]},
            "clinic": facts["clinic"],
            "hash_prefix": (facts["signature_ref"] or "")[:16],
            "demo": True,
        }

    # ---------------- Resend delivery status webhook ----------------
    @app.post("/api/v2/webhooks/resend")
    async def resend_webhook(request: Request):
        if not h.flags.resend_webhooks:
            raise Problem(404, "not_found")
        from starlette.concurrency import run_in_threadpool

        body = await request.body()
        return await run_in_threadpool(webhook, request, body)

    def webhook(request: Request, body: bytes):
        if not rx.allowed("rx_webhook_ip", h.ip_of(request)):
            return JSONResponse({"error": "rate_limited"}, status_code=429)
        hd = request.headers
        sid, ts, sig = hd.get("svix-id", ""), hd.get("svix-timestamp", ""), hd.get("svix-signature", "")
        secret = os.environ.get("RESEND_WEBHOOK_SECRET", "").strip()
        if len(body) > MAX_WEBHOOK_BYTES or not re.fullmatch(r"[A-Za-z0-9_.:-]{1,100}", sid) or not svix_verify(secret, sid, ts, body, sig):
            with tx("mb_auth") as cur:
                rx.audit_auth(cur, "rx.webhook", None, outcome="denied", details={"reason": "signature"})
            return JSONResponse({"error": "invalid_signature"}, status_code=401)
        try:
            ev = json.loads(body)
            etype = str(ev.get("type", ""))[:40]
            mid = str((ev.get("data") or {}).get("email_id", ""))[:100]
        except (ValueError, AttributeError):
            return JSONResponse({"error": "invalid_body"}, status_code=400)
        if not re.fullmatch(r"[a-z_.]{1,40}", etype):
            return JSONResponse({"error": "invalid_body"}, status_code=400)
        with tx("mb_auth") as cur:
            cur.execute("INSERT INTO mb_auth.rx_webhook_events (svix_id, event_type) VALUES (%s, %s) ON CONFLICT (svix_id) DO NOTHING RETURNING svix_id", (sid, etype))
            if cur.fetchone() is None:
                return {"ok": True, "duplicate": True}
            status = EVENTS.get(etype)
            row = None
            if status and re.fullmatch(r"[A-Za-z0-9_-]{1,100}", mid):
                cur.execute(
                    "UPDATE mb_auth.rx_notifications SET status = CASE WHEN " + RANK_SQL.format(c="status") + " <= " + RANK_SQL.format(c="%s") + " THEN %s ELSE status END,"
                    " last_event_at = now(), updated_at = now() WHERE provider_message_id = %s AND channel = 'email' RETURNING id, prescription_id, patient_id, tenant_id, status",
                    (status, status, mid),
                )
                row = cur.fetchone()
            if row and status in ("bounced", "complained"):
                cur.execute(
                    "INSERT INTO mb_auth.rx_email_settings AS s (patient_id, suppressed_at) VALUES (%s, now()) ON CONFLICT (patient_id) DO UPDATE SET suppressed_at = now(), updated_at = now()",
                    (row["patient_id"],),
                )
            rx.audit_auth(
                cur,
                "rx.webhook",
                str(row["prescription_id"]) if row else None,
                str(row["patient_id"]) if row else None,
                str(row["tenant_id"]) if row else None,
                details={"event": etype, "matched": bool(row), "status": row["status"] if row else None},
            )
        return {"ok": True}

    return rx
