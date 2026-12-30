"""P5.C isolation and family plans: with the flag off every route answers 404 and nothing is charged; only people in
the platform workspace reach their own credits; each person sees only their own history; the API role has no
privilege on the eight new tables; a family plan pools credits for the payer and holds each family member to the
monthly limit the payer set; a stranger or a doctor cannot charge someone else's person. Synthetic data only."""

from __future__ import annotations

import psycopg
import pytest

from .conftest import P, T, U, as_user
from .p5c_helpers import MEENA_LINK, ask, balance, credits_on, fake_ask, key, ledger_sums  # noqa: F401 - fixtures

TABLES = ("credit_accounts", "credit_journal", "credit_entries", "credit_lots", "pricing_versions", "user_subscriptions", "promo_codes", "promo_redemptions")
PERSON = [
    ("get", "/api/v2/credits/balance"),
    ("get", "/api/v2/credits/transactions"),
    ("post", "/api/v2/credits/topups"),
    ("post", "/api/v2/promo/redeem"),
    ("get", "/api/v2/referrals"),
    ("get", "/api/v2/subscriptions"),
    ("post", "/api/v2/subscriptions"),
]
ADMIN = [
    ("get", "/api/v2/admin/pricing/versions"),
    ("post", "/api/v2/admin/pricing/versions"),
    ("post", "/api/v2/admin/pricing/versions/00000000-0000-0000-0000-000000000099/approve"),
    ("get", "/api/v2/admin/plans"),
    ("post", "/api/v2/admin/plans"),
    ("get", "/api/v2/admin/promos"),
    ("post", "/api/v2/admin/promos"),
    ("post", "/api/v2/admin/credits/adjust"),
    ("post", "/api/v2/admin/refunds"),
]


def _call(s, m, p):
    return s.get(p) if m == "get" else s.post(p, {})


def test_flag_off_every_route_is_404_nothing_is_charged_and_no_feature_is_shown(fake_ask, login, client, owner):  # noqa: F811
    asha, pa = login("asha"), login("padmin1", mfa=True)
    for m, p in PERSON:
        assert _call(asha, m, p).status_code == 404, p
    for m, p in ADMIN:
        assert _call(pa, m, p).status_code == 404, p
    for p in ("/api/v2/webhooks/razorpay", "/api/v2/webhooks/stripe"):
        assert client.post(p, content=b"{}").status_code == 404
    r = ask(asha, headers=key())
    assert r.status_code == 200 and r.json()["kind"] == "library" and "credits" not in r.json()
    assert "credits" not in asha.get("/api/v2/workspaces/patient").json().get("features", [])
    assert client.get("/api/v2/auth/options").json().get("credits") is False
    owner.execute("RESET ROLE")
    assert owner.execute("SELECT count(*) FROM mb.credit_accounts WHERE kind <> 'system'").fetchone()[0] == 0


def test_flag_on_the_patient_and_family_workspaces_name_the_feature(credits_on, login, client):  # noqa: F811
    assert "credits" in login("asha").get("/api/v2/workspaces/patient").json()["features"]
    assert "credits" in login("meena").get("/api/v2/workspaces/family").json()["features"]
    assert client.get("/api/v2/auth/options").json()["credits"] is True
    assert login("kiran", T["solo"], mfa=True).get("/api/v2/workspaces/doctor").json().get("features") in (None, [])


def test_only_people_in_the_platform_workspace_reach_credits(credits_on, login):  # noqa: F811
    assert login("farah", T["clinic"], mfa=True).get("/api/v2/credits/balance").status_code == 403
    assert login("clinicadmin", T["clinic"], mfa=True).get("/api/v2/credits/balance").status_code == 403
    assert login("asha").get("/api/v2/credits/balance", tenant=T["clinic"]).status_code == 403


def test_each_person_sees_only_their_own_history(credits_on, fake_ask, login):  # noqa: F811
    asha, ravi = login("asha"), login("ravi")
    balance(ravi)  # Ravi's first visit: his registration credits and allowance
    assert ask(asha, headers=key()).status_code == 200
    mine = {i["id"] for i in asha.get("/api/v2/credits/transactions").json()["items"]}
    theirs = ravi.get("/api/v2/credits/transactions").json()["items"]
    assert mine and theirs and not (mine & {i["id"] for i in theirs})
    assert all(i["kind"] in ("registration", "allowance") for i in theirs)


def test_the_api_role_has_no_privilege_on_the_ledger_tables(owner):
    owner.execute("RESET ROLE")
    for t in TABLES:
        for priv in ("SELECT", "INSERT", "UPDATE", "DELETE"):
            assert not owner.execute("SELECT has_table_privilege('mb_app', %s, %s)", (f"mb.{t}", priv)).fetchone()[0], (t, priv)
        assert owner.execute("SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid = %s::regclass", (f"mb.{t}",)).fetchone()[0], t
    as_user(owner, U["asha"], T["platform"])
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        owner.execute("SELECT * FROM mb.credit_journal")


def test_a_family_plan_pools_credits_and_holds_each_member_to_the_limit(credits_on, login, owner):  # noqa: F811
    asha, meena = login("asha"), login("meena")
    r = asha.post("/api/v2/subscriptions", {"plan_code": "b2c_family_free", "member_limits": {MEENA_LINK: 1}})
    assert r.status_code == 200, r.text
    assert r.json()["current"]["plan_code"] == "b2c_family_free" and r.json()["current"]["kind"] == "family"
    b = balance(asha)
    assert b["account"] == "family" and b["plan_kind"] == "family" and b["balance"] == 60  # the family allowance
    assert b["members"][0]["link_id"] == MEENA_LINK and b["members"][0]["limit"] == 1
    as_user(owner, U["meena"], T["platform"])
    with pytest.raises(psycopg.errors.RaiseException, match="credits_limit"):
        owner.execute("SELECT mb.cr_charge('report_analysis', %s, 'meena-for-asha-1')", (P["asha"],))  # 2 credits over a limit of 1
    owner.execute("RESET ROLE")
    assert asha.post("/api/v2/subscriptions", {"plan_code": "b2c_family_free", "member_limits": {MEENA_LINK: 3}}).status_code == 200
    as_user(owner, U["meena"], T["platform"])
    assert owner.execute("SELECT mb.cr_charge('report_analysis', %s, 'meena-for-asha-2')", (P["asha"],)).fetchone()[0]["charged"] == 2
    with pytest.raises(psycopg.errors.RaiseException, match="credits_limit"):
        owner.execute("SELECT mb.cr_charge('report_analysis', %s, 'meena-for-asha-3')", (P["asha"],))
    owner.execute("RESET ROLE")
    b = balance(asha)
    assert b["balance"] == 58 and b["members"][0]["used"] == 2
    # Meena's own credits are untouched, and she cannot change Asha's limits
    m = balance(meena)
    assert m["balance"] == 80 and m["account"] == "user"
    assert meena.post("/api/v2/subscriptions", {"plan_code": "b2c_free", "member_limits": {MEENA_LINK: 99}}).status_code == 409  # limits need a family plan
    assert meena.post("/api/v2/subscriptions", {"plan_code": "b2c_family_free", "member_limits": {MEENA_LINK: 99}}).status_code == 404
    owner.execute("RESET ROLE")
    assert owner.execute("SELECT monthly_credit_limit FROM mb.family_links WHERE id = %s", (MEENA_LINK,)).fetchone()[0] == 3
    # back to the individual plan: charges go to Asha's own account again; the pool keeps its balance
    assert asha.post("/api/v2/subscriptions", {"plan_code": "b2c_free"}).json()["current"]["plan_code"] == "b2c_free"
    assert balance(asha)["account"] == "user"
    assert ledger_sums(owner) == (0, 0)


def test_a_stranger_or_a_doctor_cannot_charge_someone_elses_person(credits_on, login, owner):  # noqa: F811
    balance(login("asha"))
    for who, tenant in (("stranger", T["platform"]), ("ravi", T["platform"]), ("farah", T["clinic"])):
        as_user(owner, U[who], tenant, "aal2")
        with pytest.raises(psycopg.errors.RaiseException, match="not_found"):
            owner.execute("SELECT mb.cr_charge('report_analysis', %s, %s)", (P["asha"], f"x-{who}-00001"))
    owner.execute("RESET ROLE")
    assert owner.execute("SELECT count(*) FROM mb.credit_journal WHERE kind = 'usage'").fetchone()[0] == 0
    as_user(owner, U["stranger"], T["platform"])
    with pytest.raises(psycopg.errors.RaiseException, match="no such charge"):
        owner.execute("SELECT mb.cr_refund('00000000-0000-0000-0000-000000000001', 'failed')")
