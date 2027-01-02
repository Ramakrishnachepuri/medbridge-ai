"""UAT 2026-12-31 production triage (saas-uat-triage): the server report reader on a performing-lab code column.

Same rule as the browser reader (frontend/src/demo/parse.ts, frontend/src/demo/parseLabCode.test.ts). Synthetic lines
and the synthetic look-alike PDF from scripts/make_uat_layout_samples.py only.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from medbridge.reports.analyze import analyze_bytes
from medbridge.reports.parse import parse_line

ROOT = Path(__file__).resolve().parents[2]


@pytest.mark.parametrize(
    ("line", "expected"),
    [
        ("WBC 01 7.3 x10E3/uL 3.4-10.8", (7.3, "x10E3/uL", "3.4 - 10.8", "normal")),
        ("ALT (SGPT) 01 57 High IU/L 0-44", (57.0, "IU/L", "0 - 44", "high")),
        ("BUN 01 4 Low mg/dL 6-20", (4.0, "mg/dL", "6 - 20", "low")),
        ("Homocyst(e)ine 02 15.2 High umol/L 0.0-14.5", (15.2, "umol/L", "0.0 - 14.5", "high")),
        ("Hemoglobin 01 11.1 Low 12.4 06/02/2025 g/dL 11.6-15.9", (11.1, "g/dL", "11.6 - 15.9", "low")),
        ("Eosinophils 01 % 01 - 06", (1.0, "%", "01 - 06", "normal")),
        ("Basophils 01 00 - 02", (1.0, "", "00 - 02", "normal")),
        ("Haemoglobin 13.6 g/dL 13.0 - 17.0", (13.6, "g/dL", "13.0 - 17.0", "normal")),
    ],
)
def test_lab_code_is_never_the_value(line, expected):
    v = parse_line(line)
    assert v is not None
    assert (v.value, v.unit, v.ref.text if v.ref else None, v.flag) == expected


@pytest.mark.parametrize("line", ["Bilirubin 01 Negative Negative", "WBC 01 None seen /hpf 0-5", "RBC 01 0-2 /hpf 0-2"])
def test_not_a_value(line):
    assert parse_line(line) is None


def test_second_number_leaves_status_unknown():
    v = parse_line("Hemoglobin 14.2 15.9 13.0-17.7")
    assert v is not None and v.ref is None and v.flag == "unknown"


def test_synthetic_us_lab_pdf_has_no_code_values():
    a = analyze_bytes((ROOT / "data/samples/uat-layout/us-lab-code-column.pdf").read_bytes())
    assert a.values
    assert not [v for v in a.values if v.value_text in ("01", "02")]
    got = {v.raw_name: (v.value, v.unit, v.flag) for v in a.values}
    assert got["ALT (SGPT)"] == (61.0, "IU/L", "high")
    assert got["Cholesterol, Total"] == (236.0, "mg/dL", "high")
    assert got["Hemoglobin A1c"] == (6.1, "%", "high")
