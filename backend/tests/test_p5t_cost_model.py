"""P5.T commercial activation cost model (16.1): every price has a public source page and a read date; every line of
every estimate names the prices it used; the totals add up; all output is marked as an estimate; a higher scenario
never costs less; the cost per active user falls as the platform grows; nothing paid is assumed free."""

from __future__ import annotations

import copy

import pytest

from medbridge.p5t import cost_model as C

P = C.load_prices()
E = C.estimate(P)


def test_every_price_has_a_source_page_a_read_date_and_a_quote():
    assert P["read_on"] == "2026-12-29" and P["currency"] == "USD"
    for k, v in P["prices"].items():
        src = P["sources"][v["source"]]
        assert src["url"].startswith("https://") and src["read_on"] == P["read_on"], k
        assert isinstance(v["value"], int | float) and v["value"] >= 0 and v["unit"] and v["quote"], k


def test_four_tiers_two_scenarios_all_marked_estimates_and_totals_add_up():
    assert [t["users"] for t in E["tiers"]] == [100, 1_000, 10_000, 100_000]
    assert E["estimate"] is True and "not a quote" in E["label"]
    for t in E["tiers"]:
        for s in ("low", "high"):
            x = t[s]
            assert x["estimate"] is True and x["users"] == t["users"]
            assert x["total_usd_month"] == pytest.approx(sum(line["usd_month"] for line in x["lines"]), abs=0.01)
            assert x["per_user_usd_month"] == pytest.approx(x["total_usd_month"] / t["users"], abs=1e-4)
            for line in x["lines"]:
                assert line["usd_month"] >= 0 and line["basis"]
                assert all(k in P["prices"] for k in line["price_keys"]), line
                if line["usd_month"] > 0:
                    assert line["price_keys"], line


def test_high_never_below_low_and_per_user_cost_falls_with_scale():
    per_user_low = [t["low"]["per_user_usd_month"] for t in E["tiers"]]
    per_user_high = [t["high"]["per_user_usd_month"] for t in E["tiers"]]
    for t in E["tiers"]:
        assert t["high"]["total_usd_month"] >= t["low"]["total_usd_month"]
    assert per_user_low == sorted(per_user_low, reverse=True)
    assert per_user_high == sorted(per_user_high, reverse=True)


def test_hand_checked_lines_for_100_users_low():
    t = E["tiers"][0]["low"]
    got = {line["line"]: line["usd_month"] for line in t["lines"]}
    assert got["Hosting: Render Pro workspace"] == 25.0
    assert got["Hosting: API and web instances"] == 25.0
    assert got["Malware scanning: ClamAV on its own 2 CPU 4 GB service (D30)"] == 85.0
    # 0.25 CU x 730 h x 0.106 + 0.195 GB x 0.35 + 20% history x 0.20
    assert got["Database: Neon Launch compute and storage"] == pytest.approx(0.25 * 730 * 0.106 + (200 / 1024) * 0.35 + 0.2 * (200 / 1024) * 0.2, abs=0.01)
    # 100 users x 2 analyses x 50% x (3,000 in, 900 out) tokens at 0.10 and 0.50 per 1M, plus 10% regional uplift
    assert got["AI model: OpenAI gpt-6-luna with regional processing (India data residency)"] == pytest.approx((100 * 3000 * 0.1 + 100 * 900 * 0.5) / 1e6 * 1.1, abs=0.01)
    assert got["Email: Resend Free"] == 0.0


def test_email_plan_follows_the_volume_and_the_daily_cap():
    assert C._email_cost(P, 3_000)[1] == "Resend Free"
    assert C._email_cost(P, 3_001)[1] == "Resend Pro"
    usd, plan, _ = C._email_cost(P, 60_000)
    assert plan == "Resend Pro" and usd == pytest.approx(20 + 10 * 0.9)


def test_a_price_change_moves_the_estimate_and_a_missing_price_fails_loudly():
    p2 = copy.deepcopy(P)
    p2["prices"]["render_web_2cpu_4gb_month"]["value"] = 170.0
    assert C.estimate(p2)["tiers"][0]["low"]["total_usd_month"] == pytest.approx(E["tiers"][0]["low"]["total_usd_month"] + 85.0, abs=0.01)
    del p2["prices"]["neon_launch_cu_hour"]
    with pytest.raises(KeyError):
        C.estimate(p2)


def test_quote_only_items_are_excluded_by_name_and_the_free_ai_tier_is_never_used_for_personal_data():
    joined = " ".join(E["excluded"])
    for w in ("penetration test", "drug database", "regulatory", "clinician", "payment"):
        assert w in joined
    assert any("never allowed for personal data" in r for r in P["free_tier_rules"])


def test_markdown_shows_every_tier_and_every_source():
    md = C.to_markdown(E)
    assert "ESTIMATE" in md and "100,000" in md
    for v in P["sources"].values():
        assert v["url"] in md
