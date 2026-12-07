"""Family Health Dashboard, Health Timeline and Doctor Visit Assistant.

The family is fictional. Its timeline is built by running the real report analyzer over the
synthetic PDF reports in data/samples/reports, so the dashboard exercises the same extraction
code a user upload does.
"""

from __future__ import annotations

import json
from functools import lru_cache

from .config import DATA_DIR
from .i18n import t
from .medicines.assistant import interactions
from .models import LabValue
from .reports.analyze import analyze_bytes

SAMPLES = DATA_DIR / "samples"


@lru_cache
def family_source() -> dict:
    return json.loads((SAMPLES / "family.json").read_text(encoding="utf-8"))


@lru_cache
def member_reports(member_id: str) -> list[dict]:
    """Parse every sample PDF of one member. Returns [{date, file, values}] oldest first."""
    m = next(x for x in family_source()["members"] if x["id"] == member_id)
    out = []
    for r in sorted(m["reports"], key=lambda r: r["date"]):
        f = SAMPLES / "reports" / f"{member_id}-{r['date']}.pdf"
        a = analyze_bytes(f.read_bytes())
        out.append({"date": r["date"], "file": f.name, "values": a.values, "issues": a.issues})
    return out


def timeline(member_id: str) -> dict:
    """Series per test: points with value, unit, the report's own range and the flag."""
    series: dict[str, dict] = {}
    for rep in member_reports(member_id):
        for v in rep["values"]:
            key = v.test_id or v.raw_name.lower()
            s = series.setdefault(key, {"test_id": v.test_id, "name": v.name, "unit": v.unit, "points": []})
            s["points"].append(
                {
                    "date": rep["date"],
                    "value": v.value,
                    "unit": v.unit,
                    "low": v.ref.low if v.ref else None,
                    "high": v.ref.high if v.ref else None,
                    "range": v.ref.text if v.ref else None,
                    "flag": v.flag,
                }
            )
    for s in series.values():
        pts = s["points"]
        s["units_consistent"] = len({p["unit"] for p in pts}) == 1
        s["ranges_consistent"] = len({p["range"] for p in pts}) == 1
        if len(pts) >= 2 and s["units_consistent"]:
            first, last = pts[0]["value"], pts[-1]["value"]
            s["change"] = round(last - first, 3)
            s["change_pct"] = round(100 * (last - first) / first, 1) if first else None
        s["latest_flag"] = pts[-1]["flag"]
    return {"member": member_id, "series": list(series.values())}


def dashboard() -> dict:
    fam = family_source()
    members = []
    for m in fam["members"]:
        reps = member_reports(m["id"])
        latest = reps[-1]
        counts = {k: sum(1 for v in latest["values"] if v.flag == k) for k in ("low", "normal", "high", "unknown")}
        members.append(
            {
                "id": m["id"],
                "name": m["name"],
                "relation": m["relation"],
                "age": m["age"],
                "sex": m["sex"],
                "medicines": m["medicines"],
                "reports": [{"date": r["date"], "file": r["file"]} for r in reps],
                "latest_date": latest["date"],
                "latest_counts": counts,
                "attention": [
                    {"test": v.name, "value": v.value_text, "unit": v.unit, "range": v.ref.text if v.ref else None, "flag": v.flag}
                    for v in latest["values"]
                    if v.flag in ("low", "high")
                ],
            }
        )
    return {"note": fam["note"], "lab": fam["lab"], "members": members}


def doctor_questions(values: list[LabValue], medicines: list[str] | None = None, lang: str = "en", series: list[dict] | None = None) -> dict:
    """Questions to take to the doctor, built only from the user's own results and medicines."""
    qs: list[dict] = []
    for v in values:
        if v.flag in ("low", "high") and v.ref is not None:
            qs.append(
                {
                    "topic": v.name,
                    "why": f"{v.name} is {v.flag} against the report's range",
                    "question": t(
                        "q_out_of_range", lang, test=v.name, value=v.value_text, unit=v.unit, range=v.ref.text, direction=t("dir_above" if v.flag == "high" else "dir_below", lang)
                    ).replace("  ", " "),
                }
            )
    for s in series or []:
        pts = s["points"]
        if len(pts) >= 2 and s.get("units_consistent") and s.get("change_pct") is not None and abs(s["change_pct"]) >= 10:
            qs.append(
                {
                    "topic": s["name"],
                    "why": f"{s['name']} changed by {s['change_pct']:+.0f}% across {len(pts)} reports",
                    "question": t(
                        "q_trend", lang, test=s["name"], first=f"{pts[0]['value']:g}", last=f"{pts[-1]['value']:g}", unit=s["unit"], start=pts[0]["date"], end=pts[-1]["date"]
                    ),
                }
            )
    meds = [m.lower() for m in medicines or []]
    for m in meds:
        qs.append({"topic": m, "why": "a medicine on your list", "question": t("q_medicine", lang, medicine=m)})
    if len(meds) >= 2:
        for p in interactions(meds):
            if p["a_label_mentions_b"]:
                qs.append({"topic": f"{p['a']} + {p['b']}", "why": f"the FDA label for {p['a']} mentions {p['b']}", "question": t("q_interaction", lang, a=p["a"], b=p["b"])})
            if p["b_label_mentions_a"]:
                qs.append({"topic": f"{p['b']} + {p['a']}", "why": f"the FDA label for {p['b']} mentions {p['a']}", "question": t("q_interaction", lang, a=p["b"], b=p["a"])})
    for k in ("q_general_1", "q_general_2", "q_general_3"):
        qs.append({"topic": "general", "why": "useful at most visits", "question": t(k, lang)})
    return {"lang": lang, "machine_translated": lang != "en", "questions": qs, "disclaimer": t("disclaimer", lang)}
