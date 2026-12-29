"""P5.0: number checker. Extracted and explained numbers must be grounded in the source text."""

import pytest

from medbridge.medical.grounding import SourceIndex, check_measurement, check_measurements, check_text, extract_numbers

SRC = """Kovela Diagnostic Centre (synthetic)  Report Date: 17/05/2026
Hemoglobin                   10.4 L  g/dL         13.0 - 17.0    12.1
Total Cholesterol | 236 | mg/dL | < 200 | H
FEV1 (L)   2.31   3.40   2.72   68   2.70
Previous 2025-11-20: FEV1 2.48 L
PLT [150 - 410] x10^3/uL: 12 L
Glucose fasting: 1,250 mg/dL
"""


def idx():
    return SourceIndex.build(SRC)


def toks(text):
    return [(t.value, t.unit, t.kind) for t in extract_numbers(text)]


def test_extracts_numbers_units_and_dates():
    assert toks("Hb 10.4 g/dL on 2026-12-18") == [("10.4", "g/dl", "number"), ("2026-12-18", "", "date")]
    assert toks("FEV1/FVC 0.64, B12 450 pg/mL, T3 1.2") == [("0.64", "", "number"), ("450", "pg/ml", "number"), ("1.2", "", "number")]
    assert toks("1,250 mg/dL and 2.0 L") == [("1250", "mg/dl", "number"), ("2", "l", "number")]
    assert toks("17/05/2026 and 11 Mar 2026") == [("17/05/2026", "", "date"), ("11 Mar 2026", "", "date")]


def test_range_is_not_a_date():
    assert toks("(13.0-17.0)") == [("13", "", "number"), ("17", "", "number")]


def test_flag_between_value_and_unit():
    assert toks("LVEF 23 L  %") == [("23", "%", "number")]
    assert toks("FBS 184 *  mg/dL") == [("184", "mg/dl", "number")]


def test_numbers_in_the_source_are_grounded():
    r = check_text("Your hemoglobin is 10.4 g/dL, below 13.0. Cholesterol 236 mg/dL.", idx())
    assert r.ok and r.checked == 3


def test_invented_number_is_ungrounded():
    r = check_text("Your hemoglobin is 9.8 g/dL.", idx())
    assert not r.ok and r.ungrounded == ["9.8 g/dL"]


def test_unit_swap_is_caught():
    r = check_text("FEV1 2.48 mL", idx())
    assert r.unit_mismatches == ["2.48 mL"]
    r = check_text("Cholesterol 236 mmol/L", idx())
    assert r.unit_mismatches == ["236 mmol/L"]


def test_dates_must_be_in_the_source():
    assert check_text("Compared with 2025-11-20 and 17/05/2026.", idx()).ok
    assert check_text("Your test on 2026-01-02.", idx()).missing_dates == ["2026-01-02"]


def test_derived_differences_and_litres_to_millilitres():
    r = check_text("FEV1 rose by 390 mL to 2.70 L and is 170 mL lower than before.", idx())
    assert r.ok and r.derived == 2


def test_derived_values_need_similar_sizes():
    # 236 - 12 = 224 is not a meaningful comparison and must not be grounded by accident
    assert not check_text("a change of 224", idx()).ok


def test_derivation_can_be_turned_off():
    i = SourceIndex.build(SRC, derive=False)
    assert check_text("170 mL", i).ungrounded == ["170 mL"]


def test_extra_texts_such_as_knowledge_base_are_allowed():
    i = SourceIndex.build(SRC, ["Healthy adults lose about 30 mL a year."])
    assert check_text("about 30 mL a year", i).ok


def test_bare_letter_after_a_value_can_be_a_flag():
    assert check_text("Platelets 12 x10^3/uL", idx()).ok


def _m(**kw):
    m = {
        "name": "Hemoglobin",
        "value": 10.4,
        "value_text": "10.4",
        "unit": "g/dL",
        "range_text": "13.0 - 17.0",
        "range_low": 13.0,
        "range_high": 17.0,
        "status": "low",
        "source_page": 1,
        "source_line": "Hemoglobin                   10.4 L  g/dL         13.0 - 17.0    12.1",
    }
    m.update(kw)
    return m


def test_measurement_grounded_on_its_line():
    assert check_measurement(_m(), [SRC]) == []


@pytest.mark.parametrize(
    "kw,code",
    [
        ({"value": 11.4, "value_text": "11.4"}, "value_not_on_line"),
        ({"unit": "mmol/L"}, "unit_not_on_line"),
        ({"range_low": 12.0}, "range_not_printed"),
        ({"status": "normal"}, "status_mismatch"),
        ({"source_line": "Hemoglobin 10.4 g/dL (12.0-15.0)"}, "line_not_found"),
        ({"source_page": 2}, "value_not_on_line"),
    ],
)
def test_measurement_problems(kw, code):
    codes = [i.code for i in check_measurement(_m(**kw), [SRC])]
    assert code in codes


def test_plausibility_and_unit_against_the_catalogue():
    line = "Hemoglobin 104 g/dL (13.0 - 17.0)"
    issues = check_measurement(_m(value=104.0, value_text="104", status="high", source_line=line), [SRC + line])
    assert [i.code for i in issues] == ["implausible"]
    line2 = "Hemoglobin 10.4 mg/dL (13.0 - 17.0)"
    issues = check_measurement(_m(unit="mg/dL", source_line=line2), [SRC + line2])
    assert "unexpected_unit" in [i.code for i in issues]


def test_unreadable_value_has_nothing_to_ground():
    assert check_measurement(_m(value=None, value_text=None, status="cannot_determine"), [SRC]) == []


def test_censored_value():
    line = "CRP <0.5 mg/dL (< 1.0)"
    m = {
        "name": "CRP",
        "value": 0.5,
        "value_text": "<0.5",
        "unit": "mg/dL",
        "range_text": "< 1.0",
        "range_low": None,
        "range_high": 1.0,
        "status": "normal",
        "source_page": 1,
        "source_line": line,
    }
    assert check_measurements([m], [line]) == []
