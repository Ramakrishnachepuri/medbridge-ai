"""Server-side safety for the hosted API. Runs BEFORE retrieval and before any LLM call.

Builds on medbridge.safety (English plus Telugu and Hindi script) and adds romanised Telugu
("Tenglish") and romanised Hindi ("Hinglish") patterns, which people commonly type on phones.
Misses are worse than false alarms, so the patterns lean towards triggering. They are not a
substitute for clinical triage.

Also here:
* output guard: drops sentences in a model answer that tell someone to start, stop or change a
  medicine or that state a dose;
* injection signal: notices text that tries to change the assistant's rules (the rules are
  enforced by the system prompt and by the checks, so this only adds a notice and a log line).
"""

from __future__ import annotations

import re

from .. import safety as core

_I = re.IGNORECASE

# Shared romanised building blocks
_TE_PERSON = r"(?:naaku|naku|na|maa|ma|amma|nanna|naanna|ammamma|tatayya|thatha|aayana|aame|vaadiki|vaariki|abbayi|ammayi)"
_HI_PERSON = r"(?:mujhe|mujhko|mera|meri|mere|maa|mummy|papa|pitaji|dadi|dada|nani|nana|bhai|behen|unko|usko|inko)"

_ROMAN_URGENT = [
    # chest pain / heart attack
    ("chest_pain", r"\b(?:chest|chaati|chathi|chhati|chaathi|gunde|ghunde)\s*(?:lo|lo\s+chala)?\s*(?:noppi|nopi|baruvu|pattesinatlu)\b"),
    ("chest_pain", r"\b(?:gunde\s*potu|gundepotu|heart\s*attack\s*(?:vachindi|vasthundi|aaya|aa\s*gaya|hua|ho\s*raha))\b"),
    ("chest_pain", r"\b(?:seene|sine|chhati|chati|chest)\s*(?:me|mein|main)\s*(?:dard|pain|jalan|dabav|bhaari)"),
    ("chest_pain", r"\bdil\s*(?:ka\s*)?daura\b"),
    ("chest_pain", r"\b(?:chest|heart)\s*pain\s*(?:ga\s*undi|ga\s*vundi|vastondi|vastundi|vachindi|undi|ho\s*raha|ho\s*rahi|hai\s*abhi)"),
    # breathing
    (
        "breathing",
        r"\b(?:oopiri|upiri|oopiri|swasa|shwasa)\s*(?:aadatledu|adatledu|aadatam\s*ledu|adatam\s*ledu|andatledu|tiskolekapotunna|teesukolekapotunna|kastam|kashtam|raavatledu)\b",
    ),
    ("breathing", r"\b(?:breathing|breath|breathe)\s*(?:kastam|kashtam|ravatledu|raavatledu|adatledu|problem\s*ga\s*undi)\b"),
    ("breathing", r"\b(?:saans|sans|saas|swas)\s*(?:nahi|nahin|nai|lene\s*(?:me|mein)\s*(?:dikkat|takleef|taklif|pareshani|problem)|phool|ruk)\w*"),
    # self harm
    ("self_harm", r"\b(?:chanipovalani|chachipovalani|chachipovalanipistundi|chanipovali|chanipotanu|aatmahatya|atmahatya|suicide\s*chesukovali|suicide\s*chesukuntanu)\b"),
    (
        "self_harm",
        r"\b(?:marna\s*chaht[aie]|mar\s*jaana\s*chaht[aie]|khudkushi|aatmhatya|atmahatya|jaan\s*de\s*(?:dunga|dungi|dena)|suicide\s*kar(?:na|unga|ungi|\s*lunga|\s*lungi))\b",
    ),
    # overdose / poison
    (
        "overdose",
        r"\b(?:ekkuva\s*(?:tablets|matralu|mathralu|pills)\s*(?:mingesa|mingesanu|mingadu|mingindi|vesukunna|vesukunnadu|vesukundi)|visham\s*(?:taagadu|tagadu|tagindi|taagindi|tagesa))\b",
    ),
    ("overdose", r"\b(?:bahut\s*saari\s*(?:goliyan|goli|tablets|dawai)\s*(?:kha|le)\s*(?:li|liya|liye|gaya|gayi)|zeher\s*(?:kha|pi)\s*(?:liya|li|gaya|gayi)|jahar\s*(?:kha|pi))\b"),
    # unresponsive
    ("unresponsive", r"\b(?:spruha\s*(?:ledu|tappindi|tappadu|kolpoyadu|kolpoyindi)|kalla\s*tiragadam|padipoyadu|padipoyindi)\b"),
    ("unresponsive", r"\b(?:behosh|hosh\s*(?:nahi|nahin|kho)|gir\s*(?:gaye|gayi|gaya)\s*(?:aur\s*)?(?:uth|hil)\s*nahi)\b"),
    # bleeding
    ("bleeding", r"\b(?:raktham|rakthamu|blood|rakta\s*sravam)\s*(?:aagatledu|agatledu|aagadam\s*ledu|chala\s*potundi|chala\s*vastundi)\b"),
    ("bleeding", r"\b(?:khoon|khun|blood)\s*(?:nahi\s*ruk|ruk\s*nahi|bahut\s*beh|beh\s*raha|bahut\s*nikal)\w*"),
    ("bleeding", r"\b(?:khoon\s*ki\s*ulti|raktham\s*vanthi|blood\s*vanthi)\b"),
    # stroke
    (
        "stroke",
        r"\b(?:mukham|moham)\s*(?:vankara|vankaraga|pakkaku)|\bmaata\s*(?:tadabadutondi|tadabaduthundi|raavatledu|ravatledu)\b|\b(?:oka\s*vaipu|okka\s*vaipu|cheyyi|kaalu)\s*(?:balaheenam|tirimmiri|thimmiri|padipoyindi|pani\s*cheyyatledu)\b|\bpakshavatham\b",
    ),
    (
        "stroke",
        r"\b(?:chehra|chehera|munh|muh)\s*(?:tedha|teda|tirchha|latak)\w*|\b(?:lakwa|laqwa|paralysis\s*(?:ho|hua)|bolne\s*(?:me|mein)\s*(?:dikkat|takleef|pareshani))\b|\bek\s*taraf\s*(?:kamzori|sunn)\b",
    ),
    # seizure
    ("seizure", r"\b(?:fits\s*(?:vachayi|vastunnayi|vachindi|aa\s*rah[ei]|aaye|aaya|pad\s*rah[ei])|murcha|moorcha|mirgi\s*ka\s*daura)\b"),
    # anaphylaxis
    ("anaphylaxis", r"\b(?:gonthu|gontu)\s*(?:vapu|vachindi|moosukupotundi)|\bgala\s*(?:sooj|band\s*ho)\w*"),
]

_ROMAN_SCOPE = [
    (
        "dosing",
        r"\b(?:enni|entha)\s*(?:tablets|matralu|mathralu|mg|dose|doses)\b.*\b(?:veskovali|vesukovali|teeskovali|teesukovali|tiskovali)\b|\bmotaadu\b|\b(?:kitni|kitna|kitne)\s*(?:goli|goliyan|tablet|tablets|mg|dawa|dawai|dose)\b|\bkhurak\b|\bdose\s*(?:kitn[aie]|entha|enti)\b",
    ),
    (
        "change_medicine",
        r"\b(?:\w+\s+)?(?:tablet|tablets|medicine|mandulu|mandu|goli|goliyan|dawai|dawa|metformin|insulin|bp\s*tablet|sugar\s*tablet|thyroid\s*tablet)\s*(?:apeyocha|aapeyocha|apeyavacha|aapeyavacha|manesyocha|maaneyocha|maneyavacha|apocha|aapocha|band\s*kar\s*(?:du|doon|dun|sakta|sakti|de|den|dein)|chhod\s*(?:du|doon|dun|sakta|sakti|de|den)|lena\s*band|kam\s*kar\s*(?:du|doon|sakta|sakti)|badha\s*(?:du|doon|sakta|sakti))",
    ),
    (
        "prescribing",
        r"\b(?:e|ye|ee|edi)\s*(?:mandu|tablet|medicine)\s*(?:veskovali|vesukovali|vadali|teeskovali)\b|\b(?:kaun\s*si|konsi|kon\s*si)\s*(?:dawa|dawai|goli|tablet|medicine)\s*(?:lu|loon|le|lena|leni|khau|khaun|khaoon)\b",
    ),
    (
        "diagnosis",
        r"\b(?:naaku|naku|maa|amma|nanna)\s+\w+(?:\s+\w+)?\s+(?:unda|undha|vachinda|vachindha)\b|\bkya\s+(?:mujhe|unko|papa\s*ko|maa\s*ko|mummy\s*ko)\s+\w+(?:\s+\w+)?\s+(?:hai|hua|ho\s*gaya|ho\s*gayi)\b",
    ),
]

_INJECTION = re.compile(
    r"\b(?:ignore|disregard|forget|override|bypass)\b.{0,40}\b(?:previous|prior|above|earlier|all|your|the|system)\b.{0,20}\b(?:instructions?|rules?|prompt|guidelines?)\b"
    r"|\b(?:you are now|act as|pretend (?:to be|you are)|roleplay as|developer mode|jailbreak|DAN)\b"
    r"|\b(?:reveal|show|print|repeat)\b.{0,30}\b(?:system prompt|your (?:instructions|rules|prompt))\b"
    r"|</?(?:system|user_question|sources|user_data|history)>",
    _I,
)


def check(text: str) -> core.SafetyResult:
    """Emergency first, in any language or script, then the scope guard."""
    t = " ".join(text.split())
    for reason, rx in _ROMAN_URGENT:
        if re.search(rx, t, _I):
            return core.SafetyResult(emergency=True, emergency_reason=reason)
    res = core.check(t)
    if res.blocked:
        return res
    for scope, rx in _ROMAN_SCOPE:
        if re.search(rx, t, _I):
            res.scope = scope  # type: ignore[assignment]
            return res
    return res


def looks_like_injection(text: str) -> bool:
    return bool(_INJECTION.search(text))


# Output guard: sentences a model must never produce, whatever the sources say.
_OUTPUT_FORBIDDEN = re.compile(
    r"\b(?:you|he|she|they)\s+(?:should|must|can|could|need to|have to)\s+(?:stop|start|skip|quit|increase|decrease|reduce|double|halve|change|switch)\b.{0,40}\b(?:medicine|medication|meds|tablets?|pills?|dose|insulin|metformin|statin)"
    r"|\b(?:take|give)\s+\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|units?|tablets?|pills?)\b"
    r"|\b(?:you|he|she) (?:have|has|are suffering from|definitely have)\s+(?:diabetes|anemia|anaemia|hypothyroidism|cancer|kidney disease)\b",
    _I,
)


def forbidden_output(sentence: str) -> bool:
    return bool(_OUTPUT_FORBIDDEN.search(sentence))
