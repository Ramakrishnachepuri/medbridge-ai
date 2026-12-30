"""P5.C payment webhooks (rows 7.5, 7.16): the Razorpay signature is checked before anything is stored (a forged event
stores nothing), each event id is taken once, a captured top-up whose amount matches its order credits the payer once,
a mismatch credits nothing; the razorpay_test adapter without the owner's test key refuses every event; Stripe stays
off (503) while its signature check is ready; buying credits is refused in the pilot. Synthetic data only: the
top-up payment row below is written by the test as the table owner (no real order exists or can be made)."""

from __future__ import annotations

import hashlib
import hmac
import json
import time
import uuid

import pytest

from medbridge.saas.providers import payments as gw
from medbridge.saas.providers.base import NotActivated

from .conftest import T, U
from .p5c_helpers import audit_rows, balance, credits_on, ledger_sums  # noqa: F401 - fixtures


def _event(order_id: str, amount: int = 5000, currency: str = "INR", kind: str = "payment.captured") -> bytes:
    pay = {"id": "pay_" + uuid.uuid4().hex[:14], "order_id": order_id, "amount": amount, "currency": currency, "status": "captured"}
    return json.dumps({"event": kind, "payload": {"payment": {"entity": pay}}}).encode()


def _post(client, body: bytes, sig: str | None = None, event_id: str | None = None, path: str = "/api/v2/webhooks/razorpay"):
    sig = sig if sig is not None else hmac.new(gw.MOCK_WEBHOOK_SECRET.encode(), body, hashlib.sha256).hexdigest()
    return client.post(
        path, content=body, headers={"X-Razorpay-Signature": sig, "X-Razorpay-Event-Id": event_id or "evt_" + uuid.uuid4().hex[:16], "Content-Type": "application/json"}
    )


def _topup(owner, order_id: str, amount: int = 5000, credits: int = 50) -> str:
    owner.execute("RESET ROLE")
    return owner.execute(
        "INSERT INTO mb.payments (tenant_id, payer_user_id, provider, provider_order_id, amount_paise, purpose, credits, idempotency_key)"
        " VALUES (%s, %s, 'mock', %s, %s, 'credit_topup', %s, %s) RETURNING id::text",
        (T["platform"], U["asha"], order_id, amount, credits, "topup-" + uuid.uuid4().hex[:12]),
    ).fetchone()[0]


def test_a_forged_signature_stores_nothing_and_is_audited(credits_on, client, owner):  # noqa: F811
    r = _post(client, _event("order_x"), sig="0" * 64, event_id="evt_forged_000001")
    assert r.status_code == 401 and r.json()["error"] == "bad_signature"
    assert owner.execute("SELECT count(*) FROM mb.webhook_events").fetchone()[0] == 0
    rows = audit_rows(owner, "payments.webhook")
    assert len(rows) == 1 and rows[0]["outcome"] == "denied" and "bad_signature" in rows[0]["details"]


def test_each_event_is_taken_once_and_a_matching_top_up_credits_once(credits_on, client, login, owner):  # noqa: F811
    asha = login("asha")
    start = balance(asha)["balance"]
    pid = _topup(owner, "order_mock_topup_0001")
    body = _event("order_mock_topup_0001")
    r = _post(client, body, event_id="evt_topup_000001")
    assert r.status_code == 200 and r.json()["outcome"] == "captured", r.text
    assert _post(client, body, event_id="evt_topup_000001").json() == {"duplicate": True, "outcome": "already_received"}
    # a second event for the same payment (another id) does not credit again
    assert _post(client, _event("order_mock_topup_0001"), event_id="evt_topup_000002").json()["outcome"] == "captured"
    assert balance(asha)["balance"] == start + 50
    owner.execute("RESET ROLE")
    assert owner.execute("SELECT status::text FROM mb.payments WHERE id = %s", (pid,)).fetchone()[0] == "captured"
    assert owner.execute("SELECT count(*) FROM mb.credit_journal WHERE kind = 'purchase'").fetchone()[0] == 1
    assert owner.execute("SELECT count(*) FROM mb.webhook_events WHERE source = 'razorpay'").fetchone()[0] == 2
    mins = owner.execute("SELECT payload_min::text FROM mb.webhook_events").fetchall()
    assert all("asha" not in m[0] and "email" not in m[0] for m in mins)
    assert ledger_sums(owner) == (0, 0)


def test_an_amount_mismatch_or_an_unknown_order_credits_nothing(credits_on, client, login, owner):  # noqa: F811
    asha = login("asha")
    start = balance(asha)["balance"]
    _topup(owner, "order_mock_topup_0002", amount=5000)
    assert _post(client, _event("order_mock_topup_0002", amount=100)).json()["outcome"] == "amount_mismatch"
    assert _post(client, _event("order_mock_topup_0002", currency="USD")).json()["outcome"] == "amount_mismatch"
    assert _post(client, _event("order_unknown_0003")).json()["outcome"] == "no_matching_order"
    assert _post(client, _event("order_mock_topup_0002", kind="payment.failed")).json()["outcome"] == "ignored"
    assert balance(asha)["balance"] == start
    assert _post(client, b"not json at all").status_code == 400


def test_razorpay_test_mode_without_the_owners_test_key_refuses_every_event():
    body = _event("order_x")
    mock_sig = hmac.new(gw.MOCK_WEBHOOK_SECRET.encode(), body, hashlib.sha256).hexdigest()
    nokey = gw.RazorpayTestGateway()  # no key exists: the owner has not activated test mode
    assert nokey.verify_webhook(body, mock_sig) is False and nokey.verify_payment("order_1", "pay_1", "x") is False
    synthetic = gw.RazorpayTestGateway(key_secret="rzp_test_synthetic_only", webhook_secret="whsec_synthetic_only")
    good = hmac.new(b"whsec_synthetic_only", body, hashlib.sha256).hexdigest()
    assert synthetic.verify_webhook(body, good) is True and synthetic.verify_webhook(body + b" ", good) is False
    with pytest.raises(NotActivated):
        synthetic.create_order(5000, "r1", "key-12345678")  # every network call stays disabled


def test_stripe_stays_off_and_its_signature_check_is_real(credits_on, client):  # noqa: F811
    r = client.post("/api/v2/webhooks/stripe", content=b"{}", headers={"Stripe-Signature": "t=1,v1=00"})
    assert r.status_code == 503 and r.json()["error"] == "not_activated"
    secret, body, now = "whsec_synthetic_only", b'{"id":"evt_1"}', time.time()
    t = int(now)
    good = hmac.new(secret.encode(), f"{t}.".encode() + body, hashlib.sha256).hexdigest()
    assert gw.stripe_signature_ok(secret, f"t={t},v1={good}", body, now)
    assert gw.stripe_signature_ok(secret, f"t={t},v1={'0' * 64},v1={good}", body, now)  # rotated secrets: any v1
    assert not gw.stripe_signature_ok(secret, f"t={t},v1={good}", body + b" ", now)  # tampered body
    assert not gw.stripe_signature_ok(secret, f"t={t},v1={good}", body, now + 301)  # replay outside 5 minutes
    assert not gw.stripe_signature_ok("", f"t={t},v1={good}", body, now)
    assert not gw.stripe_signature_ok(secret, f"v1={good}", body, now)


def test_buying_credits_is_refused_in_the_pilot_and_paid_plans_do_not_exist(credits_on, login, owner):  # noqa: F811
    asha = login("asha")
    r = asha.post("/api/v2/credits/topups", {"pack": "pack_50"})
    assert r.status_code == 409 and r.json()["error"] == "payments_off" and "0" in r.json()["message"]
    sub = asha.get("/api/v2/subscriptions").json()
    assert sub["paid_plans"] is False and all(p["price_paise"] == 0 for p in sub["plans"]) and sub["payments"]["real_payments"] is False
    assert sub["payments"]["status"] == "mock_test_mode"
    owner.execute("RESET ROLE")
    assert owner.execute("SELECT count(*) FROM mb.payments WHERE purpose <> 'appointment'").fetchone()[0] == 0
    assert [r["outcome"] for r in audit_rows(owner, "credits.topup")] == ["denied"]


@pytest.mark.parametrize("name,status", [("razorpay_test", "needs_owner_test_key"), ("mock", "mock_test_mode"), ("", "not_configured")])
def test_payments_status_names_the_owner_step(name, status):
    from medbridge.saas.credits import payments_status

    s = payments_status(name)
    assert s["status"] == status and s["real_payments"] is False
