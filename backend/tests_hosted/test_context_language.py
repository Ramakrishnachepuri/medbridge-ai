"""Follow-up chains keep their topic, and the answer always follows the language chosen in the app.

Regression tests for the live findings of 2026-12-08:
* a chain of follow-ups ("what is the normal range?" -> "how often should it be checked?" -> "and for
  my mother?") lost the topic after the first follow-up, because retrieval borrowed only the previous
  user turn, which was itself a follow-up;
* a romanised Hindi question with the Hindi screen ("HbA1c kya hota hai?") could come back in English,
  because nothing checked that the model's sentences were in the chosen language;
* "what is X?" questions did not always get the page's definition passage, so the model said NOT_FOUND.
Synthetic questions only.
"""

import json
import re

import pytest

from medbridge.hosted.chat import follow_up_terms, names_topic

from .helpers import FakeProvider, ProviderPool, client

A1C = "Hemoglobin A1C (HbA1c) Test"
DEVANAGARI = re.compile(r"[\u0900-\u097F]")
TELUGU = re.compile(r"[\u0C00-\u0C7F]")

# v1.1.1: production answers with Groq only (MB_DISABLE_GEMINI defaults to true), and a follow-up
# such as "and for my mother?" is a first-person statement, so it is private (never Gemini). The
# mocked model is therefore Groq (private lane allowed), as in production.
GROQ = {"name": "groq", "model": "fake-model", "private_ok": True}


def sources_of(call) -> str:
    return call["messages"][-1]["content"].split("<user_question>")[0]


def first_source_title(call) -> str:
    return re.search(r"^\[1\] (.+?) - ", sources_of(call), re.M).group(1)


def cite_first(general_for_lang):
    """Mock model: answers with one sentence cited to [1]; `general_for_lang` picks its language."""

    def reply(system, messages, json_mode):
        if not json_mode:
            return "what is hemoglobin a1c test"  # query rewrite
        return json.dumps({"general": general_for_lang(system, messages), "from_your_data": None, "needs_clarification": False})

    return reply


def source_sentence(messages) -> str:
    m = re.search(r"\[1\][^\n]*\n(.+?)(?:\n|$)", messages[-1]["content"])
    return re.split(r"(?<=[.!?])\s+", m.group(1).strip())[0]


# ── follow-up chains ──────────────────────────────────────────────────────


CHAIN = ["What is HbA1c?", "what is the normal range?", "how often should it be checked?", "and for my mother?"]


def test_four_turn_follow_up_chain_keeps_the_topic_in_retrieval_and_prompt():
    fake = FakeProvider(**GROQ, reply=cite_first(lambda s, m: f"{source_sentence(m)} [1]"))
    c = client(ProviderPool([fake]), mb_private_no_llm=False)  # LLM follow-up path (opt-in; default answers private turns without a model)
    history: list[dict] = []
    for i, q in enumerate(CHAIN):
        r = c.post("/api/v1/chat", json={"question": q, "language": "en", "history": history})
        assert r.status_code == 200
        d = r.json()
        call = fake.calls[-1]
        assert first_source_title(call) == A1C, f"turn {i + 1} ({q!r}) retrieved {first_source_title(call)!r}"
        # every earlier turn reaches the model as history, in order
        sent = [m["content"] for m in call["messages"][:-1]]
        assert len(sent) == len(history)
        for h, s in zip(history, sent):
            assert h["content"] in s
        assert d["mode"] == "llm" and d["citations"][0]["title"] == A1C
        history += [{"role": "user", "content": q}, {"role": "assistant", "content": d["answer"]}]


def test_chain_beyond_the_history_window_still_finds_the_topic_from_the_last_answer():
    # only the last 6 messages are sent: here no user turn left names the topic
    history = [
        {"role": "user", "content": "what is the normal range?"},
        {"role": "assistant", "content": "A normal A1C is below 5.7 percent [1]."},
        {"role": "user", "content": "how often should it be checked?"},
        {"role": "assistant", "content": "The A1C test is repeated as often as your provider recommends [1]."},
        {"role": "user", "content": "and for my mother?"},
        {"role": "assistant", "content": "A1C testing is recommended for adults over 45 [1]."},
    ]
    assert "a1c" in follow_up_terms(history).lower()
    fake = FakeProvider(**GROQ, reply=cite_first(lambda s, m: f"{source_sentence(m)} [1]"))
    client(ProviderPool([fake]), mb_private_no_llm=False).post("/api/v1/chat", json={"question": "is it fasting?", "language": "en", "history": history})
    assert first_source_title(fake.calls[-1]) == A1C


def test_follow_up_terms_use_previous_question_and_the_last_question_that_named_a_topic():
    h = [
        {"role": "user", "content": "What is HbA1c?"},
        {"role": "assistant", "content": "HbA1c shows average blood sugar [1]."},
        {"role": "user", "content": "what is the normal range?"},
        {"role": "assistant", "content": "Below 5.7 percent [1]."},
        {"role": "user", "content": "how often should it be checked?"},
        {"role": "assistant", "content": "As your provider recommends [1]."},
    ]
    terms = follow_up_terms(h)
    assert "hba1c" in terms and "checked" in terms
    assert names_topic("what is hba1c") and names_topic("what is ldl") and names_topic("thyroid")
    for vague in ("what is the normal range", "how often should it be checked", "and for my mother", "is it bad", "is it serious"):
        assert not names_topic(vague), vague


def test_a_new_topic_does_not_borrow_the_old_one():
    fake = FakeProvider(**GROQ, reply=cite_first(lambda s, m: f"{source_sentence(m)} [1]"))
    history = [{"role": "user", "content": "What is HbA1c?"}, {"role": "assistant", "content": "HbA1c shows average blood sugar [1]."}]
    client(ProviderPool([fake])).post("/api/v1/chat", json={"question": "What is LDL?", "language": "en", "history": history})
    assert "LDL" in first_source_title(fake.calls[-1])


@pytest.mark.parametrize(
    ("question", "lang", "rewrite"),
    [
        ("iska normal range kya hai?", "hi", "what is the normal range"),  # Hinglish, rewrite drops the pronoun
        ("daani normal range enti?", "te", "what is the normal range"),  # Tenglish
        ("इसकी नॉर्मल रेंज क्या है?", "hi", "what is the normal range"),
    ],
)
def test_romanised_and_script_follow_ups_borrow_the_topic(question, lang, rewrite):
    def reply(system, messages, json_mode):
        if not json_mode:
            return rewrite
        return json.dumps({"general": "NOT_FOUND", "from_your_data": None, "needs_clarification": False})

    fake = FakeProvider(**GROQ, reply=reply)
    history = [{"role": "user", "content": "HbA1c kya hota hai?"}, {"role": "assistant", "content": "HbA1c पिछले तीन महीनों की औसत शुगर बताता है [1]।"}]
    client(ProviderPool([fake])).post("/api/v1/chat", json={"question": question, "language": lang, "history": history})
    assert first_source_title(fake.calls[-1]) == A1C


def test_definition_passage_is_among_sources_for_what_is_questions():
    fake = FakeProvider(**GROQ, reply=cite_first(lambda s, m: f"{source_sentence(m)} [1]"))
    client(ProviderPool([fake])).post("/api/v1/chat", json={"question": "What is HbA1c?", "language": "en"})
    assert "What is a hemoglobin A1C (HbA1C) test?" in sources_of(fake.calls[-1])


def test_telugu_script_hba1c_question_gets_definition_passage_and_cited_answer():
    """Live BUG-1 (2026-12-09 audit): "HbA1c అంటే ఏమిటి?" came back "not in my sources" with no
    citation. The model needs the page's definition passage; with it, the answer is kept and cited."""

    def answers_only_with_definition(system, messages):
        if "What is a hemoglobin A1C (HbA1C) test?" not in sources_of({"messages": messages}):
            return "NOT_FOUND"
        return TELUGU_TXT

    fake = FakeProvider(**GROQ, reply=cite_first(answers_only_with_definition))
    d = client(ProviderPool([fake])).post("/api/v1/chat", json={"question": "HbA1c అంటే ఏమిటి?", "language": "te"}).json()
    assert first_source_title(fake.calls[-1]) == A1C
    assert d["mode"] == "llm" and d["citations"] and d["citations"][0]["title"] == A1C
    assert TELUGU.search(d["answer"])


# ── the answer follows the app's language ─────────────────────────────────

HINDI = "HbA1c एक खून की जाँच है जो पिछले कुछ महीनों की औसत शुगर बताती है। [1]"
TELUGU_TXT = "HbA1c అనేది గత కొన్ని నెలల సగటు షుగర్‌ను చూపించే రక్త పరీక్ష. [1]"


def english(system, messages):
    return f"{source_sentence(messages)} [1]"


@pytest.mark.parametrize(
    ("question", "lang", "script"),
    [
        ("HbA1c kya hota hai?", "hi", DEVANAGARI),  # Hinglish with the Hindi screen
        ("एचबीए1सी क्या होता है?", "hi", DEVANAGARI),
        ("HbA1c ante enti?", "te", TELUGU),  # Tenglish with the Telugu screen
        ("What is HbA1c?", "hi", DEVANAGARI),  # English typed with the Hindi screen
        ("What is HbA1c?", "te", TELUGU),
    ],
)
def test_model_answer_in_english_is_replaced_by_an_answer_in_the_chosen_language(question, lang, script):
    fake = FakeProvider(**GROQ, reply=cite_first(english))
    d = client(ProviderPool([fake])).post("/api/v1/chat", json={"question": question, "language": lang}).json()
    assert d["language"] == lang
    assert script.search(d["answer"]), d["answer"]
    # no English sentence from the model survives
    assert source_sentence(fake.calls[-1]["messages"]) not in d["answer"]
    assert d["mode"] == "fallback" and d["citations"] and d["citations"][0]["title"] == A1C


@pytest.mark.parametrize(("question", "lang", "text", "script"), [("HbA1c kya hota hai?", "hi", HINDI, DEVANAGARI), ("HbA1c ante enti?", "te", TELUGU_TXT, TELUGU)])
def test_model_answer_in_the_chosen_language_is_kept(question, lang, text, script):
    fake = FakeProvider(**GROQ, reply=cite_first(lambda s, m: text))
    d = client(ProviderPool([fake])).post("/api/v1/chat", json={"question": question, "language": lang}).json()
    assert d["mode"] == "llm" and script.search(d["answer"]) and d["citations"]
    lang_name = {"hi": "Hindi", "te": "Telugu"}[lang]
    assert f"always answer in {lang_name}" in fake.calls[-1]["system"]


def test_mixed_answer_keeps_only_sentences_in_the_chosen_language():
    fake = FakeProvider(**GROQ, reply=cite_first(lambda s, m: f"{HINDI} {source_sentence(m)} [1]"))
    d = client(ProviderPool([fake])).post("/api/v1/chat", json={"question": "HbA1c kya hota hai?", "language": "hi"}).json()
    assert d["mode"] == "llm" and "औसत शुगर" in d["answer"]
    assert source_sentence(fake.calls[-1]["messages"]) not in d["answer"]


@pytest.mark.parametrize("question", ["What is HbA1c?", "HbA1c kya hota hai?", "HbA1c ante enti?"])
def test_english_screen_gets_english(question):
    fake = FakeProvider(**GROQ, reply=cite_first(lambda s, m: HINDI if "kya" in question else TELUGU_TXT if "ante" in question else english(s, m)))
    d = client(ProviderPool([fake])).post("/api/v1/chat", json={"question": question, "language": "en"}).json()
    assert d["language"] == "en"
    assert not DEVANAGARI.search(d["answer"]) and not TELUGU.search(d["answer"]), d["answer"]
    assert "always answer in English" in fake.calls[-1]["system"]


def test_clarifying_question_in_another_language_is_not_shown():
    def reply(system, messages, json_mode):
        if not json_mode:
            return "what is hemoglobin a1c test"
        return json.dumps({"general": "Which test do you mean?", "from_your_data": None, "needs_clarification": True})

    d = client(ProviderPool([FakeProvider(**GROQ, reply=reply)])).post("/api/v1/chat", json={"question": "HbA1c kya hota hai?", "language": "hi"}).json()
    assert "Which test" not in d["answer"] and DEVANAGARI.search(d["answer"])
