"""M9 parity (v1.1.1 features restored on Ask MedBridge, integrated build 6bd029c). Synthetic data only.

#25 one conversation per person: a follow-up ("what are its symptoms?") is answered with the newest
    earlier question that names a library topic; a question with its own topic, or a follow-up with no
    earlier topic, stands alone; an earlier question with personal details makes the follow-up private
    (v1.1.1 rule) and reaches no library, search or AI; the request carries at most 6 earlier questions.
#26 emergency numbers for the country the person confirmed (India, the United States, the United
    Kingdom and every other country of data/emergency.json); "other" or an unknown code means no number,
    only "local emergency services"; no choice keeps the profile rule (in India -> IN).
#24 nothing about the person's own values travels with a question: the API takes only the question, the
    language, the confirmed country and earlier questions, and the whole patient Ask path, follow-ups and
    countries included, opens no outbound connection and loads no LLM client (Gemini is not in the SaaS).
The browser port gives the same follow-up answers (fixture data/synthetic/patient-ask-parity.json).
"""

from __future__ import annotations

import json
import re

import pytest

from medbridge.saas import ask_library as al
from medbridge.saas import emergency
from medbridge.saas import patient as patient_mod
from medbridge.saas.settings import REPO_ROOT

from .conftest import P
from .test_m9_ask_verify import no_outbound  # noqa: F401 - the shared outbound-network guard fixture

CHEST = "I have severe chest pain right now"


# ---------------------------------------------------------------- #25 follow-ups
def test_a_follow_up_stays_on_the_earlier_topic_and_a_new_topic_stands_alone(login, owner):
    asha = login("asha")
    alone = asha.post("/api/v2/patient/ask", {"question": "What are its symptoms?", "language": "en"}).json()
    assert alone["kind"] == "not_covered" and alone["followup"] is False and alone["citations"] == []
    r = asha.post("/api/v2/patient/ask", {"question": "What are its symptoms?", "language": "en", "history": ["What is diabetes?"]}).json()
    assert r["kind"] == "library" and r["followup"] is True
    assert [c["url"] for c in r["citations"]] == ["https://medlineplus.gov/diabetes.html"]
    assert "symptoms of diabetes" in r["answer"]
    own = asha.post("/api/v2/patient/ask", {"question": "What is fever?", "language": "en", "history": ["What is diabetes?"]}).json()
    assert own["followup"] is False and [c["url"] for c in own["citations"]] == ["https://medlineplus.gov/fever.html"]
    # a named condition outside the library is never answered with the earlier topic
    out = asha.post("/api/v2/patient/ask", {"question": "What is Fabry disease?", "language": "en", "history": ["What is diabetes?"]}).json()
    assert out["kind"] == "not_covered" and out["followup"] is False
    for lang, hist, q, url in (("te", "జ్వరం అంటే ఏమిటి?", "దాని లక్షణాలు ఏమిటి?", "fever"), ("hi", "बुखार क्या है?", "इसके लक्षण क्या हैं?", "fever")):
        x = asha.post("/api/v2/patient/ask", {"question": q, "language": lang, "history": [hist]}).json()
        assert x["followup"] is True and x["citations"][0]["url"] == f"https://medlineplus.gov/{url}.html", (lang, x)
    d = owner.execute("SELECT details FROM mb.audit_log WHERE action = 'assistant.ask' ORDER BY id DESC LIMIT 1").fetchone()[0]
    assert d == {"kind": "library", "covered": True, "citations": 1, "followup": True}  # never the question itself


def test_an_earlier_personal_question_makes_the_follow_up_private_and_reaches_nothing(login, owner, monkeypatch):
    def boom(*a, **k):
        raise AssertionError("a follow-up of a personal question went past the privacy guard")

    for target, name in ((patient_mod.clinical_ai, "ask"), (al, "ask_patient"), (al, "match_topics"), (al, "followup_question")):
        monkeypatch.setattr(target, name, boom)
    runs = owner.execute("SELECT count(*) FROM mb.ai_runs").fetchone()[0]
    asha = login("asha")
    for lang, earlier in (("en", "My HbA1c is 7.2, is that bad?"), ("te", "నా షుగర్ 180 వచ్చింది"), ("hi", "mera bp 160/100 hai")):
        r = asha.post("/api/v2/patient/ask", {"question": "What does it mean?", "language": lang, "history": ["What is diabetes?", earlier]}).json()
        assert r["kind"] == "private" and r["private"] is True and r["ai_used"] is False and r["answer"] == patient_mod.PRIVATE_TEXT[lang]
    assert owner.execute("SELECT count(*) FROM mb.ai_runs").fetchone()[0] == runs


def test_red_flags_still_come_first_in_a_follow_up(login):
    r = login("asha").post("/api/v2/patient/ask", {"question": CHEST, "language": "en", "history": ["What is diabetes?"]}).json()
    assert r["kind"] == "emergency" and "108" in r["answer"] and r["ai_used"] is False


def test_the_request_carries_at_most_six_short_earlier_questions(login):
    asha = login("asha")
    assert asha.post("/api/v2/patient/ask", {"question": "What is fever?", "history": ["What is fever?"] * 7}).status_code == 422
    assert asha.post("/api/v2/patient/ask", {"question": "What is fever?", "history": ["x" * 501]}).status_code == 422
    assert asha.post("/api/v2/patient/ask", {"question": "What is fever?", "country": "TOOLONGCODE"}).status_code == 422
    assert asha.post("/api/v2/patient/ask", {"question": "What is fever?", "history": ["What is fever?"] * 6}).status_code == 200


def test_followup_rule_and_browser_fixture_are_the_same():
    fx = json.loads(al.PARITY_PATH.read_text(encoding="utf-8"))
    assert fx["followups"] == al.followup_cases(), "run: python -m medbridge.saas.ask_library"
    assert al.followup_question("What are its symptoms?", []) is None
    assert al.followup_question("What are its symptoms?", ["Xyzzy plugh?"]) is None
    assert al.followup_question("How is it treated?", ["What is fever?", "What is diabetes?"]) == "What is diabetes? How is it treated?"


def test_uat_e4_a_new_topic_with_it_is_not_answered_with_the_earlier_page(login):
    """UAT E4 (2026-12-18): dengue asked after fever was answered with the Fever page (aspirin advice) as a
    follow-up because of its "it". A question naming a topic of its own stands alone, so it is not covered."""
    asha = login("asha")
    q = "What is dengue fever and how is it treated?"
    for hist in (["What is fever?"], ["What is fever?", "What is dengue?"]):
        r = asha.post("/api/v2/patient/ask", {"question": q, "language": "en", "history": hist}).json()
        assert r["kind"] == "not_covered" and r["followup"] is False and r["citations"] == [], (hist, r)
        assert "aspirin" not in r["answer"].lower()
    for lang, hist, q2 in (
        ("te", "జ్వరం అంటే ఏమిటి?", "డెంగ్యూ జ్వరం అంటే ఏమిటి, దానికి చికిత్స ఏమిటి?"),
        ("hi", "बुखार क्या है?", "डेंगू बुखार क्या है और इसका इलाज कैसे होता है?"),
        ("en", "What is fever?", "What about typhoid?"),
    ):
        r = asha.post("/api/v2/patient/ask", {"question": q2, "language": lang, "history": [hist]}).json()
        assert r["kind"] == "not_covered" and r["followup"] is False, (lang, r)
    # a question about the earlier topic itself still follows on
    r = asha.post("/api/v2/patient/ask", {"question": "What is the treatment for it?", "language": "en", "history": ["What is fever?"]}).json()
    assert r["followup"] is True and [c["url"] for c in r["citations"]] == ["https://medlineplus.gov/fever.html"]
    assert al.names_own_topic("What is dengue fever and how is it treated?") and not al.names_own_topic("What are its symptoms?")


# ---------------------------------------------------------------- #26 confirmed country
@pytest.mark.parametrize(
    "choice, in_india, expect",
    [
        ("GB", True, "GB"),
        ("US", True, "US"),
        ("IN", False, "IN"),
        ("AU", False, "AU"),
        ("other", True, None),
        ("XX", True, None),
        (None, True, "IN"),
        (None, False, None),
        ("", True, "IN"),
    ],
)
def test_the_confirmed_country_wins_and_other_means_no_number(login, owner, choice, in_india, expect):
    owner.execute("UPDATE mb.patients SET in_india = %s WHERE id = %s", (in_india, P["asha"]))
    asha = login("asha")
    body = {"question": CHEST, "language": "en", **({"country": choice} if choice is not None else {})}
    for lang in ("en", "te", "hi"):
        r = asha.post("/api/v2/patient/ask", {**body, "language": lang}).json()
        assert r["kind"] == "emergency" and r["emergency_country"] == expect and r["answer"] == emergency.emergency_text(expect, lang)
        if expect is None:
            assert not re.search(r"\d", r["answer"]), r["answer"]
    e = asha.get(f"/api/v2/patient/emergency?country={choice or ''}").json()
    assert e == {"country": expect, "numbers": emergency.numbers(expect)}
    lib = asha.post("/api/v2/patient/ask", {**body, "question": "What causes chest pain?"}).json()
    assert lib["answer"].split("\n")[0] == emergency.topic_note(expect, "en")


def test_india_usa_and_uk_numbers_come_from_the_v111_table():
    assert emergency.numbers("IN")[:2] == ["112", "108"]
    assert emergency.numbers("US")[0] == "911"
    assert emergency.numbers("GB")[:2] == ["999", "112"]
    assert emergency.confirmed("other", True) is None and emergency.confirmed(None, True) == "IN" and emergency.confirmed("US", False) == "US"


def test_emergency_table_is_byte_identical_to_v111():
    import subprocess

    v111 = subprocess.run(["git", "show", "v1.1.1:data/emergency.json"], cwd=REPO_ROOT, capture_output=True, check=False)
    if v111.returncode != 0:  # a shallow CI checkout has no tags: compare with the recorded hash of v1.1.1's file
        import hashlib

        assert hashlib.sha256(emergency.TABLE_PATH.read_bytes()).hexdigest() == V111_EMERGENCY_SHA256
    else:
        assert emergency.TABLE_PATH.read_bytes() == v111.stdout


# sha256 of `git show v1.1.1:data/emergency.json` (tag v1.1.1 = main 8dfa2d1)
V111_EMERGENCY_SHA256 = "d6c6604b192a000936b38be94a516d6b5a01fbfb0abb43529757c6f5b2f5b995"


# ---------------------------------------------------------------- #24 nothing personal leaves
@pytest.mark.parametrize("retriever", ["faiss", "keyword"])
def test_follow_ups_and_countries_open_no_outbound_connection(login, monkeypatch, no_outbound, retriever):  # noqa: F811
    monkeypatch.setenv("SAAS_ASSISTANT_RETRIEVER", retriever)
    asha = login("asha")
    for body in (
        {"question": "What are its symptoms?", "history": ["What is diabetes?"]},
        {"question": "How is it treated?", "history": ["What is a migraine?", "What is fever?"], "country": "GB"},
        {"question": "What does it mean?", "history": ["My HbA1c is 7.2, is that bad?"]},
        {"question": CHEST, "country": "US"},
        {"question": "What causes chest pain?", "country": "other"},
        {"question": "దాని లక్షణాలు ఏమిటి?", "language": "te", "history": ["జ్వరం అంటే ఏమిటి?"]},
    ):
        assert asha.post("/api/v2/patient/ask", {"language": "en", **body}).status_code == 200, body
    assert asha.get("/api/v2/patient/emergency?country=GB").status_code == 200
    assert no_outbound == [], no_outbound


def test_the_ask_request_takes_no_report_values_and_gemini_is_absent():
    fields = set(patient_mod.AskIn.model_fields)
    assert fields == {"question", "language", "country", "history"}, fields
    # v1.1.1's hosted "context" (saved values sent to an AI server) does not exist in the SaaS request
    assert patient_mod.AskIn(question="What is fever?", context={"results": [{"test": "HbA1c", "value": "7.2"}]}).model_dump() == {
        "question": "What is fever?",
        "language": "en",
        "country": None,
        "history": [],
    }
    reqs = (REPO_ROOT / "requirements-saas.txt").read_text(encoding="utf-8").lower()
    assert "gemini" not in reqs and "google-generativeai" not in reqs and "google-genai" not in reqs
    for rel in ("backend/medbridge/saas/patient.py", "backend/medbridge/saas/ask_library.py", "backend/medbridge/saas/emergency.py"):
        assert "gemini" not in (REPO_ROOT / rel).read_text(encoding="utf-8").lower(), rel
