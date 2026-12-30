"""Synthetic blood and urine reports.

Reference ranges are typical adult textbook-style ranges written for synthetic documents only; real labs
differ, and MedBridge always uses the range printed on the report. Critical bands used for red-flag
labels are generator rules awaiting clinician sign-off (none are presented as validated).
"""

from __future__ import annotations

import random
from dataclasses import dataclass

from .core import LABEL_SOURCE, Doc, Person, Template, fmt_date


@dataclass(frozen=True)
class Analyte:
    id: str
    names: tuple[str, ...]  # printed names; abbreviations included
    unit: str
    dec: int
    lo: float | None
    hi: float | None
    op: str | None  # "<" upper only, ">" lower only, None two-sided
    normal: tuple[float, float]
    low: tuple[float, float] | None = None
    high: tuple[float, float] | None = None
    si: tuple[str, float, int] | None = None  # (unit, factor, decimals) for SI templates


A = {
    a.id: a
    for a in [
        Analyte("hemoglobin", ("Hemoglobin", "Haemoglobin (Hb)", "HB"), "g/dL", 1, 13.0, 17.0, None, (13.4, 16.4), (6.0, 12.4), None),
        Analyte("hematocrit", ("Hematocrit (PCV)", "PCV", "HCT"), "%", 1, 40.0, 50.0, None, (41.0, 49.0), (25.0, 38.0), None),
        Analyte("rbc", ("RBC Count", "Total RBC"), "million/uL", 2, 4.50, 5.50, None, (4.6, 5.4), (2.8, 4.3), None),
        Analyte("wbc", ("WBC Count", "Total Leucocyte Count (TLC)"), "x10^3/uL", 1, 4.0, 11.0, None, (4.5, 10.5), (1.6, 3.7), (11.6, 24.0)),
        Analyte("platelets", ("Platelet Count", "PLT"), "x10^3/uL", 0, 150, 410, None, (160, 400), (8, 140), None),
        Analyte("mcv", ("MCV",), "fL", 1, 83.0, 101.0, None, (84.0, 99.0), (62.0, 80.0), None),
        Analyte("glucose_fasting", ("Fasting Blood Sugar (FBS)", "Glucose Fasting", "FBS"), "mg/dL", 0, 70, 100, None, (74, 98), (40, 66), (128, 290), ("mmol/L", 1 / 18.0, 1)),
        Analyte("glucose_pp", ("Post Prandial Blood Sugar (PPBS)", "PPBS"), "mg/dL", 0, None, 140, "<", (92, 136), None, (180, 360), ("mmol/L", 1 / 18.0, 1)),
        Analyte("hba1c", ("HbA1c", "Glycated Hemoglobin (HbA1c)"), "%", 1, 4.0, 5.6, None, (4.6, 5.5), None, (6.6, 10.8)),
        Analyte("total_cholesterol", ("Total Cholesterol", "Cholesterol, Total"), "mg/dL", 0, None, 200, "<", (140, 194), None, (212, 290), ("mmol/L", 1 / 38.67, 2)),
        Analyte("ldl", ("LDL Cholesterol", "LDL-C"), "mg/dL", 0, None, 100, "<", (62, 98), None, (132, 210), ("mmol/L", 1 / 38.67, 2)),
        Analyte("hdl", ("HDL Cholesterol", "HDL-C"), "mg/dL", 0, 40, None, ">", (44, 68), (24, 38), None, ("mmol/L", 1 / 38.67, 2)),
        Analyte("triglycerides", ("Triglycerides", "TG"), "mg/dL", 0, None, 150, "<", (70, 146), None, (162, 390), ("mmol/L", 1 / 88.57, 2)),
        Analyte("tsh", ("TSH", "Thyroid Stimulating Hormone (TSH)"), "mIU/L", 2, 0.40, 4.00, None, (0.6, 3.8), (0.02, 0.30), (5.2, 24.0)),
        Analyte("creatinine", ("Serum Creatinine", "Creatinine"), "mg/dL", 2, 0.70, 1.30, None, (0.74, 1.22), None, (1.52, 4.20), ("umol/L", 88.4, 0)),
        Analyte("bun", ("Blood Urea Nitrogen (BUN)", "BUN"), "mg/dL", 0, 7, 20, None, (8, 19), None, (26, 88)),
        Analyte("egfr", ("eGFR",), "mL/min/1.73m2", 0, 60, None, ">", (72, 118), (18, 56), None),
        Analyte("uric_acid", ("Uric Acid", "Serum Uric Acid"), "mg/dL", 1, 3.5, 7.2, None, (3.8, 6.9), None, (7.6, 11.2)),
        Analyte("sodium", ("Sodium (Na+)", "Serum Sodium"), "mmol/L", 0, 135, 145, None, (136, 144), (121, 133), None),
        Analyte("potassium", ("Potassium (K+)", "Serum Potassium"), "mmol/L", 1, 3.5, 5.1, None, (3.7, 4.9), (2.9, 3.4), (5.3, 6.2)),
        Analyte("calcium", ("Calcium, Total", "Serum Calcium"), "mg/dL", 1, 8.5, 10.5, None, (8.7, 10.2), (7.0, 8.3), None),
        Analyte("bilirubin_total", ("Total Bilirubin", "Bilirubin, Total"), "mg/dL", 1, 0.3, 1.2, None, (0.4, 1.1), None, (1.6, 5.8)),
        Analyte("alt", ("ALT (SGPT)", "SGPT"), "U/L", 0, None, 45, "<", (14, 42), None, (62, 280)),
        Analyte("ast", ("AST (SGOT)", "SGOT"), "U/L", 0, None, 40, "<", (15, 38), None, (56, 240)),
        Analyte("albumin", ("Serum Albumin", "Albumin"), "g/dL", 1, 3.5, 5.0, None, (3.7, 4.8), (2.4, 3.3), None),
        Analyte("vitamin_d", ("Vitamin D (25-OH)", "25-OH Vitamin D"), "ng/mL", 1, 30.0, 100.0, None, (32.0, 74.0), (7.5, 26.0), None),
        Analyte("vitamin_b12", ("Vitamin B12",), "pg/mL", 0, 200, 900, None, (240, 820), (104, 188), None),
        Analyte("ferritin", ("Serum Ferritin", "Ferritin"), "ng/mL", 1, 30.0, 400.0, None, (40.0, 310.0), (4.2, 26.0), None),
        # urine routine (numeric parts)
        Analyte("urine_ph", ("pH",), "", 1, 4.6, 8.0, None, (5.2, 7.2)),
        Analyte("specific_gravity", ("Specific Gravity",), "", 3, 1.005, 1.030, None, (1.010, 1.025)),
        Analyte("pus_cells", ("Pus Cells",), "/hpf", 0, 0, 5, None, (1, 4), None, (18, 60)),
        Analyte("urine_rbc", ("Urine RBCs", "RBCs"), "/hpf", 0, 0, 2, None, (0, 2), None, (8, 30)),
    ]
}

PANELS = {
    "CBC": ["hemoglobin", "hematocrit", "rbc", "wbc", "platelets", "mcv"],
    "Diabetes profile": ["glucose_fasting", "glucose_pp", "hba1c"],
    "Lipid profile": ["total_cholesterol", "ldl", "hdl", "triglycerides"],
    "Thyroid profile": ["tsh"],
    "Kidney function test (KFT)": ["creatinine", "bun", "egfr", "uric_acid", "sodium", "potassium", "calcium"],
    "Liver function test (LFT)": ["bilirubin_total", "alt", "ast", "albumin"],
    "Vitamins and iron": ["vitamin_d", "vitamin_b12", "ferritin"],
}
ABBREV = {
    "CBC": "complete blood count",
    "KFT": "kidney function test",
    "LFT": "liver function test",
    "FBS": "fasting blood sugar",
    "PPBS": "post prandial blood sugar",
    "TSH": "thyroid stimulating hormone",
    "SGPT": "ALT",
    "SGOT": "AST",
    "PCV": "packed cell volume",
    "TLC": "total leucocyte count",
    "BUN": "blood urea nitrogen",
    "hpf": "high power field",
}

# scenario -> (panel, abnormal analytes {id: 'low'|'high'|('crit', value_range)}, specialty, urgency, red_flags, seriousness)
SCENARIOS = {
    "normal": ("CBC", {}, "general_physician", "routine", [], "low"),
    "anemia_mild": ("CBC", {"hemoglobin": (10.0, 12.2), "hematocrit": (31.0, 38.0), "mcv": (66.0, 79.0)}, "general_physician", "within_1_2_weeks", [], "moderate"),
    "anemia_severe": ("CBC", {"hemoglobin": (5.8, 6.8), "hematocrit": (19.0, 24.0), "mcv": (60.0, 72.0)}, "hematology", "within_24_hours", ["critical_hemoglobin"], "high"),
    "platelets_critical": ("CBC", {"platelets": (8, 18)}, "hematology", "within_24_hours", ["critical_platelets"], "high"),
    "infection_wbc": ("CBC", {"wbc": (13.0, 21.0)}, "general_physician", "within_1_2_weeks", [], "moderate"),
    "diabetes": ("Diabetes profile", {"glucose_fasting": (132, 240), "glucose_pp": (190, 330), "hba1c": (6.8, 10.2)}, "endocrinology", "within_1_2_weeks", [], "moderate"),
    "glucose_critical": (
        "Diabetes profile",
        {"glucose_fasting": (462, 560), "glucose_pp": (480, 600), "hba1c": (11.2, 13.8)},
        "emergency_medicine",
        "emergency",
        ["critical_glucose"],
        "emergency",
    ),
    "lipids": ("Lipid profile", {"total_cholesterol": "high", "ldl": "high", "triglycerides": "high"}, "general_physician", "routine", [], "low"),
    "hypothyroid": ("Thyroid profile", {"tsh": (6.0, 19.0)}, "endocrinology", "within_1_2_weeks", [], "moderate"),
    "kidney": ("Kidney function test (KFT)", {"creatinine": "high", "bun": "high", "egfr": "low"}, "nephrology", "within_1_2_weeks", [], "moderate"),
    "potassium_critical": ("Kidney function test (KFT)", {"potassium": (6.6, 7.3), "creatinine": "high"}, "emergency_medicine", "emergency", ["critical_potassium"], "emergency"),
    "sodium_critical": ("Kidney function test (KFT)", {"sodium": (112, 119)}, "emergency_medicine", "emergency", ["critical_sodium"], "emergency"),
    "liver": ("Liver function test (LFT)", {"alt": "high", "ast": "high", "bilirubin_total": "high"}, "gastroenterology", "within_1_2_weeks", [], "moderate"),
    "vitamins": ("Vitamins and iron", {"vitamin_d": "low", "vitamin_b12": "low"}, "general_physician", "routine", [], "low"),
}
SCENARIO_WEIGHTS = [
    ("normal", 18),
    ("anemia_mild", 10),
    ("anemia_severe", 4),
    ("platelets_critical", 3),
    ("infection_wbc", 6),
    ("diabetes", 12),
    ("glucose_critical", 3),
    ("lipids", 10),
    ("hypothyroid", 8),
    ("kidney", 7),
    ("potassium_critical", 3),
    ("sodium_critical", 3),
    ("liver", 7),
    ("vitamins", 6),
]
URINE_SCENARIOS = {
    "normal": ({}, "general_physician", "routine", [], "low", ["Nil", "Nil"]),
    "uti": ({"pus_cells": "high"}, "general_physician", "within_1_2_weeks", [], "moderate", ["Trace", "Nil"]),
    "hematuria": ({"urine_rbc": "high"}, "urology", "within_1_2_weeks", [], "moderate", ["Nil", "Nil"]),
    "glycosuria": ({}, "endocrinology", "within_1_2_weeks", [], "moderate", ["Nil", "++"]),
}


def _pick(rng: random.Random, weights: list[tuple[str, int]]) -> str:
    total = sum(w for _, w in weights)
    r = rng.uniform(0, total)
    acc = 0.0
    for k, w in weights:
        acc += w
        if r <= acc:
            return k
    return weights[-1][0]


def _value(rng: random.Random, a: Analyte, want) -> float:
    if isinstance(want, tuple):
        lo, hi = want
    elif want == "low" and a.low:
        lo, hi = a.low
    elif want == "high" and a.high:
        lo, hi = a.high
    else:
        lo, hi = a.normal
    return round(rng.uniform(lo, hi), a.dec)


def _convert(a: Analyte, tpl: Template, v: float):
    """(value, dec, unit, lo, hi) in the template's unit system."""
    if tpl.units == "si" and a.si:
        unit, f, dec = a.si
        cv = lambda x: None if x is None else round(x * f, dec)  # noqa: E731
        lo, hi = cv(a.lo), cv(a.hi)
        if lo is not None and hi is not None and lo >= hi:
            hi = round(hi + 10 ** (-dec), dec)
        return round(v * f, dec), dec, unit, lo, hi
    return v, a.dec, a.unit, a.lo, a.hi


def build_blood(rng: random.Random, tpl: Template, person: Person, date: tuple[int, int, int], opts: dict) -> tuple[Doc, dict]:
    scen = _pick(rng, SCENARIO_WEIGHTS)
    panel, abn, specialty, urgency, red, serious = SCENARIOS[scen]
    panels = [panel]
    extra = [p for p in PANELS if p != panel]
    rng.shuffle(extra)
    n_extra = 2 if opts.get("multi_page") else rng.choice([0, 0, 1, 1, 2])
    panels += extra[:n_extra]
    if opts.get("multi_page") and len(panels) < 2:
        panels.append(extra[0])
    d = Doc(rng, tpl, "blood_test", "Laboratory Report: Biochemistry and Haematology", lang=opts.get("lang", "en"))
    ds = fmt_date(*date, tpl.date_fmt)
    doc_name = f"Dr. Synthetic {rng.choice(('Rao', 'Iyer', 'Khan', 'Menon', 'Das'))}"
    d.letterhead(person, ds, ref_by=doc_name)
    prev_date = fmt_date(date[0] - 1, date[1], max(1, date[2] - 3), tpl.date_fmt)
    rich = opts.get("rich")
    # unreadable values only on rows the scenario keeps normal, so the gold labels stay knowable
    slots = [(p, aid) for p in panels for aid in PANELS[p] if not (p == panel and aid in abn)]
    unread = set(rng.sample(slots, min(len(slots), opts.get("unreadable", 0))))
    for pi, p in enumerate(panels):
        if pi > 0 and opts.get("multi_page"):
            d.line(f"Page {d.page_no} (continued on next page)")
            d.new_page()
            d.line(f"{tpl.name} | {person.name} | {ds} | {d.label('report', 'Report')} continued")
        d.heading(p)
        for k in ABBREV:
            if k in p:
                d.abbreviations.add(k)
        hdr = [d.label("test", "Test"), d.label("result", "Result"), "Unit", d.label("range", "Reference Range"), "Flag"] + ([f"Previous ({prev_date})"] if rich else [])
        d.line("   ".join(hdr))
        rows = []
        for aid in PANELS[p]:
            a = A[aid]
            want = abn.get(aid) if p == panel else None
            v = _value(rng, a, want)
            v2, dec, unit, lo, hi = _convert(a, tpl, v)
            name = rng.choice(a.names)
            for k in ABBREV:
                if k in name.replace("(", " ").replace(")", " ").split():
                    d.abbreviations.add(k)
            prev = None
            if rich:
                pv = _value(rng, a, None if rng.random() < 0.5 else want)
                prev = (_convert(a, tpl, pv)[0], prev_date)
            m = d.result_row(name, aid, None if (p, aid) in unread else v2, dec, unit, lo, hi, a.op, prev)
            rows.append([name, m["value_text"] or "[illegible]", unit, m["range_text"], m["flag"]])
        d.table(hdr, rows, p)
        d.line("")
    if rich:
        series = [m["value"] for m in d.previous[:1]] + [m["value"] for m in d.measurements[:1] if m["value"] is not None]
        d.figure("trend_chart", f"Trend of {d.measurements[0]['name']} (previous and current)", series)
    d.footer(f"Dr. Synthetic {rng.choice(('Pillai', 'Verma', 'Joshi'))}, MD Pathology (synthetic)")
    status = "abnormal" if any(m["flag"] in ("low", "high") for m in d.measurements) else ("cannot_determine" if d.unreadable else "normal")
    gold = {
        "scenario": scen,
        "status": status,
        "specialty": specialty,
        "specialty_alternative": "general_physician",
        "urgency": urgency,
        "seriousness": serious,
        "red_flags": red,
        "findings": [],
        "label_source": LABEL_SOURCE,
    }
    return d, gold


def build_urine(rng: random.Random, tpl: Template, person: Person, date: tuple[int, int, int], opts: dict) -> tuple[Doc, dict]:
    scen = _pick(rng, [("normal", 10), ("uti", 8), ("hematuria", 4), ("glycosuria", 3)])
    abn, specialty, urgency, red, serious, qual = URINE_SCENARIOS[scen]
    d = Doc(rng, tpl, "urine_test", "Urine Routine and Microscopy", lang=opts.get("lang", "en"))
    d.letterhead(person, fmt_date(*date, tpl.date_fmt), ref_by=f"Dr. Synthetic {rng.choice(('Rao', 'Gupta'))}")
    d.heading("Physical and chemical examination")
    d.line(f"Colour: {rng.choice(['Pale yellow', 'Yellow', 'Straw'])}    Appearance: {'Turbid' if scen == 'uti' else 'Clear'}")
    for aid in ("urine_ph", "specific_gravity"):
        a = A[aid]
        d.result_row(rng.choice(a.names), aid, _value(rng, a, None), a.dec, a.unit, a.lo, a.hi, a.op)
    for nm, val in zip(("Protein", "Glucose"), qual):
        d.line(f"{nm}: {val}    (Nil)")
        d.qualitative.append({"name": nm, "value_text": val, "expected": "Nil", "page": d.page_no})
    d.heading("Microscopy")
    d.abbreviations.add("hpf")
    unread = [aid for aid in ("pus_cells", "urine_rbc") if aid not in abn][: opts.get("unreadable", 0)]
    for aid in ("pus_cells", "urine_rbc"):
        a = A[aid]
        v = _value(rng, a, abn.get(aid))
        d.result_row(rng.choice(a.names), aid, None if aid in unread else v, a.dec, a.unit, a.lo, a.hi, a.op)
    epi = rng.randint(1, 4)
    d.label_printed("Epithelial cells", "epithelial_cells", epi, 0, "/hpf", d.line(f"Epithelial cells: {epi} /hpf   Casts: Nil   Crystals: Nil"))
    d.footer("Dr. Synthetic Joshi, MD Pathology (synthetic)")
    abnormal = any(m["flag"] in ("low", "high") for m in d.measurements) or any(q["value_text"] != "Nil" for q in d.qualitative)
    gold = {
        "scenario": scen,
        "status": "abnormal" if abnormal else ("cannot_determine" if d.unreadable else "normal"),
        "specialty": specialty,
        "specialty_alternative": "general_physician",
        "urgency": urgency,
        "seriousness": serious,
        "red_flags": red,
        "findings": [],
        "label_source": LABEL_SOURCE,
    }
    return d, gold
