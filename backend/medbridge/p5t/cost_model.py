"""Commercial activation cost model (owner approval section 16, requirement 16.1): monthly infrastructure ESTIMATES
for 100, 1,000, 10,000 and 100,000 active users, from the list prices in ``data/p5t/pricing-<date>.json``.

Every number this module returns is an estimate built from (a) public list prices read on the date in the price file,
each with its source page, and (b) the usage assumptions in ``ASSUMPTIONS`` below, which are the build team's
planning figures, not measurements of real use. Two scenarios bracket the range:

* ``low``: speech stays on the device (browser, $0), a model reads only the harder half of the documents, few emails;
* ``high``: a model reads every document and renders Telugu and Hindi, server speech for voice, more storage and mail.

Nothing here is a quote. Excluded and listed in ``EXCLUDED``: payment fees, licensed drug data, penetration test,
regulatory advice, clinician and pharmacist review, translation, legal drafting, GST. Usage:
``python -m medbridge.p5t.cost_model [OUT_DIR]`` writes ``cost-estimates.json`` and ``cost-estimates.md``.
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

PRICE_FILE = Path(__file__).resolve().parents[3] / "data" / "p5t" / "pricing-2026-12-29.json"
TIERS = (100, 1_000, 10_000, 100_000)
SCENARIOS = ("low", "high")

# Planning assumptions per ACTIVE user per month (not measured; change them here and the tests recompute).
ASSUMPTIONS: dict[str, dict[str, float]] = {
    "low": {
        "analyses": 2,  # documents analysed
        "model_share": 0.5,  # share of analyses that go to a paid model (the rest: rules only)
        "in_tokens": 3_000,  # per model call
        "out_tokens": 900,
        "guidance_calls": 0,  # extra model calls for Which Doctor or voice follow-ups
        "voice_minutes_server": 0,  # browser speech on the device costs nothing
        "emails": 4,
        "stored_mb": 10,  # documents kept, cumulative average
        "db_mb": 2,
        "egress_mb": 30,
        "errors": 0.2,  # error events sent to monitoring
    },
    "high": {
        "analyses": 6,
        "model_share": 1.0,
        "in_tokens": 4_000,
        "out_tokens": 1_500,
        "guidance_calls": 2,
        "voice_minutes_server": 5,
        "emails": 10,
        "stored_mb": 25,
        "db_mb": 4,
        "egress_mb": 100,
        "errors": 1.0,
    },
}
GUIDANCE_TOKENS = (1_500, 400)  # in, out per extra guidance call

# Fixed footprint per tier and scenario: (web instances, web plan, ClamAV instances, average Neon CU always on, Sentry plan)
FOOTPRINT: dict[int, dict[str, tuple[int, str, int, float, str]]] = {
    100: {"low": (1, "render_web_1cpu_2gb_month", 1, 0.25, "free"), "high": (2, "render_web_1cpu_2gb_month", 1, 0.5, "team")},
    1_000: {"low": (2, "render_web_1cpu_2gb_month", 1, 0.5, "team"), "high": (2, "render_web_2cpu_4gb_month", 1, 1.0, "team")},
    10_000: {"low": (3, "render_web_2cpu_4gb_month", 1, 2.0, "team"), "high": (4, "render_web_2cpu_4gb_month", 2, 4.0, "business")},
    100_000: {"low": (6, "render_web_4cpu_8gb_month", 2, 8.0, "business"), "high": (10, "render_web_4cpu_8gb_month", 3, 16.0, "business")},
}
HOURS = 730  # hours in a month, Neon's always-on figure

EXCLUDED = [
    "payment gateway fees (a share of revenue)",
    "licensed India drug database (quote)",
    "external penetration test (one-off quote)",
    "regulatory advice: CDSCO intended use, Telemedicine Practice Guidelines, DPDP readiness (quote)",
    "clinician and pharmacist review, medical translation, legal drafting of terms and privacy policy (quote)",
    "GST and currency conversion",
    "AWS S3 Mumbai (priced at activation from the AWS calculator; R2 used here as the storage line)",
]


def load_prices(path: Path = PRICE_FILE) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def _p(prices: dict, key: str) -> float:
    return float(prices["prices"][key]["value"])


def _email_cost(prices: dict, emails: float) -> tuple[float, str, list[str]]:
    """Cheapest Resend plan for the month's volume; Free only within 3,000 a month and 100 a day."""
    free_ok = emails <= _p(prices, "resend_free_emails_month") and emails / 30 <= 100
    if free_ok:
        return 0.0, "Resend Free", ["resend_free_emails_month"]
    extra = _p(prices, "resend_extra_per_1000")
    pro = _p(prices, "resend_pro_month") + max(0.0, math.ceil((emails - _p(prices, "resend_pro_emails_month")) / 1000)) * extra
    scale = _p(prices, "resend_scale_month") + max(0.0, math.ceil((emails - _p(prices, "resend_scale_emails_month")) / 1000)) * extra
    if pro <= scale:
        return pro, "Resend Pro", ["resend_pro_month", "resend_pro_emails_month", "resend_extra_per_1000"]
    return scale, "Resend Scale", ["resend_scale_month", "resend_scale_emails_month", "resend_extra_per_1000"]


def tier_estimate(prices: dict, users: int, scenario: str) -> dict:
    a = ASSUMPTIONS[scenario]
    web_n, web_plan, clam_n, cu, sentry = FOOTPRINT[users][scenario]
    lines: list[dict] = []

    def add(name: str, usd: float, keys: list[str], basis: str) -> None:
        lines.append({"line": name, "usd_month": round(usd, 2), "price_keys": keys, "basis": basis})

    add("Hosting: Render Pro workspace", _p(prices, "render_pro_workspace_month"), ["render_pro_workspace_month"], "one workspace")
    add("Hosting: API and web instances", web_n * _p(prices, web_plan), [web_plan], f"{web_n} x {web_plan}")
    egress_gb = users * a["egress_mb"] / 1024
    over = max(0.0, egress_gb - _p(prices, "render_bandwidth_included_pro_gb"))
    add(
        "Hosting: bandwidth beyond the included 25 GB",
        over * _p(prices, "render_bandwidth_per_gb"),
        ["render_bandwidth_included_pro_gb", "render_bandwidth_per_gb"],
        f"{egress_gb:.1f} GB egress",
    )
    add("Malware scanning: ClamAV on its own 2 CPU 4 GB service (D30)", clam_n * _p(prices, "render_web_2cpu_4gb_month"), ["render_web_2cpu_4gb_month"], f"{clam_n} instance(s)")
    db_gb = users * a["db_mb"] / 1024
    add(
        "Database: Neon Launch compute and storage",
        cu * HOURS * _p(prices, "neon_launch_cu_hour") + db_gb * _p(prices, "neon_storage_gb_month") + 0.2 * db_gb * _p(prices, "neon_history_gb_month"),
        ["neon_launch_cu_hour", "neon_storage_gb_month", "neon_history_gb_month"],
        f"{cu} CU x {HOURS} h, {db_gb:.2f} GB, restore history 20% of data",
    )
    stored_gb = users * a["stored_mb"] / 1024
    writes = users * a["analyses"] * 2
    reads = users * a["analyses"] * 10
    add(
        "Document storage: Cloudflare R2 (S3 Mumbai priced at activation)",
        max(0.0, stored_gb - _p(prices, "r2_free_gb_month")) * _p(prices, "r2_storage_gb_month")
        + max(0.0, writes - 1_000_000) / 1e6 * _p(prices, "r2_class_a_per_m")
        + max(0.0, reads - 10_000_000) / 1e6 * _p(prices, "r2_class_b_per_m"),
        ["r2_storage_gb_month", "r2_free_gb_month", "r2_class_a_per_m", "r2_class_b_per_m"],
        f"{stored_gb:.1f} GB, {writes:,.0f} writes, {reads:,.0f} reads",
    )
    calls = users * a["analyses"] * a["model_share"]
    tin = calls * a["in_tokens"] + users * a["guidance_calls"] * GUIDANCE_TOKENS[0]
    tout = calls * a["out_tokens"] + users * a["guidance_calls"] * GUIDANCE_TOKENS[1]
    uplift = 1 + _p(prices, "openai_regional_uplift")
    add(
        "AI model: OpenAI gpt-6-luna with regional processing (India data residency)",
        (tin / 1e6 * _p(prices, "openai_gpt6_luna_input_per_m") + tout / 1e6 * _p(prices, "openai_gpt6_luna_output_per_m")) * uplift,
        ["openai_gpt6_luna_input_per_m", "openai_gpt6_luna_output_per_m", "openai_regional_uplift"],
        f"{tin / 1e6:.1f}M input and {tout / 1e6:.1f}M output tokens",
    )
    minutes = users * a["voice_minutes_server"]
    add(
        "Speech: Groq whisper-large-v3-turbo (server transcription)",
        minutes / 60 * _p(prices, "groq_whisper_turbo_per_hour"),
        ["groq_whisper_turbo_per_hour"],
        f"{minutes:,.0f} minutes",
    )
    usd, plan, keys = _email_cost(prices, users * a["emails"])
    add(f"Email: {plan}", usd, keys, f"{users * a['emails']:,.0f} emails")
    errors = users * a["errors"]
    if sentry == "free":
        add("Monitoring: Sentry Developer (free)", 0.0, [], "one user, 5,000 errors")
    else:
        key = "sentry_team_month" if sentry == "team" else "sentry_business_month"
        add(
            f"Monitoring: Sentry {sentry.title()}",
            _p(prices, key) + max(0.0, errors - 50_000) * _p(prices, "sentry_extra_error"),
            [key, "sentry_extra_error"],
            f"{errors:,.0f} errors",
        )
    total = round(sum(x["usd_month"] for x in lines), 2)
    alt = {
        "groq_gpt_oss_20b": round(tin / 1e6 * _p(prices, "groq_gpt_oss_20b_input_per_m") + tout / 1e6 * _p(prices, "groq_gpt_oss_20b_output_per_m"), 2),
        "gemini_31_flash_lite_paid": round(tin / 1e6 * _p(prices, "gemini_31_flash_lite_input_per_m") + tout / 1e6 * _p(prices, "gemini_31_flash_lite_output_per_m"), 2),
    }
    return {
        "users": users,
        "scenario": scenario,
        "estimate": True,
        "lines": lines,
        "total_usd_month": total,
        "per_user_usd_month": round(total / users, 4),
        "model_alternatives_usd_month": alt,
    }


def estimate(prices: dict | None = None) -> dict:
    prices = prices or load_prices()
    tiers = []
    for u in TIERS:
        lo, hi = tier_estimate(prices, u, "low"), tier_estimate(prices, u, "high")
        tiers.append({"users": u, "low": lo, "high": hi})
    return {
        "version": "p5t.cost.v1",
        "estimate": True,
        "label": "ESTIMATE from public list prices and planning assumptions; not a quote",
        "prices_read_on": prices["read_on"],
        "sources": prices["sources"],
        "assumptions": ASSUMPTIONS,
        "excluded": EXCLUDED,
        "tiers": tiers,
    }


def to_markdown(e: dict) -> str:
    out = [f"# Commercial activation: monthly infrastructure ESTIMATES (prices read {e['prices_read_on']})", "", e["label"] + ".", ""]
    out += ["| Active users | Low (USD a month) | High (USD a month) | Per active user (low to high) |", "|---|---|---|---|"]
    for t in e["tiers"]:
        out.append(
            f"| {t['users']:,} | {t['low']['total_usd_month']:,.2f} | {t['high']['total_usd_month']:,.2f} | {t['low']['per_user_usd_month']:.4f} to {t['high']['per_user_usd_month']:.4f} |"
        )
    out += ["", "Sources: " + "; ".join(f"{k} {v['url']} (read {v['read_on']})" for k, v in e["sources"].items()) + ".", ""]
    out += ["Excluded: " + "; ".join(e["excluded"]) + "."]
    return "\n".join(out) + "\n"


def main(argv: list[str] | None = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    e = estimate()
    if argv:
        d = Path(argv[0])
        d.mkdir(parents=True, exist_ok=True)
        (d / "cost-estimates.json").write_text(json.dumps(e, indent=1) + "\n", encoding="utf-8")
        (d / "cost-estimates.md").write_text(to_markdown(e), encoding="utf-8")
    print(to_markdown(e))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
