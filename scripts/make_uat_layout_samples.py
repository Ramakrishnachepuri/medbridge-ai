"""Synthetic look-alike reports for the 2026-12-31 production UAT triage (report reader layout faults).

Every name, number and date here is invented; no real report or patient is copied. Three layouts:
  us-lab-code-column.pdf   US reference-lab style: Test | Current Result and Flag | Previous Result and Date | Units |
                           Reference Interval | Lab, where a two-digit performing-lab code ("01") sits between the
                           test name and the result, flags are words (High, Low), a panel name line precedes its
                           result line, a urinalysis block reuses WBC/RBC/Bilirubin names, header repeats per page.
  in-hospital-cbc.pdf      Indian hospital style: Test | Result | Unit | Biological Ref Interval, zero padded results
                           and ranges ("01" and "01 - 06"), H/L flags, method lines, a demographic header with
                           "01" style codes (Sample No, Visit No, age "01 Y", dates 01/12/2026), repeated per page.
  spirometry-pft.pdf       Lung function (spirometry) report: FVC, FEV1, FEV1/FVC, PEF, Pred, %Pred, LLN, Pre/Post.
Needs reportlab.  python scripts/make_uat_layout_samples.py
"""

from __future__ import annotations

from pathlib import Path

from reportlab.lib.pagesizes import A4, letter
from reportlab.pdfgen import canvas

OUT = Path(__file__).resolve().parents[1] / "data/samples/uat-layout"


def us_lab(path: Path) -> None:
    c = canvas.Canvas(str(path), pagesize=letter)
    cols = [40, 230, 330, 430, 500, 570]
    pages = [
        [
            ("CBC With Differential/Platelet", None),
            ("WBC", ["01", "6.2", "", "x10E3/uL", "3.4-10.8"]),
            ("RBC", ["01", "4.71", "", "x10E6/uL", "3.77-5.28"]),
            ("Hemoglobin", ["01", "11.1 Low", "12.4 06/02/2025", "g/dL", "11.6-15.9"]),
            ("Hematocrit", ["01", "35.2", "", "%", "34.0-46.6"]),
            ("Platelets", ["01", "201", "", "x10E3/uL", "150-450"]),
            ("Comprehensive Metabolic Panel (14)", None),
            ("Glucose", ["01", "131 High", "", "mg/dL", "70-99"]),
            ("Creatinine", ["01", "0.84", "", "mg/dL", "0.57-1.00"]),
            ("Sodium", ["01", "139", "", "mmol/L", "134-144"]),
            ("ALT (SGPT)", ["01", "61 High", "", "IU/L", "0-32"]),
        ],
        [
            ("Urinalysis, Complete", None),
            ("Specific Gravity", ["01", "<=1.005 Abnormal", "", "", "1.005-1.030"]),
            ("pH", ["01", "6.5", "", "", "5.0-7.5"]),
            ("Bilirubin", ["01", "Negative", "", "", "Negative"]),
            ("WBC", ["01", "None seen", "", "/hpf", "0-5"]),
            ("RBC", ["01", "0-2", "", "/hpf", "0-2"]),
            ("Lipid Panel", None),
            ("Cholesterol, Total", ["01", "236 High", "", "mg/dL", "100-199"]),
            ("HDL Cholesterol", ["01", "52", "", "mg/dL", ">39"]),
            ("Hemoglobin A1c", None),
            ("Hemoglobin A1c", ["01", "6.1 High", "", "%", "4.8-5.6"]),
            ("Homocyst(e)ine", ["02", "16.9 High", "", "umol/L", "0.0-14.5"]),
        ],
    ]
    for n, rows in enumerate(pages, 1):
        c.setFont("Helvetica-Bold", 11)
        c.drawString(
            40,
            750,
            "Synthetic Reference Laboratory (SYNTHETIC SAMPLE, NOT A REAL REPORT)",
        )
        c.setFont("Helvetica", 9)
        c.drawString(
            40,
            735,
            "Patient: Test Patient A    DOB: 01/01/1990    Sex: Female    Patient ID: 01",
        )
        c.drawString(
            40,
            722,
            "Date Collected: 07/09/2026    Date Reported: 07/10/2026    Account Number: 01",
        )
        y = 700
        for x, h in zip(
            cols,
            [
                "Test",
                "Lab",
                "Current Result and Flag",
                "Previous Result and Date",
                "Units",
                "Reference Interval",
            ],
        ):
            c.drawString(x, y, h)
        y -= 18
        for name, cells in rows:
            c.drawString(40, y, name)
            if cells:
                code, cur, prev, unit, ref = cells
                c.drawString(cols[1], y, code)
                c.drawString(cols[2], y, cur)
                if prev:
                    c.drawString(cols[3], y, prev)
                c.drawString(cols[4], y, unit)
                c.drawString(cols[5] - 30, y, ref)
            y -= 16
        c.drawString(
            40,
            60,
            f"Page {n} of {len(pages)}    Synthetic Reference Laboratory    Final Report",
        )
        c.showPage()
    c.save()


def in_hospital(path: Path) -> None:
    c = canvas.Canvas(str(path), pagesize=A4)
    cols = [40, 250, 330, 420]
    pages = [
        [
            ("COMPLETE BLOOD COUNT", None),
            ("Haemoglobin", ["13.6", "g/dL", "13.0 - 17.0"]),
            ("Method: Photometric", None),
            ("Total Leucocyte Count", ["11.8 H", "10^3/uL", "4.0 - 10.0"]),
            ("Neutrophils", ["72", "%", "40 - 80"]),
            ("Lymphocytes", ["20", "%", "20 - 40"]),
            ("Eosinophils", ["01", "%", "01 - 06"]),
            ("Monocytes", ["06", "%", "02 - 10"]),
            ("Basophils", ["01", "%", "00 - 02"]),
            ("Platelet Count", ["1.42 L", "10^5/uL", "1.50 - 4.10"]),
        ],
        [
            ("BIOCHEMISTRY", None),
            ("Glucose, Fasting", ["98.5", "mg/dL", "70 - 100"]),
            ("Method: Hexokinase", None),
            ("Creatinine, Serum", ["1.42 H", "mg/dL", "0.70 - 1.30"]),
            ("Potassium", ["4.05", "mmol/L", "3.50 - 5.10"]),
            ("Total Cholesterol", ["182.0", "mg/dL", "< 200"]),
        ],
    ]
    for n, rows in enumerate(pages, 1):
        c.setFont("Helvetica-Bold", 12)
        c.drawString(
            40,
            800,
            "Synthetic Hospitals Diagnostics (SYNTHETIC SAMPLE, NOT A REAL REPORT)",
        )
        c.setFont("Helvetica", 9)
        c.drawString(40, 785, "Patient Name : Test Patient B")
        c.drawString(300, 785, "Age / Sex : 01 Y / Male")
        c.drawString(40, 772, "Sample No : 01")
        c.drawString(300, 772, "Visit No : 01")
        c.drawString(40, 759, "Collected : 01/12/2026 09:01")
        c.drawString(300, 759, "Reported : 01/12/2026 13:01")
        y = 735
        for x, h in zip(cols, ["Test", "Result", "Unit", "Biological Ref Interval"]):
            c.drawString(x, y, h)
        y -= 18
        for name, cells in rows:
            c.drawString(40, y, name)
            if cells:
                for x, v in zip(cols[1:], cells):
                    c.drawString(x, y, v)
            y -= 16
        c.drawString(
            40, 50, f"Page {n} of {len(pages)}  *** End of page ***  Sample No : 01"
        )
        c.showPage()
    c.save()


def spirometry(path: Path) -> None:
    c = canvas.Canvas(str(path), pagesize=A4)
    c.setFont("Helvetica-Bold", 12)
    c.drawString(
        40,
        800,
        "Synthetic Hospitals Pulmonary Function Lab (SYNTHETIC SAMPLE, NOT A REAL REPORT)",
    )
    c.setFont("Helvetica", 9)
    c.drawString(
        40,
        785,
        "Patient : Test Patient C    Age : 30 Yrs    Height : 160 Cms    Gender : Female",
    )
    c.drawString(40, 772, "Date : 01-Dec-2026 01:01 PM    Pred.Eqns : SYNTHETIC")
    c.drawString(40, 750, "FVC Results")
    cols = [40, 150, 210, 270, 330, 390, 450, 510]
    y = 732
    for x, h in zip(
        cols, ["Parameter", "Pred", "LLN", "M.Pre", "%Pred", "M.Post", "%Pred", "%Imp"]
    ):
        c.drawString(x, y, h)
    rows = [
        ("FVC (L)", "03.10", "02.50", "02.95", "095", "-----", "---", "---"),
        ("FEV1 (L)", "02.70", "02.15", "02.41", "089", "-----", "---", "---"),
        ("FEV1/FVC (%)", "84.20", "73.00", "81.69", "097", "-----", "---", "---"),
        ("PEFR (L/s)", "06.40", "04.90", "05.10", "080", "-----", "---", "---"),
        ("FEF25-75 (L/s)", "03.20", "02.10", "02.05", "064", "-----", "---", "---"),
    ]
    y -= 16
    for r in rows:
        for x, v in zip(cols, r):
            c.drawString(x, y, v)
        y -= 16
    c.drawString(
        40, y - 10, "Pre Medication Report Indicates: Spirometry within normal limits"
    )
    c.showPage()
    c.save()


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    us_lab(OUT / "us-lab-code-column.pdf")
    in_hospital(OUT / "in-hospital-cbc.pdf")
    spirometry(OUT / "spirometry-pft.pdf")
    print("wrote", sorted(p.name for p in OUT.glob("*.pdf")))
