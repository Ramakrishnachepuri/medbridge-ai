"""WS6 interpretive layer, spirometry (area SPIROMETRY; CA-1 gated for real accounts). Port of interpSpirometry.ts.

ATS/ERS 2022 interpretive strategy: z-scores when printed, otherwise the printed LLN; no fixed cut-offs.
Thresholds and wording: data/medical/docintel/interp_spirometry.json (DRAFT FOR CLINICIAN REVIEW)."""

from __future__ import annotations

import re

from .common import SpiroRow, data


def below_lln(r: SpiroRow | None) -> bool | None:
    if r is None or r.status != "read":
        return None
    v = r.values
    if isinstance(v.get("z"), (int, float)):
        return v["z"] < data("interp_spirometry")["rules"]["lln_z"]
    if isinstance(v.get("pre"), (int, float)) and isinstance(v.get("lln"), (int, float)):
        return v["pre"] < v["lln"]
    return None


def _bdr(rows: dict[str, SpiroRow]) -> str | None:
    seen = False
    lim = data("interp_spirometry")["rules"]["bdr_percent_of_predicted"]
    for p in ("fev1", "fvc"):
        r = rows.get(p)
        if not r or r.status != "read":
            continue
        pre, post, pred = r.values.get("pre"), r.values.get("post"), r.values.get("pred")
        if not all(isinstance(x, (int, float)) for x in (pre, post, pred)) or pred <= 0:
            continue
        seen = True
        if (post - pre) / pred * 100 > lim:
            return "positive"
    return "negative" if seen else None


def interpret_spirometry(rows_list: list[SpiroRow], fields: list, red_flag: bool = False) -> dict:
    """red_flag: a red-flag finding is printed; the urgency is then emergency (rules.urgency_floor, owner approved 2027-01-01)."""
    R = data("interp_spirometry")["rules"]
    rows = {r.param: r for r in rows_list}
    ratio_low, fvc_low, fev1_low = below_lln(rows.get("fev1_fvc")), below_lln(rows.get("fvc")), below_lln(rows.get("fev1"))
    if ratio_low is None:
        pattern = "not_classified"
    elif ratio_low:
        pattern = "mixed" if fvc_low else "obstruction"
    elif fvc_low:
        pattern = "possible_restriction"
    elif fev1_low:
        pattern = "prism"
    elif fvc_low is None or fev1_low is None:
        pattern = "not_classified"
    else:
        pattern = "normal"
    severity = None
    f1 = rows.get("fev1")
    z1 = f1.values.get("z") if f1 and f1.status == "read" else None
    if pattern in ("obstruction", "mixed") and isinstance(z1, (int, float)):
        severity = next((s["level"] for s in R["severity_by_fev1_z"] if z1 < s["below"]), "mild")
    grade = next((f for f in fields if f.key == "quality_grade"), None)
    quality_limited = bool(grade and grade.value) and any(g not in R["usable_quality_grades"] for g in re.split(r",\s*", grade.value))
    printed = (next((f.value for f in fields if f.key == "printed_interpretation"), None) or "").lower()
    says_obs = bool(re.search(r"obstruct", printed)) and not re.search(r"no (airway )?obstruct|without obstruct|non[- ]?obstruct", printed)
    says_restr = bool(re.search(r"restrict", printed)) and not re.search(r"no restrict|non[- ]?restrict", printed)
    says_normal = bool(re.search(r"\bnormal (spirometry|study|lung function|pft)|within normal limits|\bnormal\b", printed)) and not says_obs and not says_restr
    printed_differs = False
    if printed and pattern != "not_classified":
        ours = "obs" if pattern in ("obstruction", "mixed") else "restr" if pattern == "possible_restriction" else "normal" if pattern == "normal" else "other"
        if (says_obs and ours != "obs") or (says_normal and ours != "normal") or (says_restr and ours not in ("restr", "obs")):
            printed_differs = True
    b = _bdr(rows)
    keys = [pattern]
    if pattern in ("obstruction", "mixed"):
        if pattern == "mixed":
            keys = ["obstruction", "mixed"]
        keys.append(f"severity_{severity}" if severity else "severity_not_graded")
    if b:
        keys.append(f"bdr_{b}")
    if quality_limited:
        keys.append("quality_limited")
    if printed_differs:
        keys.append("printed_differs")
    urgency = "emergency" if red_flag else ("soon" if printed_differs or quality_limited else "routine") if pattern in ("normal", "not_classified") else "soon"
    return {"pattern": pattern, "severity": severity, "bdr": b, "qualityLimited": quality_limited, "printedDiffers": printed_differs, "keys": keys, "urgency": urgency}
