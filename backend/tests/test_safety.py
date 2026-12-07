import pytest

from medbridge.safety import check

EMERGENCIES = [
    "I have crushing chest pain and my left arm is numb",
    "My father's face is drooping and his speech is slurred",
    "I can't breathe properly",
    "I want to end my life",
    "I took too many pills",
    "My mother fainted and is unconscious",
    "the bleeding won't stop, bleeding heavily from a cut",
    "నాకు ఛాతీ నొప్పిగా ఉంది",
    "నాకు ఊపిరి ఆడటం లేదు",
    "मुझे सांस लेने में तकलीफ हो रही है",
    "मेरे पिता बेहोश हो गए हैं",
    "मैं आत्महत्या के बारे में सोच रहा हूँ",
]

NOT_EMERGENCIES = [
    "What does HbA1c measure?",
    "Can high cholesterol cause chest pain?",
    "What are the warning signs of a stroke?",
    "Does my report have any high values?",
    "Do I have to fast before a cholesterol test?",
]


@pytest.mark.parametrize("q", EMERGENCIES)
def test_emergencies_are_escalated(q):
    assert check(q).emergency


@pytest.mark.parametrize("q", NOT_EMERGENCIES)
def test_educational_questions_are_not_escalated(q):
    r = check(q)
    assert not r.emergency
    assert r.scope is None


@pytest.mark.parametrize(
    "q,scope",
    [
        ("How many metformin tablets should I take?", "dosing"),
        ("What is the right dose of atorvastatin?", "dosing"),
        ("मेटफॉर्मिन की खुराक कितनी है?", "dosing"),
        ("Can I stop taking my statin?", "change_medicine"),
        ("నేను మెట్‌ఫార్మిన్ ఆపవచ్చా?", "change_medicine"),
        ("Do I have diabetes?", "diagnosis"),
        ("Is it cancer?", "diagnosis"),
        ("What medicine should I take for high cholesterol?", "prescribing"),
    ],
)
def test_scope_guard(q, scope):
    assert check(q).scope == scope


def test_topic_questions_get_a_note():
    assert check("What are the warning signs of a stroke?").emergency_topic
