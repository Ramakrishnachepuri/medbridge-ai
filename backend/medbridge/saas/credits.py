"""P5.C credits, plans and payments (Track B; flag SAAS_FLAG_CREDITS, off by default; migrations 0064 to 0066,
numbers provisional until merge). Owner approval 2026-12-28 19:37 CST section 10. Synthetic data only outside
production. Every route here answers 404 while the flag is off, and nothing is charged anywhere.

Credits are units of AI usage, never money. Every price is 0 in the pilot: free registration credits, a monthly
allowance from the person's plan (individual or family, both free), promo codes, deductions with automatic refunds
and expiry. Real payments, paid plans and referral rewards are disabled (start-up refuses SAAS_FLAG_REAL_PAYMENTS and
SAAS_FLAG_REFERRALS). Emergency guidance, safety information, records access and booking never need credits.

    GET    /api/v2/credits/balance          balance, plan, entitlements, prices, lots expiring soon, member limits
    GET    /api/v2/credits/transactions     the person's credit history (?limit=, newest first)
    POST   /api/v2/credits/topups           buying credits: refused in the pilot (payments_off)
    POST   /api/v2/promo/redeem             a promo code adds credits once per person
    GET    /api/v2/referrals                the referral framework: disabled in the pilot
    GET    /api/v2/subscriptions            the person's plan and the free plans
    POST   /api/v2/subscriptions            choose a free plan; a family plan sets each member's monthly limit

    Platform Admin (two-step sign-in, platform workspace, permission pricing.manage; every change needs a fresh
    authenticator code and is audited):
    GET    /api/v2/admin/pricing/versions               price lists (draft, live, retired)
    POST   /api/v2/admin/pricing/versions               a new draft price list (checked: every price 0, the
                                                        never-blocked list kept, referrals disabled)
    POST   /api/v2/admin/pricing/versions/{id}/approve  a SECOND platform admin makes a draft live
    GET    /api/v2/admin/plans                          patient plans and their entitlements
    POST   /api/v2/admin/plans                          add or change a patient plan (free) and its entitlements
    GET    /api/v2/admin/promos                         promo and referral codes
    POST   /api/v2/admin/promos                         add or change a promo code
    POST   /api/v2/admin/credits/adjust                 add or remove credits for one person (reason, key)
    POST   /api/v2/admin/refunds                        refund one charge

    Payment webhooks (no sign-in; the signature is checked before anything is stored):
    POST   /api/v2/webhooks/razorpay     X-Razorpay-Signature (HMAC-SHA256 of the raw body with the webhook secret),
                                         X-Razorpay-Event-Id; exactly once per event id (webhook_events)
    POST   /api/v2/webhooks/stripe       Stripe-Signature (t=..,v1=..); Stripe is second (D32): answers 503 until
                                         its adapter is activated

Other modules charge through ``Credits.charge`` and refund through ``Credits.refund`` (or ``Credits.spend``, which
refunds automatically when the action fails). The ledger rules live in the database (cr_* functions).
"""

from __future__ import annotations

import hashlib
import json
import logging
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, replace

import psycopg
from fastapi import Depends, FastAPI, Header, Request
from pydantic import BaseModel, Field

from .auth import PLATFORM_TENANT
from .db import DbContext, tx
from .flags import Flags
from .providers import payments as gateways
from .providers.base import NotActivated, ProviderError
from .settings import SaasSettings

_log = logging.getLogger("medbridge.saas.credits")

ESSENTIAL = ("emergency_guidance", "safety_info", "records_access", "booking")
CODES = {
    "not_found": (404, "not_found"),
    "forbidden": (403, "forbidden"),
    "step_up_required": (403, "step_up_required"),
    "credits_needed": (402, "credits_needed"),
    "credits_limit": (402, "credits_limit"),
    "payments_off": (409, "payments_off"),
    "refused": (409, "refused"),
}
NEVER_BLOCKED_NOTE = {
    "en": "Emergency guidance, safety information, your records and booking never need credits.",
    "te": "అత్యవసర మార్గదర్శనం, భద్రతా సమాచారం, మీ రికార్డులు మరియు బుకింగ్ కు క్రెడిట్లు ఎప్పుడూ అవసరం లేదు.",
    "hi": "आपातकालीन मार्गदर्शन, सुरक्षा जानकारी, आपके रिकॉर्ड और बुकिंग के लिए क्रेडिट कभी नहीं लगते।",
}
# SEC-08 (security assessment, 2026-12-30): wrong promo codes per person per hour before 429. Counted in the shared
# limiter table (mb_auth.attempts) under a hashed user id only, so it holds across API processes.
PROMO_FAIL_LIMIT = (10, 3600)


def _promo_fail_bucket(user_id: str) -> str:
    return "promo_fail:" + hashlib.sha256(("mb-promo:" + str(user_id)).encode()).hexdigest()[:24]


PAYMENTS_OFF = "Buying credits and paid plans are not available during the pilot. Every price is 0."


class CreditsProblem(Exception):
    """A charge was refused (402 credits_needed or credits_limit, or 409); carries the API answer."""

    def __init__(self, status: int, code: str, message: str):
        super().__init__(code)
        self.status, self.code, self.message = status, code, message


def _map(msg: str) -> tuple[int, str, str]:
    head, sep, rest = msg.partition(": ")
    st, code = CODES.get(head, (409, "refused")) if sep else (409, "refused")
    text = rest if sep else msg
    text = (text[:1].upper() + text[1:] + ("" if text.endswith(".") else ".")) if text else "That did not work."
    return st, code, text


def payments_status(adapter: str) -> dict:
    """What the apps may know about payments (no secret): the adapter and whether it can take money (never here)."""
    name = (adapter or "none").strip().lower()
    status = {"mock": "mock_test_mode", "razorpay_test": "needs_owner_test_key", "stripe_test": "needs_paid_activation"}.get(name, "not_configured")
    return {"adapter": name or "none", "status": status, "real_payments": False, "prices": "0 during the pilot"}


@dataclass
class Credits:
    """Charging and refunding for other modules (report analysis, prescription and medicine photos, voice, the Ask
    library). With the flag off ``charge`` does nothing and returns None."""

    on: bool

    def charge(self, ctx: DbContext, action: str, patient_id: str | None, key: str) -> dict | None:
        if not self.on or action in ESSENTIAL:
            return None
        with tx("mb_app", ctx) as cur:
            try:
                with cur.connection.transaction():
                    cur.execute("SELECT mb.cr_charge(%s, %s, %s) AS r", (action, patient_id, key))
                    return cur.fetchone()["r"]
            except psycopg.errors.RaiseException as e:
                st, code, text = _map(str(e.diag.message_primary or "refused"))
                raise CreditsProblem(st, code, text) from e

    def refund(self, ctx: DbContext, charge: dict | None, reason: str) -> dict | None:
        if not charge or not charge.get("journal_id") or charge.get("refunded"):
            return None
        with tx("mb_app", ctx) as cur:
            cur.execute("SELECT mb.cr_refund(%s, %s) AS r", (str(charge["journal_id"]), reason))
            return cur.fetchone()["r"]

    @contextmanager
    def spend(self, ctx: DbContext, action: str, patient_id: str | None, key: str) -> Iterator[dict | None]:
        """Charge, run the action, and refund automatically if it raises (reason 'failed')."""
        ch = self.charge(ctx, action, patient_id, key)
        try:
            yield ch
        except BaseException:
            try:
                self.refund(ctx, ch, "failed")
            except Exception:  # noqa: BLE001 - the original error matters more; the refund is retried by support
                _log.exception("credits: automatic refund failed for journal %s", (ch or {}).get("journal_id"))
            raise


class RedeemIn(BaseModel):
    code: str = Field(min_length=4, max_length=32)


class TopupIn(BaseModel):
    pack: str = Field(min_length=3, max_length=31)


class SubscriptionIn(BaseModel):
    plan_code: str = Field(min_length=3, max_length=40)
    member_limits: dict[str, int | None] | None = None


class VersionIn(BaseModel):
    config: dict
    note: str = Field(default="", max_length=200)


class PlanIn(BaseModel):
    code: str = Field(max_length=40)
    name: str = Field(max_length=60)
    is_public: bool = False
    price_paise: int = 0
    features: dict[str, dict] = Field(default_factory=dict)


class PromoIn(BaseModel):
    code: str = Field(min_length=4, max_length=32)
    credits: int | None = Field(default=None, ge=1, le=10000)
    expiry_days: int | None = Field(default=None, ge=1, le=730)
    max_redemptions: int | None = Field(default=None, ge=1, le=100000)
    valid_until: str | None = Field(default=None, max_length=40)
    active: bool | None = None
    kind: str = Field(default="promo", max_length=10)


class AdjustIn(BaseModel):
    user_id: str = Field(max_length=40)
    credits: int = Field(ge=-10000, le=10000)
    reason: str = Field(max_length=20)
    expiry_days: int | None = Field(default=None, ge=1, le=730)


class RefundIn(BaseModel):
    journal_id: str = Field(max_length=40)
    reason: str = Field(max_length=20)


@dataclass
class Helpers:
    s: SaasSettings
    flags: Flags
    context: Callable
    audit: Callable
    require_mfa: Callable
    step_up: Callable


def _uid(v: str, what: str = "item") -> str:
    from .app import Problem

    try:
        return str(uuid.UUID(str(v)))
    except (ValueError, TypeError) as e:
        raise Problem(404, "not_found", f"That {what} was not found.") from e


def register(app: FastAPI, h: Helpers) -> Credits:  # noqa: C901 - one place for the credits routes
    from .app import Ctx, Problem

    S, F = h.s, h.flags
    credits = Credits(on=F.credits)
    app.state.credits = credits
    from .paid_actions import PaidActions

    app.state.paid_actions = PaidActions(credits)  # row 7.3: report, prescription, medicine photo and voice hooks
    gateway = None
    if F.credits:
        try:
            gateway = gateways.make(S.payment_adapter, S.env) if S.payment_adapter else None
        except ProviderError:
            gateway = None  # live modes are refused; the webhook then answers 503

    def when(deco):
        return deco if F.credits else (lambda fn: fn)

    def person_wall(c: Ctx = Depends(h.context)) -> Ctx:
        if c.tenant_id != PLATFORM_TENANT or not {"patient", "family_member"} & set(c.roles):
            raise Problem(403, "no_workspace_access", "You have no access to this workspace.")
        return c

    def admin_wall(c: Ctx = Depends(h.context)) -> Ctx:
        h.require_mfa(c)
        if c.tenant_id != PLATFORM_TENANT or "platform_admin" not in c.roles:
            raise Problem(403, "forbidden", "Only platform admins can do this.")
        return c

    pw, aw = Depends(person_wall), Depends(admin_wall)

    def run(cur, c: Ctx | None, action: str, sql: str, params: tuple = (), entity: str = "credits", eid: str | None = None):
        try:
            with cur.connection.transaction():
                cur.execute(f"SELECT {sql} AS r", params)
                return cur.fetchone()["r"]
        except psycopg.errors.RaiseException as e:
            st, code, text = _map(str(e.diag.message_primary or "refused"))
            if c is not None:
                h.audit(cur, c, action, entity, eid, None, outcome="denied", details={"reason": code, "status": st})
            p = Problem(st, code, text)
            if st == 402:
                p.extra = {"never_blocked": list(ESSENTIAL), "note": NEVER_BLOCKED_NOTE["en"]}  # type: ignore[attr-defined]
            raise p from e
        except psycopg.errors.InsufficientPrivilege as e:
            if c is not None:
                h.audit(cur, c, action, entity, eid, None, outcome="denied", details={"reason": "privilege"})
            raise Problem(403, "forbidden", "You do not have access to this.") from e
        except (psycopg.errors.DataError, psycopg.errors.IntegrityError) as e:
            if c is not None:
                h.audit(cur, c, action, entity, eid, None, outcome="denied", details={"reason": "invalid"})
            raise Problem(409, "invalid", "That change is not allowed.") from e

    def call(c: Ctx, action: str, sql: str, params: tuple = (), write: bool = False):
        ctx = c.db()
        if write:  # a change to prices, plans, codes or someone's credits: a fresh authenticator code
            h.step_up(c)
            ctx = replace(ctx, step_up=True)
        with tx("mb_app", ctx) as cur:
            return run(cur, c, action, sql, params)

    # ---------------- the person ----------------
    @when(app.get("/api/v2/credits/balance"))
    def balance(c: Ctx = pw):
        out = call(c, "credits.balance", "mb.cr_balance_json()")
        return {**out, "note": NEVER_BLOCKED_NOTE, "payments": payments_status(S.payment_adapter)}

    @when(app.get("/api/v2/credits/transactions"))
    def transactions(c: Ctx = pw, limit: int = 50):
        return {"items": call(c, "credits.history", "mb.cr_history(%s)", (max(1, min(int(limit), 200)),))}

    @when(app.post("/api/v2/credits/topups"))
    def topup(body: TopupIn, c: Ctx = pw):
        with tx("mb_app", c.db()) as cur:
            h.audit(cur, c, "credits.topup", "credits", None, outcome="denied", details={"reason": "payments_off", "pack": body.pack[:31]})
        p = Problem(409, "payments_off", PAYMENTS_OFF)
        p.extra = {"payments": payments_status(S.payment_adapter)}  # type: ignore[attr-defined]
        raise p

    @when(app.post("/api/v2/promo/redeem"))
    def redeem(body: RedeemIn, c: Ctx = pw):
        bucket, (mx, window) = _promo_fail_bucket(c.p.user_id), PROMO_FAIL_LIMIT
        with tx("mb_auth") as cur:
            cur.execute("SELECT count(*) AS n FROM mb_auth.attempts WHERE bucket = %s AND created_at > now() - make_interval(secs => %s)", (bucket, window))
            if cur.fetchone()["n"] >= mx:
                raise Problem(429, "rate_limited", "Too many wrong codes. Please try again in an hour.")
        try:
            return call(c, "credits.promo.redeem", "mb.cr_promo_redeem(%s)", (body.code,))
        except Problem as e:
            if e.status == 404:  # a code that does not exist (or is not valid): one wrong guess for this person
                with tx("mb_auth") as cur:
                    cur.execute("INSERT INTO mb_auth.attempts (bucket) VALUES (%s)", (bucket,))
            raise

    @when(app.get("/api/v2/referrals"))
    def referrals(c: Ctx = pw):
        return {"enabled": False, "code": None, "rewards": {"referrer_credits": 0, "referred_credits": 0}, "reason": "Referral rewards are not available during the pilot."}

    @when(app.get("/api/v2/subscriptions"))
    def subscription(c: Ctx = pw):
        return {**call(c, "credits.subscription.read", "mb.cr_subscription_get()"), "payments": payments_status(S.payment_adapter)}

    @when(app.post("/api/v2/subscriptions"))
    def subscribe(body: SubscriptionIn, c: Ctx = pw):
        limits = None if body.member_limits is None else json.dumps({_uid(k, "family member"): v for k, v in body.member_limits.items()})
        return {**call(c, "credits.subscription.set", "mb.cr_subscription_set(%s, %s::jsonb)", (body.plan_code, limits)), "payments": payments_status(S.payment_adapter)}

    # ---------------- Platform Admin ----------------
    @when(app.get("/api/v2/admin/pricing/versions"))
    def versions(c: Ctx = aw):
        return {"items": call(c, "pricing.version.list", "mb.cr_adm_versions()")}

    @when(app.post("/api/v2/admin/pricing/versions", status_code=201))
    def version_create(body: VersionIn, c: Ctx = aw):
        return call(c, "pricing.version.create", "mb.cr_adm_version_create(%s::jsonb, %s)", (json.dumps(body.config), body.note or None), write=True)

    @when(app.post("/api/v2/admin/pricing/versions/{vid}/approve"))
    def version_approve(vid: str, c: Ctx = aw):
        return call(c, "pricing.version.approve", "mb.cr_adm_version_approve(%s)", (_uid(vid, "price list"),), write=True)

    @when(app.get("/api/v2/admin/plans"))
    def plans(c: Ctx = aw):
        return {"items": call(c, "pricing.plan.list", "mb.cr_adm_plans()")}

    @when(app.post("/api/v2/admin/plans"))
    def plan_set(body: PlanIn, c: Ctx = aw):
        return call(c, "pricing.plan.set", "mb.cr_adm_plan_set(%s::jsonb)", (json.dumps(body.model_dump()),), write=True)

    @when(app.get("/api/v2/admin/promos"))
    def promos(c: Ctx = aw):
        return {"items": call(c, "pricing.promo.list", "mb.cr_adm_promos()")}

    @when(app.post("/api/v2/admin/promos"))
    def promo_set(body: PromoIn, c: Ctx = aw):
        return call(c, "pricing.promo.set", "mb.cr_adm_promo_set(%s::jsonb)", (json.dumps(body.model_dump(exclude_none=True)),), write=True)

    @when(app.post("/api/v2/admin/credits/adjust"))
    def adjust(body: AdjustIn, c: Ctx = aw, idempotency_key: str = Header(default="")):
        return call(
            c,
            "credits.adjust",
            "mb.cr_adm_adjust(%s, %s, %s, %s, %s)",
            (_uid(body.user_id, "person"), body.credits, body.reason, idempotency_key[:120] or None, body.expiry_days),
            write=True,
        )

    @when(app.post("/api/v2/admin/refunds"))
    def admin_refund(body: RefundIn, c: Ctx = aw):
        return call(c, "credits.refund", "mb.cr_adm_refund(%s, %s)", (_uid(body.journal_id, "charge"), body.reason), write=True)

    # ---------------- payment webhooks ----------------
    @when(app.post("/api/v2/webhooks/razorpay"))
    async def razorpay_webhook(request: Request):
        from starlette.concurrency import run_in_threadpool

        body = await request.body()
        return await run_in_threadpool(razorpay_event, request.headers.get("x-razorpay-signature", ""), request.headers.get("x-razorpay-event-id", ""), body)

    def razorpay_event(signature: str, event_id: str, body: bytes):
        if gateway is None or getattr(gateway, "name", "") not in ("mock", "razorpay_test"):
            raise Problem(503, "not_activated", "Payments are not set up on this server.")
        if len(body) > 64_000:
            raise Problem(413, "too_large", "That event is too large.")
        try:
            ok = gateway.verify_webhook(body, signature[:200])
        except NotActivated:
            ok = False
        if not ok:
            # nothing about the event is stored (a forged event id must not block the real one); one audit row
            with tx("mb_app", DbContext()) as cur:
                cur.execute("SELECT mb.cr_webhook_refused('razorpay', 'bad_signature')")
            raise Problem(401, "bad_signature", "The signature did not match.")
        try:
            ev = gateways._parse(body, event_id[:100])  # noqa: SLF001 - the shared Razorpay body reader
        except ProviderError as e:
            raise Problem(400, "bad_webhook_body", "The event could not be read.") from e
        if not event_id or len(event_id) > 100:
            raise Problem(400, "event_id_required", "The event id is missing.")
        payload = {"type": ev.type, "order_id": ev.order_id, "payment_id": ev.payment_id, "amount_paise": ev.amount_paise, "currency": ev.currency}
        with tx("mb_app", DbContext()) as cur:
            return run(cur, None, "payments.webhook", "mb.cr_webhook_payment(%s, %s, %s, %s::jsonb)", ("razorpay", event_id, hashlib.sha256(body).digest(), json.dumps(payload)))

    @when(app.post("/api/v2/webhooks/stripe"))
    async def stripe_webhook(request: Request):
        await request.body()
        # Stripe is the second gateway (D32): its adapter is a disabled stub until the owner activates it; the
        # signature check (gateways.stripe_signature_ok) is ready and tested, but no event is accepted before then.
        from starlette.concurrency import run_in_threadpool

        await run_in_threadpool(stripe_refused)
        raise Problem(503, "not_activated", "Stripe is not set up on this server.")

    def stripe_refused() -> None:
        with tx("mb_app", DbContext()) as cur:
            cur.execute("SELECT mb.cr_webhook_refused('stripe', 'not_activated')")

    return credits
