"""Follow-ups beyond the third question, inside and beyond the history window (last 6 messages).

Regression for the live finding of 2026-12-09: the 4th turn "and for my mother?" came back NOT_FOUND.
A vague follow-up, including one about another person that gives no new facts, is now:
* searched as the conversation's topic (plus "who should get tested" when it names a person), so the
  general who-should-be-tested passage is among the sources;
* sent to the model with <follow_up_of> naming the earlier question, and rule 9 in the system prompt
  (answer the earlier topic in general terms; never guess about that person's health);
* if the model still says NOT_FOUND, answered from those sources (English) or the topic's cited
  summary (Telugu/Hindi), never "not in my sources".
Beyond the window the frontend sends only the last 6 messages; the topic is then taken from the last
answer (see test_context_language.py). Synthetic questions only.
"""

import json
import re

import pytest

from .helpers import FakeProvider, ProviderPool, client

A1C = "Hemoglobin A1C (HbA1c) Test"
WHO_SECTION = "Why do I need an A1C test?"

CHAINS = {
    "en": ["What is HbA1c?", "what is the normal range?", "how often should it be checked?", "and for my mother?", "what about my father?", "and for him?", "and for her too?"],
    "te": ["HbA1c అంటే ఏమిటి?", "నార్మల్ రేంజ్ ఎంత?", "ఎంత తరచుగా చేయించాలి?", "మరి మా అమ్మకి?", "మా నాన్నకి?", "ఆయనకి కూడానా?", "ఆమెకి?"],
    "hi": ["HbA1c क्या है?", "इसकी नॉर्मल रेंज क्या है?", "यह कितनी बार कराना चाहिए?", "और मेरी माँ के लिए?", "मेरे पापा के लिए?", "और उनके लिए?", "मेरी बहन के लिए?"],
}
REWRITE = {  # what the query-rewrite model returns for the Telugu/Hindi questions
    "HbA1c అంటే ఏమిటి?": "what is hemoglobin a1c test",
    "HbA1c क्या है?": "what is hemoglobin a1c test",
    "నార్మల్ రేంజ్ ఎంత?": "what is the normal range",
    "इसकी नॉर्मल रेंज क्या है?": "what is its normal range",
    "ఎంత తరచుగా చేయించాలి?": "how often should it be done",
    "यह कितनी बार कराना चाहिए?": "how often should it be done",
}
GENERAL = {
    # as the prompt asks, the test name stays in English letters
    "te": "మీ వయస్సు, రిస్క్ ఆధారంగా HbA1c పరీక్ష ఎంత తరచుగా చేయించాలో మీ డాక్టర్ చెబుతారు. [1]",
    "hi": "आपकी उम्र और जोखिम के आधार पर डॉक्टर बताएँगे कि HbA1c टेस्ट कितनी बार कराना है। [1]",
}

# v1.1.1: production answers with Groq only (MB_DISABLE_GEMINI defaults to true), and a follow-up
# such as "and for my mother?" is a first-person statement, so it is private (never Gemini). The
# mocked model is therefore Groq (private lane allowed), as in production.
GROQ = {"name": "groq", "model": "fake-model", "private_ok": True}


def sources_of(call) -> str:
    return call["messages"][-1]["content"].split("<user_question>")[0]


def titles(call) -> list[str]:
    return re.findall(r"^\[\d+\] (.+?) - ", sources_of(call), re.M)


def make_model(lang, not_found_from_turn=None):
    state = {"n": 0}

    def reply(system, messages, json_mode):
        if not json_mode:
            q = re.search(r"<user_question>(.*)</user_question>", messages[-1]["content"], re.S).group(1)
            return REWRITE.get(q, "and for that person")
        state["n"] += 1
        if not_found_from_turn and state["n"] >= not_found_from_turn:
            general = "NOT_FOUND"
        elif lang == "en":  # English sentences must be supported by the cited passage: quote it
            first = re.search(r"\[1\][^\n]*\n(.+?)(?:\n|$)", messages[-1]["content"]).group(1)
            general = re.split(r"(?<=[.!?])\s+", first.strip())[0] + " [1]"
        else:
            general = GENERAL[lang]
        return json.dumps({"general": general, "from_your_data": None, "needs_clarification": False})

    return reply


def run_chain(lang, fake, turns):
    c = client(ProviderPool([fake]), mb_private_no_llm=False)  # LLM follow-up path (opt-in; default: no model for private turns)
    history: list[dict] = []
    out = []
    for q in CHAINS[lang][:turns]:
        r = c.post("/api/v1/chat", json={"question": q, "language": lang, "history": history[-6:]})
        assert r.status_code == 200
        d = r.json()
        out.append((q, d, fake.calls[-1]))
        history += [{"role": "user", "content": q}, {"role": "assistant", "content": d["answer"]}]
    return out


@pytest.mark.parametrize("lang", ["en", "te", "hi"])
@pytest.mark.parametrize("turns", [4, 5, 7], ids=["4-turns", "5-turns", "7-turns-beyond-window"])
def test_person_follow_ups_answer_from_the_topic_with_a_citation(lang, turns):
    fake = FakeProvider(**GROQ, reply=make_model(lang))
    results = run_chain(lang, fake, turns)
    for i, (q, d, call) in enumerate(results):
        assert d["mode"] == "llm", (i + 1, q, d)
        assert d["citations"] and d["citations"][0]["title"] == A1C, (i + 1, q)
        assert titles(call)[0] == A1C, (i + 1, q, titles(call))
        if i >= 3:  # the person follow-ups
            msg = call["messages"][-1]["content"]
            assert "<follow_up_of>" in msg and "a1c" in msg.split("<follow_up_of>")[1].split("</follow_up_of>")[0].lower(), (i + 1, q)
            assert WHO_SECTION in sources_of(call), (i + 1, q)
            assert "9. A short follow-up" in call["system"]
            assert len(call["messages"]) - 1 == min(6, 2 * i)  # history sent: at most the last 6 messages


@pytest.mark.parametrize("lang", ["en", "te", "hi"])
def test_not_found_on_a_follow_up_is_answered_from_the_sources_not_not_in_sources(lang):
    # the live failure: the model said NOT_FOUND from the 4th turn on
    fake = FakeProvider(**GROQ, reply=make_model(lang, not_found_from_turn=4))
    for i, (q, d, _) in enumerate(run_chain(lang, fake, 6)):
        assert d["citations"] and d["citations"][0]["title"] == A1C, (i + 1, q, d)
        assert d["answer"].strip()
        if i >= 3:
            assert d["mode"] == "fallback" and d["provider"] == "medlineplus-retrieval"
            assert "not in my" not in d["answer"].lower()
            if lang == "en":
                assert "tested" in d["answer"]  # the who-should-be-tested guidance, not the definition


def test_follow_up_answers_never_diagnose_the_person():
    def reply(system, messages, json_mode):
        if not json_mode:
            return "and for my mother"
        return json.dumps(
            {
                "general": "Your mother has diabetes. [1] Your provider will tell you how often you should be tested based on your age and risk factors. [1]",
                "from_your_data": None,
                "needs_clarification": False,
            }
        )

    history = [{"role": "user", "content": "What is HbA1c?"}, {"role": "assistant", "content": "An A1C test shows average blood sugar [1]."}]
    d = client(ProviderPool([FakeProvider(**GROQ, reply=reply)])).post("/api/v1/chat", json={"question": "and for my mother?", "language": "en", "history": history}).json()
    assert "has diabetes" not in d["answer"] and "how often" in d["answer"]


def test_a_new_topic_after_a_person_follow_up_is_not_borrowed():
    fake = FakeProvider(**GROQ, reply=make_model("en"))
    history = [
        {"role": "user", "content": "What is HbA1c?"},
        {"role": "assistant", "content": "An A1C test shows average blood sugar [1]."},
        {"role": "user", "content": "and for my mother?"},
        {"role": "assistant", "content": "Your provider will tell you how often [1]."},
    ]
    client(ProviderPool([fake]), mb_private_no_llm=False).post("/api/v1/chat", json={"question": "What is LDL cholesterol?", "language": "en", "history": history})
    assert "LDL" in titles(fake.calls[-1])[0] and "<follow_up_of>" not in fake.calls[-1]["messages"][-1]["content"]
