"""acc-units: standard clinical units recognised by composition, and signed values (T-scores, Z-scores, base
excess). Synthetic text only. A misread unit is still refused; a negative value is read only for quantities that
can be negative, and a negative concentration is asked about, never shown."""

import pytest

from medbridge.medical.extraction import known_unit, measurements
from medbridge.reports.parse import medicine_line, parse_line, parse_range
from medbridge.reports.units import signed_quantity, standard_unit

STANDARD = [
    "mg/L", "ng/dL", "mOsm/kg", "mg/g", "kU/L", "kUA/L", "events/hr", "million/mL", "cells/uL", "mEq/L", "mIU/mL",
    "uIU/mL", "mmol/L", "umol/L", "U/L", "IU/L", "x10^3/uL", "10^6/uL", "/hpf", "/cumm", "lakh/cumm", "copies/mL",
    "CFU/mL", "mg/24h", "mg/mmol", "ug/dL", "mcg/dL", "nmol/L", "pg/mL", "fL", "%", "mm/hr", "m/s", "dB HL", "kPa",
    "mL/min/1.73m2", "g/cm2", "grade", "µmol/L",
]  # fmt: skip
MISREAD = ["mg/dI", "rng/dL", "9/dL", "mg/dL5", "O/L", "mmoI/L", "g/d1", "H", "to", "years", "mg//dL", "x10^4/uL", "U/L/x/y"]


@pytest.mark.parametrize("u", STANDARD)
def test_standard_units_accepted(u):
    assert standard_unit(u) and known_unit(u)


@pytest.mark.parametrize("u", MISREAD)
def test_misread_units_refused(u):
    assert not standard_unit(u)


def _m(text):
    out, _, _ = measurements([text])
    return {m["name"]: m for m in out}


ROWS = [
    ("Osmolality 310 mOsm/kg 275-295", "310", "mOsm/kg", "high"),
    ("CRP 48 mg/L 0-5", "48", "mg/L", "high"),
    ("Testosterone 180 ng/dL 300-1000", "180", "ng/dL", "low"),
    ("Apnea-Hypopnea Index 34 events/hr 0-5", "34", "events/hr", "high"),
    ("Sperm Concentration 9 million/mL 16-200", "9", "million/mL", "low"),
    ("CD4 Count 180 cells/uL 500-1500", "180", "cells/uL", "low"),
    ("Urine Albumin Creatinine Ratio 420 mg/g 0-30", "420", "mg/g", "high"),
    ("Right ear average threshold 48 dB HL 0-25", "48", "dB HL", "high"),
]


@pytest.mark.parametrize("row,value,unit,status", ROWS)
def test_rows_with_standard_units_read(row, value, unit, status):
    (m,) = _m("SYNTHETIC LAB\n" + row).values()
    assert (m["value_text"], m["unit"], m["status"]) == (value, unit, status)
    assert not m.get("unclear_reason")


def test_misread_unit_row_still_asked():
    (m,) = _m("SYNTHETIC LAB\nCreatinine 1.4 mg/dI 0.6-1.2").values()
    assert m["value"] is None and m["status"] == "cannot_determine"


@pytest.mark.parametrize(
    "s,lo,hi",
    [("-1.0-5", -1.0, 5.0), ("-2.5 to -1.0", -2.5, -1.0), ("-2 - 2", -2.0, 2.0), (">= -1.0", -1.0, None), ("3.5-5.1", 3.5, 5.1), ("12.0 - 15.5", 12.0, 15.5)],
)
def test_signed_ranges(s, lo, hi):
    r = parse_range(s, signed=True)
    assert (r.low, r.high) == (lo, hi)


@pytest.mark.parametrize("s", ["-1.0-5", "-2.5 to -1.0", ">= -1.0", "<= -1.0", "-0-1", "-0-1 after food"])
def test_unsigned_ranges_never_negative(s):
    # negative bounds only for a signed quantity; elsewhere a dash before a number is a separator
    r = parse_range(s)
    assert r is None or ((r.low is None or r.low >= 0) and (r.high is None or r.high >= 0))


@pytest.mark.parametrize("s", ["1-0-1", "0-0-1", "1-1-1", "0-1-0", "1-0-1 after food", "-1-0-1"])
def test_dosing_chain_is_not_a_range(s):
    assert parse_range(s) is None and parse_range(s, signed=True) is None


def test_dexa_t_scores_read():
    ms = _m("DEXA BONE DENSITY SCAN\nTest Result Unit Reference range\nLumbar spine T-score  -2.9    -1.0-5\nFemoral neck T-score  -0.4    -1.0-5")
    assert ms["Lumbar spine T-score"]["value_text"] == "-2.9" and ms["Lumbar spine T-score"]["status"] == "low"
    assert ms["Femoral neck T-score"]["value_text"] == "-0.4" and ms["Femoral neck T-score"]["status"] == "normal"


def test_signed_quantities_read():
    lv = parse_line("Z-score -0.7 -2.0 to 2.0")
    assert lv.value == -0.7 and lv.flag == "normal"
    lv = parse_line("Base excess -6 mmol/L -2 to 2")
    assert lv.value == -6.0 and lv.flag == "low"


@pytest.mark.parametrize("row", ["Glucose -110 mg/dL 70-100", "Haemoglobin -12.5 g/dL 12.0-15.5", "Osmolality -310 mOsm/kg 275-295"])
def test_negative_concentration_never_shown(row):
    for m in _m("SYNTHETIC LAB\n" + row).values():
        assert m["value"] is None or m["value"] >= 0


def test_range_dash_after_value_still_caught():
    # "12.0 -15.5" is a range, not a value of 12.0 followed by a range
    for m in _m("SYNTHETIC LAB\nHaemoglobin 12.0 -15.5 g/dL").values():
        assert m["value"] is None


def test_hyphen_inside_range_is_not_a_sign():
    lv = parse_line("Potassium 4.2 mmol/L 3.5-5.1")
    assert lv.value == 4.2 and (lv.ref.low, lv.ref.high) == (3.5, 5.1)


@pytest.mark.parametrize(
    "line",
    [
        "Example Nagar, Hyderabad Phone 040-0000-1001 (fictional address)",
        "Station Road, Lucknow | Phone 0522-000-1011 | (fictional address)",
        "Market Street, Warangal Phone 0870-000-1007",
        "Collected on 12-03-2026 at the centre",
    ],
)
def test_phone_numbers_and_dates_are_not_signed_ranges(line):
    # a dash glued to a number is a phone number or a date, never a negative range bound
    assert parse_line(line) is None
    assert _m("SYNTHETIC LAB\n" + line) == {}


PRESCRIPTION_LINES = [
    "Tab. Oda-SYN (Ondanseton) 4 mg -0-1 after food",  # SYN-0532 (dev 720): was read as a lab value, range -0..1, high
    "Tab. Metformin-SYN 500 mg 1-0-1 after food",
    "Cap. Omeprazole-SYN 20 mg 0-0-1 before breakfast",
    "Tab. Paracetamol-SYN 650 mg 1-1-1 x 5 days",
    "Tab. Amlodipine-SYN 5 mg 0-0-1",
    "Syp. Cough-SYN 5 mL 1-0-1",
]


@pytest.mark.parametrize("line", PRESCRIPTION_LINES)
def test_prescription_dosing_lines_are_not_lab_values(line):
    assert parse_line(line) is None
    assert _m("SYNTHETIC LAB\n" + line) == {}


def test_signed_quantity_names():
    for n in ("T-score", "Lumbar spine T-score", "Z score", "Base excess", "Base deficit", "Height SDS", "SD score"):
        assert signed_quantity(n)
    for n in ("Tab. Oda-SYN (Ondanseton)", "Glucose", "Potassium", "Haemoglobin", "Score", "Phone", None, ""):
        assert not signed_quantity(n)


def test_lab_value_next_to_prescription_still_read():
    ms = _m("SYNTHETIC LAB\nPotassium 5.6 mmol/L 3.5-5.1\nTab. Oda-SYN (Ondanseton) 4 mg -0-1 after food")
    assert list(ms) == ["Potassium"] and ms["Potassium"]["status"] == "high"


MEDICINE_LINES = [
    "Tab. Oda-SYN (Ondanseton) 4 mg -0-1 after food",
    "Cap Omez-SYN 20mg 0-0-1",
    "Metformin-SYN 500 mg BD x 30 days",
    "Paracetamol-SYN 650 mg after food",
    "1. Tab Dolo-SYN 650",
    "Inj. Insulin-SYN 10 units HS",
    "Ondansetron-SYN 4 mg 1-0-1",
    "Syp. Ambroxol-SYN 5 ml TDS",
    "Iron-SYN 100 mg 1/2-0-1 for 3 weeks",
    "టాబ్. పారాసిటమాల్-SYN 500 mg భోజనం తర్వాత",
    "टैब. पैरासिटामोल-SYN 500 mg खाने के बाद",
]
LAB_LINES = [
    "Glucose (after food) 140 mg/dL 70-140",
    "hs-CRP 2.1 mg/L <3.0",
    "Potassium 4.2 mmol/L 3.5-5.1",
    "Protein 24h 150 mg/day <150",
    "Capillary glucose 98 mg/dL 70-140",
    "Insulin (fasting) 12 uIU/mL 2-25",
    "Haemoglobin (హిమోగ్లోబిన్) 11.2 g/dL 12-15",
]


@pytest.mark.parametrize("line", MEDICINE_LINES)
def test_medicine_lines_never_lab_results(line):
    assert medicine_line(line)
    assert parse_line(line) is None
    assert _m("SYNTHETIC LAB\n" + line) == {}


@pytest.mark.parametrize("line", LAB_LINES)
def test_lab_lines_are_not_medicine_lines(line):
    assert not medicine_line(line)
    assert parse_line(line) is not None


@pytest.mark.parametrize(
    "line",
    [
        "MCV  68  fL  8O-100",  # letter O inside the printed range
        "CRP  28  mg/L  O-5",  # range starting with the letter O
        "TIBC  4B0  ug/dL  250-450",  # test outside the catalog, letter B for 8, standard unit and range printed
        "TSH  l4.8  m",  # letter l for 1, unit cut on the scan
    ],
)
def test_garbled_rows_are_asked_not_dropped(line):
    # 40-doc reading: these rows were dropped silently; now they are asked about, never shown with a value
    ms = list(_m("SYNTHETIC LAB\n" + line).values())
    assert len(ms) == 1 and ms[0]["value"] is None and ms[0]["status"] == "cannot_determine"


def test_colon_inside_test_name():
    (m,) = _m("SYNTHETIC LAB\nMyeloid:Erythroid ratio  6.5    2-4").values()
    assert m["value_text"] == "6.5" and m["status"] == "high"


@pytest.mark.parametrize("line", ["Comment: values 1O times normal", "Ref No 4B12 ward 3", "Tab. Dolo-SYN 65O mg 1-0-1"])
def test_garbled_text_that_is_not_a_row(line):
    assert _m("SYNTHETIC LAB\n" + line) == {}
