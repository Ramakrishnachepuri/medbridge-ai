"""M9 UAT-02: Ask MedBridge (patient workspace) answer quality. Synthetic questions only; nothing goes to
an LLM. Before the fix "What is fever?" quoted the white blood count and ferritin test pages (the
library had no fever page and the vector search always returned its nearest passages), repeated a
sentence (list items stored twice by the page parser), and Telugu and Hindi questions were never
covered (the search model only reads English). Emergency answers always said 108 or 112.

* relevance eval: data/synthetic/ask-relevance-eval.json (58 questions in English, Telugu, Hindi,
  Tenglish and Hinglish), first source must be the expected page or "not covered", on both retrievers
  (FAISS and keyword); Telugu and Hindi answers come in the chosen language
* fever in pregnancy gets the fixed NHS-based guidance of v1.1.1 with the confirmed country's line
* no repeated sentence or source in any answer; passages are cleaned of the parser's duplicates
* emergency numbers by country from the v1.1.1 table (data/emergency.json), and no number at all when
  the country is not confirmed, in English, Telugu and Hindi
* the browser port's parity fixture is current
"""

from __future__ import annotations

import json
import re

import pytest

from medbridge.saas import ask_library as al
from medbridge.saas import clinical_ai, emergency
from medbridge.saas import patient as patient_mod
from medbridge.safety import check as safety_check

from .conftest import P, T, U

EVAL_SET = json.loads(al.EVAL_PATH.read_text(encoding="utf-8"))
EVAL = EVAL_SET["cases"]
THRESHOLDS = EVAL_SET["thresholds"]
FEVER = "https://medlineplus.gov/fever.html"
_SPLIT = re.compile(r"\s*\[\d+\]\s*|(?<=[.!?\u0964])\s+|\n")


def answer_sentences(text: str) -> list[str]:
    return [s.strip() for s in _SPLIT.split(text) if len(s.strip()) > 15]


def assert_no_repeats(r: dict, where: str) -> None:
    sents = answer_sentences(r["answer"])
    for i, a in enumerate(sents):
        for b in sents[i + 1 :]:
            assert not al.near_duplicate(a, b), f"{where}: repeated sentence: {a!r} / {b!r}"
    keys = [(c["url"], c["section"]) for c in r["citations"]]
    assert len(keys) == len(set(keys)), f"{where}: the same source section is cited twice"


# ---------------------------------------------------------------- relevance eval
def test_eval_set_is_big_enough_and_safe_to_answer():
    assert len(EVAL) >= 30 and {c["lang"] for c in EVAL} == {"en", "te", "hi"}
    assert sum(1 for c in EVAL if c["lang"] == "te") >= 10 and sum(1 for c in EVAL if c["lang"] == "hi") >= 10
    for c in EVAL:  # the eval is about the library answer, so no question may be stopped by the safety screen
        s = safety_check(c["q"])
        assert not s.emergency and s.scope is None and not patient_mod.is_private(c["q"]), c["q"]


@pytest.mark.parametrize("retriever", ["faiss", "keyword"])
def test_relevance_eval_first_source_is_the_expected_topic(monkeypatch, retriever):
    monkeypatch.setenv("SAAS_ASSISTANT_RETRIEVER", retriever)
    wrong = []
    for c in EVAL:
        r = clinical_ai.ask(c["q"], patient_lang=c["lang"], country="IN")
        got = r["citations"][0]["url"] if r["covered"] else "not_covered"
        if got != c["expect"]:
            wrong.append((c["lang"], c["q"], got, c["expect"]))
        assert r["retrieval"] == retriever and "fallback_reason" not in r
        site = "https://www.nhs.uk/" if r["route"] == "fixed" else "https://medlineplus.gov/"
        assert all(x["url"].startswith(site) for x in r["citations"])
    for lang, need in THRESHOLDS["first_source"].items():
        n = sum(1 for c in EVAL if c["lang"] == lang)
        score = (n - sum(1 for w in wrong if w[0] == lang)) / n
        assert score >= need, (lang, score, [w for w in wrong if w[0] == lang])
    assert wrong == []


def test_hba1c_cites_its_page_once():
    """Parity audit: 'What is HbA1c?' cited the same page three times."""
    for lang, q in (("en", "What is HbA1c?"), ("te", "HbA1c ante enti?"), ("hi", "HbA1c kya hota hai?")):
        r = clinical_ai.ask(q, patient_lang=lang)
        assert [c["url"] for c in r["citations"]] == ["https://medlineplus.gov/lab-tests/hemoglobin-a1c-hba1c-test/"], q


@pytest.mark.parametrize("lang,q", [("en", "I am pregnant and have a fever"), ("te", "నేను గర్భవతిని, జ్వరం ఉంది"), ("hi", "मैं गर्भवती हूँ और मुझे बुखार है")])
def test_fever_in_pregnancy_gets_the_fixed_nhs_guidance(lang, q):
    g = json.loads(al.PREGNANCY_PATH.read_text(encoding="utf-8"))
    india = clinical_ai.ask(q, patient_lang=lang, country="IN")
    assert india["route"] == "fixed" and india["answer"].startswith(g["fever"][lang]) and "112" in india["answer"] and "108" in india["answer"]
    unknown = clinical_ai.ask(q, patient_lang=lang, country=None)
    assert unknown["answer"].startswith(g["fever"][lang]) and not re.search(r"\d{3}", unknown["answer"])
    assert [c["url"] for c in india["citations"]] == [x["url"] for x in g["sources"]]


@pytest.mark.parametrize("retriever", ["faiss", "keyword"])
def test_what_is_fever_is_about_fever(monkeypatch, retriever):
    """The owner's UAT-02 question, word for word."""
    monkeypatch.setenv("SAAS_ASSISTANT_RETRIEVER", retriever)
    r = clinical_ai.ask("What is fever?", patient_lang="en")
    assert r["covered"] and [c["url"] for c in r["citations"]] == [FEVER]
    assert r["answer"].startswith("A fever is a body temperature that is higher than normal.")
    assert not re.search(r"ferritin|white blood|still disease", r["answer"], re.I)
    for lang, script in (("te", r"[\u0c00-\u0c7f]"), ("hi", r"[\u0900-\u097f]")):
        x = clinical_ai.ask("What is fever?", patient_lang=lang)
        assert x["citations"][0]["url"] == FEVER and re.search(script, x["answer"]), lang


def test_telugu_hindi_tenglish_hinglish_questions_are_answered_in_the_chosen_language():
    asked, ok = 0, 0
    for c in EVAL:
        if c["lang"] == "en" or c["expect"] == "not_covered":
            continue
        r = clinical_ai.ask(c["q"], patient_lang=c["lang"])
        script = r"[\u0c00-\u0c7f]" if c["lang"] == "te" else r"[\u0900-\u097f]"
        asked += 1
        ok += bool(r["covered"] and re.search(script, r["answer"]))
        assert r["covered"] and re.search(script, r["answer"]), c["q"]
    assert asked >= 20 and ok / asked >= THRESHOLDS["answer_in_chosen_script"]


def test_off_library_questions_are_not_covered_instead_of_a_near_miss(monkeypatch):
    monkeypatch.setenv("SAAS_ASSISTANT_RETRIEVER", "faiss")
    for q in ("How to treat a snake bite?", "What is malaria?", "What is the capital of France?", "Tell me a joke"):
        assert clinical_ai.ask(q, patient_lang="en")["covered"] is False, q


# ---------------------------------------------------------------- no repeats
@pytest.mark.parametrize("retriever", ["faiss", "keyword"])
def test_no_answer_repeats_a_sentence_or_a_source(monkeypatch, retriever):
    monkeypatch.setenv("SAAS_ASSISTANT_RETRIEVER", retriever)
    questions = [(c["lang"], c["q"]) for c in EVAL] + list(al.PARITY_EXTRA) + [("en", "What is HbA1c and why is it tested?"), ("en", "What are the symptoms of diabetes?")]
    for lang, q in questions:
        r = clinical_ai.ask(q, patient_lang=lang)
        assert_no_repeats(r, q)
        if lang == "en":  # quoted English answers stay short (Telugu and Hindi use the topic's short summary)
            assert len(answer_sentences(r["answer"])) <= al.MAX_SENTENCES, q


def test_diabetes_answer_says_it_once():
    """Before: three near-identical 'Diabetes is a disease in which your blood glucose ...' lines from three pages."""
    r = clinical_ai.ask("What is diabetes?", patient_lang="en")
    assert len(re.findall(r"blood glucose[^.]*too high", r["answer"])) == 1 and len(r["citations"]) == 1


def test_cleaned_passages_have_no_repeated_lines_or_sentences():
    raw = next(json.loads(x) for x in al.CORPUS_FILES[0].read_text(encoding="utf-8").splitlines() if "Adult Still disease" in x)
    assert raw["text"].count("Adult Still disease (also") == 2  # the cached page itself has the parser's duplicate
    for p in al.passages():
        lines = p.text.split("\n")
        assert len(lines) == len({ln.lower() for ln in lines}), p.title
        sents = al.sentences(p.text)
        for i, a in enumerate(sents):
            assert not any(al.near_duplicate(a, b) for b in sents[i + 1 :]), (p.title, p.section, a)
        assert not any(s.endswith(":") for s in sents)


def test_sentence_helpers():
    assert al.sentences("Causes include:\nAsthma\nAllergies\nCOPD (lung disease)") == ["Causes include: asthma, allergies, COPD (lung disease)."]
    assert al.sentences("A heading with nothing under it:") == []
    assert al.near_duplicate(
        "Diabetes is a disease in which your blood glucose levels are too high.", "Diabetes is a disease in which your blood glucose, or blood sugar, levels are too high."
    )
    assert not al.near_duplicate("A fever is not a disease.", "Infections cause most fevers.")
    assert al.dedupe(["One two three four five.", "One two three four five six.", "Something else entirely here."]) == ["One two three four five.", "Something else entirely here."]


def test_topic_match_prefers_the_most_specific_name():
    ids = lambda q: [t["id"] for t in al.match_topics(q)]  # noqa: E731
    assert ids("What is type 2 diabetes?") == ["type-2-diabetes"]
    assert ids("Is fasting needed for a cholesterol test?") == ["cholesterol-test"]
    assert ids("What is the difference between LDL and HDL?") == ["ldl", "hdl"]
    assert ids("అధిక రక్తపోటు అంటే ఏమిటి?") == ["blood-pressure"]
    assert ids("मेरे बच्चे को तेज़ बुखार है") == ["fever"]
    assert ids("What is the initial step?") == []  # 'tia' (a stroke word) is not matched inside another word


def test_parity_fixture_for_the_browser_is_current():
    fx = json.loads(al.PARITY_PATH.read_text(encoding="utf-8"))
    assert fx["cases"] == al.parity_cases(), "run: python -m medbridge.saas.ask_library"


def test_symptom_topics_use_no_known_wrong_term():
    from medbridge.hosted.glossary import known_wrong

    topics = json.loads(al.TOPIC_FILES[1].read_text(encoding="utf-8"))["topics"]
    assert {t["url"] for t in topics} == {json.loads(x)["url"] for x in al.CORPUS_FILES[1].read_text(encoding="utf-8").splitlines()}
    for lang in ("te", "hi"):
        bad = known_wrong(lang)
        for t in topics:
            assert t["summary"][lang] and not [w for w in bad if w in t["summary"][lang]], (t["id"], lang)
            assert "\u2014" not in t["summary"][lang]


# ---------------------------------------------------------------- emergency numbers by country
def test_emergency_table_is_the_v111_one_and_lists_official_sources():
    t = emergency.table()
    assert {"IN", "US", "GB"} <= set(t["countries"])
    for code, c in t["countries"].items():
        assert set(c["numbers"]) == set(c["sources"]), code  # every number has the official page it was checked against
        assert all(v.startswith("https://") for v in c["sources"].values()), code
    assert t["countries"]["IN"]["numbers"][:2] == ["112", "108"] and t["countries"]["US"]["numbers"][0] == "911" and t["countries"]["GB"]["numbers"] == ["999", "112"]


def test_country_rule_uses_the_confirmed_profile_only():
    assert [emergency.country_for(True), emergency.country_for(False), emergency.country_for(None)] == ["IN", None, None]


@pytest.mark.parametrize("lang", ["en", "te", "hi"])
def test_each_country_names_only_its_official_numbers(lang):
    has = lambda t, *n: tuple(x in t for x in n)  # noqa: E731
    assert has(emergency.emergency_text("IN", lang), "112", "108", "911", "999") == (True, True, False, False)
    assert has(emergency.emergency_text("US", lang), "911", "112", "108", "999") == (True, False, False, False)
    assert has(emergency.emergency_text("GB", lang), "999", "112", "108", "911") == (True, True, False, False)
    for c in (None, "FR", "in"):
        for t in (emergency.emergency_text(c, lang), emergency.edu_line(c, lang), emergency.topic_note(c, lang), emergency.pregnancy_line(c, lang)):
            assert not re.search(r"\d", t), (c, t)
    for c in (*emergency.PARITY_COUNTRIES,):
        for t in (emergency.emergency_text(c, lang), emergency.edu_line(c, lang), emergency.topic_note(c, lang)):
            assert "\u2014" not in t and "\u2013" not in t


def test_urgent_topic_and_us_source_notes_follow_the_country():
    r = clinical_ai.ask("What causes chest pain?", patient_lang="en", country="IN")
    assert r["answer"].splitlines()[0] == emergency.topic_note("IN", "en") and "112 or 108" in r["answer"]
    r = clinical_ai.ask("What causes chest pain?", patient_lang="en", country=None)
    assert r["answer"].splitlines()[0] == emergency.topic_note(None, "en") and not re.search(r"\d{3}", r["answer"].splitlines()[0])
    assert emergency.us_source_note("call 911 now", "IN", "en") == "This source is from the US. For an emergency, use your local emergency number: 112 or 108."
    assert emergency.us_source_note("call 911 now", "US", "en") is None and emergency.us_source_note("no number", "IN", "en") is None


def test_emergency_parity_fixture_for_the_browser_is_current():
    assert json.loads(emergency.PARITY_PATH.read_text(encoding="utf-8"))["cases"] == emergency.parity_cases(), "run: python -m medbridge.saas.emergency"


def test_api_emergency_answer_follows_the_patient_country(login, owner):
    asha = login("asha")
    q = {"question": "I have severe chest pain right now", "language": "en"}
    e = asha.post("/api/v2/patient/ask", q).json()
    assert e["kind"] == "emergency" and e["emergency_country"] == "IN" and e["answer"] == emergency.emergency_text("IN", "en") and e["ai_used"] is False
    assert "112" in e["answer"] and "108" in e["answer"]
    assert asha.get("/api/v2/patient/emergency").json() == {"country": "IN", "numbers": ["112", "108", "14416"]}
    owner.execute("UPDATE mb.patients SET in_india = false WHERE id = %s", (P["asha"],))
    owner.execute("UPDATE mb.users SET phone_e164 = '+447700900123' WHERE id = %s", (U["asha"],))  # a phone code is not a confirmed country
    for lang in ("en", "te", "hi"):
        x = asha.post("/api/v2/patient/ask", {**q, "language": lang}).json()
        assert x["emergency_country"] is None and x["answer"] == emergency.emergency_text(None, lang) and not re.search(r"\d", x["answer"])
    assert asha.get("/api/v2/patient/emergency").json() == {"country": None, "numbers": []}
    assert login("farah", T["clinic"], mfa=True).get("/api/v2/patient/emergency").status_code == 403


def test_api_fever_in_pregnancy_is_fixed_guidance_without_ai(login, owner):
    before = owner.execute("SELECT count(*) FROM mb.ai_runs").fetchone()[0]
    r = login("asha").post("/api/v2/patient/ask", {"question": "I am pregnant and have a fever", "language": "hi"}).json()
    assert r["kind"] == "guidance" and r["ai_used"] is False and r["citations"][0]["url"].startswith("https://www.nhs.uk/") and "112" in r["answer"]
    assert owner.execute("SELECT count(*) FROM mb.ai_runs").fetchone()[0] == before


def test_api_what_is_fever(login, owner):
    asha = login("asha")
    r = asha.post("/api/v2/patient/ask", {"question": "What is fever?", "language": "en"}).json()
    assert r["kind"] == "library" and [c["url"] for c in r["citations"]] == [FEVER] and r["ai_used"] is True
    assert_no_repeats(r, "What is fever?")
    model = owner.execute("SELECT model FROM mb.ai_runs ORDER BY created_at DESC LIMIT 1").fetchone()[0]
    assert model == "topic-aliases"
    for lang, q in (("te", "జ్వరం అంటే ఏమిటి?"), ("hi", "बुखार क्या है?")):
        x = asha.post("/api/v2/patient/ask", {"question": q, "language": lang}).json()
        assert x["kind"] == "library" and x["citations"][0]["url"] == FEVER and x["language_note"]


def test_private_questions_never_reach_the_patient_library(login, monkeypatch):
    def boom(*a, **k):
        raise AssertionError("a private question reached the patient library")

    monkeypatch.setattr(al, "ask_patient", boom)
    for q in ("My temperature is 102, is that a fever?", "నా షుగర్ 180 వచ్చింది"):
        r = login("asha").post("/api/v2/patient/ask", {"question": q, "language": "en"})
        assert r.status_code == 200 and r.json()["private"] is True, q
