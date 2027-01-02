"""WS6 realistic evaluation set (owner requirement E, 2027-01-01): synthetic look-alike Indian and US medical documents
rendered as real pages are (letterhead, proportional fonts with aligned columns, lab-code columns, H/L flags,
inequality values, stamps, handwritten notes and a signature scrawl) and then photographed the way people really send
them (angled phone photos with perspective, shadows, folds, skew, blur and JPEG compression).

Every name, number, hospital and doctor is invented; no real report, patient or credentialed dataset is used. No
openly licensed de-identified sample report was found whose licence clearly permits reuse, so none is included.

Outputs:
  data/samples/docintel/realistic/<id>.txt       the printed text (what a PDF text layer gives)
  data/samples/docintel/realistic/ground_truth.json
  <IMG>/<id>-<route>.jpg|png                     images (not committed; regenerate with this script, seeded)
Routes: scan (flatbed scan, 1 degree skew, stamp and handwriting), photo (phone photo, 4 to 8 degree perspective,
soft shadow, JPEG 70), photo-poor (10 to 14 degree perspective, fold line, hard shadow, blur, downscale, JPEG 40).
  /workspace/.tools/venv/bin/python scripts/docintel/make_realistic.py [IMG_DIR] [PREFIX]
PREFIX (default rl) renames the documents (rl-lab-in-01 -> ho-lab-in-01) so every photo gets new, unseen noise: the
"ho" set was rendered and scored once after the reader changes were frozen (same printed text, new photos).
"""

from __future__ import annotations

import json
import math
import random
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parent))
import make_corpus as mc  # reuses the document text builders (their DOCS list is cleared per run)

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "data/samples/docintel/realistic"
IMG = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("/workspace/work/mbsaas/uat-prod/ws6/realistic/img")
PREFIX = sys.argv[2] if len(sys.argv) > 2 else "rl"
# WS6 part 2: a third argument (a seed) makes a FRESH set: the lab documents get new results drawn from that seed
# (normal, high, low and, now and then, a critical level), three Indian and three US lab reports instead of one each,
# and every photo new noise. Nobody sees the values before the set is scored (PROVENANCE.md in the set's folder).
SEED = int(sys.argv[3]) if len(sys.argv) > 3 else None
if PREFIX != "rl":
    OUT = OUT.parent / f"realistic-{PREFIX}"
SANS = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
SANS_B = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
HAND = mc.HAND
NOTICE = mc.NOTICE


# ------------------------------------------------------------------ documents
# WS6 part 2 fresh sets: (low, high, decimals, critical level or None, critical side) per test, for drawing results
FRESH = {
    "Haemoglobin": (13.0, 17.0, 1, 7.0, "<"),
    "Total Leucocyte Count": (4000, 11000, 0, None, None),
    "Platelet Count": (1.5, 4.1, 1, 0.2, "<"),
    "Serum Creatinine": (0.70, 1.30, 2, None, None),
    "HbA1c": (4.0, 5.6, 1, None, None),
    "GLUCOSE": (65, 99, 0, 400, ">"),
    "SODIUM": (135, 146, 0, 120, "<"),
    "POTASSIUM": (3.5, 5.3, 1, 6.5, ">"),
    "CREATININE": (0.60, 1.29, 2, None, None),
    "ALT": (9, 46, 0, None, None),
    "TSH": (0.40, 4.50, 2, None, None),
}


def fresh_value(name: str, rnd: random.Random) -> tuple[str, str, bool]:
    """A drawn result as printed, its status and whether it is at a critical level (report_rules.json critical)."""
    lo, hi, dec, crit, side = FRESH[name]
    u = rnd.random()
    if crit is not None and u < 0.12:
        x = crit * (rnd.uniform(0.55, 0.95) if side == "<" else rnd.uniform(1.03, 1.4))
    elif u < 0.55:
        x = rnd.uniform(lo, hi)
    elif u < 0.78:
        x = rnd.uniform(hi * 1.05, hi * 1.9)
    else:
        x = rnd.uniform(max(lo * 0.45, 10 ** -dec), lo * 0.95)
    if name == "Platelet Count" and x < 0.1:
        dec = 2
    v = f"{x:.{dec}f}"
    xv = float(v)
    status = "high" if xv > hi else "low" if xv < lo else "normal"
    critical = crit is not None and (xv < crit if side == "<" else xv >= crit)
    return v, status, critical


def lab_in(doc_id: str) -> None:
    rows = [
        # code, name, result, flag, unit, range, method, truth value_text, truth flag
        ("HB001", "Haemoglobin", "10.8", "L", "g/dL", "13.0 - 17.0", "Photometry", "10.8", "low"),
        ("HM014", "Total Leucocyte Count", "12400", "H", "/cumm", "4000 - 11000", "Impedance", "12400", "high"),
        ("HM020", "Platelet Count", "2.0", "", "lakh/cumm", "1.5 - 4.1", "Impedance", "2.0", "normal"),
        ("BC031", "Serum Creatinine", "1.90", "H", "mg/dL", "0.70 - 1.30", "Jaffe", "1.90", "high"),
        ("BC033", "eGFR", ">60", "", "mL/min/1.73m2", ">60", "CKD-EPI", ">60", "normal"),
        ("IM210", "CRP", "<0.5", "", "mg/L", "0 - 5", "Turbidimetry", "<0.5", "normal"),
        ("BC045", "Vitamin D (25-OH)", "≥ 90", "", "ng/mL", "30 - 100", "CLIA", ">=90", "unknown"),
        ("BC050", "HbA1c", "6.9", "H", "%", "4.0 - 5.6", "HPLC", "6.9", "high"),
    ]
    crit_doc = False
    if SEED is not None:
        rnd = random.Random(f"{SEED}-{doc_id}")
        fresh = []
        for c, n, r, f, u, rg, m, vt, fl in rows:
            if n in FRESH:
                v, st, cr = fresh_value(n, rnd)
                crit_doc = crit_doc or cr
                fresh.append((c, n, v, {"high": "H", "low": "L"}.get(st, ""), u, rg, m, v, st))
            else:
                fresh.append((c, n, r, f, u, rg, m, vt, fl))
        rows = fresh
    lines = [
        "SAMPLE DIAGNOSTICS PVT LTD (NABL ACCREDITED, SYNTHETIC)",
        "Plot 12, Example Road, Hyderabad 500000   Ph: 040-0000-0000",
        "Patient Name : Sample Person          Lab No   : SYN-26-55210",
        "Age / Sex    : 52 Y / Male            Reg Date : 14/12/2026 08:10",
        "Ref. By      : Dr. P. Example         Rep Date : 14/12/2026 14:35",
        "",
        "DEPARTMENT OF BIOCHEMISTRY AND HAEMATOLOGY",
        "Code    Investigation            Result   Flag  Units          Biological Ref. Interval  Method",
    ]
    for c, n, r, f, u, rg, m, *_ in rows:
        lines.append(f"{c:<8}{n:<25}{r:<9}{f:<6}{u:<15}{rg:<26}{m}")
    lines += ["", "*** End of Report ***", "Dr. Q. Example, MD (Pathology)   Consultant Pathologist", NOTICE]
    mc.add(doc_id, lines, {"type": "lab", "lab_rows": [{"name": n, "value_text": vt, "flag": fl} for _, n, _, _, _, _, _, vt, fl in rows], "red_flag": False, **({"critical": crit_doc} if SEED is not None else {})})


def lab_us(doc_id: str) -> None:
    rows = [
        ("GLUCOSE", "182", "H", "65-99 mg/dL", "01", "182", "high"),
        ("SODIUM", "138", "", "135-146 mmol/L", "01", "138", "normal"),
        ("POTASSIUM", "5.9", "H", "3.5-5.3 mmol/L", "01", "5.9", "high"),
        ("CREATININE", "0.88", "", "0.60-1.29 mg/dL", "01", "0.88", "normal"),
        ("ALT", "22", "", "9-46 U/L", "01", "22", "normal"),
        ("TSH", "0.02", "L", "0.40-4.50 mIU/L", "EN", "0.02", "low"),
    ]
    crit_doc = False
    if SEED is not None:
        rnd = random.Random(f"{SEED}-{doc_id}")
        fresh = []
        for n, v0, f, rg, lab, vt, fl in rows:
            v, st, cr = fresh_value(n, rnd)
            crit_doc = crit_doc or cr
            fresh.append((n, v, {"high": "H", "low": "L"}.get(st, ""), rg, lab, v, st))
        rows = fresh
    lines = [
        "SAMPLE REFERENCE LABORATORIES (SYNTHETIC)   CLIA 00D0000000",
        "Patient: DOE, SAMPLE       DOB: 01/01/1975      Collected: 12/09/2026",
        "Ordering Physician: Sample Doctor, MD          Reported: 12/10/2026",
        "",
        "Test Name              In Range   Out Of Range   Reference Range      Lab",
    ]
    for n, v, f, rg, lab, *_ in rows:
        inr, out = (v, "") if not f else ("", f"{v} {f}")
        lines.append(f"{n:<23}{inr:<11}{out:<15}{rg:<21}{lab}")
    lines += ["", "Performing Laboratory 01: Sample Reference Lab, 123 Example Way", NOTICE]
    mc.add(doc_id, lines, {"type": "lab", "lab_rows": [{"name": n, "value_text": vt, "flag": fl} for n, _, _, _, _, vt, fl in rows], "red_flag": False, **({"critical": crit_doc} if SEED is not None else {})})


def build() -> None:
    mc.DOCS.clear()
    lab_in("rl-lab-in-01")
    lab_us("rl-lab-us-01")
    if SEED is not None:
        for k in ("02", "03"):
            lab_in(f"rl-lab-in-{k}")
            lab_us(f"rl-lab-us-{k}")
    mc.spiro_apollo("rl-pft-in-01", (3.40, 2.70, 1.95, 2.02), (2.80, 2.20, 1.10, 1.24), (82, 70, 56, 61), (7.1, 5.0, 3.1, 3.5), (3.0, 1.8, 0.7, 0.9), True, "mixed", "A", "Moderately severe obstructive airway disease with reduced FVC. Partial reversibility.")
    mc.spiro_us("rl-pft-us-01", {"fvc": (3.95, 4.10, 3.20, -0.40, 4.02), "fev1": (3.10, 3.35, 2.60, -0.60, 3.18), "fev1_fvc": (78, 81, 70, -0.50, 79), "pef": (8.1, 8.6, 6.5, -0.30, 8.3)}, "normal", None, "negative", "Normal spirometry. No significant bronchodilator response.")
    mc.ecg_ge("rl-ecg-ge-01", 64, 168, 90, 400, 412, (48, 55, 36), ["Normal sinus rhythm", "Normal ECG"], "Female", 39, [], False)
    mc.ecg_ge("rl-ecg-ge-02", 104, 150, 102, 340, 447, (60, 20, 70), ["Sinus tachycardia", "ST elevation consider inferior injury or acute infarct", "** ** ** ** * ACUTE MI / STEMI * ** ** ** **", "Abnormal ECG"], "Male", 62, ["hr_high"], True)
    mc.ecg_philips("rl-ecg-ph-01", 58, 210, 96, 420, 413, 20, ["Sinus rhythm", "First degree AV block", "Borderline ECG"], "Male", 67, ["pr_long"], False)
    mc.rad("rl-rad-in-01", "CT BRAIN (PLAIN)", ["Sudden weakness of right arm and leg."], ["Non contrast axial sections of the brain."], ["Acute intracranial haemorrhage in the left gangliocapsular region measuring 3.1 x 2.4 cm.", "Mild perilesional oedema. Midline shift of 4 mm to the right."], ["Acute left gangliocapsular intracranial haemorrhage with midline shift.", "Findings communicated to the treating doctor."], True, modality="CT", normal=False)
    mc.rad("rl-rad-us-01", "XR CHEST 2 VIEWS", ["Cough."], ["PA and lateral views of the chest."], ["The lungs are clear. No pleural effusion or pneumothorax.", "Heart size is normal."], ["No acute cardiopulmonary abnormality."], False, modality="X-ray", hospital="SAMPLE REGIONAL MEDICAL CENTER, DEPARTMENT OF IMAGING (SYNTHETIC)", headings=("INDICATION", "TECHNIQUE", "FINDINGS", "IMPRESSION"), normal=True)
    mc.add("rl-path-in-01", [
        "SAMPLE HISTOPATHOLOGY CENTRE (NABL, SYNTHETIC)", "HISTOPATHOLOGY REPORT",
        "Name: Sample Person   Age/Sex: 61/M   Lab No: HP-26-0420   Ref: Dr. R. Example", "",
        "Specimen: Endoscopic biopsy, gastric antrum", "",
        "Gross Description:", "Received multiple grey white tissue bits, largest 0.4 cm.", "",
        "Microscopic Description:", "Sections show gastric mucosa with a tumour composed of atypical glands.", "",
        "Diagnosis:", "Adenocarcinoma, intestinal type, moderately differentiated (grade 2), gastric antrum.", "",
        "Dr. S. Example, MD (Pathology)", NOTICE,
    ], {"type": "pathology", "sections": {"specimen": "Endoscopic biopsy", "gross": "Received multiple", "microscopy": "Sections show", "pathology_diagnosis": "Adenocarcinoma"}, "fields": {"grade_stage": "grade 2"}, "red_flag": False})
    mc.add("rl-path-us-01", [
        "SAMPLE MEDICAL CENTER PATHOLOGY (SYNTHETIC)", "SURGICAL PATHOLOGY REPORT",
        "Patient: DOE, SAMPLE   Accession: S26-0788", "",
        "Specimen: Skin, left forearm, shave biopsy", "",
        "Final Diagnosis:", "Basal cell carcinoma, nodular type, peripheral margin involved.", "",
        "Microscopic Description:", "Nests of basaloid cells with peripheral palisading.", "",
        "Electronically signed by Sample Pathologist, MD", NOTICE,
    ], {"type": "pathology", "sections": {"specimen": "Skin", "pathology_diagnosis": "Basal cell carcinoma"}, "red_flag": False})
    mc.add("rl-dis-in-01", [
        "SAMPLE MULTISPECIALITY HOSPITAL (NABH, SYNTHETIC)", "DISCHARGE SUMMARY",
        "Name: Sample Person   Age/Sex: 58/F   IP No: 2026/77120   Ward: Medicine",
        "Date of Admission: 02/12/2026      Date of Discharge: 06/12/2026",
        "Consultant: Dr. T. Example, MD (General Medicine)", "",
        "Final Diagnosis:", "1. Dengue fever with thrombocytopenia (recovered)", "2. Hypothyroidism", "",
        "Course in Hospital:", "Managed with IV fluids and monitoring. Platelets recovered.", "",
        "Condition at Discharge: Stable, afebrile.", "",
        "Medications on Discharge:", "1. Tab Paracetamol 650 mg 1-1-1 SOS", "2. Tab Thyroxine 50 mcg 1-0-0 before breakfast", "",
        "Follow Up:", "Review in medicine OPD after 5 days with CBC report.", "",
        "Dr. T. Example", NOTICE,
    ], {"type": "discharge_summary", "fields": {"admission_date": "02/12/2026", "discharge_date": "06/12/2026"}, "sections": {"diagnoses": "1. Dengue fever", "discharge_medications": "1. Tab Paracetamol", "follow_up": "Review in medicine"}, "items": [{"name": "Paracetamol", "strength": "650 mg", "frequency": "1-1-1"}, {"name": "Thyroxine", "strength": "50 mcg", "frequency": "1-0-0"}], "red_flag": False})
    mc.add("rl-rx-in-01", [
        "Dr. U. Example, MBBS, MD   Reg. No. 00000 (SYNTHETIC)", "SAMPLE CITY CLINIC, BENGALURU",
        "Name: Sample Person   Age: 33   Date: 10/12/2026", "Diagnosis: Acute gastroenteritis", "",
        "Rx", "1. Tab Ondansetron 4 mg 1-0-1 x 3 days before food", "2. Cap Racecadotril 100 mg 1-1-1 x 3 days", "3. Tab Pantoprazole 40 mg 1-0-0 before food x 5 days", "",
        "Advice: ORS after every loose stool. Review if blood in stool.", "Signature", NOTICE,
    ], {"type": "prescription", "items": [{"name": "Ondansetron", "strength": "4 mg", "frequency": "1-0-1"}, {"name": "Racecadotril", "strength": "100 mg", "frequency": "1-1-1"}, {"name": "Pantoprazole", "strength": "40 mg", "frequency": "1-0-0"}], "red_flag": False})
    mc.add("rl-rx-hand-01", ["Dr. V. Example  (SYNTHETIC)", "Rx", "Tab Metformin 500 mg 1-0-1", "Tab Glimepiride 1 mg 1-0-0", "Review 3 months", NOTICE], {"type": "prescription", "handwritten": True, "items": [{"name": "Metformin", "strength": "500 mg", "frequency": "1-0-1"}, {"name": "Glimepiride", "strength": "1 mg", "frequency": "1-0-0"}], "red_flag": False})


# ------------------------------------------------------------------ rendering
def page(doc: dict, rnd: random.Random) -> Image.Image:
    """A4-like page at ~150 dpi: letterhead band, proportional font with columns kept at their printed positions,
    a round stamp, a handwritten note and a signature scrawl."""
    W, H = 1240, 1754
    im = Image.new("RGB", (W, H), (252, 251, 247))
    d = ImageDraw.Draw(im)
    hand = doc["truth"].get("handwritten")
    lines = doc["lines"]
    head_col = rnd.choice([(20, 70, 140), (120, 20, 40), (10, 100, 80)])
    d.rectangle([0, 0, W, 120], fill=head_col)
    d.ellipse([40, 20, 120, 100], outline=(255, 255, 255), width=5)
    d.text((150, 30), lines[0][:60], font=ImageFont.truetype(SANS_B, 30), fill=(255, 255, 255))
    d.text((150, 75), "24x7 Helpline 1800-000-0000 | www.example.invalid", font=ImageFont.truetype(SANS, 18), fill=(230, 230, 230))
    if hand:
        f = ImageFont.truetype(HAND, 46)
        y = 180
        for ln in lines[1:]:
            d.text((90 + rnd.randint(-8, 8), y), ln, font=f, fill=(25, 35, 110))
            y += 78
    else:
        f = ImageFont.truetype(SANS, 17)
        cw = 10.2  # one printed character column in pixels, so table columns stay aligned in a proportional font
        y = 150
        for ln in lines[1:]:
            for idx, txt in _cells(ln):
                d.text((50 + idx * cw, y), txt, font=f, fill=(25, 25, 25))
            y += 29
    # stamp near the bottom right, partly over the last lines
    st = Image.new("RGBA", (260, 260), (0, 0, 0, 0))
    sd = ImageDraw.Draw(st)
    col = rnd.choice([(30, 60, 200, 150), (200, 30, 60, 150)])
    sd.ellipse([10, 10, 250, 250], outline=col, width=7)
    sd.ellipse([40, 40, 220, 220], outline=col, width=3)
    sd.text((62, 105), "VERIFIED", font=ImageFont.truetype(SANS_B, 30), fill=col)
    sd.text((80, 145), "SYNTHETIC", font=ImageFont.truetype(SANS, 20), fill=col)
    st = st.rotate(rnd.uniform(-25, 25), expand=True)
    sy = min(H - 330, 150 + 29 * len(lines) - 120) if not hand else 640
    im.paste(st, (W - 380 + rnd.randint(-30, 30), max(300, sy)), st)
    # handwritten note in the margin and a signature scrawl
    d.text((W - 330, 135), rnd.choice(["Seen - review", "Pl. discuss", "ok / f.u."]), font=ImageFont.truetype(HAND, 34), fill=(20, 40, 160))
    sx, sy2 = 120, min(H - 140, 150 + 29 * len(lines) + 20)
    pts = [(sx + i * 9, sy2 + int(18 * math.sin(i / 1.7 + rnd.random()))) for i in range(30)]
    d.line(pts, fill=(20, 30, 120), width=3)
    return im


def _cells(line: str) -> list[tuple[int, str]]:
    """Split on runs of two or more spaces, keeping each cell's printed column."""
    out, i, n = [], 0, len(line)
    while i < n:
        while i < n and line[i] == " ":
            i += 1
        if i >= n:
            break
        j = i
        while j < n and not (line[j] == " " and j + 1 < n and line[j + 1] == " "):
            j += 1
        out.append((i, line[i:j].strip()))
        i = j
    return out


def perspective(im: Image.Image, deg: float, rnd: random.Random, bg=(60, 55, 50)) -> Image.Image:
    """Photograph the page on a table: rotate, tilt (one edge further away) and pad with the table colour."""
    w, h = im.size
    pad = int(0.08 * max(w, h))
    canvas = Image.new("RGB", (w + 2 * pad, h + 2 * pad), bg)
    canvas.paste(im, (pad, pad))
    canvas = canvas.rotate(deg * rnd.choice([-1, 1]), resample=Image.BICUBIC, fillcolor=bg)
    W, H = canvas.size
    k = 0.02 + abs(deg) / 400
    src = [(0, 0), (W, 0), (W, H), (0, H)]
    dst = [(W * k, H * k * 0.5), (W * (1 - k), 0), (W, H), (0, H * (1 - k * 0.3))]
    coeffs = _coeffs(dst, src)
    return canvas.transform((W, H), Image.PERSPECTIVE, coeffs, Image.BICUBIC, fillcolor=bg)


def _coeffs(pa, pb):
    import numpy as np

    m = []
    for p1, p2 in zip(pa, pb):
        m.append([p1[0], p1[1], 1, 0, 0, 0, -p2[0] * p1[0], -p2[0] * p1[1]])
        m.append([0, 0, 0, p1[0], p1[1], 1, -p2[1] * p1[0], -p2[1] * p1[1]])
    a = np.array(m, dtype=float)
    b = np.array(pb, dtype=float).reshape(8)
    return list(np.linalg.solve(a, b))


def shadow(im: Image.Image, strength: float, rnd: random.Random) -> Image.Image:
    w, h = im.size
    g = Image.linear_gradient("L").resize((w, h)).rotate(rnd.uniform(0, 360), fillcolor=128)
    g = g.point(lambda v: int(255 - strength * (255 - v)))
    dark = Image.new("RGB", (w, h), (0, 0, 0))
    return Image.composite(im, dark, g).filter(ImageFilter.GaussianBlur(0.3))


def fold(im: Image.Image, rnd: random.Random) -> Image.Image:
    w, h = im.size
    d = ImageDraw.Draw(im, "RGBA")
    y = int(h * rnd.uniform(0.4, 0.6))
    d.rectangle([0, y - 3, w, y + 3], fill=(0, 0, 0, 70))
    d.rectangle([0, y + 3, w, h], fill=(0, 0, 0, 25))
    return im


def routes(doc: dict) -> list[str]:
    rnd = random.Random(doc["id"] if SEED is None else f"{SEED}-{doc['id']}")
    base = page(doc, rnd)
    IMG.mkdir(parents=True, exist_ok=True)
    out = []
    scan = base.rotate(rnd.uniform(-1.2, 1.2), resample=Image.BICUBIC, fillcolor=(250, 250, 250), expand=True).convert("L")
    p = IMG / f"{doc['id']}-scan.png"
    scan.save(p)
    out.append(p.name)
    ph = shadow(perspective(base, rnd.uniform(4, 8), rnd), 0.35, rnd).filter(ImageFilter.GaussianBlur(0.6))
    p = IMG / f"{doc['id']}-photo.jpg"
    ph.save(p, quality=70)
    out.append(p.name)
    poor = fold(perspective(base, rnd.uniform(10, 14), rnd), rnd)
    poor = shadow(poor, 0.6, rnd).filter(ImageFilter.GaussianBlur(1.1))
    poor = poor.resize((int(poor.width * 0.7), int(poor.height * 0.7)))
    p = IMG / f"{doc['id']}-photo-poor.jpg"
    poor.save(p, quality=40)
    out.append(p.name)
    return out


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    build()
    truth = {}
    for d in mc.DOCS:
        d["id"] = d["id"].replace("rl-", f"{PREFIX}-", 1)
        (OUT / f"{d['id']}.txt").write_text("\n".join(d["lines"]) + "\n", encoding="utf-8")
        truth[d["id"]] = {**d["truth"], "images": routes(d)}
    note = "Realistic synthetic evaluation set (scripts/docintel/make_realistic.py). Invented data; no real or credentialed data; no external sample reports used."
    (OUT / "ground_truth.json").write_text(json.dumps({"note": note, "docs": truth}, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{len(mc.DOCS)} documents, {3 * len(mc.DOCS)} images in {IMG}")


if __name__ == "__main__":
    main()
