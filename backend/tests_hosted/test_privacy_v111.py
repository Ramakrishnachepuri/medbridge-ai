"""v1.1.1 privacy: any first-person health statement is private (EN/TE/HI, with or without numbers),
the private lane never reaches Gemini, and report values never reach any model by default.
Synthetic sentences only."""

import pytest

from medbridge.hosted.chat import is_private
from medbridge.hosted.privacy import states_personal_health, states_personal_values
from medbridge.hosted.schemas import ChatRequest

from .helpers import FakeProvider, ProviderPool, client

PERSONAL = [
    # English, no numbers
    "I have diabetes and chest pain, can I eat mango?",
    "I am pregnant and have fever, is it dangerous?",
    "I'm diabetic, what should I eat?",
    "I've had thyroid problems for years",
    "My BP is always high, what can I do?",
    "my mother has thyroid, is it genetic?",
    "Can I take paracetamol with my metformin?",
    "im worried about my cholesterol",
    "Our son has asthma",
    # English, with numbers
    "my HbA1c is 8.2, is that bad?",
    "I am 45 and my sugar is 180",
    # Hinglish / Tenglish
    "mujhe sugar hai, kya khana chahiye?",
    "mera BP high rehta hai",
    "meri thyroid report normal hai kya",
    "naaku thyroid undi, emi tinali?",
    "nenu pregnant, fever vachindi",
    "naa sugar ekkuva undi",
    # Telugu script
    "నాకు షుగర్ ఉంది, ఏమి తినాలి?",
    "నేను గర్భవతిని, జ్వరం వచ్చింది",
    "నా బీపీ ఎక్కువగా ఉంది",
    "మా అమ్మకు థైరాయిడ్ ఉంది",
    "నా HbA1c 8.2 ఉంది",
    # Hindi script
    "मुझे बीपी है, क्या करूँ?",
    "मैं गर्भवती हूँ और बुखार है",
    "मेरा शुगर बढ़ा हुआ है",
    "मेरी माँ को थायराइड है",
    "हमारे बेटे को अस्थमा है",
    "मेरा HbA1c 8.2 है",
]

GENERAL = [
    "What is HbA1c?",
    "Can pregnant women take paracetamol?",
    "What is a normal range for TSH?",
    "What are the symptoms of thyroid problems?",
    "How can we prevent dengue?",
    "Is sugar bad for diabetics?",
    "what is the main cause of anemia",
    "HbA1c ante enti?",
    "sugar kya hai",
    "HbA1c అంటే ఏమిటి?",
    "థైరాయిడ్ లక్షణాలు ఏమిటి?",
    "कोलेस्ट्रॉल क्या है?",
    "थायराइड टेस्ट क्या है?",
    "नाना को शुगर है तो क्या खाना चाहिए?",
]


@pytest.mark.parametrize("text", PERSONAL)
def test_first_person_health_statements_are_private(text):
    assert states_personal_health(text)
    assert is_private(ChatRequest(question=text))


@pytest.mark.parametrize("text", GENERAL)
def test_general_questions_are_not_private(text):
    assert not states_personal_health(text)
    assert not is_private(ChatRequest(question=text))


def test_a_personal_statement_in_an_earlier_user_turn_makes_the_follow_up_private():
    req = ChatRequest(question="what should I avoid?", history=[{"role": "user", "content": "నాకు షుగర్ ఉంది"}, {"role": "assistant", "content": "Diabetes is ... [1]"}])
    assert is_private(req)
    req = ChatRequest(question="what foods help?", history=[{"role": "user", "content": "मुझे बीपी है"}])
    assert is_private(req)
    # an assistant answer that only uses "you" is not a first-person statement of the user
    req = ChatRequest(question="What is HDL?", history=[{"role": "user", "content": "What is LDL?"}, {"role": "assistant", "content": "LDL is a type of cholesterol. [1]"}])
    assert not is_private(req)


def test_values_classifier_is_unchanged_for_numbers():
    assert states_personal_values("my HbA1c is 8.2, is that bad?")
    assert not states_personal_values("I have diabetes, can I eat mango?")  # no number: private, but not "values"


@pytest.mark.parametrize(
    "lang,q",
    [
        ("en", PERSONAL[0]),
        ("en", PERSONAL[1]),
        ("te", "నాకు షుగర్ ఉంది, ఏమి తినాలి?"),
        ("te", "naaku thyroid undi, emi tinali?"),
        ("hi", "मुझे बीपी है, क्या करूँ?"),
        ("hi", "mujhe sugar hai, kya khana chahiye?"),
    ],
)
def test_private_lane_never_reaches_gemini_even_when_gemini_is_in_the_pool(lang, q):
    gem = FakeProvider("gemini", "m1")
    groq = FakeProvider("groq", "g", private_ok=True)
    r = client(ProviderPool([gem, groq])).post("/api/v1/chat", json={"question": q, "language": lang})
    assert r.status_code == 200 and r.json()["answer"].strip()
    assert gem.calls == []
    assert 'private;desc="1"' in r.headers["server-timing"] or r.json()["mode"] == "emergency"


@pytest.mark.parametrize("lang,q", [("en", PERSONAL[1]), ("te", "నాకు షుగర్ ఉంది, ఏమి తినాలి?"), ("hi", "मुझे बीपी है, क्या करूँ?")])
def test_private_statement_with_only_gemini_available_gets_retrieval_never_gemini(lang, q):
    gem = FakeProvider("gemini", "m1")
    r = client(ProviderPool([gem])).post("/api/v1/chat", json={"question": q, "language": lang})
    d = r.json()
    assert r.status_code == 200 and d["answer"].strip() and gem.calls == []
    assert d["mode"] in ("fallback", "emergency")


def test_general_question_still_uses_the_model():
    groq = FakeProvider("groq", "g", private_ok=True)
    d = client(ProviderPool([groq])).post("/api/v1/chat", json={"question": "What is cholesterol?"}).json()
    assert d["mode"] == "llm" and len(groq.calls) == 1
