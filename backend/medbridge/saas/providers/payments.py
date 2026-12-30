"""Service 12, payments (D32): the ``PaymentGateway`` interface. Test mode only; real payments are off.

MedBridge keeps the credit ledger itself (P5.C); a gateway only moves money for top-ups and subscriptions. All
prices are 0 in the pilot, so nothing here is ever called with real money.

Interface: ``create_order(amount_paise, receipt, idempotency_key)``, ``verify_payment(order_id, payment_id,
signature)``, ``verify_webhook(raw_body, signature)``, ``parse_webhook(raw_body, signature, event_id)`` (refuses a
bad signature and a replayed event id), ``fetch_payment(payment_id)``, ``capture(payment_id, amount_paise)``,
``refund(payment_id, amount_paise, idempotency_key)`` and ``reconcile(order, payment)`` (amount or currency
mismatch is refused).

Adapters (SAAS_PAYMENT_ADAPTER, the same variable as the M4 refund adapter; default ``mock`` outside prod, none in
prod, as before):
* ``mock``          mock  deterministic test-mode gateway (ids from the idempotency key, signed webhooks with a
  dev-only secret); never in prod.
* ``razorpay_test`` needs paid activation (code): the Razorpay signature checks below are real (HMAC-SHA256 of
  ``order_id|payment_id`` with the key secret; of the raw webhook body with the webhook secret, header
  X-Razorpay-Signature, razorpay.com/docs/webhooks/validate-test), but every network call is disabled: no keys,
  no account, no sign-up. Activation needs the owner's approval, test keys in the host's secret store, recorded
  contract cassettes, and SAAS_FLAG_REAL_PAYMENTS still off.
* ``stripe_test``   needs paid activation (code): disabled stub (Stripe second, D32).
* ``razorpay_live``, ``stripe_live``: never selectable in F0 (refused in every environment).
"""

from __future__ import annotations

import hashlib
import hmac
import json
import threading
from dataclasses import dataclass, field

from .base import NotActivated, ProviderError

LIVE_MODES = ("razorpay_live", "stripe_live")
MOCK_WEBHOOK_SECRET = "mock-webhook-secret-dev-only"  # dev and test only; mock never runs in prod


@dataclass(frozen=True)
class Order:
    id: str
    amount_paise: int
    currency: str
    receipt: str
    status: str = "created"


@dataclass(frozen=True)
class Payment:
    id: str
    order_id: str
    amount_paise: int
    currency: str
    status: str  # authorized | captured | refunded | failed


@dataclass(frozen=True)
class Refund:
    id: str
    payment_id: str
    amount_paise: int
    status: str  # processed | failed


@dataclass(frozen=True)
class WebhookEvent:
    id: str
    type: str
    payment_id: str
    order_id: str
    amount_paise: int
    currency: str


def _amount(amount_paise: int) -> int:
    if not isinstance(amount_paise, int) or isinstance(amount_paise, bool) or amount_paise <= 0 or amount_paise > 10_000_000:
        raise ProviderError("invalid_amount")
    return amount_paise


def _key(k: str) -> str:
    if not k or len(k) < 8 or len(k) > 100:
        raise ProviderError("idempotency_key_required")
    return k


def hmac_hex(secret: str, message: bytes) -> str:
    return hmac.new(secret.encode(), message, hashlib.sha256).hexdigest()


def razorpay_payment_signature(key_secret: str, order_id: str, payment_id: str) -> str:
    return hmac_hex(key_secret, f"{order_id}|{payment_id}".encode())


def stripe_signature_ok(secret: str, header: str, raw_body: bytes, now: float, tolerance_s: int = 300) -> bool:
    """Stripe webhook signature (Stripe-Signature: t=<unix>,v1=<hex>[,v1=...]): HMAC-SHA256 of "<t>.<raw body>" with
    the endpoint secret, constant-time compare, refused outside the tolerance (replay window). Pure: no network."""
    if not secret or not header or len(header) > 1000:
        return False
    t, sigs = None, []
    for part in header.split(","):
        k, _, v = part.strip().partition("=")
        if k == "t" and v.isdigit():
            t = int(v)
        elif k == "v1" and v:
            sigs.append(v)
    if t is None or not sigs or abs(now - t) > tolerance_s:
        return False
    want = hmac_hex(secret, f"{t}.".encode() + raw_body)
    return any(hmac.compare_digest(want, s) for s in sigs)


def reconcile(order: Order, payment: Payment) -> None:
    if payment.order_id != order.id:
        raise ProviderError("order_mismatch")
    if payment.amount_paise != order.amount_paise or payment.currency != order.currency:
        raise ProviderError("amount_mismatch")


class _Replay:
    def __init__(self):
        self.seen: set[str] = set()
        self.lock = threading.Lock()

    def first(self, event_id: str) -> bool:
        with self.lock:
            if event_id in self.seen:
                return False
            self.seen.add(event_id)
            return True


@dataclass
class MockGateway:
    """Test mode only. Same idempotency key, same order or refund id (no double charge, no double refund)."""

    name: str = "mock"
    secret: str = "mock-key-secret-dev-only"
    webhook_secret: str = MOCK_WEBHOOK_SECRET
    orders: dict = field(default_factory=dict)
    payments: dict = field(default_factory=dict)
    refunds: dict = field(default_factory=dict)
    _replay: _Replay = field(default_factory=_Replay, repr=False)

    def _id(self, prefix: str, *parts: object) -> str:
        return prefix + hashlib.sha256("|".join(map(str, parts)).encode()).hexdigest()[:18]

    def create_order(self, amount_paise: int, receipt: str, idempotency_key: str, currency: str = "INR") -> Order:
        oid = self._id("order_mock_", _amount(amount_paise), currency, receipt, _key(idempotency_key))
        if currency != "INR":
            raise ProviderError("currency_not_supported")
        return self.orders.setdefault(oid, Order(oid, amount_paise, currency, receipt[:40]))

    def simulate_payment(self, order_id: str, amount_paise: int | None = None) -> tuple[Payment, str]:
        """Test helper: the checkout result the phone would return (payment and its signature)."""
        o = self.orders[order_id]
        pid = self._id("pay_mock_", order_id)
        p = self.payments.setdefault(pid, Payment(pid, order_id, amount_paise or o.amount_paise, o.currency, "authorized"))
        return p, razorpay_payment_signature(self.secret, order_id, pid)

    def verify_payment(self, order_id: str, payment_id: str, signature: str) -> bool:
        return hmac.compare_digest(razorpay_payment_signature(self.secret, order_id, payment_id), signature or "")

    def verify_webhook(self, raw_body: bytes, signature: str) -> bool:
        return hmac.compare_digest(hmac_hex(self.webhook_secret, raw_body), signature or "")

    def parse_webhook(self, raw_body: bytes, signature: str, event_id: str) -> WebhookEvent:
        if not self.verify_webhook(raw_body, signature):
            raise ProviderError("bad_signature")
        if not event_id or len(event_id) > 100:
            raise ProviderError("event_id_required")
        ev = _parse(raw_body, event_id)
        if not self._replay.first(event_id):
            raise ProviderError("replayed_event")
        return ev

    def fetch_payment(self, payment_id: str) -> Payment:
        p = self.payments.get(payment_id)
        if p is None:
            raise ProviderError("unknown_payment")
        return p

    def capture(self, payment_id: str, amount_paise: int) -> Payment:
        p = self.fetch_payment(payment_id)
        if p.amount_paise != _amount(amount_paise):
            raise ProviderError("amount_mismatch")
        if p.status not in ("authorized", "captured"):
            raise ProviderError("not_capturable")
        p = Payment(p.id, p.order_id, p.amount_paise, p.currency, "captured")
        self.payments[p.id] = p
        return p

    def refund(self, payment_id: str, amount_paise: int, idempotency_key: str) -> Refund:
        p = self.fetch_payment(payment_id)
        rid = self._id("rfnd_mock_", payment_id, _amount(amount_paise), _key(idempotency_key))
        if rid in self.refunds:
            return self.refunds[rid]
        done = sum(r.amount_paise for r in self.refunds.values() if r.payment_id == payment_id)
        if p.status != "captured" or done + amount_paise > p.amount_paise:
            raise ProviderError("refund_exceeds_payment")
        return self.refunds.setdefault(rid, Refund(rid, payment_id, amount_paise, "processed"))


class RazorpayTestGateway:
    """Razorpay test mode, prepared and disabled. The signature checks are pure functions (no network) and are
    covered by the contract tests with a synthetic secret; every call that would reach Razorpay raises
    NotActivated and no HTTP client exists in F0."""

    name = "razorpay_test"
    API = "https://api.razorpay.com/v1"

    def __init__(self, key_secret: str = "", webhook_secret: str = ""):
        self._secret, self._wsecret = key_secret, webhook_secret
        self._replay = _Replay()

    def verify_payment(self, order_id: str, payment_id: str, signature: str) -> bool:
        return bool(self._secret) and hmac.compare_digest(razorpay_payment_signature(self._secret, order_id, payment_id), signature or "")

    def verify_webhook(self, raw_body: bytes, signature: str) -> bool:
        return bool(self._wsecret) and hmac.compare_digest(hmac_hex(self._wsecret, raw_body), signature or "")

    def parse_webhook(self, raw_body: bytes, signature: str, event_id: str) -> WebhookEvent:
        if not self.verify_webhook(raw_body, signature):
            raise ProviderError("bad_signature")
        if not event_id or len(event_id) > 100:
            raise ProviderError("event_id_required")
        ev = _parse(raw_body, event_id)
        if not self._replay.first(event_id):
            raise ProviderError("replayed_event")
        return ev

    def _off(self, *a, **k):
        raise NotActivated(self.name)

    create_order = fetch_payment = capture = refund = _off


def _parse(raw_body: bytes, event_id: str) -> WebhookEvent:
    try:
        d = json.loads(raw_body)
        p = d["payload"]["payment"]["entity"]
        return WebhookEvent(event_id, str(d["event"]), str(p["id"]), str(p.get("order_id", "")), int(p["amount"]), str(p["currency"]))
    except (ValueError, KeyError, TypeError):
        raise ProviderError("bad_webhook_body") from None


class StubGateway:
    def __init__(self, name: str):
        self.name = name

    def _off(self, *a, **k):
        raise NotActivated(self.name)

    create_order = verify_payment = verify_webhook = parse_webhook = fetch_payment = capture = refund = _off


def make(name: str, env: str):
    if name in LIVE_MODES:
        raise ProviderError("live_payments_off")
    if name == "mock":
        return MockGateway()
    if name == "razorpay_test":
        return RazorpayTestGateway()
    return StubGateway(name)
