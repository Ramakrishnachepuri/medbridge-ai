"""P5.C Platform Admin pricing controls (row 7.13): price lists as versions (draft, a second platform admin approves,
live, the old one retired), patient plans and entitlements, promo codes, credit adjustments and refunds. Only platform
admins in the platform workspace with two-step sign-in; every change needs a fresh authenticator code and is audited.
Every price stays 0 and referral rewards stay disabled. Synthetic data only."""

from __future__ import annotations

import copy

from .conftest import T, U
from .p5c_helpers import ask, audit_rows, balance, credits_on, fake_ask, key, ledger_sums  # noqa: F401 - fixtures


def _live(owner) -> dict:
    owner.execute("RESET ROLE")
    return owner.execute("SELECT config FROM mb.pricing_versions WHERE status = 'live'").fetchone()[0]


def test_only_platform_admins_with_two_step_sign_in_reach_pricing(credits_on, login):  # noqa: F811
    paths = ("/api/v2/admin/pricing/versions", "/api/v2/admin/plans", "/api/v2/admin/promos")
    for who, tenant, mfa in (("asha", None, False), ("clinicadmin", T["clinic"], True), ("auditor", None, True)):
        s = login(who, tenant, mfa=mfa)
        for p in paths:
            assert s.get(p).status_code == 403, (who, p)
    plain = login("padmin1")  # no two-step sign-in yet
    assert plain.get(paths[0]).status_code == 403
    pa = login("padmin1", mfa=True)
    for p in paths:
        assert pa.get(p).status_code == 200, p
    assert pa.get(paths[0], tenant=T["clinic"]).status_code == 403  # the platform workspace only


def test_a_new_price_list_needs_a_second_admin_and_retires_the_old_one(credits_on, login, owner):  # noqa: F811
    p1, p2 = login("padmin1", mfa=True), login("padmin2", mfa=True)
    cfg = copy.deepcopy(_live(owner))
    cfg["actions"]["report_analysis"] = 3
    cfg["monthly_allowance"] = 40
    r = p1.post("/api/v2/admin/pricing/versions", {"config": cfg, "note": "Report analysis 3 credits (synthetic)"})
    assert r.status_code == 201, r.text
    v = r.json()
    assert v["version"] == 2 and v["status"] == "draft"
    assert _live(owner)["actions"]["report_analysis"] == 2  # a draft changes nothing
    own = p1.post(f"/api/v2/admin/pricing/versions/{v['id']}/approve")
    assert own.status_code == 403 and "second platform admin" in own.json()["message"]
    ok = p2.post(f"/api/v2/admin/pricing/versions/{v['id']}/approve")
    assert ok.status_code == 200 and ok.json()["status"] == "live" and ok.json()["retired"] == 1
    assert _live(owner)["actions"]["report_analysis"] == 3
    items = {i["version"]: i["status"] for i in p1.get("/api/v2/admin/pricing/versions").json()["items"]}
    assert items == {2: "live", 1: "retired"}
    assert p2.post(f"/api/v2/admin/pricing/versions/{v['id']}/approve").status_code == 409  # only a draft
    assert [r["outcome"] for r in audit_rows(owner, "pricing.version.create")] == ["success"]
    approvals = audit_rows(owner, "pricing.version.approve")
    assert [r["outcome"] for r in approvals] == ["denied", "success", "denied"] and approvals[1]["actor"] == U["padmin2"]


def test_a_price_above_zero_a_cost_on_booking_or_referrals_are_refused(credits_on, login, owner):  # noqa: F811
    p1 = login("padmin1", mfa=True)
    base = _live(owner)
    bad = [
        {**base, "plans": {**base["plans"], "b2c_free": {"kind": "individual", "price_paise": 9900, "monthly_allowance": 30}}},
        {**base, "actions": {**base["actions"], "booking": 1}},
        {**base, "referral": {"enabled": True, "referrer_credits": 5, "referred_credits": 5}},
    ]
    for cfg in bad:
        r = p1.post("/api/v2/admin/pricing/versions", {"config": cfg})
        assert r.status_code == 409, r.text
    owner.execute("RESET ROLE")
    assert owner.execute("SELECT count(*) FROM mb.pricing_versions").fetchone()[0] == 1


def test_changes_need_a_fresh_authenticator_code(credits_on, login, owner):  # noqa: F811
    p1 = login("padmin1", mfa=True)
    owner.execute("RESET ROLE")
    owner.execute("UPDATE mb_auth.sessions SET mfa_at = now() - interval '6 minutes' WHERE user_id = %s", (U["padmin1"],))
    r = p1.post("/api/v2/admin/promos", {"code": "STALE10", "credits": 10})
    assert r.status_code == 403 and r.json()["error"] == "step_up_required"
    assert p1.get("/api/v2/admin/promos").status_code == 200  # reading needs no fresh code
    assert p1.mfa().post("/api/v2/admin/promos", {"code": "FRESH10", "credits": 10}).status_code == 200


def test_plans_and_entitlements_stay_free_and_patient_only(credits_on, login, owner):  # noqa: F811
    p1 = login("padmin1", mfa=True)
    plans = {p["code"]: p for p in p1.get("/api/v2/admin/plans").json()["items"]}
    assert set(plans) >= {"b2c_free", "b2c_family_free"} and plans["b2c_family_free"]["features"]["family_pool"] == {"enabled": True, "limit": 6}
    r = p1.post("/api/v2/admin/plans", {"code": "b2c_care_plus", "name": "Care plus (synthetic)", "features": {"ai_credits": {"enabled": True, "limit": 200}}})
    assert r.status_code == 200 and r.json()["features"]["ai_credits"]["limit"] == 200 and r.json()["in_live_price_list"] is False
    assert p1.post("/api/v2/admin/plans", {"code": "b2c_paid", "name": "Paid (synthetic)", "price_paise": 19900}).status_code == 409
    assert p1.post("/api/v2/admin/plans", {"code": "clinic_std", "name": "Clinic"}).status_code == 409  # not a patient plan
    assert len(audit_rows(owner, "pricing.plan.set")) == 3


def test_promo_codes_add_credits_once_per_person_and_referral_codes_stay_off(credits_on, login, owner):  # noqa: F811
    p1 = login("padmin1", mfa=True)
    assert p1.post("/api/v2/admin/promos", {"code": "WELCOME10", "credits": 10, "expiry_days": 30, "max_redemptions": 1}).status_code == 200
    assert p1.post("/api/v2/admin/promos", {"code": "FRIEND5", "credits": 5, "kind": "referral"}).status_code == 409  # active referral: refused
    assert p1.post("/api/v2/admin/promos", {"code": "FRIEND5", "credits": 5, "kind": "referral", "active": False}).status_code == 200
    asha, ravi = login("asha"), login("ravi")
    start = balance(asha)["balance"]
    r = asha.post("/api/v2/promo/redeem", {"code": "welcome10"})
    assert r.status_code == 200 and r.json()["credits"] == 10
    assert balance(asha)["balance"] == start + 10
    assert asha.post("/api/v2/promo/redeem", {"code": "WELCOME10"}).status_code == 409  # once per person
    assert ravi.post("/api/v2/promo/redeem", {"code": "WELCOME10"}).status_code == 409  # used up (max 1)
    assert ravi.post("/api/v2/promo/redeem", {"code": "FRIEND5"}).status_code == 404  # referral codes are not redeemable
    assert ravi.post("/api/v2/promo/redeem", {"code": "NOPE1234"}).status_code == 404
    ref = ravi.get("/api/v2/referrals").json()
    assert ref["enabled"] is False and ref["code"] is None
    promos = {p["code"]: p for p in p1.get("/api/v2/admin/promos").json()["items"]}
    assert promos["WELCOME10"]["redeemed"] == 1 and promos["FRIEND5"]["active"] is False
    assert ledger_sums(owner) == (0, 0)


def test_wrong_promo_codes_are_limited_per_person(credits_on, login, owner):  # noqa: F811
    """SEC-08 (security assessment live test, 2026-12-30): wrong promo codes could be guessed without limit. Now 10
    wrong codes per person per hour, then 429 for that person (even for a good code); other people are not affected.
    The limiter keeps only a hashed user id."""
    p1 = login("padmin1", mfa=True)
    assert p1.post("/api/v2/admin/promos", {"code": "GOOD10", "credits": 10, "expiry_days": 30}).status_code == 200
    ravi, asha = login("ravi"), login("asha")
    for i in range(10):
        assert ravi.post("/api/v2/promo/redeem", {"code": f"WRONG{i:03d}"}).status_code == 404
    r = ravi.post("/api/v2/promo/redeem", {"code": "WRONG999"})
    assert r.status_code == 429 and r.json()["error"] == "rate_limited"
    assert ravi.post("/api/v2/promo/redeem", {"code": "GOOD10"}).status_code == 429
    assert asha.post("/api/v2/promo/redeem", {"code": "WRONG000"}).status_code == 404  # per person
    assert asha.post("/api/v2/promo/redeem", {"code": "GOOD10"}).status_code == 200
    owner.execute("RESET ROLE")
    buckets = [b for (b,) in owner.execute("SELECT bucket FROM mb_auth.attempts WHERE bucket LIKE 'promo_fail:%'").fetchall()]
    assert len(buckets) == 11 and not any(U["ravi"] in b or U["asha"] in b for b in buckets)
    assert ledger_sums(owner) == (0, 0)


def test_adjustments_and_refunds_are_bounded_idempotent_and_audited(credits_on, fake_ask, login, owner):  # noqa: F811
    p1 = login("padmin1", mfa=True)
    asha = login("asha")
    start = balance(asha)["balance"]
    h = key()
    r = p1.post("/api/v2/admin/credits/adjust", {"user_id": U["asha"], "credits": 5, "reason": "goodwill"}, headers=h)
    assert r.status_code == 200 and r.json()["balance"] == start + 5
    again = p1.post("/api/v2/admin/credits/adjust", {"user_id": U["asha"], "credits": 5, "reason": "goodwill"}, headers=h)
    assert again.json()["journal_id"] == r.json()["journal_id"] and again.json()["balance"] == start + 5
    assert p1.post("/api/v2/admin/credits/adjust", {"user_id": U["asha"], "credits": -9999, "reason": "correction"}, headers=key()).status_code == 409
    assert p1.post("/api/v2/admin/credits/adjust", {"user_id": U["asha"], "credits": 5, "reason": "because"}, headers=key()).status_code == 409
    rm = p1.post("/api/v2/admin/credits/adjust", {"user_id": U["asha"], "credits": -3, "reason": "correction"}, headers=key())
    assert rm.status_code == 200 and rm.json()["balance"] == start + 2
    # an admin refund of a charge, once
    assert ask(asha, headers=key()).json()["credits"]["charged"] == 1
    owner.execute("RESET ROLE")
    jid = owner.execute("SELECT id::text FROM mb.credit_journal WHERE kind = 'usage'").fetchone()[0]
    f1 = p1.post("/api/v2/admin/refunds", {"journal_id": jid, "reason": "complaint"})
    f2 = p1.post("/api/v2/admin/refunds", {"journal_id": jid, "reason": "complaint"})
    assert f1.status_code == 200 and f1.json()["refund_id"] == f2.json()["refund_id"]
    assert balance(asha)["balance"] == start + 2
    assert asha.post("/api/v2/admin/refunds", {"journal_id": jid, "reason": "complaint"}).status_code == 403
    rows = audit_rows(owner, "credits.adjust")
    assert [r["outcome"] for r in rows] == ["success", "denied", "denied", "success"] and all(
        "goodwill" in r["details"] or "correction" in r["details"] or r["outcome"] == "denied" for r in rows
    )
    assert ledger_sums(owner) == (0, 0)
