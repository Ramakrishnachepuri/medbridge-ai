"""Post-generation checks on the model's answer: citations, numbers, forbidden advice, sections."""

import json

from .helpers import FakeProvider, ProviderPool, client, first_source_sentence

Q = {"question": "What is cholesterol?", "language": "en"}
CTX = {"results": [{"test": "LDL Cholesterol", "value": 162, "unit": "mg/dL", "range": "0-100"}]}


def reply(general, data=None, clar=False):
    return lambda s, m, j: json.dumps({"general": general(m) if callable(general) else general, "from_your_data": data, "needs_clarification": clar}) if j else "cholesterol"


def ask(fake, body=Q):
    return client(ProviderPool([fake])).post("/api/v1/chat", json=body).json()


def test_supported_sentence_kept_and_cited():
    d = ask(FakeProvider())
    assert d["mode"] == "llm" and len(d["citations"]) == 1 and d["sections"]["general"].endswith("[1]")


def test_invalid_citation_removed():
    d = ask(FakeProvider(reply=reply(lambda m: f"{first_source_sentence(m)} [1] Cholesterol is made of gold. [9]")))
    assert "gold" not in d["answer"] and d["mode"] == "llm"


def test_uncited_claim_removed():
    d = ask(FakeProvider(reply=reply(lambda m: f"{first_source_sentence(m)} [1] Mangoes cure high cholesterol.")))
    assert "Mangoes" not in d["answer"]


def test_fabricated_number_removed():
    d = ask(FakeProvider(reply=reply(lambda m: f"{first_source_sentence(m)} [1] A normal level is 437 units. [1]")))
    assert "437" not in d["answer"]


def test_forbidden_advice_removed():
    d = ask(FakeProvider(reply=reply(lambda m: f"{first_source_sentence(m)} [1] You should stop taking your statin tablets. [1]")))
    assert "stop taking" not in d["answer"]


def test_nothing_supported_falls_back():
    d = ask(FakeProvider(reply=reply("Cholesterol is caused by eating moon rocks. [1]")))
    assert d["mode"] == "fallback" and "source check" in d["notice"] and d["citations"]


def test_not_found_reply_on_a_matched_topic_gives_the_medlineplus_summary():
    # Changed 2026-12-09 (was: mode "llm", no citation, "could not find"): "What is cholesterol?" matches a
    # MedlinePlus topic, so a NOT_FOUND from the model now gives that topic's summary, cited and labelled.
    d = ask(FakeProvider(reply=reply("NOT_FOUND")))
    assert d["mode"] == "fallback" and d["provider"] == "medlineplus-retrieval"
    assert d["citations"] and "medlineplus.gov" in d["citations"][0]["url"] and "cholesterol" in d["citations"][0]["title"].lower()
    assert d["answer"].strip() and "could not find" not in d["answer"]
    assert "could not answer this from the pages" in d["notice"]


def test_clarifying_question_allowed():
    d = ask(FakeProvider(reply=reply("Which test on your report do you mean?", clar=True)))
    assert d["mode"] == "llm" and d["answer"].startswith("Which test")


def test_telugu_answer_structural_checks():
    def gen(m):
        return "కొలెస్ట్రాల్ (cholesterol) అనేది మీ శరీరంలోని కణాల్లో ఉండే మైనం లాంటి పదార్థం. [1] దీని స్థాయి 999 ఉండాలి. [1] ఇది బంగారం. [7]"

    d = ask(FakeProvider(reply=reply(gen)), {"question": "కొలెస్ట్రాల్ అంటే ఏమిటి?", "language": "te"})
    assert d["mode"] == "llm" and "మైనం" in d["answer"]
    assert "999" not in d["answer"] and "బంగారం" not in d["answer"]
    assert d["citations"] and d["language"] == "te"


def test_from_your_data_numbers_must_come_from_user_data():
    groq = FakeProvider(
        "groq", "g", private_ok=True, reply=reply(lambda m: f"{first_source_sentence(m)} [1]", data="Your LDL is 162 mg/dL, above the report's range of 0-100. Your HDL is 35.")
    )
    d = ask(groq, {"question": "What is LDL?", "context": CTX})
    assert "162" in d["sections"]["from_your_data"] and "35" not in d["sections"]["from_your_data"]


def test_from_your_data_null_without_context():
    d = ask(FakeProvider(reply=reply(lambda m: f"{first_source_sentence(m)} [1]", data="Your LDL is 162.")))
    assert d["sections"]["from_your_data"] is None


def test_citations_only_to_retrieved_pages():
    fake = FakeProvider()
    d = ask(fake)
    content = fake.calls[-1]["messages"][-1]["content"]
    for c in d["citations"]:
        assert c["title"] in content


def test_emergency_topic_note_added_for_educational_question():
    from medbridge.hosted.emergency import topic_note

    d = ask(FakeProvider(), {"question": "What is a heart attack?"})
    assert d["mode"] in ("llm", "fallback") and d["sections"]["general"].startswith(topic_note(None, "en"))
    d = ask(FakeProvider(), {"question": "What is a heart attack?", "country": "US"})
    assert d["mode"] in ("llm", "fallback") and "911" in d["sections"]["general"]
