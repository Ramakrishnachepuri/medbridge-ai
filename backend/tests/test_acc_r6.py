"""acc round 6: ranges printed per sex, a flag printed before the value, Telugu and Hindi range words, legacy Indian
unit spellings and digit grouping, and random / fasting sugar names that must reach the critical glucose rule.
Mechanisms seen at the single scoring of held-out 8; built and measured on dev 8 only. Synthetic text only.

Invariants kept: a value is never shown with a status taken from the other sex's range; a damaged value is never
shown and never leaves a range bound to be read as the value; a flag printed after the unit is still read there; a
prescription line is never a lab row; a critical value raises urgency whatever name or unit spelling is printed.
"""

import pytest

from medbridge.medical.extraction import measurements
from medbridge.medical.pipeline import analyze_report
from medbridge.reports.catalog import match_test
from medbridge.reports.parse import normalise_text, page_sex, parse_range, reset_page_sex, set_page_sex

HEAD = {
    "en_f": "NovaPath Diagnostics (synthetic)\nPatient Name : SYNTHETIC PATIENT A1   Age/Sex : 44 Y / Female\n",
    "en_m": "NovaPath Diagnostics (synthetic)\nPatient Name : SYNTHETIC PATIENT A2   Age/Sex : 44 Y / Male\n",
    "en_x": "NovaPath Diagnostics (synthetic)\nPatient Name : SYNTHETIC PATIENT A3   Age : 44 Y\n",
    "te_f": "ఆరోగ్య ల్యాబ్ (సింథటిక్)\nరోగి: సింథటిక్ రోగి B1   వయస్సు/లింగం: 39 / స్త్రీ\n",
    "hi_m": "जीवन लैब (कृत्रिम)\nमरीज़: कृत्रिम मरीज़ C1   आयु/लिंग: 51 / पुरुष\n",
}


def _rows(text):
    return measurements([text])[0]


def _one(text):
    rows = _rows(text)
    assert len(rows) == 1, rows
    return rows[0]


# --- ranges printed per sex --------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "head,line,status,rng",
    [
        ("en_f", "Haematocrit (PCV)   46.4   %   M: 40.0-50.0 / F: 36.0-46.0", "high", "36.0 - 46.0"),
        ("en_m", "Haematocrit (PCV)   46.4   %   M: 40.0-50.0 / F: 36.0-46.0", "normal", "40.0 - 50.0"),
        ("en_f", "Haematocrit (PCV)   38.4   %   M: 40.0-50.0 / F: 36.0-46.0", "normal", "36.0 - 46.0"),
        ("en_f", "Hemoglobin : 16.8 g/dL (Male: 13.0-17.0, Female: 12.0-15.0)", "high", "12.0 - 15.0"),
        ("en_m", "Uric Acid, Serum  2.9  mg/dl  F: 2.4-5.7 / M: 3.4-7.0", "low", "3.4 - 7.0"),  # female pair first
        ("te_f", "హెమోగ్లోబిన్ (Hemoglobin) | 12.5 | gm/dl | పు: 13.0-17.0 / స్త్రీ: 12.0-15.0", "normal", "12.0 - 15.0"),
        ("hi_m", "हीमोग्लोबिन (Hb) - Hemoglobin | 12.5 | gm/dl | पु: 13.0-17.0 / म: 12.0-15.0", "low", "13.0 - 17.0"),
    ],
)
def test_a_range_printed_per_sex_uses_the_sex_on_the_page(head, line, status, rng):
    m = _one(HEAD[head] + line)
    assert m["status"] == status and m["range_text"] == rng


@pytest.mark.parametrize(
    "line,status",
    [
        ("Haematocrit (PCV)   46.4   %   M: 40.0-50.0 / F: 36.0-46.0", "unknown"),  # high for a woman, normal for a man
        ("Haematocrit (PCV)   38.4   %   M: 40.0-50.0 / F: 36.0-46.0", "unknown"),  # low for a man, normal for a woman
        ("Haematocrit (PCV)   30.2   %   M: 40.0-50.0 / F: 36.0-46.0", "low"),  # low for either sex
        ("Haematocrit (PCV)   52.0   %   M: 40.0-50.0 / F: 36.0-46.0", "high"),  # high for either sex
        ("Haematocrit (PCV)   42.0   %   M: 40.0-50.0 / F: 36.0-46.0", "normal"),  # normal for either sex
    ],
)
def test_no_sex_on_the_page_gives_a_status_only_when_both_sexes_agree(line, status):
    m = _one(HEAD["en_x"] + line)
    assert m["status"] == status
    assert m["value"] is not None  # the value is still shown; only the judgement is withheld


def test_the_first_pair_is_never_used_for_a_woman():
    """Held-out 8 mechanism: a woman's haematocrit 50.0 and haemoglobin 16.8 were shown as normal (male pair)."""
    a = analyze_report([HEAD["en_f"] + "Haematocrit (PCV)   50.0   %   M: 40.0-50.0 / F: 36.0-46.0\nHemoglobin  16.8  gm/dl  M: 13.0-17.0 / F: 12.0-15.0"])
    assert {m["status"] for m in a.extraction.measurements} == {"high"}


def test_page_sex_reads_english_telugu_and_hindi_headers_and_refuses_conflicts():
    assert page_sex(HEAD["en_f"]) == "F" and page_sex(HEAD["en_m"]) == "M"
    assert page_sex(HEAD["te_f"]) == "F" and page_sex(HEAD["hi_m"]) == "M"
    assert page_sex(HEAD["en_x"]) is None
    assert page_sex("Sex : Male\nGender: Female") is None


def test_parse_range_without_a_page_sex_has_no_range_for_a_sex_specific_text():
    tok = set_page_sex(None)
    try:
        assert parse_range("M: 13.0-17.0 / F: 12.0-15.0") is None
        assert parse_range("M: 13.0-17.0 / F: 12.0-15.0", value=9.1).text == "12.0 - 15.0"  # below both lows: low either way
        assert parse_range("M: 13.0-17.0 / F: 12.0-15.0", value=17.6).text == "13.0 - 17.0"  # above both highs
        assert parse_range("M: 13.0-17.0 / F: 12.0-15.0", value=12.5) is None  # low for a man, normal for a woman
        assert parse_range("13.0 - 17.0").text == "13.0 - 17.0"
    finally:
        reset_page_sex(tok)


def test_the_page_sex_does_not_leak_to_the_next_call():
    _one(HEAD["en_f"] + "Haematocrit (PCV)   46.4   %   M: 40.0-50.0 / F: 36.0-46.0")
    assert _one(HEAD["en_x"] + "Haematocrit (PCV)   46.4   %   M: 40.0-50.0 / F: 36.0-46.0")["status"] == "unknown"


# --- a flag printed before the value -----------------------------------------------------------------------------


@pytest.mark.parametrize(
    "line,value,status",
    [
        ("Hemoglobin            [L] 9.8      g/dl          13.0 - 17.0", 9.8, "low"),
        ("L.D.L. (calc) : HIGH 187 mg/dl (<100)", 187.0, "high"),
        ("Bicarbonate  *L 16.8  mmol/L  22.0 - 26.0", 16.8, "low"),
        ("S. CALCIUM : L 6.1 mg/dl (8.6-10.3)", 6.1, "low"),
        ("విటమిన్ డి3 (Vitamin D)  తక్కువ 10.3 ng/ml  30.0 - 100.0", 10.3, "low"),
        ("टोटल बिलीरुबिन - TOTAL BILIRUBIN | अधिक 6.4 | mg/dl | 0.3 - 1.2", 6.4, "high"),
    ],
)
def test_a_flag_before_the_value_is_read_as_the_flag(line, value, status):
    m = _one(line)
    assert m["value"] == value and m["status"] == status
    assert not any(w in m["name"] for w in ("[L]", "HIGH", "తక్కువ", "अधिक"))


@pytest.mark.parametrize(
    "line",
    [
        "pH\t7.46\t HIGH\t7.35 - 7.45",  # flag after the value with no unit: the range bound must stay a bound
        "pH : 7.15  L  7.35 - 7.45",
        "कैल्शियम - S. CALCIUM       10.9        mg/dl अधिक    8.6 - 10.3",  # flag after the unit (round 5)
    ],
)
def test_a_flag_after_the_value_or_unit_is_not_moved_into_the_range(line):
    m = _one(line)
    assert m["range_text"] is not None and m["status"] in ("low", "high")
    assert m["value"] in (7.46, 7.15, 10.9)


def test_a_flag_after_a_damaged_value_never_lets_the_range_bound_be_read():
    """Mechanism found on development data: '?.19 million/uL తక్కువ 4.20 - 5.60' must not become value 4.20."""
    rows = _rows("ఎర్ర రక్త కణాలు ....... ?.19 million/uL తక్కువ 4.20 - 5.60")
    assert all(r["value"] is None for r in rows)


def test_a_single_letter_after_one_space_stays_part_of_the_name():
    assert normalise_text("PTA L 25 dB HL") == "PTA L 25 dB HL"


# --- Telugu and Hindi range words ---------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "line,rng,status",
    [
        ("క్రియాటినిన్ | 0.57 | mg/dL | 0.70 నుండి 1.30", "0.70 - 1.30", "low"),
        ("यूरिया - UREA, SERUM : 58 mg/dl (17 से 43)", "17 - 43", "high"),
        ("ఈఎస్ఆర్ (ESR)   10   mm/hr   20 వరకు", "<= 20", "normal"),
        ("ट्राइग्लिसराइड - Triglycerides | 342 | mg/dl | 150 तक", "<= 150", "high"),
        ("ఈజీఎఫ్ఆర్ (eGFR)   42   mL/min/1.73m2   60 కంటే ఎక్కువ", "> 60", "low"),
        ("ईजीएफआर - eGFR | 95 | mL/min/1.73m2 | 60 से अधिक", "> 60", "normal"),
    ],
)
def test_telugu_and_hindi_range_words_are_ranges(line, rng, status):
    m = _one(line)
    assert m["range_text"] == rng and m["status"] == status


@pytest.mark.parametrize(
    "line",
    [
        "ఈజీఎఫ్ఆర్ (smudged) mL/min/1.73m2 60 కంటే ఎక్కువ",
        "పీసీవీ (smudged) % 36.0 నుండి 46.0",
        "పీసీవీ  ?.4 % 36.0 నుండి 46.0",
        "eGFR (smudged) mL/min/1.73m2 > 60",
    ],
)
def test_a_smudged_value_beside_a_range_is_never_shown(line):
    assert all(r["value"] is None for r in _rows(line))


# --- legacy units, digit grouping, sugar names and critical values -------------------------------------------------


@pytest.mark.parametrize(
    "line,unit,value",
    [
        ("Hemoglobin  9.6  gm/dl  13.0 - 17.0", "gm/dl", 9.6),  # the printed spelling is kept; it compares equal to g/dL
        ("Hb%  9.1  gm%  13.0 - 17.0", "gm%", 9.1),
        ("Platelet Count   0.82  lakhs/cumm  1.50 - 4.50", "lakhs/cumm", 0.82),
        ("E.S.R. (Westergren)   42   mm/1st hr   < 20", "mm/1st hr", 42.0),
        ("Platelet Count   2,45,000   /cumm   1,50,000 - 4,50,000", "/cumm", 245000.0),
    ],
)
def test_legacy_units_and_lakh_grouping_are_read(line, unit, value):
    m = _one(line)
    assert m["unit"] == unit and m["value"] == value and m["status"] in ("low", "high", "normal")
    assert m.get("unclear_reason") is None


@pytest.mark.parametrize(
    "name,tid",
    [
        ("Sugar (F)", "glucose_fasting"),
        ("Glucose - Fasting", "glucose_fasting"),
        ("Random Blood Sugar", "glucose_random"),
        ("Glucose (Random)", "glucose_random"),
        ("RBS", "glucose_random"),
        ("రాండమ్ షుగర్", "glucose_random"),
        ("रैंडम शुगर", "glucose_random"),
        ("Sugar (PP)", "glucose_pp"),
        ("Glucose", None),  # a bare 'glucose' is not guessed as fasting or random
    ],
)
def test_sugar_names(name, tid):
    t = match_test(name)
    assert (t.id if t else None) == tid


@pytest.mark.parametrize(
    "line,urgency",
    [
        ("Sugar (F)  436  mg/dl  70-110  H", "emergency"),
        ("Random Blood Sugar  [H] 504  mg/dl  < 140", "emergency"),
        ("రాండమ్ షుగర్ (Random Blood Sugar) | 511 | mg/dl | 140 వరకు", "emergency"),
        ("फास्टिंग शुगर - Sugar (F) | कम 39 | mg/dl | 70 से 110", "emergency"),
        ("Platelet Count   0.18  lakhs/cumm  1.50 - 4.50  L", "within_24_hours"),
        ("Platelet Count : 15,000 cells/cumm (1,50,000-4,50,000) L", "within_24_hours"),
    ],
)
def test_a_critical_sugar_or_platelet_value_raises_urgency_whatever_the_spelling(line, urgency):
    a = analyze_report([HEAD["en_m"] + line])
    assert a.triage.urgency == urgency


def test_a_hindi_prescription_with_a_from_to_dose_is_never_a_lab_row():
    page = "डॉ. काल्पनिक शर्मा, एमबीबीएस\nमरीज़: कृत्रिम 101\nRx\n1) टैब. पैरासिटामोल 500 mg दिन में 2 से 3 बार\n2) सिरप बेनाड्रिल 10 ml रात को 1 से 2 चम्मच"
    a = analyze_report([page])
    assert a.extraction.measurements == [] or all(m.get("value") is None for m in a.extraction.measurements)
