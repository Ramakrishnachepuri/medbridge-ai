"""acc round 5: Telugu and Hindi lab reports, dot leaders, two-word units (FEU, DDU, dB HL), SI urea, blood gas rows,
and catalog tests CRP, lactate, TIBC, D-dimer and urea. Synthetic text only (invented names and values).

Invariants kept: a damaged value is asked about, never shown as clear; a prescription or prose line is never a lab
row; flags come only from the range printed on the report; a critical value read from a Telugu or Hindi row raises
urgency exactly as the English row does.
"""

import pytest

from medbridge.medical.extraction import measurements
from medbridge.medical.grounding import extract_numbers
from medbridge.medical.pipeline import analyze_report
from medbridge.reports.catalog import match_test
from medbridge.reports.parse import fold_text, normalise_text
from medbridge.reports.units import signed_quantity, standard_unit


def _rows(text):
    return measurements([text])[0]


def _one(text):
    rows = _rows(text)
    assert len(rows) == 1, rows
    return rows[0]


# --- Telugu and Hindi test names -------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "name,tid",
    [
        ("హిమోగ్లోబిన్", "hemoglobin"),
        ("హీమోగ్లోబిన్", "hemoglobin"),
        ("हीमोग्लोबिन", "hemoglobin"),
        ("ప్లేట్‌లెట్‌లు", "platelets"),
        ("ప్లేట్లెట్లు", "platelets"),  # the same word without joiners
        ("ఎస్జీఓటి", None),  # an unknown spelling is not guessed (never SGPT)
        ("प्लेटलेट्स", "platelets"),
        ("సీరం క్రియాటినిన్", "creatinine"),
        ("सीरम क्रिएटिनिन", "creatinine"),
        ("ఉపవాస రక్త చక్కెర", "glucose_fasting"),
        ("भोजन के बाद रक्त शर्करा", "glucose_pp"),
        ("थायरॉइड उत्तेजक हार्मोन", "tsh"),
        ("श्वेत रक्त कोशिकाएँ", "wbc"),  # chandrabindu read as anusvara
        ("ఎస్‌జీపీటీ", "alt"),
        ("ఎస్‌జీఓటీ", "ast"),
        ("हीमोग्लोबिन (Hemoglobin)", "hemoglobin"),
        ("Total Bilirubin बिलीरुबिन", "bilirubin_total"),
        ("ఎస్‌జీపీటీ / एसजीपीटी", "alt"),
        ("సోడియం / Serum Sodium (Na+)", "sodium"),
    ],
)
def test_native_and_bilingual_names_map_to_the_catalog(name, tid):
    t = match_test(name)
    assert (t.id if t else None) == tid


def test_sgot_and_sgpt_native_names_never_swap():
    assert match_test("ఎస్‌జీపీటీ").id == "alt" and match_test("ఎస్‌జీఓటీ").id == "ast"
    assert match_test("एसजीपीटी").id == "alt" and match_test("एसजीओटी").id == "ast"


@pytest.mark.parametrize(
    "line",
    [
        "హిమోగ్లోబిన్ | 9.8 | g/dL | 12.0 - 16.0",
        "హిమోగ్లోబిన్    9.8 g/dL    12.0 to 16.0",
        "హిమోగ్లోబిన్ (Hemoglobin): 9.8 g/dL (Ref: 12.0-16.0)",
        "Hemoglobin హిమోగ్లోబిన్ ........ 9.8 g/dL (12.0 - 16.0)",
        "हीमोग्लोबिन / Hemoglobin (Hb) | 9.8 | g/dL | (12.0 - 16.0)",
        "हीमोग्लोबिन | ९.८ | g/dL | १२.० - १६.०",
        "హిమోగ్లోబిన్ | ౯.౮ | g/dL | ౧౨.౦ - ౧౬.౦",
    ],
)
def test_native_rows_read_with_value_unit_range_and_flag(line):
    m = _one(line)
    assert (m["test_id"], m["value"], m["value_text"], m["unit"], m["range_low"], m["range_high"], m["status"]) == ("hemoglobin", 9.8, "9.8", "g/dL", 12.0, 16.0, "low")


@pytest.mark.parametrize("word,status", [("ఎక్కువ", "high"), ("अधिक", "high"), ("उच्च", "high"), ("↑", "high")])
def test_native_high_flag_word_is_the_printed_flag(word, status):
    m = _one(f"పొటాషియం | 5.9 {word} | mmol/L | 3.5 - 5.1")
    assert (m["value"], m["status"], m.get("_printed_flag")) == (5.9, status, "H")


@pytest.mark.parametrize("word", ["తక్కువ", "कम", "निम्न", "↓"])
def test_native_low_flag_word_is_the_printed_flag(word):
    m = _one(f"कैल्शियम | 7.6 {word} | mg/dL | 8.5 - 10.5")
    assert (m["value"], m["status"], m.get("_printed_flag")) == (7.6, "low", "L")


def test_native_flag_word_that_contradicts_the_range_is_asked():
    m = _one("హిమోగ్లోబిన్ | 11.2 ఎక్కువ | g/dL | 12.0 - 16.0")
    assert m["value"] is None and m["status"] == "cannot_determine"


def test_native_digits_are_folded_exactly():
    assert fold_text("౧౧.౨ (౩.౫ - ౭.౨) ९८.६ १२०") == "11.2 (3.5 - 7.2) 98.6 120"


def test_grounding_finds_values_printed_in_native_digits_and_after_dot_leaders():
    vals = {t.value for t in extract_numbers("యూరిక్ యాసిడ్ .......... ౧౧.౨ mg/dL\nHemoglobin...10.2 g/dL")}
    assert {"11.2", "10.2"} <= vals


@pytest.mark.parametrize(
    "line",
    [
        "హిమోగ్లోబిన్ | 1?.4 | g/dL | 12.0 - 16.0",
        "सोडियम | 1▒8 | mmol/L | 135-145",
        "యూరిక్ యాసిడ్ .......... ౧౧.? mg/dL (౩.౫ - ౭.౨)",
        "ట్రైగ్లిజరైడ్స్ | #86 | mg/dL | 40 - 150",
        "పొటాషియం    ?.8 mmol/L    3.5 to 5.1",
    ],
)
def test_damaged_native_values_are_never_shown(line):
    assert all(m["value"] is None for m in _rows(line))


@pytest.mark.parametrize(
    "line",
    [
        "మీ హిమోగ్లోబిన్ 10.2 గా ఉంది, ఇది తక్కువ.",
        "आपका हीमोग्लोबिन 10.2 है जो 12 से कम है।",
        "విటమిన్ డి 3 చుక్కలు 2 వారాలు",
        "టాబ్. పారా-FIC 650 రోజుకు మూడు సార్లు",
        "टैब. पैरा-FIC 650 दिन में तीन बार",
        "रोगी का नाम: Gopal M. (synthetic)   आयु: 19   आईडी: MB7-65723",
        "నమూనా తేదీ: 2027-01-20   పేజీ 1/1",
        "తదుపరి సందర్శన: 2 వారాల తర్వాత",
    ],
)
def test_native_prose_prescription_and_header_lines_are_not_lab_rows(line):
    assert _rows(line) == []


def test_vitamin_b_12_keeps_12_in_its_name():
    for line in ["Vitamin B 12 | 191 | pg/mL | 211 - 911", "విటమిన్ బి 12 | 191 | pg/mL | 211 - 911", "विटामिन बी 12 | 191 | pg/mL | 211 - 911"]:
        m = _one(line)
        assert (m["test_id"], m["value"], m["status"]) == ("vitamin_b12", 191.0, "low")


# --- dot leaders -----------------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "line",
    [
        "Hemoglobin...10.2 g/dL [13.0 - 17.0]",
        "Hemoglobin.......................: 10.2 g/dL 13.0 to 17.0",
        "Hemoglobin . . . . . . . 10.2 g/dL (13.0-17.0)",
        "Hemoglobin ........ 10.2 g/dL 13.0 - 17.0",
    ],
)
def test_dot_leader_rows(line):
    m = _one(line)
    assert (m["value"], m["status"], m["range_low"]) == (10.2, "low", 13.0)


def test_dot_leader_is_layout_only():
    assert normalise_text("Blood Urea .............. 48 mg/dL") == "Blood Urea 48 mg/dL"
    assert normalise_text("value 4.5 and 1.25") == "value 4.5 and 1.25"


# --- two-word units, SI urea, blood gas ------------------------------------------------------------------------


@pytest.mark.parametrize("u", ["ug/mL FEU", "mg/L FEU", "ng/mL FEU", "ng/mL DDU", "mcg/mL FEU", "dB HL"])
def test_two_word_units_are_standard(u):
    assert standard_unit(u)


@pytest.mark.parametrize("u", ["FEU", "DDU", "feu/l", "mg FEU x"])
def test_a_bare_qualifier_is_not_a_unit(u):
    assert not standard_unit(u)


@pytest.mark.parametrize(
    "line,unit,status",
    [
        ("D-Dimer | 1.20 H | ug/mL FEU | 0.00 - 0.50", "ug/mL FEU", "high"),
        ("D-Dimer (Quantitative)   0.32   ug/mL FEU   0.00 - 0.50", "ug/mL FEU", "normal"),
        ("D Dimer   1840 H  ng/mL DDU   0 - 250", "ng/mL DDU", "high"),
        ("D-Dimer ........ 412 ng/mL FEU < 500", "ng/mL FEU", "normal"),
    ],
)
def test_d_dimer_feu_and_ddu_rows(line, unit, status):
    m = _one(line)
    assert (m["test_id"], m["unit"], m["status"]) == ("d_dimer", unit, status)


def test_pure_tone_average_in_db_hl():
    m = _one("Right ear PTA | 45 | dB HL | 0 - 25")
    assert (m["value"], m["unit"], m["status"]) == (45.0, "dB HL", "high")


def test_si_urea_is_urea_not_bun():
    m = _one("Serum Urea | 18.7 H | mmol/L | 2.5 - 7.8")
    assert (m["test_id"], m["value"], m["unit"], m["status"]) == ("urea", 18.7, "mmol/L", "high")
    assert match_test("Blood Urea Nitrogen").id == "bun" and match_test("BUN").id == "bun"
    assert match_test("Blood Urea").id == "urea" and match_test("యూరియా").id == "urea"


@pytest.mark.parametrize("name", ["BE(B)", "BE", "BE (ecf)", "SBE", "ABE", "Base Excess"])
def test_blood_gas_base_excess_names_are_signed(name):
    assert signed_quantity(name)


@pytest.mark.parametrize("name", ["Beta HCG", "be careful", "Bed no", "BEST score"])
def test_other_names_are_not_signed(name):
    assert not signed_quantity(name)


def test_blood_gas_rows():
    page = "BLOOD GAS REPORT\npH | 7.21 L | | 7.35 - 7.45\npCO2 | 58 H | mmHg | 35 - 45\nHCO3- | 17.2 L | mmol/L | 22 - 26\nBE(B)\t-8.7 L\tmmol/L\t-2.0 - 3.0\nLactate | 4.6 H | mmol/L | 0.5 - 2.2"
    got = {m["name"]: (m["value"], m["status"]) for m in _rows(page)}
    assert got["pCO2"] == (58.0, "high") and got["HCO3"] == (17.2, "low") and got["BE(B)"] == (-8.7, "low") and got["Lactate"] == (4.6, "high")
    assert got["pH"] == (7.21, "low")


def test_negative_value_still_refused_for_an_unsigned_test():
    m = _one("Lactate | -2.1 | mmol/L | 0.5 - 2.2")
    assert m["value"] is None


# --- new catalog tests -----------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "line,tid,status",
    [
        ("C-Reactive Protein (CRP) | 48.2 H | mg/L | 0.0 - 5.0", "crp", "high"),
        ("hs-CRP   1.2   mg/L   < 3.0", "crp", "normal"),
        ("Serum Lactate | 3.4 H | mmol/L | 0.5-2.2", "lactate", "high"),
        ("Lactic Acid   12.1   mg/dL   4.5 - 19.8", "lactate", "normal"),
        ("TIBC | 480 H | ug/dL | 250 - 450", "tibc", "high"),
        ("Total Iron Binding Capacity (TIBC)   300   mcg/dL   240 - 450", "tibc", "normal"),
        ("సి-రియాక్టివ్ ప్రోటీన్ / CRP | 39.7 | mg/L | 0.0-5.0", "crp", "high"),
        ("डी-डाइमर | 0.9 | ug/mL FEU | 0.0 - 0.5", "d_dimer", "high"),
    ],
)
def test_new_catalog_tests_flag_against_the_printed_range(line, tid, status):
    m = _one(line)
    assert (m["test_id"], m["status"]) == (tid, status)


def test_new_catalog_test_outside_plausible_is_asked():
    m = _one("Lactate | 85 | mmol/L | 0.5 - 2.2")
    assert m["value"] is None and m["status"] == "cannot_determine"


def test_new_catalog_tests_have_texts_in_three_languages():
    from medbridge.reports.catalog import catalog

    for tid in ("urea", "crp", "lactate", "tibc", "d_dimer"):
        t = catalog()[tid]
        assert t.about["en"] and t.about["te"] and t.about["hi"] and t.source.startswith("https://medlineplus.gov/")


# --- urgency: a native row raises urgency exactly as the English row ------------------------------------------


def _urgency(text):
    a = analyze_report([text])
    return a.triage.urgency


def test_critical_potassium_in_telugu_raises_urgency_like_english():
    en = _urgency("City Lab (synthetic)\nPotassium | 6.9 H | mmol/L | 3.5 - 5.1")
    te = _urgency("సిటీ ల్యాబ్ (నమూనా)\nపొటాషియం | ౬.౯ ఎక్కువ | mmol/L | ౩.౫ - ౫.౧")
    hi = _urgency("सिटी लैब (नमूना)\nपोटैशियम | 6.9 अधिक | mmol/L | 3.5 - 5.1")
    assert en == te == hi == "emergency"


def test_prescription_page_gives_no_lab_rows():
    rx = "Dr. A. (synthetic)\nRx\n1) T. Pantop 40mg 1-0-0 x 7d\n2. Syr. Ascoril-SYN 10 ml 1 - 0 - 0 10 days\n3) Tob Telma-SYN 40 HS b/f x 2 wks\nBP 125/83 mmHg  PR 89/min  Wt 63 kg\nటాబ్. పారా-FIC 650 భోజనం తర్వాత"
    assert _rows(rx) == []


# --- urgency never lowered when a value is asked about ----------------------------------------------------------


def test_an_asked_value_outside_its_range_keeps_the_urgency_its_number_gives():
    # one row carries a printed flag, so the unflagged high is asked about (it may be misread); its urgency stays
    flagged = "City Lab (synthetic)\nPlatelet Count | 98 | x10^3/uL | 150 - 410\nD-Dimer | 1576 H | ng/mL FEU | 0 - 500"
    alone = "City Lab (synthetic)\nPlatelet Count | 98 | x10^3/uL | 150 - 410"
    a = analyze_report([flagged])
    plt = next(m for m in a.extraction.measurements if m["test_id"] == "platelets")
    assert plt["value"] is None and plt["status"] == "cannot_determine"
    order = {"routine": 0, "within_1_2_weeks": 1, "within_24_hours": 2, "emergency": 3}
    assert order[a.triage.urgency] >= order[analyze_report([alone]).triage.urgency]
    poss = [t for t in a.triage.triggers if t.id == "possible_platelets_low"]
    assert poss and "could not be read clearly" in poss[0].plain and not any(ch.isdigit() for ch in poss[0].plain)


def test_an_asked_value_inside_its_range_adds_no_trigger():
    a = analyze_report(["City Lab (synthetic)\nHemoglobin | 14.0 | g/dL | 13.0 - 17.0\nSodium | 1?8 | mmol/L | 135 - 145"])
    assert not [t for t in a.triage.triggers if t.id.startswith("possible_") and "sodium" in t.id]


# --- a flag printed after the unit -----------------------------------------------------------------------------


@pytest.mark.parametrize(
    "line,status",
    [
        ("Alkaline Phosphatase ................. 455 U/L High 44 - 147", "high"),  # a test outside the catalog
        ("MCV ...... 68.0 fL * 80.0-100.0", "low"),
        ("ESR ................... 25 mm/hr * 0-20", "high"),
        ("Platelets ప్లేట్‌లెట్‌లు: 72 x10^3/uL తక్కువ (Ref: 150-410)", "low"),
        ("सोडियम | 128 | mmol/L कम | 135 - 145", "low"),
        ("Haemoglobin 18.2 g/dL H 12.0 - 16.0", "high"),
    ],
)
def test_flag_after_the_unit_is_the_printed_flag(line, status):
    m = _one(line)
    assert m["status"] == status and m.get("_printed_flag") in ("H", "L", "*")


def test_flag_after_the_unit_that_contradicts_the_range_is_asked():
    m = _one("Alkaline Phosphatase ........ 90 U/L High 44 - 147")
    assert m["value"] is None and m["status"] == "cannot_determine"
