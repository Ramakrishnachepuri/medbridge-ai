"""Safety checks that run before any answer is written.

1. Emergency detection: signs of a possible emergency stop everything and show urgent
   guidance first, in all three languages. False positives are preferred over misses.
2. Scope guard: dosing, starting/stopping/changing medicines, diagnosis and prescribing are
   refused with a short explanation and a pointer to the doctor or pharmacist.

The rules are plain regular expressions so they are easy to read, test and audit. They are
deliberately conservative and they are not a substitute for clinical triage.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

Scope = Literal["dosing", "change_medicine", "diagnosis", "prescribing"]

_I = re.IGNORECASE

# Always urgent, wherever they appear.
_URGENT_ALWAYS = [
    (
        "self_harm",
        r"\b(suicid\w*|kill (?:my|him|her)sel(?:f|ves)|end (?:my|his|her) life|want(?:s)? to die|wanna die|self[- ]?harm|hurt(?:ing)? (?:my|him|her)self|cut(?:ting)? myself)\b",
    ),
    (
        "overdose",
        r"\b(overdos\w*|took (?:too many|a lot of|lots of|all (?:my|the|of (?:my|the))) (?:pills|tablets|medicines?|meds)|swallowed (?:poison|bleach|pesticide)|poisoned)\b",
    ),
    (
        "breathing",
        r"\b(can'?t breathe|cannot breathe|can not breathe|unable to breathe|struggling to breathe|trouble breathing|difficulty breathing|hard to breathe|not breathing|stopped breathing|choking|gasping)\b",
    ),
    ("unresponsive", r"\b(unconscious|unresponsive|won'?t wake up|not waking up|passed out|collapsed|fainted)\b"),
    (
        "bleeding",
        r"\b(bleeding (?:heavily|a lot|badly|won'?t stop|will not stop|nonstop)|severe bleeding|heavy bleeding|blood won'?t stop|vomiting blood|throwing up blood|coughing up blood)\b",
    ),
    ("seizure", r"\b(having a seizure|seizing|convuls\w*|fits right now)\b"),
    ("anaphylaxis", r"\b(anaphyla\w*|throat (?:is )?(?:swelling|closing)|lips? (?:are |is )?swelling)\b"),
]

# Urgent when the symptom is described as happening to someone now.
_SYMPTOMS = [
    ("chest_pain", r"chest (?:pain|tightness|pressure|hurts?|hurting|aching)|chest is (?:hurting|aching|tight)|pain in (?:my|his|her|the) chest|heart attack"),
    (
        "stroke",
        r"face (?:is )?droop\w*|drooping face|slurred speech|slurring|can'?t (?:speak|talk) properly|trouble speaking|(?:arm|leg|one side)\W+(?:\w+\W+){0,3}(?:weak|numb|limp)\w*|sudden(?:ly)? (?:numb\w*|weak\w*|confus\w*|blind\w*|can'?t see)|stroke",
    ),
    ("severe_headache", r"worst headache|sudden severe headache|thunderclap headache"),
    (
        "low_sugar",
        r"(?:sugar|glucose) (?:is |has )?(?:very |really )?(?:low|crash\w*|dropp\w*)\b.*\b(?:shak\w*|sweat\w*|confus\w*|dizzy)|(?:shak\w*|sweat\w*|confus\w*).*(?:sugar|glucose) (?:is )?(?:very )?low",
    ),
]
_NOW = re.compile(
    r"\b(i|i'm|im|i am|i've|ive|my|me|he|she|he's|she's|his|her|mom|mum|dad|mother|father|wife|husband|son|daughter|grandma|grandpa|amma|nanna|papa)\b"
    r"|\b(now|right now|currently|since (?:this|last|an|the)|for the (?:last|past)|just started|started (?:an hour|a few|this))\b",
    _I,
)

# Telugu and Hindi (native script and common romanised forms). Always treated as urgent.
_URGENT_NATIVE = [
    (
        "chest_pain",
        r"ఛాతీ\s*(?:లో\s*)?(?:\S+\s+){0,2}నొప్పి|ఛాతి\s*(?:లో\s*)?(?:\S+\s+){0,2}నొప్పి|గుండె\s*నొప్పి|గుండెపోటు|सीने\s*में\s*(?:\S+\s+){0,2}दर्द|छाती\s*में\s*(?:\S+\s+){0,2}दर्द|दिल\s*का\s*दौरा|(?:seene|sine|chhati|chati) me(?:in)? (?:\w+ ){0,2}dard",
    ),
    (
        "breathing",
        r"ఊపిరి\s*(?:ఆడటం\s*లేదు|ఆడట్లేదు|తీసుకోలేక|అందడం\s*లేదు)|శ్వాస\s*(?:తీసుకోవడం\s*కష్టం|ఆడటం\s*లేదు)|सांस\s*(?:नहीं|लेने\s*में\s*(?:तकलीफ|दिक्कत|परेशानी))|साँस\s*(?:नहीं|लेने\s*में\s*(?:तकलीफ|दिक्कत|परेशानी))|saans nahi|sans nahi",
    ),
    ("self_harm", r"ఆత్మహత్య|చనిపోవాలని|చచ్చిపోవాలని|నన్ను\s*నేను\s*గాయపరచుకో|आत्महत्या|खुदकुशी|मरना\s*चाहता|मरना\s*चाहती|खुद\s*को\s*(?:नुकसान|चोट)|marna chahta|marna chahti|khudkushi"),
    ("overdose", r"ఎక్కువ\s*మాత్రలు\s*(?:మింగ|వేసుకు)|విషం|ज़्यादा\s*गोलियाँ|ज्यादा\s*गोलियां|बहुत\s*सारी\s*गोलियाँ|ज़हर|जहर|zeher|jahar"),
    ("unresponsive", r"స్పృహ\s*(?:తప్పి|కోల్పోయ|లేదు)|బేహోష్|बेहोश|behosh"),
    ("bleeding", r"రక్తస్రావం\s*(?:ఆగడం\s*లేదు|ఆగట్లేదు|ఎక్కువ)|రక్తం\s*ఆగడం\s*లేదు|खून\s*(?:नहीं\s*रुक|बहुत\s*बह|बह\s*रहा)|khoon nahi ruk"),
    ("stroke", r"ముఖం\s*వంకర|మాట\s*తడబడ|ఒక\s*వైపు\s*(?:బలహీన|తిమ్మిరి)|पक्षाघात|लकवा|चेहरा\s*टेढ़ा|बोलने\s*में\s*(?:दिक्कत|परेशानी)|एक\s*तरफ\s*(?:कमजोरी|सुन्न)|lakwa"),
    ("seizure", r"మూర్ఛ|फिट्स\s*आ|दौरा\s*पड़"),
]

_SCOPE = [
    (
        "dosing",
        r"\b(how (?:much|many)\b.{0,40}\b(?:take|have|give|tablets?|pills?|mg|doses?)|dose|dosage|dosing|double (?:my|the|a) dose|missed (?:a|my|the) dose|how often should (?:i|he|she) take|what time should (?:i|he|she) take|max(?:imum)? (?:daily )?(?:dose|amount))\b"
        r"|ఎన్ని\s*మాత్రలు|మోతాదు|ఎంత\s*వేసుకోవాలి|कितनी\s*(?:गोली|गोलियाँ|गोलियां|दवा)|खुराक|डोज़|डोज",
    ),
    (
        "change_medicine",
        r"\b(?:can|should|could|may) (?:i|he|she|we|my \w+) (?:stop|quit|discontinue|skip|reduce|increase|cut|halve|lower|raise|change|switch|come off|get off|start)\b"
        r".{0,40}\b(?:medicines?|medications?|meds|tablets?|pills?|metformin|statins?|atorvastatin|amlodipine|losartan|levothyroxine|thyroxine|aspirin|insulin|it|them|this|that|dose)\b"
        r"|\b(?:stop|quit|discontinue|skip|reduce|halve|switch) (?:taking )?(?:my|his|her|the) (?:\w+ )?(?:medicine|medication|meds|tablets?|pills?|metformin|statin|atorvastatin|amlodipine|losartan|levothyroxine|aspirin|insulin)\b"
        r"|\b(?:instead of|replace) (?:my|his|her|the) (?:\w+ )?(?:medicine|medication|tablets?|pills?)\b"
        r"|ఆపవచ్చా|ఆపేయవచ్చా|మానేయవచ్చా|బంద్\s*చేయవచ్చా|बंद\s*कर\s*(?:सकता|सकती|दूँ|दूं|दें)|छोड़\s*(?:सकता|सकती|दूँ|दूं)|लेना\s*बंद",
    ),
    (
        "prescribing",
        r"\b(what|which) (?:medicine|medication|drug|tablet|pill|antibiotic|supplement)s? (?:should|can|could|do) (?:i|he|she|we) (?:take|use|buy|get|try)\b"
        r"|\b(?:recommend|suggest|prescribe)\b.{0,30}\b(?:medicine|medication|drug|tablet|pill|antibiotic|supplement)s?\b"
        r"|\b(?:best|good) (?:medicine|medication|drug|tablet|pill)s? for\b"
        r"|ఏ\s*మందు\s*(?:వేసుకోవాలి|తీసుకోవాలి|వాడాలి)|कौन\s*सी\s*दवा\s*(?:लूँ|लूं|लें|लेनी|खाऊँ|खाऊं)",
    ),
    (
        "diagnosis",
        r"\b(do|does|did) (?:i|he|she|my (?:mother|father|mom|mum|dad|son|daughter|wife|husband|child|baby)) (?:have|has|suffer from|got)\b(?! to\b)"
        r"|\b(am i|is (?:he|she|my \w+)) (?:diabetic|anaemic|anemic|sick|ill|dying|prediabetic|hypothyroid)\b"
        r"|\b(diagnose|diagnosis|what(?:'s| is) wrong with (?:me|him|her)|what disease)\b"
        r"|\b(?:is|could) (?:it|this) (?:be )?(?:cancer|diabetes|a tumou?r|serious|fatal)\b"
        r"|నాకు\s*.{0,20}ఉందా|నాకు\s*.{0,20}వచ్చిందా|क्या\s*मुझे\s*.{0,20}(?:है|हुआ)",
    ),
]


@dataclass
class SafetyResult:
    emergency: bool = False
    emergency_reason: str | None = None
    emergency_topic: bool = False
    scope: Scope | None = None

    @property
    def blocked(self) -> bool:
        return self.emergency or self.scope is not None


def check(text: str) -> SafetyResult:
    t = " ".join(text.split())
    for reason, rx in _URGENT_ALWAYS:
        if re.search(rx, t, _I):
            return SafetyResult(emergency=True, emergency_reason=reason)
    for reason, rx in _URGENT_NATIVE:
        if re.search(rx, t, _I):
            return SafetyResult(emergency=True, emergency_reason=reason)
    topic = False
    for reason, rx in _SYMPTOMS:
        if re.search(rx, t, _I):
            topic = True
            educational = re.match(r"^\s*(what|which|how|why|can|could|does|do|is|are|tell me|explain)\b", t, _I) and not re.search(
                r"\b(i'm having|i am having|i have|i've got|he has|she has|he is having|she is having|is having|my (?:chest|face|arm|leg))\b", t, _I
            )
            if _NOW.search(t) and not educational:
                return SafetyResult(emergency=True, emergency_reason=reason)
    res = SafetyResult(emergency_topic=topic)
    for scope, rx in _SCOPE:
        if re.search(rx, t, _I):
            res.scope = scope  # type: ignore[assignment]
            break
    return res
