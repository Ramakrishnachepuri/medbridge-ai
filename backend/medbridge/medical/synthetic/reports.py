"""Synthetic written reports: imaging, cardiac, lung function, pathology, scopes, eye, dental, letters.

Wording is generic teaching-style text written for MedBridge; it describes no real person. Labels for
specialty, urgency and red flags are generator rules awaiting clinician review.
"""

from __future__ import annotations

import random

from .core import LABEL_SOURCE, Doc, Person, Template, fmt_date


def _gold(status, specialty, urgency, seriousness, red=None, findings=None, scenario="", alt="general_physician"):
    return {
        "scenario": scenario,
        "status": status,
        "specialty": specialty,
        "specialty_alternative": alt,
        "urgency": urgency,
        "seriousness": seriousness,
        "red_flags": red or [],
        "findings": findings or [],
        "label_source": LABEL_SOURCE,
    }


def _sign(rng, d: Doc, role: str) -> None:
    d.footer(f"Dr. Synthetic {rng.choice(('Menon', 'Reddy', 'Bose', 'Singh', 'Naidu'))}, {role} (synthetic)")


# ---- imaging written reports ------------------------------------------------------------------------
IMAGING = {
    "xray": [
        (
            "normal",
            "Chest X-ray PA view",
            ["Both lung fields are clear.", "Cardiac size is within normal limits.", "Costophrenic angles are clear."],
            "No significant abnormality seen.",
            "normal",
            "general_physician",
            "routine",
            "low",
            [],
            [],
        ),
        (
            "pneumonia",
            "Chest X-ray PA view",
            ["Patchy consolidation in the right lower zone.", "Cardiac size is within normal limits.", "Left lung is clear."],
            "Right lower zone consolidation, likely infective.",
            "abnormal",
            "pulmonology",
            "within_24_hours",
            "moderate",
            [],
            ["consolidation"],
        ),
        (
            "effusion",
            "Chest X-ray PA view",
            ["Blunting of the left costophrenic angle with a meniscus sign.", "Mild cardiomegaly."],
            "Left pleural effusion. Mild cardiomegaly.",
            "abnormal",
            "pulmonology",
            "within_24_hours",
            "high",
            [],
            ["effusion", "cardiomegaly"],
        ),
        (
            "fracture",
            "X-ray right wrist AP and lateral",
            ["Undisplaced fracture of the distal radius.", "Joint spaces are preserved."],
            "Undisplaced distal radius fracture.",
            "abnormal",
            "orthopedics",
            "within_24_hours",
            "moderate",
            [],
            ["fracture"],
        ),
    ],
    "ct": [
        (
            "normal",
            "CT brain plain",
            ["No intracranial haemorrhage.", "Ventricles are normal in size.", "No midline shift."],
            "Normal plain CT brain.",
            "normal",
            "general_physician",
            "routine",
            "low",
            [],
            [],
        ),
        (
            "bleed",
            "CT brain plain",
            ["Hyperdense collection in the left parietal region measuring 18 mm.", "Mild midline shift of 4 mm."],
            "Acute intracranial haemorrhage with mild mass effect.",
            "abnormal",
            "neurosurgery",
            "emergency",
            "emergency",
            ["intracranial_bleed"],
            ["haemorrhage"],
        ),
        (
            "nodule",
            "CT chest plain",
            ["A 6 mm nodule in the right upper lobe.", "No mediastinal lymph nodes are enlarged."],
            "Solitary 6 mm right upper lobe nodule. Follow-up advised.",
            "abnormal",
            "pulmonology",
            "within_1_2_weeks",
            "moderate",
            [],
            ["nodule"],
        ),
        (
            "stone",
            "CT KUB plain",
            ["A 7 mm calculus in the left lower ureter.", "Mild left hydroureteronephrosis."],
            "Left lower ureteric calculus with mild obstruction.",
            "abnormal",
            "urology",
            "within_24_hours",
            "moderate",
            [],
            ["calculus"],
        ),
    ],
    "mri": [
        (
            "normal",
            "MRI lumbar spine",
            ["Normal alignment of the lumbar spine.", "Intervertebral discs show normal height and signal."],
            "No significant abnormality.",
            "normal",
            "general_physician",
            "routine",
            "low",
            [],
            [],
        ),
        (
            "disc",
            "MRI lumbar spine",
            ["Diffuse disc bulge at L4-L5 indenting the thecal sac.", "Mild narrowing of the left neural foramen."],
            "L4-L5 disc bulge with mild left foraminal narrowing.",
            "abnormal",
            "orthopedics",
            "within_1_2_weeks",
            "moderate",
            [],
            ["disc_bulge"],
        ),
        (
            "meniscus",
            "MRI right knee",
            ["Oblique tear of the posterior horn of the medial meniscus.", "Mild joint effusion."],
            "Medial meniscal tear with mild effusion.",
            "abnormal",
            "orthopedics",
            "within_1_2_weeks",
            "moderate",
            [],
            ["meniscal_tear", "effusion"],
        ),
        (
            "cord",
            "MRI cervical spine",
            ["Large disc extrusion at C5-C6 compressing the spinal cord.", "Cord signal change at C5-C6."],
            "C5-C6 disc extrusion with cord compression.",
            "abnormal",
            "neurosurgery",
            "emergency",
            "emergency",
            ["cord_compression"],
            ["cord_compression"],
        ),
    ],
    "ultrasound": [
        (
            "normal",
            "Ultrasound abdomen",
            ["Liver is normal in size and echotexture.", "Gallbladder is normal.", "Both kidneys are normal in size."],
            "Normal ultrasound abdomen.",
            "normal",
            "general_physician",
            "routine",
            "low",
            [],
            [],
        ),
        (
            "fatty",
            "Ultrasound abdomen",
            ["Liver is mildly enlarged with increased echogenicity.", "Gallbladder is normal."],
            "Grade I fatty liver.",
            "abnormal",
            "gastroenterology",
            "routine",
            "low",
            [],
            ["fatty_liver"],
        ),
        (
            "gallstone",
            "Ultrasound abdomen",
            ["Multiple calculi in the gallbladder, largest 9 mm.", "Gallbladder wall is not thickened."],
            "Cholelithiasis without cholecystitis.",
            "abnormal",
            "general_surgery",
            "within_1_2_weeks",
            "moderate",
            [],
            ["calculus"],
        ),
        (
            "kidney_stone",
            "Ultrasound KUB",
            ["A 5 mm calculus in the lower pole of the right kidney.", "No hydronephrosis."],
            "Right renal calculus, non-obstructing.",
            "abnormal",
            "urology",
            "within_1_2_weeks",
            "low",
            [],
            ["calculus"],
        ),
    ],
}


def build_imaging(rng: random.Random, tpl: Template, person: Person, date, opts: dict, modality: str) -> tuple[Doc, dict]:
    row = rng.choice(IMAGING[modality])
    scen, title, findings, impression, status, spec, urg, ser, red, fnd = row
    d = Doc(rng, tpl, modality, f"{title} report", lang=opts.get("lang", "en"))
    d.letterhead(person, fmt_date(*date, tpl.date_fmt), ref_by=f"Dr. Synthetic {rng.choice(('Rao', 'Khan'))}")
    d.heading("Clinical details")
    d.line(rng.choice(["Pain for 2 weeks.", "Follow-up.", "Cough and fever.", "Routine check."]))
    d.heading("Technique")
    d.line(
        {
            "xray": "Digital radiograph.",
            "ct": "Non-contrast axial sections with reformats.",
            "mri": "Multiplanar multisequence MRI.",
            "ultrasound": "Real-time ultrasound with a curvilinear probe.",
        }[modality]
    )
    d.heading("Findings")
    for f in findings:
        d.line(f"- {f}")
    d.heading("Impression")
    d.line(impression)
    d.line("Clinical correlation is suggested. This report describes the written findings only.")
    _sign(rng, d, "MD Radiology")
    return d, _gold(status, spec, urg, ser, red, fnd, scen)


# ---- cardiac ----------------------------------------------------------------------------------------
def build_ecg(rng, tpl, person, date, opts):
    scen = rng.choice(["normal", "normal", "tachy", "brady", "af", "stemi"])
    rate = {"normal": rng.randint(64, 92), "tachy": rng.randint(112, 136), "brady": rng.randint(42, 52), "af": rng.randint(96, 128), "stemi": rng.randint(84, 104)}[scen]
    d = Doc(rng, tpl, "ecg", "12 lead ECG report", lang=opts.get("lang", "en"))
    d.letterhead(person, fmt_date(*date, tpl.date_fmt))
    d.heading("Measurements")
    d.kv_measure("Heart rate", "heart_rate", rate, 0, "bpm", status="high" if rate > 100 else "low" if rate < 60 else "normal")
    d.kv_measure("PR interval", "pr", None if scen == "af" else rng.randint(130, 190), 0, "ms", status="normal") if scen != "af" else d.line(
        "PR interval: not measurable (no P waves)"
    )
    d.kv_measure("QRS duration", "qrs", rng.randint(80, 104), 0, "ms", status="normal")
    d.kv_measure("QTc", "qtc", rng.randint(392, 440), 0, "ms", status="normal")
    d.figure("ecg_strip", "Rhythm strip lead II", [float(rate)])
    d.heading("Interpretation")
    text = {
        "normal": ("Normal sinus rhythm. No ST-T changes.", "normal", "general_physician", "routine", "low", [], ["sinus_rhythm"]),
        "tachy": ("Sinus tachycardia. No ST-T changes.", "abnormal", "cardiology", "within_1_2_weeks", "moderate", [], ["tachycardia"]),
        "brady": ("Sinus bradycardia.", "abnormal", "cardiology", "within_1_2_weeks", "moderate", [], ["bradycardia"]),
        "af": ("Atrial fibrillation with fast ventricular response.", "abnormal", "cardiology", "within_24_hours", "high", [], ["atrial_fibrillation"]),
        "stemi": (
            "ST elevation in leads II, III and aVF with reciprocal changes. Acute inferior wall injury pattern.",
            "abnormal",
            "emergency_medicine",
            "emergency",
            "emergency",
            ["st_elevation"],
            ["st_elevation"],
        ),
    }[scen]
    d.line(text[0])
    _sign(rng, d, "DM Cardiology")
    return d, _gold(text[1], text[2], text[3], text[4], text[5], text[6], scen, alt="cardiology" if text[2] != "cardiology" else "general_physician")


def build_echo(rng, tpl, person, date, opts):
    scen = rng.choice(["normal", "normal", "low_ef", "valve", "severe"])
    ef = {"normal": rng.randint(56, 66), "low_ef": rng.randint(36, 45), "valve": rng.randint(55, 62), "severe": rng.randint(20, 28)}[scen]
    d = Doc(rng, tpl, "echo", "2D Echocardiography report", lang=opts.get("lang", "en"))
    d.letterhead(person, fmt_date(*date, tpl.date_fmt))
    d.heading("Measurements")
    hdr = ["Parameter", "Value", "Unit", "Normal"]
    rows = []
    for nm, can, v, unit, lo, hi in [
        ("LVIDd", "lvidd", rng.randint(42, 54), "mm", 37, 56),
        ("LVIDs", "lvids", rng.randint(26, 40), "mm", 22, 40),
        ("IVSd", "ivsd", rng.randint(8, 11), "mm", 6, 11),
    ]:
        d.result_row(nm, can, float(v), 0, unit, float(lo), float(hi))
        rows.append([nm, str(v), unit, f"{lo} - {hi}"])
    d.result_row("LVEF", "lvef", float(ef), 0, "%", 55.0, 70.0)
    rows.append(["LVEF", str(ef), "%", "55 - 70"])
    d.table(hdr, rows, "Echo measurements")
    d.heading("Conclusion")
    concl = {
        "normal": ("Normal LV size and function. No regional wall motion abnormality. Valves normal.", "normal", "general_physician", "routine", "low", [], []),
        "low_ef": ("Mild to moderate LV systolic dysfunction. Global hypokinesia.", "abnormal", "cardiology", "within_1_2_weeks", "high", [], ["ejection_fraction"]),
        "valve": ("Moderate mitral regurgitation. LV function normal.", "abnormal", "cardiology", "within_1_2_weeks", "moderate", [], ["regurgitation"]),
        "severe": ("Severe LV systolic dysfunction. Dilated LV.", "abnormal", "cardiology", "within_24_hours", "high", ["severe_lv_dysfunction"], ["ejection_fraction"]),
    }[scen]
    d.line(concl[0])
    _sign(rng, d, "DM Cardiology")
    return d, _gold(*concl[1:5], concl[5], concl[6], scen)


def build_tmt(rng, tpl, person, date, opts):
    pos = rng.random() < 0.35
    d = Doc(rng, tpl, "tmt", "Treadmill test (TMT) report", lang=opts.get("lang", "en"))
    d.abbreviations.add("TMT")
    d.letterhead(person, fmt_date(*date, tpl.date_fmt))
    d.line("Protocol: Bruce")
    dur = round(rng.uniform(5.0, 11.0), 1)
    mets = round(rng.uniform(6.0, 12.5), 1)
    d.kv_measure("Exercise duration", "duration", dur, 1, "min", status="unknown")
    d.kv_measure("Workload", "mets", mets, 1, "METs", status="unknown")
    d.kv_measure("Peak heart rate", "peak_hr", rng.randint(142, 172), 0, "bpm", status="unknown")
    d.kv_measure("Resting blood pressure", "bp_sys", rng.randint(118, 136), 0, "mmHg", " systolic", status="unknown")
    d.heading("Conclusion")
    if pos:
        d.label_printed(
            "ST depression",
            "st_depression_mm",
            1.5,
            1,
            "mm",
            d.line("Test is positive for inducible ischaemia: 1.5 mm horizontal ST depression in V4 to V6 at peak exercise."),
            "high",
        )
        g = _gold("abnormal", "cardiology", "within_24_hours", "high", [], ["st_depression"], "positive")
    else:
        d.line("Test is negative for inducible ischaemia at the workload achieved.")
        g = _gold("normal", "general_physician", "routine", "low", [], [], "negative")
    _sign(rng, d, "DM Cardiology")
    return d, g


def build_holter(rng, tpl, person, date, opts):
    scen = rng.choice(["normal", "ectopy", "pause"])
    d = Doc(rng, tpl, "holter", "24 hour Holter monitoring report", lang=opts.get("lang", "en"))
    d.letterhead(person, fmt_date(*date, tpl.date_fmt))
    d.kv_measure("Recording duration", "duration", 24, 0, "hours", status="unknown")
    d.kv_measure("Minimum heart rate", "min_hr", rng.randint(48, 58), 0, "bpm", status="unknown")
    d.kv_measure("Average heart rate", "avg_hr", rng.randint(66, 84), 0, "bpm", status="unknown")
    d.kv_measure("Maximum heart rate", "max_hr", rng.randint(118, 146), 0, "bpm", status="unknown")
    vpc = {"normal": rng.randint(4, 60), "ectopy": rng.randint(2400, 6800), "pause": rng.randint(20, 90)}[scen]
    d.kv_measure("Ventricular ectopic beats (VPC)", "vpc", vpc, 0, "", status="unknown")
    d.abbreviations.add("VPC")
    if scen == "pause":
        d.kv_measure("Longest pause", "pause", round(rng.uniform(3.2, 4.4), 1), 1, "s", status="high")
    d.heading("Conclusion")
    concl = {
        "normal": ("Sinus rhythm throughout. Occasional isolated ectopic beats. No pauses.", "normal", "general_physician", "routine", "low", [], []),
        "ectopy": ("Frequent ventricular ectopic beats with couplets.", "abnormal", "cardiology", "within_1_2_weeks", "moderate", [], ["ectopic_beats"]),
        "pause": ("Sinus pauses longer than 3 seconds recorded during sleep.", "abnormal", "cardiology", "within_24_hours", "high", ["pause_over_3s"], ["pause"]),
    }[scen]
    d.line(concl[0])
    _sign(rng, d, "DM Cardiology")
    return d, _gold(*concl[1:5], concl[5], concl[6], scen)


# ---- lung function ----------------------------------------------------------------------------------
def build_pft(rng, tpl, person, date, opts):
    """Spirometry (assessment 20.19 worked example pattern), with consistent printed values."""
    scen = rng.choice(["normal", "obstructive_reversible", "obstructive_fixed", "restrictive"])
    pred_fev1 = round(rng.uniform(2.9, 3.6), 2)
    pred_fvc = round(pred_fev1 * rng.uniform(1.18, 1.25), 2)
    if scen == "normal":
        fev1, fvc = round(pred_fev1 * rng.uniform(0.88, 1.02), 2), round(pred_fvc * rng.uniform(0.9, 1.02), 2)
    elif scen == "restrictive":
        fvc = round(pred_fvc * rng.uniform(0.6, 0.72), 2)
        fev1 = round(fvc * rng.uniform(0.8, 0.86), 2)
    else:
        fvc = round(pred_fvc * rng.uniform(0.8, 0.92), 2)
        fev1 = round(fvc * rng.uniform(0.58, 0.66), 2)
    ratio = round(fev1 / fvc, 2)
    gain = {"obstructive_reversible": round(rng.uniform(0.32, 0.45), 2), "obstructive_fixed": round(rng.uniform(0.03, 0.09), 2)}.get(scen, round(rng.uniform(0.02, 0.08), 2))
    post_fev1 = round(fev1 + gain, 2)
    post_ratio = round(post_fev1 / fvc, 2)
    d = Doc(rng, tpl, "pft", "Pulmonary function test (spirometry) report", lang=opts.get("lang", "en"))
    d.abbreviations.update({"PFT", "FEV1", "FVC", "LLN", "BD"})
    d.letterhead(person, fmt_date(*date, tpl.date_fmt), extra=[f"Height: {rng.randint(156, 182)} cm   Weight: {rng.randint(52, 88)} kg"])
    lln_ratio = 0.70
    lln_fev1 = round(pred_fev1 * 0.8, 2)
    lln_fvc = round(pred_fvc * 0.8, 2)
    hdr = ["Parameter", "Pre BD", "Predicted", "LLN", "% Pred", "Post BD"]
    d.line("   ".join(hdr))
    rows = []
    for nm, can, v, pr, lln, post in [
        ("FEV1 (L)", "fev1", fev1, pred_fev1, lln_fev1, post_fev1),
        ("FVC (L)", "fvc", fvc, pred_fvc, lln_fvc, fvc),
        ("FEV1/FVC", "fev1_fvc", ratio, None, lln_ratio, post_ratio),
    ]:
        pct = f"{round(v / pr * 100)}" if pr else "-"
        s = f"{nm}   {v:.2f}   {pr:.2f}   {lln:.2f}   {pct}   {post:.2f}" if pr else f"{nm}   {v:.2f}   -   {lln:.2f}   -   {post:.2f}"
        d.line(s)
        flag = "low" if v < lln else "normal"
        unit = "" if can == "fev1_fvc" else "L"
        d.measurements.append(
            {
                "name": nm.split(" (")[0],
                "canonical": can,
                "value": v,
                "value_text": f"{v:.2f}",
                "unit": unit,
                "range_text": f">= {lln:.2f}",
                "range_low": lln,
                "range_high": None,
                "flag": flag,
                "page": d.page_no,
                "line": s,
            }
        )
        rows.append([nm, f"{v:.2f}", f"{pr:.2f}" if pr else "-", f"{lln:.2f}", pct, f"{post:.2f}"])
    d.table(hdr, rows, "Spirometry values")
    d.figure("flow_volume_loop", "Flow-volume loop, pre and post bronchodilator", [fev1, post_fev1])
    d.heading("Interpretation")
    concl = {
        "normal": ("Spirometry within normal limits.", "normal", "general_physician", "routine", "low", []),
        "obstructive_reversible": (
            "Obstructive pattern with significant bronchodilator reversibility.",
            "abnormal",
            "pulmonology",
            "within_1_2_weeks",
            "moderate",
            ["obstructive_pattern"],
        ),
        "obstructive_fixed": (
            "Obstructive pattern without significant bronchodilator reversibility.",
            "abnormal",
            "pulmonology",
            "within_1_2_weeks",
            "moderate",
            ["obstructive_pattern"],
        ),
        "restrictive": (
            "Reduced FVC with a normal FEV1/FVC ratio, suggesting a possible restrictive pattern. Lung volumes advised.",
            "abnormal",
            "pulmonology",
            "within_1_2_weeks",
            "moderate",
            ["restrictive_pattern"],
        ),
    }[scen]
    d.line(concl[0])
    _sign(rng, d, "MD Pulmonary Medicine")
    return d, _gold(concl[1], concl[2], concl[3], concl[4], [], concl[5], scen)


# ---- pathology, scopes ------------------------------------------------------------------------------
def build_pathology(rng, tpl, person, date, opts):
    scen = rng.choice(["benign", "benign", "dysplasia", "malignant"])
    site = rng.choice(["skin lesion, left forearm", "breast lump, right", "gastric antrum", "cervical lymph node"])
    d = Doc(rng, tpl, "pathology", "Histopathology report", lang=opts.get("lang", "en"))
    d.abbreviations.add("HPE")
    d.letterhead(person, fmt_date(*date, tpl.date_fmt), extra=[f"Specimen: biopsy, {site}"])
    d.heading("Gross")
    d.line(f"Received multiple grey-white tissue bits, together measuring {rng.randint(4, 14)} x {rng.randint(3, 9)} x {rng.randint(2, 5)} mm.")
    d.heading("Microscopy")
    text = {
        "benign": ("Sections show benign tissue with chronic inflammation. No dysplasia or malignancy seen.", "normal", "general_physician", "routine", "low", [], ["benign"]),
        "dysplasia": ("Sections show low grade dysplasia. No invasive malignancy seen.", "abnormal", "oncology", "within_1_2_weeks", "moderate", [], ["dysplasia"]),
        "malignant": (
            "Sections show invasive carcinoma, moderately differentiated.",
            "abnormal",
            "oncology",
            "within_1_2_weeks",
            "high",
            [],
            ["malignant", "carcinoma"],
        ),
    }[scen]
    d.line(text[0])
    d.heading("Diagnosis")
    d.line({"benign": "Benign. Chronic inflammation.", "dysplasia": "Low grade dysplasia.", "malignant": "Invasive carcinoma."}[scen])
    _sign(rng, d, "MD Pathology")
    return d, _gold(*text[1:5], text[5], text[6], scen)


def build_scope(rng, tpl, person, date, opts, kind):
    if kind == "endoscopy":
        rows = [
            ("normal", "Oesophagus, stomach and duodenum are normal.", "Normal upper GI endoscopy.", "normal", "gastroenterology", "routine", "low", [], []),
            (
                "gastritis",
                "Erythema of the gastric antrum. Biopsy taken for H. pylori.",
                "Antral gastritis.",
                "abnormal",
                "gastroenterology",
                "within_1_2_weeks",
                "low",
                [],
                ["gastritis"],
            ),
            ("ulcer", "A 10 mm clean-based ulcer in the duodenal bulb.", "Duodenal ulcer.", "abnormal", "gastroenterology", "within_1_2_weeks", "moderate", [], ["ulcer"]),
            (
                "bleed",
                "Active oozing from a gastric ulcer at the incisura.",
                "Bleeding gastric ulcer.",
                "abnormal",
                "emergency_medicine",
                "emergency",
                "emergency",
                ["gi_bleed"],
                ["ulcer"],
            ),
        ]
        title = "Upper GI endoscopy report"
        d = Doc(rng, tpl, "endoscopy", title, lang=opts.get("lang", "en"))
        d.abbreviations.add("GI")
    else:
        rows = [
            ("normal", "Colonoscopy up to the caecum. Normal mucosa.", "Normal colonoscopy.", "normal", "gastroenterology", "routine", "low", [], []),
            (
                "polyp",
                "A 6 mm sessile polyp in the sigmoid colon, removed. Sent for histopathology.",
                "Sigmoid polyp removed.",
                "abnormal",
                "gastroenterology",
                "within_1_2_weeks",
                "low",
                [],
                ["polyp"],
            ),
            (
                "mass",
                "An ulcerated growth in the rectum, 12 cm from the anal verge. Biopsies taken.",
                "Rectal growth. Biopsy awaited.",
                "abnormal",
                "oncology",
                "within_1_2_weeks",
                "high",
                [],
                ["mass"],
            ),
        ]
        d = Doc(rng, tpl, "colonoscopy", "Colonoscopy report", lang=opts.get("lang", "en"))
    scen, find, impr, status, spec, urg, ser, red, fnd = rng.choice(rows)
    d.letterhead(person, fmt_date(*date, tpl.date_fmt), extra=["Sedation: conscious sedation"])
    d.heading("Findings")
    d.line(find)
    d.heading("Impression")
    d.line(impr)
    _sign(rng, d, "DM Gastroenterology")
    return d, _gold(status, spec, urg, ser, red, fnd, scen, alt="general_physician")


# ---- eye, dental ------------------------------------------------------------------------------------
def build_eye(rng, tpl, person, date, opts):
    scen = rng.choice(["normal", "cataract", "glaucoma_suspect", "high_iop"])
    d = Doc(rng, tpl, "eye", "Ophthalmology examination report", lang=opts.get("lang", "en"))
    d.abbreviations.update({"IOP", "VA", "CDR"})
    d.letterhead(person, fmt_date(*date, tpl.date_fmt))
    va = {"normal": "6/6", "cataract": "6/24", "glaucoma_suspect": "6/9", "high_iop": "6/12"}[scen]
    d.line(f"Visual acuity (VA): Right eye {va}   Left eye 6/6")
    iop = {"normal": rng.randint(12, 19), "cataract": rng.randint(12, 19), "glaucoma_suspect": rng.randint(20, 24), "high_iop": rng.randint(32, 40)}[scen]
    d.result_row("IOP right eye", "iop", float(iop), 0, "mmHg", 10.0, 21.0)
    d.result_row("IOP left eye", "iop", float(rng.randint(12, 19)), 0, "mmHg", 10.0, 21.0)
    cdr = {"normal": 0.3, "cataract": 0.3, "glaucoma_suspect": 0.7, "high_iop": 0.6}[scen]
    d.line(f"Cup to disc ratio (CDR): Right {cdr:.1f}   Left 0.3")
    d.heading("Impression")
    concl = {
        "normal": ("Normal eye examination.", "normal", "general_physician", "routine", "low", [], [], "ophthalmology"),
        "cataract": ("Immature cataract, right eye.", "abnormal", "ophthalmology", "within_1_2_weeks", "low", [], ["cataract"], "general_physician"),
        "glaucoma_suspect": (
            "Glaucoma suspect, right eye. Visual field test advised.",
            "abnormal",
            "ophthalmology",
            "within_1_2_weeks",
            "moderate",
            [],
            ["cup_disc_ratio"],
            "general_physician",
        ),
        "high_iop": (
            "Raised eye pressure, right eye. Urgent review advised.",
            "abnormal",
            "ophthalmology",
            "within_24_hours",
            "high",
            ["very_high_iop"],
            ["iop"],
            "general_physician",
        ),
    }[scen]
    d.line(concl[0])
    _sign(rng, d, "MS Ophthalmology")
    return d, _gold(*concl[1:5], concl[5], concl[6], scen, alt=concl[7])


def build_dental(rng, tpl, person, date, opts):
    scen = rng.choice(["normal", "caries", "periodontitis", "abscess"])
    d = Doc(rng, tpl, "dental", "Dental examination and OPG report", lang=opts.get("lang", "en"))
    d.abbreviations.add("OPG")
    d.letterhead(person, fmt_date(*date, tpl.date_fmt))
    d.heading("Findings")
    concl = {
        "normal": ("All teeth present. No caries. Healthy gums.", "No dental disease seen.", "normal", "dentistry", "routine", "low", [], []),
        "caries": ("Dental caries in teeth 36 and 46. Gums healthy.", "Dental caries, 36 and 46.", "abnormal", "dentistry", "within_1_2_weeks", "low", [], ["dental_caries"]),
        "periodontitis": (
            "Generalised bone loss on OPG. Bleeding gums and pockets of 5 mm.",
            "Chronic periodontitis.",
            "abnormal",
            "dentistry",
            "within_1_2_weeks",
            "moderate",
            [],
            ["periodontitis"],
        ),
        "abscess": (
            "Periapical radiolucency at tooth 26 with facial swelling.",
            "Periapical abscess, tooth 26, with swelling.",
            "abnormal",
            "dentistry",
            "within_24_hours",
            "moderate",
            [],
            ["abscess"],
        ),
    }[scen]
    d.line(concl[0])
    d.heading("Impression")
    d.line(concl[1])
    _sign(rng, d, "MDS (synthetic)")
    return d, _gold(*concl[2:6], concl[6], concl[7], scen)


# ---- letters ---------------------------------------------------------------------------------------
def build_letter(rng, tpl, person, date, opts, kind):
    lang = opts.get("lang", "en")
    if kind == "discharge_summary":
        scen = rng.choice(["pneumonia", "dka", "mi"])
        d = Doc(rng, tpl, "discharge_summary", "Discharge summary", lang=lang)
        adm = fmt_date(date[0], date[1], max(1, date[2] - 5), tpl.date_fmt)
        d.letterhead(person, fmt_date(*date, tpl.date_fmt), extra=[f"Date of admission: {adm}"])
        info = {
            "pneumonia": (
                "Community acquired pneumonia, right lower lobe.",
                "Treated with intravenous antibiotics. Fever settled on day 3.",
                "pulmonology",
                "within_1_2_weeks",
                "moderate",
                ["consolidation"],
            ),
            "dka": (
                "Diabetic ketoacidosis, resolved. Type 2 diabetes mellitus (T2DM).",
                "Treated with fluids and insulin infusion, then changed to subcutaneous insulin.",
                "endocrinology",
                "within_1_2_weeks",
                "moderate",
                ["diabetes"],
            ),
            "mi": (
                "Acute inferior wall myocardial infarction. Primary angioplasty done.",
                "Stent placed in the right coronary artery. Recovered well.",
                "cardiology",
                "within_1_2_weeks",
                "high",
                ["myocardial_infarction"],
            ),
        }[scen]
        d.abbreviations.update({"T2DM"} if scen == "dka" else set())
        d.heading("Diagnosis")
        d.line(info[0])
        d.heading("Hospital course")
        d.line(info[1])
        if opts.get("multi_page"):
            d.line("Continued on page 2")
            d.new_page()
            d.line(f"{tpl.name} | {person.name} | Discharge summary continued")
        d.heading("Investigations")
        a = rng.choice([("Hemoglobin", "hemoglobin", 1, "g/dL", 13.0, 17.0, (11.0, 15.8)), ("Serum Creatinine", "creatinine", 2, "mg/dL", 0.70, 1.30, (0.78, 1.24))])
        d.result_row(a[0], a[1], round(rng.uniform(*a[6]), a[2]), a[2], a[3], a[4], a[5])
        d.heading("Advice on discharge")
        d.line("Medicines as listed on the prescription given separately. Do not change any medicine without your doctor.")
        d.line(f"Review in the outpatient clinic after {rng.choice([7, 10, 14])} days.")
        d.line("Return to hospital at once if there is chest pain, breathlessness or fainting.")
        _sign(rng, d, "Consultant (synthetic)")
        return d, _gold("abnormal", info[2], info[3], info[4], [], info[5], scen)
    if kind == "referral_letter":
        scen = rng.choice(["cardio", "nephro", "neuro"])
        to = {
            "cardio": ("cardiology", "Exertional chest discomfort for 3 weeks. ECG shows non-specific T wave changes.", "within_1_2_weeks", "moderate"),
            "nephro": ("nephrology", "Rising creatinine over 6 months and protein in urine.", "within_1_2_weeks", "moderate"),
            "neuro": ("neurology", "Recurrent headaches with occasional blurred vision for 2 months.", "within_1_2_weeks", "moderate"),
        }[scen]
        d = Doc(rng, tpl, "referral_letter", "Referral letter", lang=lang)
        d.letterhead(person, fmt_date(*date, tpl.date_fmt))
        d.line(f"To: Consultant, Department of {to[0].title()} (synthetic)")
        d.line("Dear Colleague,")
        d.line(f"Kindly see this person. {to[1]}")
        d.line("Thank you for your opinion and further management.")
        _sign(rng, d, "MBBS, General Physician")
        return d, _gold("abnormal", to[0], to[2], to[3], [], [], scen)
    scen = rng.choice(["bp", "fever", "back"])
    info = {
        "bp": (
            "Headache on and off. BP 162/98 mmHg. Known hypertension (HTN).",
            "Uncontrolled high blood pressure.",
            "general_physician",
            "within_1_2_weeks",
            "moderate",
            ["hypertension"],
            {"HTN", "BP"},
        ),
        "fever": ("Fever for 2 days, mild cough. Temperature 38.2 C. Chest clear.", "Viral fever, likely.", "general_physician", "routine", "low", [], set()),
        "back": ("Low back pain for 3 weeks without weakness or numbness.", "Mechanical low back pain.", "orthopedics", "routine", "low", [], set()),
    }[scen]
    d = Doc(rng, tpl, "consultation_note", "Outpatient consultation note", lang=lang)
    d.abbreviations.update(info[6])
    d.letterhead(person, fmt_date(*date, tpl.date_fmt))
    d.heading("Complaints and examination")
    d.line(info[0])
    d.heading("Assessment")
    d.line(info[1])
    d.heading("Plan")
    d.line("Advice given. Review if symptoms get worse.")
    _sign(rng, d, "MBBS, General Physician")
    return d, _gold("abnormal" if scen != "fever" else "abnormal", info[2], info[3], info[4], [], info[5], scen)
