"""WS6 interpretive layer, ECG report text (area ECG; CA-1 gated for real accounts). Port of interpEcg.ts.

Printed intervals compared with standard adult limits (AHA/ACCF/HRS 2007 and 2009); the tracing is never interpreted.
Thresholds and wording: data/medical/docintel/interp_ecg.json (DRAFT FOR CLINICIAN REVIEW)."""

from __future__ import annotations

from .common import data


def interpret_ecg(fields: list, sex: str | None, age: int | None, red_flag: bool = False) -> dict:
    """red_flag: a red-flag finding is printed (STEMI, VT, ...); the urgency is then emergency, never lower than the
    urgent line (rules.urgency_floor, owner approved 2027-01-01)."""
    R = data("interp_ecg")["rules"]

    def n(k: str):
        f = next((x for x in fields if x.key == k), None)
        return f.num if f and f.status == "read" and isinstance(f.num, (int, float)) else None

    hr, pr, qrs, qtc, axis = n("hr"), n("pr"), n("qrs"), n("qtc"), n("axis")
    flags: list[str] = []
    if hr is not None and hr < R["hr_bpm"]["low"]:
        flags.append("hr_low")
    if hr is not None and hr > R["hr_bpm"]["high"]:
        flags.append("hr_high")
    if pr is not None and pr > R["pr_ms"]["long"]:
        flags.append("pr_long")
    if pr is not None and pr < R["pr_ms"]["short"]:
        flags.append("pr_short")
    if qrs is not None and qrs >= R["qrs_ms"]["wide"]:
        flags.append("qrs_wide")
    elif qrs is not None and qrs >= R["qrs_ms"]["incomplete"]:
        flags.append("qrs_incomplete")
    q = R["qtc_ms"]
    limit = q["long_female"] if sex == "female" else q["long_male"] if sex == "male" else q["long_unknown_sex"]
    if qtc is not None and qtc >= q["marked"]:
        flags.append("qtc_marked")
    elif qtc is not None and qtc >= limit:
        flags.append("qtc_long")
    if qtc is not None and qtc <= q["short"]:
        flags.append("qtc_short")
    if axis is not None and -180 <= axis < R["axis_deg"]["left"]:
        flags.append("axis_left")
    if axis is not None and axis > R["axis_deg"]["right"]:
        flags.append("axis_right")
    adult = None if age is None else age >= 18
    urgency = "emergency" if red_flag else "today" if "qtc_marked" in flags else "soon" if flags else "routine"
    keys = list(flags) if flags else (["within"] if any(x is not None for x in (hr, pr, qrs, qtc)) else [])
    return {"flags": flags, "keys": keys, "urgency": urgency, "adult": adult}
