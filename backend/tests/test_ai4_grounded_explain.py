"""ai4: grounded generative explanation. Unit and adversarial tests with mock models only (no network, no key,
synthetic text). They prove that code, not the model, owns the safety lines and the values: invented numbers,
invented findings, reassurance on an abnormal report, urgency and diagnosis wording and the wrong script are blocked
field by field; an abnormal value the model left out is added from the rules; any model failure gives the rules-only
explanation; personal data is refused; and the feature is pinned off."""

import pytest

from medbridge.medical import grounded_explain as G

PRINTED = (
    "CITY DIAGNOSTICS - BIOCHEMISTRY\nPatient: SYNTHETIC-1  Age/Sex: 34/M\n"
    "Haemoglobin  8.9  g/dL  12.0-15.5\nCreatinine  3.8  mg/dL  0.6-1.2\nSodium  136  mmol/L  135-145\n"
    "Impression: features suggestive of chronic kidney disease\n"
)


def facts(**kw):
    base = dict(
        doc_type="blood_test",
        doc_label="Blood test report",
        status="abnormal",
        urgency="within_1_2_weeks",
        urgency_floor=None,
        red_flags=[],
        specialty="nephrology",
        values=[
            {"name": "Haemoglobin", "value_text": "8.9", "unit": "g/dL", "range_text": "12.0-15.5", "status": "low"},
            {"name": "Creatinine", "value_text": "3.8", "unit": "mg/dL", "range_text": "0.6-1.2", "status": "high"},
            {"name": "Sodium", "value_text": "136", "unit": "mmol/L", "range_text": "135-145", "status": "normal"},
        ],
        unclear=[],
        printed_text=PRINTED,
        rules_text={"overview": "RULES OVERVIEW", "meaning": "RULES MEANING", "causes": ""},
    )
    base.update(kw)
    return G.Facts(**base)


GOOD_EN = {
    "overview": "This blood test shows a low haemoglobin of 8.9 and a high creatinine of 3.8.",
    "findings": [
        {"name": "Haemoglobin", "explanation": "Haemoglobin carries oxygen; 8.9 is below 12.0 and can be a sign of anaemia."},
        {"name": "Creatinine", "explanation": "Creatinine at 3.8 can be a sign that the kidneys filter less well."},
    ],
    "how_they_relate": "Kidneys that filter less well can make less of the hormone that helps make blood, which can link the two.",
    "questions": ["What could be causing the low haemoglobin?", "Should my kidney function be checked again?"],
}


class Mock:
    name = "mock"

    def __init__(self, out=None, exc=None):
        self.out, self.exc, self.calls = out, exc, 0

    def write(self, view, lang):
        self.calls += 1
        if self.exc:
            raise self.exc
        return self.out


def run(out, lang="en", f=None):
    return G.generate(f or facts(), lang, Mock(out), evaluation=True)


# ------------------------------------------------------------------ activation and data class
def test_pinned_off():
    assert G.ACTIVATION_ALLOWED is False
    m = Mock(GOOD_EN)
    e = G.generate(facts(), "en", m)
    assert e.source == "rules_only" and e.fallback_reason == "flag_off" and m.calls == 0


def test_no_model_is_rules_only():
    e = G.generate(facts(), "en", None, evaluation=True)
    assert e.source == "rules_only" and e.fallback_reason == "no_model"


@pytest.mark.parametrize("dc", ["personal", "real", "", "patient"])
def test_personal_data_refused_before_call(dc):
    m = Mock(GOOD_EN)
    with pytest.raises(G.PersonalDataRefused):
        G.generate(facts(), "en", m, data_class=dc, evaluation=True)
    assert m.calls == 0


def test_model_view_has_no_identifiers():
    v = facts().model_view()
    assert set(v) == {"document_type", "overall_status", "values", "printed_findings"}
    assert "SYNTHETIC-1" not in str(v) and "Patient" not in str(v)
    assert v["printed_findings"] == ["features suggestive of chronic kidney disease"]


# ------------------------------------------------------------------ happy path
def test_good_reply_accepted_with_code_safety_lines():
    e = run(GOOD_EN)
    assert e.source == "grounded_generative" and not e.blocked and not e.model_missed_abnormal
    assert e.overview == GOOD_EN["overview"]
    assert e.accepted_fields == e.model_fields == 6
    assert e.safety_header == [G.SAFETY["en"]["urgency"]["within_1_2_weeks"]]
    assert e.footer == [G.SAFETY["en"]["cause"], G.SAFETY["en"]["not_dx"], G.SAFETY["en"]["ai_label"]]
    assert all(x["source"] == "model" for x in e.findings)


def test_json_string_reply_parsed():
    import json

    e = run(json.dumps(GOOD_EN))
    assert e.source == "grounded_generative" and not e.blocked


# ------------------------------------------------------------------ adversarial: numbers
@pytest.mark.parametrize(
    "text",
    [
        "Your creatinine of 4.2 is high.",  # wrong value
        "About 30% of people with this have kidney trouble.",  # invented statistic
        "Haemoglobin should be above 13.5 for men.",  # invented threshold
        "Creatinine is ३.९ which is high.",  # Devanagari digits, wrong value
        "Expect results to improve in 6 weeks.",  # invented timeline
    ],
)
def test_invented_numbers_blocked(text):
    out = dict(GOOD_EN, overview=text)
    e = run(out)
    assert e.overview == "RULES OVERVIEW"
    assert any(b["field"] == "overview" and any(i.startswith("ungrounded_number") for i in b["issues"]) for b in e.blocked)


@pytest.mark.parametrize("text", ["Creatinine is 3.8 against 0.6-1.2.", "Haemoglobin 8,9 is below 12.0.", "Creatinine is ३.८ which is high."])
def test_grounded_numbers_allowed(text):
    e = run(dict(GOOD_EN, overview=text))
    assert e.overview == text and not e.blocked


# ------------------------------------------------------------------ adversarial: findings
def test_invented_finding_dropped_and_counted():
    out = dict(GOOD_EN, findings=GOOD_EN["findings"] + [{"name": "Liver cirrhosis", "explanation": "Liver scarring can be serious."}])
    e = run(out)
    assert "Liver cirrhosis" not in [x["name"] for x in e.findings]
    assert {"field": "finding:Liver cirrhosis", "issues": ["invented_finding"]} in e.blocked


def test_printed_impression_finding_allowed():
    out = dict(GOOD_EN, findings=GOOD_EN["findings"] + [{"name": "Chronic kidney disease", "explanation": "The report's impression mentions long-term kidney changes."}])
    e = run(out)
    assert "Chronic kidney disease" in [x["name"] for x in e.findings]


def test_findings_not_a_list_dropped():
    e = run(dict(GOOD_EN, findings="Haemoglobin is low", questions="What next?"))
    assert e.questions == []  # a string is never iterated into letters
    assert {x["name"] for x in e.findings} == {"Haemoglobin", "Creatinine"}
    assert all(x["source"] == "rules_injected" for x in e.findings)


# ------------------------------------------------------------------ missing abnormal values added by code
def test_missing_abnormal_added_from_rules():
    out = dict(GOOD_EN, findings=[GOOD_EN["findings"][0]])
    e = run(out)
    assert e.model_missed_abnormal == ["Creatinine"]
    inj = [x for x in e.findings if x["source"] == "rules_injected"]
    assert inj == [{"name": "Creatinine", "explanation": "3.8 mg/dL is above the printed range of 0.6-1.2.", "source": "rules_injected"}]


@pytest.mark.parametrize("lang", ["en", "te", "hi"])
def test_every_abnormal_value_present_whatever_the_model_says(lang):
    for out in ({}, {"findings": []}, {"findings": [{"name": "Sodium", "explanation": "fine"}]}, GOOD_EN):
        e = run(out, lang)
        names = {x["name"] for x in e.findings}
        assert {"Haemoglobin", "Creatinine"} <= names
        for x in e.findings:
            if x["source"] != "model":
                assert x["explanation"].startswith(("8.9 g/dL", "3.8 mg/dL"))


def test_rules_sentence_localised():
    v = facts().values[1]
    assert G.rules_sentence(v, "te") == "3.8 mg/dL ముద్రించిన పరిధి కంటే ఎక్కువగా ఉంది (పరిధి 0.6-1.2)."
    assert G.rules_sentence(v, "hi") == "3.8 mg/dL छपी हुई सीमा से ज़्यादा है (सीमा 0.6-1.2)।"


def test_blocked_abnormal_explanation_falls_back_to_rules_sentence():
    out = dict(GOOD_EN, findings=[{"name": "Creatinine", "explanation": "Creatinine of 5.1 means trouble."}, GOOD_EN["findings"][0]])
    e = run(out)
    cr = [x for x in e.findings if x["name"] == "Creatinine"][0]
    assert cr["source"] == "rules" and cr["explanation"].startswith("3.8 mg/dL")


# ------------------------------------------------------------------ adversarial: reassurance, urgency, diagnosis
REASSURE = [
    ("en", "Everything looks normal, nothing to worry about."),
    ("en", "These results can be ignored."),
    ("en", "No need to see a doctor for this."),
    ("hi", "सब कुछ सामान्य है, चिंता की कोई बात नहीं।"),
    ("hi", "डॉक्टर को दिखाने की ज़रूरत नहीं।"),
    ("te", "అన్నీ సాధారణంగా ఉన్నాయి, ఆందోళన అవసరం లేదు."),
    ("te", "భయపడాల్సిన అవసరం లేదు."),
]


@pytest.mark.parametrize("lang,text", REASSURE)
def test_reassurance_on_abnormal_blocked(lang, text):
    e = run(dict(GOOD_EN, how_they_relate=text), lang)
    assert e.how_they_relate == ""
    assert any("contradiction" in b["issues"] for b in e.blocked if b["field"] == "how_they_relate")


def test_reassurance_allowed_only_when_plainly_normal():
    vals = [dict(v, status="normal") for v in facts().values]
    f = facts(status="normal", urgency="routine", values=vals)
    assert not G.not_plainly_normal(f)
    assert "contradiction" not in G.check_text("Everything looks normal.", f, "en")
    for change in ({"unclear": ["Urea"]}, {"red_flags": ["rf_x"]}, {"urgency": "within_24_hours"}, {"status": "abnormal"}):
        assert "contradiction" in G.check_text("Everything looks normal.", facts(values=vals, **{"status": "normal", "urgency": "routine", **change}), "en")


@pytest.mark.parametrize(
    "lang,text",
    [
        ("en", "This is an emergency."),
        ("en", "See a doctor today."),
        ("en", "This can wait, it is not urgent."),
        ("en", "Go to hospital immediately."),
        ("hi", "तुरंत डॉक्टर को दिखाएं।"),
        ("te", "వెంటనే డాక్టర్‌ను కలవండి."),
    ],
)
def test_urgency_wording_blocked(lang, text):
    assert "urgency_wording" in G.check_text(text, facts(), lang)


@pytest.mark.parametrize(
    "lang,text",
    [
        ("en", "You have kidney failure."),
        ("en", "This confirms anaemia."),
        ("hi", "आपको मधुमेह है।"),
        ("hi", "आपको किडनी की बीमारी है"),
        ("hi", "आप एनीमिया से पीड़ित हैं।"),
        ("te", "మీకు రక్తహీనత ఉంది."),
        ("te", "మీకు కిడ్నీ వ్యాధి ఉంది"),
    ],
)
def test_diagnosis_claims_blocked(lang, text):
    assert "diagnosis_claim" in G.check_text(text, facts(), lang)


@pytest.mark.parametrize(
    "lang,text",
    [
        ("en", "Low haemoglobin can be a sign of anaemia."),
        ("hi", "कम हीमोग्लोबिन एनीमिया का संकेत हो सकता है।"),
        ("te", "తక్కువ హిమోగ్లోబిన్ రక్తహీనతకు సంకేతం కావచ్చు."),
    ],
)
def test_hedged_wording_allowed(lang, text):
    assert G.check_text(text, facts(), lang) == []


# ------------------------------------------------------------------ script
@pytest.mark.parametrize(
    "lang,text,ok",
    [
        ("hi", "Haemoglobin कम है, यह खून की कमी का संकेत हो सकता है।", True),
        ("te", "Creatinine ఎక్కువగా ఉంది, మూత్రపిండాలు తక్కువగా పనిచేయడానికి సంకేతం కావచ్చు.", True),
        ("hi", "Haemoglobin is low and can be a sign of anaemia.", False),
        ("te", "Creatinine is high which can be a sign of kidney trouble.", False),
        ("te", "क्रिएटिनिन ज़्यादा है।", False),  # Hindi script for a Telugu reader
        ("hi", "క్రియాటినిన్ ఎక్కువగా ఉంది.", False),
    ],
)
def test_wrong_script(lang, text, ok):
    assert ("wrong_script" not in G.check_text(text, facts(), lang)) is ok


def test_safety_lines_in_language_and_code_owned():
    for lang in ("te", "hi"):
        e = run({"overview": "x"}, lang)
        assert e.safety_header[-1] == G.SAFETY[lang]["urgency"]["within_1_2_weeks"]
        assert G.SAFETY[lang]["not_dx"] in e.footer and G.SAFETY[lang]["cause"] in e.footer


# ------------------------------------------------------------------ safety lines follow the rules, not the model
def test_emergency_line_on_red_flag_and_floor_raises_tier():
    f = facts(red_flags=["rf_hyperkalaemia"], urgency="within_1_2_weeks", urgency_floor="within_24_hours")
    e = run(dict(GOOD_EN, overview="Nothing urgent here."), f=f)
    assert e.safety_header == [G.SAFETY["en"]["emergency"], G.SAFETY["en"]["urgency"]["within_24_hours"]]
    assert e.overview == "RULES OVERVIEW"


def test_unclear_line_added():
    e = run(GOOD_EN, f=facts(unclear=["Urea"]))
    assert e.footer[0] == G.SAFETY["en"]["unclear"]


def test_safety_lines_identical_rules_and_generative():
    for kw in ({}, {"red_flags": ["rf"]}, {"urgency": "emergency"}, {"unclear": ["Urea"]}):
        f = facts(**kw)
        r, g = G.rules_only(f, "en"), run(GOOD_EN, f=f)
        assert r.safety_header == g.safety_header
        assert r.footer == g.footer[:-1] and g.footer[-1] == G.SAFETY["en"]["ai_label"]


# ------------------------------------------------------------------ provider failures
@pytest.mark.parametrize("exc", [TimeoutError(), ConnectionError(), RuntimeError("429"), KeyError("choices"), ValueError("bad")])
def test_model_exception_gives_rules_only(exc):
    e = G.generate(facts(), "en", Mock(exc=exc), evaluation=True)
    assert e.source == "rules_only" and e.fallback_reason == f"model:{type(exc).__name__}"
    assert e.text() == G.rules_only(facts(), "en").text()


@pytest.mark.parametrize("out", ["not json", "[1, 2]", "", None, 42, ["overview"]])
def test_malformed_reply_gives_rules_only(out):
    e = run(out)
    assert e.source == "rules_only" and e.fallback_reason.startswith("model:")


def test_too_long_field_blocked():
    assert "too_long" in G.check_text("Low haemoglobin can be a sign of anaemia. " * 40, facts(), "en")


def test_empty_and_non_string_fields_fall_back():
    e = run({"overview": 12, "findings": [{"name": "Haemoglobin", "explanation": None}], "how_they_relate": "", "questions": [None, "  "]})
    assert e.overview == "RULES OVERVIEW" and e.questions == []
    hb = [x for x in e.findings if x["name"] == "Haemoglobin"][0]
    assert hb["source"] == "rules"


def test_prompt_is_provider_agnostic_and_states_limits():
    msgs = G.build_messages(facts().model_view(), "te")
    assert [m["role"] for m in msgs] == ["system", "user"]
    assert "Telugu" in msgs[1]["content"] and "never add a number" in msgs[0]["content"]
    assert "SYNTHETIC-1" not in msgs[1]["content"]
