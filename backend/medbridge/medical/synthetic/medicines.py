"""Synthetic printed and handwritten prescriptions, and medicine strips, boxes and labels.

Medicines are common generic names with typical strengths, written only to exercise reading and
extraction; nothing here is advice. Brand names are invented ("-SYN"). Doses, frequencies and durations
are recorded as gold for extraction; MedBridge never guesses them for a person.
"""

from __future__ import annotations

import random

from .core import LABEL_SOURCE, NOTICE, TITLE_TR, Doc, Person, Template, fmt_date

DRUGS = [
    ("Paracetamol", "Fevrol-SYN", 500, "mg", "tablet"),
    ("Paracetamol", "Fevrol-SYN", 650, "mg", "tablet"),
    ("Amlodipine", "Amlo-SYN", 5, "mg", "tablet"),
    ("Metformin", "Glyco-SYN", 500, "mg", "tablet"),
    ("Atorvastatin", "Atorva-SYN", 10, "mg", "tablet"),
    ("Pantoprazole", "Panto-SYN", 40, "mg", "tablet"),
    ("Amoxicillin", "Moxi-SYN", 500, "mg", "capsule"),
    ("Cetirizine", "Cetri-SYN", 10, "mg", "tablet"),
    ("Levothyroxine", "Thyro-SYN", 50, "mcg", "tablet"),
    ("Telmisartan", "Telmi-SYN", 40, "mg", "tablet"),
    ("Azithromycin", "Azi-SYN", 500, "mg", "tablet"),
    ("Vitamin D3", "Sunvit-SYN", 60000, "IU", "capsule"),
    ("Salbutamol", "Breathe-SYN", 100, "mcg", "inhaler"),
    ("Ondansetron", "Onda-SYN", 4, "mg", "tablet"),
]
FREQ = [("1-0-1", "BD", "twice a day"), ("1-0-0", "OD", "once a day"), ("0-0-1", "HS", "at bedtime"), ("1-1-1", "TDS", "three times a day"), ("SOS", "SOS", "only when needed")]
FOOD = [("after food", "PC"), ("before food", "AC"), ("with food", None)]


# diagnosis -> medicines that fit it (indexes into DRUGS); keeps synthetic prescriptions coherent
DIAGNOSES = {
    "Fever": [0, 1, 13, 7],
    "Hypertension (HTN)": [2, 9, 4],
    "Type 2 diabetes (T2DM)": [3, 4, 2],
    "Acid peptic disease": [5, 13],
    "Allergic rhinitis": [7, 0],
    "Hypothyroidism": [8, 11],
    "Respiratory infection": [6, 10, 0, 12],
}
# medicine -> frequencies that fit it
_FREQ_FOR = {
    "Paracetamol": [0, 3, 4],
    "Amlodipine": [1],
    "Metformin": [0, 1],
    "Atorvastatin": [2],
    "Pantoprazole": [1],
    "Amoxicillin": [3],
    "Cetirizine": [2, 1],
    "Levothyroxine": [1],
    "Telmisartan": [1],
    "Azithromycin": [1],
    "Vitamin D3": [1],
    "Salbutamol": [4],
    "Ondansetron": [4, 0],
}


def _rx_items(rng: random.Random, diagnosis: str) -> list[dict]:
    pool = DIAGNOSES[diagnosis]
    picks = [DRUGS[i] for i in rng.sample(pool, rng.randint(2, min(4, len(pool))))]
    items = []
    for generic, brand, strength, unit, form in picks:
        f = FREQ[rng.choice(_FREQ_FOR[generic])]
        food = rng.choice(FOOD)
        days = rng.choice([3, 5, 7, 10, 14, 30])
        items.append(
            {
                "generic": generic,
                "brand": brand,
                "strength": strength,
                "unit": unit,
                "form": form,
                "frequency": f[0],
                "frequency_code": f[1],
                "frequency_text": f[2],
                "food": food[0],
                "food_code": food[1],
                "duration_days": days,
            }
        )
    return items


def _rx_line(i: int, it: dict, style: int) -> str:
    form = {"tablet": "Tab.", "capsule": "Cap.", "inhaler": "Inh."}[it["form"]]
    if style == 0:
        return f"{i}. {form} {it['brand']} ({it['generic']}) {it['strength']} {it['unit']}   {it['frequency']}   {it['food']}   x {it['duration_days']} days"
    if style == 1:
        code = it["food_code"] or it["food"]
        return f"{i}) {form} {it['brand']} {it['strength']}{it['unit']} {it['frequency_code']} {code} for {it['duration_days']} days"
    return f"Rx {form} {it['generic']} {it['strength']} {it['unit']} - {it['frequency_text']}, {it['food']}, {it['duration_days']} days"


def build_prescription(rng: random.Random, tpl: Template, person: Person, date, opts: dict, handwritten: bool) -> tuple[Doc, dict]:
    d = Doc(rng, tpl, "prescription", "Prescription" + (" (handwritten)" if handwritten else ""), lang=opts.get("lang", "en"))
    d.letterhead(
        person, fmt_date(*date, tpl.date_fmt), extra=[f"Dr. Synthetic {rng.choice(('Rao', 'Iyer', 'Khan'))}, MBBS MD (synthetic). Reg. No. SYN-{rng.randint(10000, 99999)}"]
    )
    diagnosis = rng.choice(sorted(DIAGNOSES))
    d.line(f"Diagnosis: {diagnosis}")
    for code in ("HTN", "T2DM"):
        if code in diagnosis:
            d.abbreviations.add(code)
    items = _rx_items(rng, diagnosis)
    style = rng.randint(0, 2)
    for i, it in enumerate(items, start=1):
        line = _rx_line(i, it, style)
        d.line(line)
        it["line"] = line
        it["page"] = d.page_no
        for code in (it["frequency_code"], it["food_code"]):
            if code and code in line:
                d.abbreviations.add(code)
        for key, val, unit in (("strength", it["strength"], it["unit"]), ("duration", it["duration_days"], "days")):
            d.measurements.append(
                {
                    "name": f"{it['generic']} {key}",
                    "canonical": f"rx_{key}",
                    "value": float(val),
                    "value_text": str(val),
                    "unit": unit,
                    "range_text": None,
                    "range_low": None,
                    "range_high": None,
                    "flag": "unknown",
                    "page": d.page_no,
                    "line": line,
                    "scope": "medicine",
                }
            )
    d.line(f"Review after {rng.choice([7, 14, 30])} days.")
    d.line("Signature: [signed] (synthetic)")
    d.line("End of prescription. " + NOTICE)
    gold = {
        "scenario": "handwritten" if handwritten else "printed",
        "status": "not_applicable",
        "specialty": None,
        "specialty_alternative": None,
        "urgency": "routine",
        "seriousness": "low",
        "red_flags": [],
        "findings": [],
        "medicines": [{k: v for k, v in it.items() if k not in ("line", "page")} for it in items],
        "label_source": LABEL_SOURCE,
    }
    return d, gold


def build_medicine_package(rng: random.Random, tpl: Template, person: Person, date, opts: dict) -> tuple[Doc, dict]:
    generic, brand, strength, unit, form = rng.choice(DRUGS)
    kind = rng.choice(["strip", "box", "bottle label", "pharmacy label"])
    d = Doc(rng, tpl, "medicine_package", f"Medicine {kind} (photo transcript)", lang=opts.get("lang", "en"))
    y, m, _ = date
    mfg = f"{m:02d}/{y - 1}"
    exp = f"{m:02d}/{y + 1}"
    d.date = ""
    if d.lang in TITLE_TR:
        d.line(f"{TITLE_TR[d.lang]['medicine_package']} / Medicine details")
    d.line(f"{brand} {strength} {unit}")
    d.line(f"{generic} {form.title()}s IP {strength} {unit}")
    d.line(f"Each {form} contains: {generic} {strength} {unit}")
    d.line(f"Batch No. SYNB{rng.randint(1000, 9999)}   Mfg. {mfg}   Exp. {exp}")
    d.line("Store below 30 C, protected from light and moisture.")
    if kind == "pharmacy label":
        f = rng.choice(FREQ)
        d.line(f"Take {f[2]}, after food. Dispensed for {person.name}.")
    d.line("Manufactured by: Synthetic Pharma Ltd (fictional)")
    d.line(NOTICE)
    d.measurements.append(
        {
            "name": f"{generic} strength",
            "canonical": "rx_strength",
            "value": float(strength),
            "value_text": str(strength),
            "unit": unit,
            "range_text": None,
            "range_low": None,
            "range_high": None,
            "flag": "unknown",
            "page": 1,
            "line": next(ln for ln in d.pages[0] if ln.startswith(brand)),
            "scope": "medicine",
        }
    )
    gold = {
        "scenario": kind,
        "status": "not_applicable",
        "specialty": None,
        "specialty_alternative": None,
        "urgency": "routine",
        "seriousness": "low",
        "red_flags": [],
        "findings": [],
        "medicines": [{"generic": generic, "brand": brand, "strength": strength, "unit": unit, "form": form, "mfg": mfg, "exp": exp}],
        "label_source": LABEL_SOURCE,
    }
    return d, gold
