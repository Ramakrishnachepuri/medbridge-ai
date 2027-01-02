"""WS6 synthetic corpus: faithful look-alike medical documents with ground truth (development and tests only).

Every name, number, date, hospital and doctor here is invented; no real report or patient is copied. Layouts follow
common Indian and US formats: Apollo-style PFT tables with zero-padded numbers, US PFT lab layout with z-scores and
pre/post bronchodilator, GE MUSE and Philips ECG text, an Indian ECG machine strip, NABH-style radiology reports
(X-ray, CT, MRI, ultrasound), US radiology reports, discharge summaries, histopathology reports, printed prescriptions
(Indian 1-0-1 style and US Sig style), a handwritten-style prescription image, medicine strip and box text, a referral
letter (other medical document) and a blood test (to prove lab reports still go to the lab reader).

Outputs into data/samples/docintel/:
  <id>.txt            the document text (what a PDF text layer or a clean OCR gives)
  <id>.pdf            a text-layer PDF of the same lines (Courier, columns kept)
  <id>.png            clean photo-like image, and for selected ids <id>-angled.png and <id>-lowq.png variants
  ground_truth.json   per document: type, fields, spirometry rows, sections, items, red flags and the expected
                      interpretive outcome (pattern, ECG flags)
Run with a Python that has reportlab and Pillow:
  /workspace/.tools/venv/bin/python scripts/docintel/make_corpus.py
"""

from __future__ import annotations

import json
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "data/samples/docintel"
NOTICE = "SYNTHETIC TEST DOCUMENT - invented data, not a real patient"
MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"
HAND = "/usr/share/fonts/opentype/urw-base35/Z003-MediumItalic.otf"

DOCS: list[dict] = []


def add(doc_id: str, lines: list[str], truth: dict, images: tuple[str, ...] = ()) -> None:
    DOCS.append({"id": doc_id, "lines": lines, "truth": truth, "images": images})


def z(v: float, width: int = 2, dec: int = 2) -> str:
    """Apollo-style zero padded number (02.24, 081)."""
    if dec == 0:
        return f"{int(round(v)):0{width + 1}d}"
    return f"{v:0{width + dec + 1}.{dec}f}"


# ------------------------------------------------------------------ spirometry
def spiro_apollo(doc_id: str, fvc, fev1, ratio, pef, fef, post: bool, pattern: str, grade: str, interp: str, sex="Male"):
    rows = {
        "fvc": ("FVC", "(L)", fvc),
        "fev1": ("FEV1", "(L)", fev1),
        "fev1_fvc": ("FEV1/FVC", "(%)", ratio),
        "pef": ("PEFR", "(L/s)", pef),
        "fef2575": ("FEF25-75", "(L/s)", fef),
    }
    head = "Parameter           Pred    LLN     M.Pre   %Pred   Post    %Pred   %Chg" if post else "Parameter           Pred    LLN     M.Pre   %Pred"
    lines = [
        "APOLLO STYLE MULTISPECIALITY HOSPITALS (SYNTHETIC)",
        "Department of Pulmonology - Pulmonary Function Test",
        "SPIROMETRY REPORT",
        f"Name : Test Patient {doc_id[-2:]}      Age : 46 Y      Sex : {sex}",
        "Height : 168 cm   Weight : 72 kg   Ref Dr : Dr. A. Example",
        "Predicted : GLI-2012 (Global Lung Initiative)",
        "",
        head,
    ]
    truth_rows = {}
    for key, (name, unit, (pred, lln, pre, postv)) in rows.items():
        dec = 0 if key == "fev1_fvc" else 2
        pct = pre / pred * 100
        cells = [z(pred, 2, dec), z(lln, 2, dec), z(pre, 2, dec), z(pct, 2, 0)]
        vals = {"pred": round(pred, dec), "lln": round(lln, dec), "pre": round(pre, dec), "pctPred": int(round(pct))}
        if post:
            pctp = postv / pred * 100
            chg = (postv - pre) / pre * 100
            cells += [z(postv, 2, dec), z(pctp, 2, 0), z(chg, 2, 0)]
            vals.update(post=round(postv, dec), pctPredPost=int(round(pctp)), pctChg=int(round(chg)))
        lines.append(f"{name:<9}{unit:<11}" + "".join(f"{c:<8}" for c in cells))
        truth_rows[key] = vals
    lines += ["", f"Session quality grade : {grade}", "", "Interpretation :", interp, "", "Technician: J. Sample          Dr. B. Example, MD (Pulm)", NOTICE]
    add(doc_id, lines, {"type": "spirometry", "spirometry": truth_rows, "fields": {"quality_grade": grade, "reference_equation": "GLI-2012", "printed_interpretation": interp}, "red_flag": False, "interp": {"pattern": pattern}}, images=("clean", "angled", "lowq"))


def spiro_us(doc_id: str, data: dict, pattern: str, severity, bdr, interp: str, grade="A"):
    lines = [
        "UNIVERSITY MEDICAL CENTER PULMONARY FUNCTION LABORATORY (SYNTHETIC)",
        "Pulmonary Function Test Report",
        "Patient: DOE, SAMPLE   MRN: 000123   DOB: 01/02/1970   Sex: F   Age: 56",
        "Height: 162 cm  Weight: 70 kg  Race/ethnicity: Other   Reference: GLI-2012",
        "",
        "SPIROMETRY                 Pre-BD                            Post-BD",
        "                 Meas    Pred    %Pred   LLN     Z-score  Meas    %Pred   %Chg",
    ]
    truth = {}
    names = {"fvc": "FVC (L)", "fev1": "FEV1 (L)", "fev1_fvc": "FEV1/FVC (%)", "pef": "PEF (L/s)"}
    for k, (meas, pred, lln, zs, post) in data.items():
        dec = 0 if k == "fev1_fvc" else 2
        pct = round(meas / pred * 100)
        pctp = round(post / pred * 100)
        chg = round((post - meas) / meas * 100)
        f = (lambda v: f"{v:.0f}") if dec == 0 else (lambda v: f"{v:.2f}")
        lines.append(f"{names[k]:<17}{f(meas):<8}{f(pred):<8}{pct:<8}{f(lln):<8}{zs:<9.2f}{f(post):<8}{pctp:<8}{chg}")
        truth[k] = {"pre": round(meas, dec), "pred": round(pred, dec), "pctPred": pct, "lln": round(lln, dec), "z": round(zs, 2), "post": round(post, dec), "pctPredPost": pctp, "pctChg": chg}
    lines += ["", f"Test quality: FEV1 grade {grade}, FVC grade {grade}", "", f"Interpretation: {interp}", "Electronically signed by: Sample Physician, MD", NOTICE]
    add(doc_id, lines, {"type": "spirometry", "spirometry": truth, "fields": {"reference_equation": "GLI-2012", "printed_interpretation": interp}, "red_flag": False, "interp": {"pattern": pattern, "severity": severity, "bdr": bdr}}, images=("clean",))


def spiro_pct_only(doc_id: str):
    lines = [
        "CITY CHEST CLINIC (SYNTHETIC)",
        "Lung Function Test - Computerised Spirometry",
        "Name: Sample Person   Age/Sex: 38 Y / F   Date: 12/11/2026",
        "",
        "Test         Pred     Best     %Pred",
        "FVC   L      3.40     2.90     85",
        "FEV1  L      2.85     2.10     74",
        "FEV1/FVC %   82       72       88",
        "PEF   L/s    6.50     5.10     78",
        "",
        "Impression: Mild obstructive defect. Correlate clinically.",
        "Dr. C. Example (Chest Physician)",
        NOTICE,
    ]
    add(doc_id, lines, {"type": "spirometry", "spirometry": {"fvc": {"pred": 3.4, "pre": 2.9, "pctPred": 85}, "fev1": {"pred": 2.85, "pre": 2.1, "pctPred": 74}, "fev1_fvc": {"pred": 82, "pre": 72, "pctPred": 88}, "pef": {"pred": 6.5, "pre": 5.1, "pctPred": 78}}, "fields": {"printed_interpretation": "Mild obstructive defect. Correlate clinically."}, "red_flag": False, "interp": {"pattern": "not_classified"}}, images=("clean",))


# ------------------------------------------------------------------ ECG
def ecg_ge(doc_id, hr, pr, qrs, qt, qtc, axes, statements, sex, age, flags, red, formula_letter="B"):
    lines = [
        "GE MAC-STYLE RESTING 12 LEAD ECG (SYNTHETIC)",
        f"ID: 0000{doc_id[-2:]}   Name: SAMPLE PERSON   {age} yrs   {sex}",
        "Vent. rate      %d BPM" % hr,
        "PR interval     %d ms" % pr,
        "QRS duration    %d ms" % qrs,
        f"QT/QTc{formula_letter}         {qt}/{qtc} ms",
        "P-R-T axes      %d %d %d" % axes,
        *statements,
        "Referred by: Dr. D. Example        Unconfirmed",
        "25 mm/s  10 mm/mV  150 Hz",
        NOTICE,
    ]
    fields = {"hr": hr, "pr": pr, "qrs": qrs, "qt": qt, "qtc": qtc, "axis": axes[1], "qtc_formula": {"B": "Bazett", "F": "Fridericia", "": None}[formula_letter]}
    add(doc_id, lines, {"type": "ecg", "fields": fields, "red_flag": red, "interp": {"flags": flags}}, images=("clean", "angled"))


def ecg_philips(doc_id, hr, pr, qrsd, qt, qtc, axis, statements, sex, age, flags, red):
    lines = [
        "PHILIPS-STYLE 12-LEAD ECG REPORT (SYNTHETIC)",
        f"Patient: SAMPLE, TEST   Age: {age}   Gender: {sex}   Room: 4B",
        f"Rate {hr}   PR {pr}   QRSD {qrsd}   QT {qt}   QTc {qtc}",
        f"--AXIS--   P 55   QRS {axis}   T 40",
        *statements,
        "QTc calculated with Bazett formula",
        "Technician: S. Example   Requested by: Dr. E. Example",
        NOTICE,
    ]
    add(doc_id, lines, {"type": "ecg", "fields": {"hr": hr, "pr": pr, "qrs": qrsd, "qt": qt, "qtc": qtc, "axis": axis, "qtc_formula": "Bazett"}, "red_flag": red, "interp": {"flags": flags}}, images=("clean",))


def ecg_indian(doc_id):
    lines = [
        "SHREE SAMPLE HEART CARE CENTRE (SYNTHETIC)",
        "ELECTROCARDIOGRAM (ECG) REPORT",
        "Name : Test Patient   Age : 62 Years   Sex : Female",
        "Heart Rate : 112 bpm",
        "PR Interval : 148 ms",
        "QRS Duration : 88 ms",
        "QT Interval : 330 ms",
        "QTc : 452 ms",
        "QRS Axis : 70",
        "Impression : Sinus tachycardia. Nonspecific ST-T changes. No ST elevation.",
        "Dr. F. Example, MD, DM (Cardiology)",
        NOTICE,
    ]
    add(doc_id, lines, {"type": "ecg", "fields": {"hr": 112, "pr": 148, "qrs": 88, "qt": 330, "qtc": 452, "axis": 70, "qtc_formula": None}, "red_flag": False, "interp": {"flags": ["hr_high"]}}, images=("clean", "lowq"))


# ------------------------------------------------------------------ radiology
def rad(doc_id, title, history, technique, findings, impression, red, typ="radiology", modality=None, hospital="SAMPLE DIAGNOSTICS & IMAGING CENTRE (NABH ACCREDITED, SYNTHETIC)", headings=("CLINICAL HISTORY", "TECHNIQUE", "FINDINGS", "IMPRESSION"), normal=None, images=("clean",)):
    lines = [hospital, "Department of Radiology", f"Patient Name : Sample Person      Age/Sex : 51 Y/M      UHID : SYN0001", "Ref. By : Dr. G. Example      Date : 02/12/2026", "", title, ""]
    secs = {}
    for h, k, body in zip(headings, ("clinical_history", "technique", "findings", "impression"), (history, technique, findings, impression)):
        if body is None:
            continue
        lines.append(f"{h}:")
        lines += body
        lines.append("")
        secs[k] = body[0][:30]
    lines += ["Dr. H. Example, MD (Radiodiagnosis)", "Consultant Radiologist", NOTICE]
    add(doc_id, lines, {"type": typ, "modality": modality, "sections": secs, "red_flag": red, "interp": {"normal": normal}}, images=images)


# ------------------------------------------------------------------ build
def build() -> None:
    spiro_apollo("pft-in-01", (3.80, 3.05, 2.24, 2.31), (3.10, 2.45, 1.38, 1.52), (82, 70, 62, 66), (7.9, 5.6, 3.9, 4.3), (3.4, 2.0, 0.9, 1.1), True, "mixed", "A", "Moderate obstructive airway disease with reduced FVC. Partial reversibility.")
    spiro_apollo("pft-in-02", (3.60, 2.85, 3.50, 3.55), (2.95, 2.30, 2.90, 2.95), (82, 70, 83, 83), (7.5, 5.3, 7.4, 7.6), (3.2, 1.9, 3.1, 3.2), True, "normal", "B", "Normal spirometry.")
    spiro_apollo("pft-in-03", (3.70, 2.95, 2.40, 2.45), (3.05, 2.40, 2.05, 2.08), (82, 70, 85, 85), (7.6, 5.4, 6.0, 6.1), (3.3, 1.9, 2.6, 2.7), False, "possible_restriction", "D", "Reduced FVC with normal ratio, suggestive of restriction. Suggest lung volumes.", sex="Female")
    spiro_us("pft-us-01", {"fvc": (3.10, 3.30, 2.55, -0.70, 3.18), "fev1": (1.85, 2.70, 2.05, -2.90, 2.25), "fev1_fvc": (60, 81, 70, -2.60, 71), "pef": (4.1, 6.4, 4.6, -2.30, 4.9)}, "obstruction", "moderate", "positive", "Moderate airflow obstruction with a significant bronchodilator response.")
    spiro_us("pft-us-02", {"fvc": (3.25, 3.30, 2.55, -0.15, 3.28), "fev1": (2.65, 2.70, 2.05, -0.20, 2.70), "fev1_fvc": (82, 81, 70, 0.10, 82), "pef": (6.2, 6.4, 4.6, -0.20, 6.3)}, "normal", None, "negative", "Normal spirometry. No significant bronchodilator response.")
    spiro_pct_only("pft-in-04")

    ecg_ge("ecg-ge-01", 72, 156, 92, 380, 416, (54, 62, 41), ["Normal sinus rhythm", "Normal ECG"], "Male", 45, [], False)
    ecg_ge("ecg-ge-02", 88, 220, 128, 447, 508, (60, -45, 70), ["Sinus rhythm with 1st degree A-V block", "Left bundle branch block", "Left axis deviation", "Abnormal ECG"], "Female", 71, ["pr_long", "qrs_wide", "qtc_marked", "axis_left"], False, formula_letter="F")
    ecg_ge("ecg-ge-03", 96, 160, 98, 360, 455, (50, 30, 80), ["Sinus rhythm", "ST elevation consider anterior injury or acute infarct", "** ** ** ** * ACUTE MI / STEMI * ** ** ** **", "Abnormal ECG"], "Male", 58, ["qtc_long"], True)
    ecg_philips("ecg-ph-01", 46, 172, 104, 440, 400, 95, ["Sinus bradycardia", "Right axis deviation", "Borderline ECG"], "Male", 34, ["hr_low", "axis_right"], False)
    ecg_indian("ecg-in-01")

    rad("rad-xr-01", "X-RAY CHEST PA VIEW", ["Cough for two weeks."], ["Single frontal view of the chest."], ["Both lung fields are clear. No consolidation, effusion or pneumothorax.", "Cardiac size is within normal limits. Both domes of diaphragm and CP angles are normal.", "Bony thorax is normal."], ["Normal study."], False, modality="X-ray", normal=True, images=("clean", "angled", "lowq"))
    rad("rad-xr-02", "X-RAY CHEST PA VIEW", ["Sudden breathlessness after a fall."], ["Single frontal view."], ["Large right sided pneumothorax with partial collapse of the right lung.", "Mediastinum is shifted to the left."], ["Large right pneumothorax with mediastinal shift. Urgent clinical attention advised.", "Findings communicated to the treating doctor by phone."], True, modality="X-ray", normal=False)
    rad("rad-ct-01", "CT BRAIN (PLAIN)", ["Headache, giddiness."], ["Non contrast axial sections of the brain were obtained."], ["No intracranial haemorrhage. No midline shift.", "Ventricles and sulci are normal for age.", "Small chronic lacunar infarct in the left basal ganglia."], ["Chronic lacunar infarct in the left basal ganglia.", "No acute intracranial abnormality."], False, modality="CT", normal=False)
    rad("rad-us-01", "ULTRASOUND ABDOMEN AND PELVIS (USG)", ["Abdominal discomfort."], None, ["Liver is normal in size with diffusely increased echotexture.", "Gall bladder is well distended, no calculi. CBD normal.", "Both kidneys normal in size and echotexture. No calculus or hydronephrosis."], ["Grade I fatty liver.", "No other significant abnormality."], False, modality="Ultrasound", headings=("CLINICAL HISTORY", "TECHNIQUE", "OBSERVATIONS", "CONCLUSION"), normal=False)
    rad("rad-mri-01", "MRI LEFT KNEE", ["Knee pain after sports injury."], ["Multiplanar multisequence MRI of the left knee."], ["Complete tear of the anterior cruciate ligament.", "Grade II signal in the posterior horn of the medial meniscus.", "Mild joint effusion."], ["Complete ACL tear.", "Grade II medial meniscus signal, not reaching the surface."], False, modality="MRI", normal=False)
    rad("rad-ct-us-02", "CT CHEST WITH CONTRAST", ["Chronic cough, former smoker."], ["Helical CT of the chest after intravenous contrast."], ["There is a 9 mm solid nodule in the right upper lobe.", "No pleural effusion. No pneumothorax.", "No mediastinal lymphadenopathy."], ["9 mm solid right upper lobe nodule. Follow-up CT in 3 months is recommended per Fleischner guidelines."], False, modality="CT", hospital="SAMPLE REGIONAL MEDICAL CENTER, DEPARTMENT OF IMAGING (SYNTHETIC)", headings=("INDICATION", "TECHNIQUE", "FINDINGS", "IMPRESSION"), normal=False)

    add("dis-in-01", [
        "SAMPLE SUPER SPECIALITY HOSPITAL (NABH, SYNTHETIC)", "DISCHARGE SUMMARY",
        "Name: Sample Person   Age/Sex: 64/M   IP No: 2026/12345   Ward: Cardiology",
        "Date of Admission: 20/11/2026      Date of Discharge: 25/11/2026",
        "Consultant: Dr. I. Example, DM (Cardiology)", "",
        "Final Diagnosis:", "1. Acute inferior wall myocardial infarction (treated)", "2. Type 2 diabetes mellitus", "3. Hypertension", "",
        "Procedures Done:", "Coronary angiography and PTCA with stent to RCA on 20/11/2026", "",
        "Course in Hospital:", "Patient was taken up for primary PCI. Post procedure course was uneventful.", "",
        "Condition at Discharge: Stable, ambulant.", "",
        "Medications on Discharge:", "1. Tab Aspirin 75 mg 0-1-0 after food", "2. Tab Clopidogrel 75 mg 0-1-0 after food", "3. Tab Atorvastatin 40 mg 0-0-1", "4. Tab Metoprolol 25 mg 1-0-1", "5. Tab Metformin 500 mg 1-0-1 after food", "",
        "Follow Up:", "Review in cardiology OPD after 1 week with reports. Return to emergency if chest pain recurs.", "",
        "Dr. I. Example", NOTICE,
    ], {"type": "discharge_summary", "fields": {"admission_date": "20/11/2026", "discharge_date": "25/11/2026"}, "sections": {"diagnoses": "1. Acute inferior wall", "procedures": "Coronary angiography", "discharge_medications": "1. Tab Aspirin", "follow_up": "Review in cardiology"}, "items": [{"name": "Aspirin", "strength": "75 mg", "frequency": "0-1-0"}, {"name": "Clopidogrel", "strength": "75 mg", "frequency": "0-1-0"}, {"name": "Atorvastatin", "strength": "40 mg", "frequency": "0-0-1"}, {"name": "Metoprolol", "strength": "25 mg", "frequency": "1-0-1"}, {"name": "Metformin", "strength": "500 mg", "frequency": "1-0-1"}], "red_flag": False}, images=("clean",))
    add("dis-us-01", [
        "SAMPLE COMMUNITY HOSPITAL (SYNTHETIC)", "Discharge Summary",
        "Patient: DOE, SAMPLE   MRN 000456   Attending: Sample Hospitalist, MD",
        "Admission Date: 11/03/2026   Discharge Date: 11/06/2026", "",
        "Discharge Diagnoses:", "Community acquired pneumonia, right lower lobe", "Chronic obstructive pulmonary disease", "",
        "Procedures: None", "",
        "Hospital Course:", "Treated with IV antibiotics, transitioned to oral therapy. Oxygen weaned to room air.", "",
        "Discharge Medications:", "Amoxicillin-clavulanate 875 mg tablet", "Sig: Take 1 tablet by mouth twice daily for 5 days", "Tiotropium 18 mcg inhaler", "Sig: Inhale contents of 1 capsule once daily", "",
        "Follow-up:", "Primary care physician in 1 week. Repeat chest X-ray in 6 weeks.", "",
        NOTICE,
    ], {"type": "discharge_summary", "fields": {"admission_date": "11/03/2026", "discharge_date": "11/06/2026"}, "sections": {"diagnoses": "Community acquired", "discharge_medications": "Amoxicillin", "follow_up": "Primary care"}, "items": [{"name": "Amoxicillin-clavulanate", "strength": "875 mg", "frequency": "twice daily"}, {"name": "Tiotropium", "strength": "18 mcg", "frequency": "once daily"}], "red_flag": False})

    add("path-in-01", [
        "SAMPLE PATHOLOGY LABORATORY (NABL, SYNTHETIC)", "HISTOPATHOLOGY REPORT",
        "Name: Sample Person   Age/Sex: 55/F   Lab No: HP-26-0001   Ref: Dr. J. Example", "",
        "Specimen: Core needle biopsy, left breast, 2 cores", "",
        "Gross Description:", "Received two grey white linear cores measuring 1.2 cm and 1.0 cm.", "",
        "Microscopic Description:", "Sections show infiltrating ducts and nests of atypical cells with moderate pleomorphism.", "",
        "Diagnosis:", "Invasive ductal carcinoma, left breast, Nottingham grade 2.", "",
        "Immunohistochemistry: ER positive, PR positive, HER2 equivocal (2+), advised FISH.", "",
        "Dr. K. Example, MD (Pathology)", NOTICE,
    ], {"type": "pathology", "sections": {"specimen": "Core needle biopsy", "gross": "Received two", "microscopy": "Sections show", "pathology_diagnosis": "Invasive ductal carcinoma"}, "fields": {"grade_stage": "grade 2"}, "red_flag": False}, images=("clean",))
    add("path-us-01", [
        "SAMPLE UNIVERSITY PATHOLOGY (SYNTHETIC)", "SURGICAL PATHOLOGY REPORT",
        "Patient: DOE, SAMPLE   Accession: S26-0002", "",
        "Specimen: Prostate, needle biopsies (12 cores)", "",
        "Final Diagnosis:", "Prostatic adenocarcinoma, Gleason score 3+4=7 (Grade Group 2), involving 3 of 12 cores.", "",
        "Microscopic Description:", "Small crowded glands with prominent nucleoli.", "",
        "Electronically signed by Sample Pathologist, MD", NOTICE,
    ], {"type": "pathology", "sections": {"specimen": "Prostate", "pathology_diagnosis": "Prostatic adenocarcinoma"}, "fields": {"grade_stage": "Gleason"}, "red_flag": False})

    add("rx-in-01", [
        "Dr. L. Example, MBBS, MD (General Medicine)   Reg. No. 00000 (SYNTHETIC)", "SAMPLE FAMILY CLINIC, HYDERABAD",
        "Name: Sample Person   Age: 40   Date: 05/12/2026", "Diagnosis: Upper respiratory infection", "",
        "Rx", "1. Tab Azithromycin 500 mg 1-0-0 x 3 days after food", "2. Tab Paracetamol 650 mg 1-1-1 SOS for fever", "3. Syp Ambroxol 15 mg/5 ml 5 ml TDS x 5 days", "4. Cap Omeprazole 20 mg 1-0-0 before food x 5 days", "",
        "Advice: Plenty of fluids. Review after 5 days if not better.", "Signature", NOTICE,
    ], {"type": "prescription", "items": [{"name": "Azithromycin", "strength": "500 mg", "frequency": "1-0-0"}, {"name": "Paracetamol", "strength": "650 mg", "frequency": "1-1-1"}, {"name": "Ambroxol", "strength": "15 mg/5 ml", "frequency": "TDS"}, {"name": "Omeprazole", "strength": "20 mg", "frequency": "1-0-0"}], "red_flag": False}, images=("clean", "angled"))
    add("rx-us-01", [
        "SAMPLE FAMILY MEDICINE (SYNTHETIC)   Prescriber: Sample Doctor, MD   NPI 0000000000", "Patient: DOE, SAMPLE   DOB 01/01/1980   Date 12/05/2026", "",
        "Amoxicillin 500 mg capsule", "Sig: Take 1 capsule by mouth three times daily for 10 days", "Disp: 30 capsules   Refills: 0", "",
        "Lisinopril 10 mg tablet", "Sig: Take 1 tablet by mouth once daily", "Disp: 90 tablets   Refills: 3", "",
        NOTICE,
    ], {"type": "prescription", "items": [{"name": "Amoxicillin", "strength": "500 mg", "frequency": "three times daily"}, {"name": "Lisinopril", "strength": "10 mg", "frequency": "once daily"}], "red_flag": False})
    add("rx-hand-01", ["Dr. M. Example  (SYNTHETIC)", "Rx", "Tab Amlodipine 5 mg 1-0-0", "Tab Telmisartan 40 mg 0-0-1", "Review 1 month", NOTICE], {"type": "prescription", "handwritten": True, "items": [{"name": "Amlodipine", "strength": "5 mg", "frequency": "1-0-0"}, {"name": "Telmisartan", "strength": "40 mg", "frequency": "0-0-1"}], "red_flag": False}, images=("hand",))

    add("pack-in-01", [
        "PARASAMPLE 500", "Paracetamol Tablets IP 500 mg", "Each uncoated tablet contains:", "Paracetamol IP 500 mg",
        "Batch No.: SYN2601   Mfg. Date: JAN 2026   Exp. Date: DEC 2028", "M.R.P. Rs. 25.00 per strip of 10 tablets (incl. of all taxes)",
        "Manufactured by: Sample Pharma Ltd., Hyderabad (SYNTHETIC)", "Store below 30°C. Keep out of reach of children.", NOTICE,
    ], {"type": "medicine_package", "confirm": {"brand": "PARASAMPLE 500"}, "fields": {"composition": "Paracetamol IP 500 mg", "batch": "SYN2601", "mfg_date": "JAN 2026", "exp_date": "DEC 2028", "mrp": "25.00"}, "red_flag": False}, images=("clean", "angled"))

    add("other-ref-01", [
        "SAMPLE NEUROLOGY CLINIC (SYNTHETIC)", "REFERRAL LETTER", "",
        "To: Dr. N. Example, Physiotherapy", "Re: Sample Person, 47 years", "",
        "Thank you for seeing this person who has had lower back pain for six weeks after lifting.",
        "Neurological examination is normal. Kindly advise exercises and posture correction.", "",
        "Regards,", "Dr. O. Example", NOTICE,
    ], {"type": "other_medical", "red_flag": False})
    add("lab-in-01", [
        "SAMPLE DIAGNOSTIC LABORATORY (SYNTHETIC)", "COMPLETE BLOOD COUNT", "Name: Sample Person  Age/Sex: 30/F",
        "Test                 Result   Unit       Biological Ref. Interval", "Haemoglobin          11.2     g/dL       12.0 - 15.0", "Total WBC Count      7800     /cumm      4000 - 11000", "Platelet Count       2.1      lakh/cumm  1.5 - 4.1", "PCV                  35.0     %          36 - 46", NOTICE,
    ], {"type": "lab", "red_flag": False})


def write_pdf(path: Path, lines: list[str]) -> None:
    c = canvas.Canvas(str(path), pagesize=A4)
    c.setFont("Courier", 8.5)
    y = 800
    for ln in lines:
        c.drawString(30, y, ln)
        y -= 13
        if y < 40:
            c.showPage()
            c.setFont("Courier", 8.5)
            y = 800
    c.save()


def render(lines: list[str], font_path: str, size: int) -> Image.Image:
    font = ImageFont.truetype(font_path, size)
    w = max(int(font.getlength(ln)) for ln in lines if ln) + 80
    h = (size + 10) * len(lines) + 80
    im = Image.new("L", (w, h), 255)
    d = ImageDraw.Draw(im)
    for i, ln in enumerate(lines):
        d.text((40, 40 + i * (size + 10)), ln, font=font, fill=20)
    return im


def variants(doc: dict) -> None:
    rnd = random.Random(doc["id"])
    for kind in doc["images"]:
        if kind == "hand":
            im = render(doc["lines"], HAND, 40)
            im = im.rotate(rnd.uniform(-2, 2), expand=True, fillcolor=245)
            im.save(OUT / f"{doc['id']}.png")
            continue
        im = render(doc["lines"], MONO, 22)
        if kind == "clean":
            im.save(OUT / f"{doc['id']}.png")
        elif kind == "angled":
            a = im.rotate(rnd.choice([-1, 1]) * rnd.uniform(5, 8), expand=True, fillcolor=235, resample=Image.BICUBIC)
            a.save(OUT / f"{doc['id']}-angled.png")
        elif kind == "lowq":
            q = im.resize((im.width // 2, im.height // 2)).filter(ImageFilter.GaussianBlur(0.8))
            px = q.load()
            for _ in range(q.width * q.height // 40):
                x, y = rnd.randrange(q.width), rnd.randrange(q.height)
                px[x, y] = rnd.choice([0, 255])
            q.rotate(rnd.uniform(-2.5, 2.5), expand=True, fillcolor=230).save(OUT / f"{doc['id']}-lowq.jpg", quality=55)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    build()
    truth = {}
    for d in DOCS:
        (OUT / f"{d['id']}.txt").write_text("\n".join(d["lines"]) + "\n", encoding="utf-8")
        write_pdf(OUT / f"{d['id']}.pdf", d["lines"])
        variants(d)
        truth[d["id"]] = {**d["truth"], "images": [f"{d['id']}.png" if k in ("clean", "hand") else f"{d['id']}-{k}.{'jpg' if k == 'lowq' else 'png'}" for k in d["images"]]}
    (OUT / "ground_truth.json").write_text(json.dumps({"note": "Synthetic ground truth for the WS6 corpus (scripts/docintel/make_corpus.py). Invented data.", "docs": truth}, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{len(DOCS)} documents written to {OUT}")


if __name__ == "__main__":
    main()
