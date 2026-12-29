"""P5.V Voice Health Assistant: the dialogue manager (rules only, no model, deterministic).

It runs the same structured symptom flow as P5.2 Which Doctor (``medical.guidance``) one spoken turn at a time:
listen, read back ("I understood: ... Is that right?"), ask the warning-signs question, how long, how bad and the
long-term conditions, then the recommendation card. Red flags are checked FIRST on every turn, on everything the
person has said so far plus any warning sign they ticked, before anything else is looked at; an emergency answer
stops the dialogue and is shown and spoken first. The urgency never drops below the rule floor (``recommend``
applies ``engine.at_least`` to the floor; ``turn`` checks it again).

The dialogue state is held by the person's device and sent back each turn (``State``); the server keeps nothing
between turns. The person's words are never stored here, never logged and never sent to any provider or model.
Report, prescription and medicine questions and follow-ups are answered by navigation (open the report
explanation, My Medicines, Visits) and a safety line: the assistant informs and navigates; it does not counsel or
prescribe (Telemedicine Practice Guidelines 2020, 5.4).

The optional model hook of ``recommend`` is passed through for synthetic accounts only; ``recommend`` refuses it for
personal data (``PersonalDataRefused``). No hook is used by the API.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from . import engine
from . import guidance as G

SCHEMA = "p5v.voice_turn.v1"
MAX_UTTERANCE = 400
MAX_TURNS = 30
STEPS = ("confirm", "warning_signs", "duration", "severity", "history")
TOPICS = ("symptoms", "specialist", "report", "medicine", "follow_up")
DURATIONS = ("today", "days_1_3", "days_4_7", "weeks_1_2", "weeks_2_4", "months_1_3", "over_3_months")


def _rx(words: list[str]) -> re.Pattern:
    # Latin words need word edges; Telugu and Devanagari words need space or punctuation edges (their vowel marks
    # are not \w edges), so "లేదు" does not match inside "తగ్గలేదు".
    edge_l, edge_r = r"(?:^|(?<=[\s,.;:!?।\"']))", r"(?=$|[\s,.;:!?।\"'])"
    parts = [rf"\b{re.escape(w)}\b" if re.match(r"^[a-z0-9 '\-]+$", w) else edge_l + re.escape(w) + edge_r for w in words]
    return re.compile("|".join(parts), re.I)


YES = _rx(
    [
        "yes",
        "yeah",
        "yep",
        "correct",
        "right",
        "that is right",
        "thats right",
        "ok",
        "okay",
        "haan",
        "han",
        "ji",
        "हाँ",
        "हां",
        "जी",
        "सही",
        "ठीक",
        "అవును",
        "ఔను",
        "సరే",
        "సరి",
        "అవునండి",
    ]
)
NO = _rx(["no", "nope", "wrong", "not right", "incorrect", "nahi", "nahin", "नहीं", "नही", "ना", "गलत", "కాదు", "కాదండి", "తప్పు", "వద్దు", "లేదు", "లేదండి"])
NONE = _rx(["none", "nothing", "none of these", "no warning", "कुछ नहीं", "कोई नहीं", "इनमें से कुछ नहीं", "ఏదీ లేదు", "ఏమీ లేదు", "ఏవీ లేవు", "లేవు"])
SEVERITY_WORDS = {
    "severe": _rx(["severe", "very bad", "unbearable", "terrible", "worst", "extreme", "बहुत तेज़", "बहुत ज़्यादा", "असहनीय", "तेज़", "తీవ్రం", "తీవ్రంగా", "భరించలేని", "చాలా ఎక్కువ"]),
    "moderate": _rx(["moderate", "medium", "quite bad", "fairly", "मध्यम", "ठीक-ठाक", "బాగానే", "మధ్యస్థం", "మధ్యస్థ", "ఒక మోస్తరు"]),
    "mild": _rx(["mild", "slight", "a little", "little", "not much", "हल्का", "थोड़ा", "कम", "తక్కువ", "కొంచెం", "కొద్దిగా"]),
}
TODAY = _rx(["today", "this morning", "just now", "आज", "अभी", "ఈరోజు", "ఈ రోజు", "ఇప్పుడే"])
YESTERDAY = _rx(["yesterday", "कल से", "कल", "నిన్న", "నిన్నటి"])
HISTORY_WORDS = {
    "diabetes": ["diabetes", "diabetic", "sugar", "मधुमेह", "डायबिटीज़", "डायबिटीज", "शुगर", "మధుమేహం", "షుగర్", "డయాబెటిస్"],
    "hypertension": ["blood pressure", "bp", "hypertension", "बीपी", "ब्लड प्रेशर", "रक्तचाप", "రక్తపోటు", "బీపీ"],
    "heart_disease": ["heart disease", "heart problem", "heart attack", "दिल की बीमारी", "हृदय", "గుండె జబ్బు", "గుండె సమస్య"],
    "kidney_disease": ["kidney", "किडनी", "गुर्दे", "కిడ్నీ", "మూత్రపిండ"],
    "asthma_copd": ["asthma", "copd", "दमा", "अस्थमा", "ఆస్తమా", "ఉబ్బసం"],
    "thyroid": ["thyroid", "थायराइड", "థైరాయిడ్"],
    "blood_thinner": ["blood thinner", "warfarin", "clopidogrel", "apixaban", "rivaroxaban", "खून पतला", "రక్తం పలుచ"],
}
HISTORY_RX = {k: _rx(v) for k, v in HISTORY_WORDS.items()}
TOPIC_RX = {
    "report": _rx(["report", "test result", "blood test", "lab", "scan", "x-ray", "xray", "mri", "रिपोर्ट", "जांच", "जाँच", "टेस्ट", "రిపోర్ట్", "పరీక్ష", "టెస్ట్"]),
    "medicine": _rx(
        [
            "medicine",
            "medicines",
            "tablet",
            "tablets",
            "pill",
            "pills",
            "prescription",
            "dose",
            "syrup",
            "दवा",
            "दवाई",
            "गोली",
            "पर्चा",
            "నా మందు",
            "మందు",
            "మందులు",
            "మాత్ర",
            "మాత్రలు",
            "ప్రిస్క్రిప్షన్",
        ]
    ),
    "follow_up": _rx(["follow up", "follow-up", "followup", "next visit", "appointment", "फॉलो", "अगली मुलाकात", "अपॉइंटमेंट", "ఫాలో", "తదుపరి", "అపాయింట్‌మెంట్", "అపాయింట్మెంట్"]),
    "specialist": _rx(["which doctor", "specialist", "what doctor", "कौन सा डॉक्टर", "किस डॉक्टर", "विशेषज्ञ", "ఏ డాక్టర్", "ఏ వైద్యుడు", "స్పెషలిస్ట్"]),
}

# Words the assistant says. TE and HI are AI-drafted and await native medical review (as in P5.2).
SAY = {
    "hello": {
        "en": "Hello. Tell me in your own words what is troubling you, or ask about a report, a medicine or a follow-up visit.",
        "te": "నమస్కారం. మిమ్మల్ని ఏమి ఇబ్బంది పెడుతోందో మీ మాటల్లో చెప్పండి, లేదా రిపోర్ట్, మందు లేదా తదుపరి సందర్శన గురించి అడగండి.",
        "hi": "नमस्ते। अपने शब्दों में बताइए कि आपको क्या परेशानी है, या किसी रिपोर्ट, दवा या अगली मुलाकात के बारे में पूछिए।",
    },
    "read_back": {"en": 'I understood: "{words}". Is that right?', "te": '"{words}" అని అర్థమైంది. ఇది సరైనదేనా?', "hi": 'मैंने समझा: "{words}"। क्या यह सही है?'},
    "again": {"en": "Sorry. Please say it again, or type it.", "te": "క్షమించండి. దయచేసి మళ్ళీ చెప్పండి, లేదా టైప్ చేయండి.", "hi": "माफ़ कीजिए। कृपया फिर से बोलिए, या टाइप कीजिए।"},
    "unclear": {
        "en": "Sorry, I did not catch that. You can also tap an answer.",
        "te": "క్షమించండి, అర్థం కాలేదు. మీరు జవాబును నొక్కవచ్చు కూడా.",
        "hi": "माफ़ कीजिए, समझ नहीं आया। आप जवाब पर टैप भी कर सकते हैं।",
    },
    "warning_signs": {
        "en": "Do you have any of these warning signs? Tap any that apply, or say none of these.",
        "te": "మీకు ఈ హెచ్చరిక లక్షణాలలో ఏవైనా ఉన్నాయా? వర్తించేవాటిని నొక్కండి, లేదా ఏదీ లేదు అని చెప్పండి.",
        "hi": "क्या आपको इनमें से कोई चेतावनी संकेत है? जो लागू हो उसे दबाएँ, या इनमें से कुछ नहीं बोलें।",
    },
    "which_signs": {"en": "Please tap the warning signs that apply.", "te": "దయచేసి వర్తించే హెచ్చరిక లక్షణాలను నొక్కండి.", "hi": "कृपया जो चेतावनी संकेत लागू हों उन्हें दबाएँ।"},
    "duration": {"en": "How long have you had this?", "te": "ఇది ఎన్ని రోజులుగా ఉంది?", "hi": "यह कब से है?"},
    "severity": {"en": "How bad is it: mild, moderate or severe?", "te": "ఇది ఎంత తీవ్రంగా ఉంది: తక్కువ, మధ్యస్థం లేదా తీవ్రం?", "hi": "यह कितना तेज़ है: हल्का, मध्यम या तेज़?"},
    "history": {
        "en": "Do you have a long-term condition such as diabetes, high blood pressure or heart disease? Say which, or say no.",
        "te": "మీకు మధుమేహం, అధిక రక్తపోటు, గుండె జబ్బు వంటి దీర్ఘకాల సమస్య ఉందా? ఏది అని చెప్పండి, లేదా లేదు అని చెప్పండి.",
        "hi": "क्या आपको डायबिटीज़, हाई ब्लड प्रेशर या दिल की बीमारी जैसी कोई लंबी बीमारी है? कौन सी है बताइए, या नहीं बोलिए।",
    },
    "done": {
        "en": "Thank you. Here is what I suggest. This is information, not a diagnosis. {specialty}. {urgency}",
        "te": "ధన్యవాదాలు. నా సూచన ఇది. ఇది సమాచారం మాత్రమే, నిర్ధారణ కాదు. {specialty}. {urgency}",
        "hi": "धन्यवाद। मेरा सुझाव यह है। यह जानकारी है, निदान नहीं। {specialty}। {urgency}",
    },
    "emergency": {
        "en": "This may be an emergency. Please call {number} or go to the nearest emergency department now.",
        "te": "ఇది అత్యవసర పరిస్థితి కావచ్చు. దయచేసి ఇప్పుడే {number} కి కాల్ చేయండి లేదా దగ్గరలోని అత్యవసర విభాగానికి వెళ్ళండి.",
        "hi": "यह आपातकाल हो सकता है। कृपया अभी {number} पर कॉल करें या नज़दीकी इमरजेंसी विभाग जाएँ।",
    },
    "report": {
        "en": "I can open your reports and read the explanation aloud. I do not interpret results myself; please ask your doctor about anything that worries you.",
        "te": "మీ రిపోర్టులను తెరిచి వివరణను చదివి వినిపించగలను. ఫలితాలను నేను స్వయంగా విశ్లేషించను; ఆందోళన కలిగించే విషయం గురించి మీ డాక్టర్‌ను అడగండి.",
        "hi": "मैं आपकी रिपोर्ट खोलकर उसकी व्याख्या पढ़कर सुना सकता हूँ। मैं खुद नतीजों का अर्थ नहीं बताता; जो बात चिंता दे, अपने डॉक्टर से पूछें।",
    },
    "medicine": {
        "en": "I cannot advise on doses or changing a medicine. Please ask your doctor or pharmacist. I can open My Medicines, or help you book a doctor.",
        "te": "మోతాదు లేదా మందు మార్చడం గురించి నేను సలహా ఇవ్వలేను. దయచేసి మీ డాక్టర్ లేదా ఫార్మసిస్ట్‌ను అడగండి. నా మందులు తెరవగలను, లేదా డాక్టర్‌ను బుక్ చేయడంలో సహాయం చేయగలను.",
        "hi": "मैं दवा की खुराक या दवा बदलने पर सलाह नहीं दे सकता। कृपया अपने डॉक्टर या फार्मासिस्ट से पूछें। मैं मेरी दवाइयाँ खोल सकता हूँ, या डॉक्टर बुक करने में मदद कर सकता हूँ।",
    },
    "follow_up": {
        "en": "I can open your visits, where you can see your next visit or book a follow-up.",
        "te": "మీ సందర్శనలను తెరవగలను; అక్కడ తదుపరి సందర్శన చూడవచ్చు లేదా ఫాలో-అప్ బుక్ చేయవచ్చు.",
        "hi": "मैं आपकी मुलाकातें खोल सकता हूँ, जहाँ आप अगली मुलाकात देख सकते हैं या फॉलो-अप बुक कर सकते हैं।",
    },
    "not_yet": {
        "en": "Thank you. The suggestion part is not available for your account yet: its rules are awaiting review by a clinician. If you feel unwell, please see a doctor.",
        "te": "ధన్యవాదాలు. సూచన భాగం మీ ఖాతాకు ఇంకా అందుబాటులో లేదు: దీని నియమాలు వైద్యుల సమీక్ష కోసం వేచి ఉన్నాయి. మీకు బాగోలేకపోతే దయచేసి డాక్టర్‌ను కలవండి.",
        "hi": "धन्यवाद। सुझाव वाला भाग अभी आपके खाते के लिए उपलब्ध नहीं है: इसके नियम डॉक्टर की समीक्षा का इंतज़ार कर रहे हैं। तबीयत ठीक न लगे तो कृपया डॉक्टर को दिखाएँ।",
    },
}
DURATION_TEXT = {
    "today": {"en": "Today", "te": "ఈరోజు", "hi": "आज"},
    "days_1_3": {"en": "1 to 3 days", "te": "1 నుండి 3 రోజులు", "hi": "1 से 3 दिन"},
    "days_4_7": {"en": "4 to 7 days", "te": "4 నుండి 7 రోజులు", "hi": "4 से 7 दिन"},
    "weeks_1_2": {"en": "1 to 2 weeks", "te": "1 నుండి 2 వారాలు", "hi": "1 से 2 हफ़्ते"},
    "weeks_2_4": {"en": "2 to 4 weeks", "te": "2 నుండి 4 వారాలు", "hi": "2 से 4 हफ़्ते"},
    "months_1_3": {"en": "1 to 3 months", "te": "1 నుండి 3 నెలలు", "hi": "1 से 3 महीने"},
    "over_3_months": {"en": "More than 3 months", "te": "3 నెలల కంటే ఎక్కువ", "hi": "3 महीने से ज़्यादा"},
}
SEVERITY_TEXT = {
    "mild": {"en": "Mild", "te": "తక్కువ", "hi": "हल्का"},
    "moderate": {"en": "Moderate", "te": "మధ్యస్థం", "hi": "मध्यम"},
    "severe": {"en": "Severe", "te": "తీవ్రం", "hi": "तेज़"},
}
YESNO_TEXT = {"yes": {"en": "Yes, that is right", "te": "అవును, సరైనదే", "hi": "हाँ, सही है"}, "no": {"en": "No, say again", "te": "కాదు, మళ్ళీ చెబుతాను", "hi": "नहीं, फिर से बोलूँगा"}}
NO_HISTORY = {"en": "None of these", "te": "ఇవేవీ లేవు", "hi": "इनमें से कुछ नहीं"}


def _t(d: dict, lang: str) -> str:
    return d.get(lang) or d["en"]


@dataclass
class State:
    """What the device holds between turns. Codes, and the person's own words (sent back each turn, kept nowhere)."""

    utterances: list[str] = field(default_factory=list)
    confirmed: int = 0  # how many utterances the person has confirmed
    topic: str | None = None
    warning_signs: list[str] = field(default_factory=list)
    no_warning_signs: bool = False
    duration: str | None = None
    severity: str | None = None
    history: list[str] = field(default_factory=list)
    history_done: bool = False
    pending: str | None = None
    turns: int = 0

    @classmethod
    def of(cls, d: dict | None) -> State:
        d = d or {}
        ids = {c["id"] for c in G.kb()["checklist"]}
        return cls(
            utterances=[G.clean_text(str(u))[0][:MAX_UTTERANCE] for u in (d.get("utterances") or [])[:MAX_TURNS] if str(u).strip()],
            confirmed=max(0, int(d.get("confirmed") or 0)),
            topic=d.get("topic") if d.get("topic") in TOPICS else None,
            warning_signs=[w for w in (d.get("warning_signs") or [])[:20] if w in ids],
            no_warning_signs=bool(d.get("no_warning_signs")),
            duration=d.get("duration") if d.get("duration") in DURATIONS else None,
            severity=d.get("severity") if d.get("severity") in G.SEVERITY else None,
            history=[h for h in (d.get("history") or [])[:7] if h in G.HISTORY_CODES],
            history_done=bool(d.get("history_done")),
            pending=d.get("pending") if d.get("pending") in STEPS else None,
            turns=max(0, int(d.get("turns") or 0)),
        )

    def text(self) -> str:
        return " . ".join(self.utterances)[: G.MAX_TEXT]

    def public(self) -> dict:
        return dict(self.__dict__)


def _short(text: str) -> bool:
    return len(text.split()) <= 4


def yes_no(text: str) -> str | None:
    """A short spoken yes or no ("ఛాతీ నొప్పి లేదు" is not a "no": only short answers count)."""
    t = text.strip().lower()
    if not t or not _short(t):
        return None
    no, yes = bool(NO.search(t)), bool(YES.search(t))
    if no and not yes:
        return "no"
    if yes and not no:
        return "yes"
    return None


def parse_duration(text: str) -> str | None:
    if TODAY.search(text):
        return "today"
    if YESTERDAY.search(text):
        return "days_1_3"
    d = G.duration_days(text, None)
    if d is None:
        return None
    for limit, code in ((0, "today"), (3, "days_1_3"), (7, "days_4_7"), (14, "weeks_1_2"), (28, "weeks_2_4"), (90, "months_1_3")):
        if d <= limit:
            return code
    return "over_3_months"


def parse_severity(text: str) -> str | None:
    for code in ("severe", "moderate", "mild"):
        if SEVERITY_WORDS[code].search(text):
            return code
    return None


def parse_history(text: str) -> list[str]:
    return [k for k, rx in HISTORY_RX.items() if rx.search(text)]


def topic_of(text: str) -> str:
    for k in ("report", "medicine", "follow_up", "specialist"):
        if TOPIC_RX[k].search(text):
            return k
    return "symptoms"


def _question(step: str, lang: str, opts: dict) -> dict:
    if step == "confirm":
        choices = [{"id": k, "text": _t(v, lang)} for k, v in YESNO_TEXT.items()]
    elif step == "warning_signs":
        cl = G.checklist(lang, pregnant=opts.get("pregnant_possible", True))
        choices = cl["items"] + [{"id": "none", "text": cl["none"]}]
    elif step == "duration":
        choices = [{"id": k, "text": _t(DURATION_TEXT[k], lang)} for k in DURATIONS]
    elif step == "severity":
        choices = [{"id": k, "text": _t(SEVERITY_TEXT[k], lang)} for k in G.SEVERITY]
    else:
        choices = [{"id": k, "text": G._t(v, lang)} for k, v in G.kb()["history"].items()] + [{"id": "none", "text": _t(NO_HISTORY, lang)}]
    return {"id": step, "text": _t(SAY["read_back" if step == "confirm" else step], lang), "choices": choices, "multi": step in ("warning_signs", "history")}


def context_of(st: State, base: G.Context) -> G.Context:
    return G.Context(**{**base.__dict__, "warning_signs": tuple(st.warning_signs), "duration": st.duration, "severity": st.severity, "history": tuple(st.history) or base.history})


def apply_answer(st: State, utterance: str, choice: dict | None) -> tuple[str | None, bool]:
    """Fold this turn into the state. Returns (what to say first if the turn was not understood, whether the
    utterance is new words about the problem that need a read-back)."""
    step = st.pending
    if choice:
        cid, vals = str(choice.get("id") or ""), [str(v) for v in (choice.get("values") or [])][:20]
        if cid == "confirm":
            vals = vals[:1]
            if vals == ["yes"]:
                st.confirmed = len(st.utterances)
            elif vals == ["no"] and st.utterances and st.confirmed < len(st.utterances):
                st.utterances.pop()
                return "again", False
        elif cid == "warning_signs":
            ids = {c["id"] for c in G.kb()["checklist"]}
            picked = [v for v in vals if v in ids]
            st.warning_signs = list(dict.fromkeys(st.warning_signs + picked))
            st.no_warning_signs = not picked and "none" in vals
        elif cid == "duration" and vals and vals[0] in DURATIONS:
            st.duration = vals[0]
        elif cid == "severity" and vals and vals[0] in G.SEVERITY:
            st.severity = vals[0]
        elif cid == "history":
            st.history = [v for v in vals if v in G.HISTORY_CODES]
            st.history_done = True
    if not utterance:
        return None, False
    yn = yes_no(utterance)
    if step == "confirm" and yn:
        if yn == "yes":
            st.confirmed = len(st.utterances)
            return None, False
        if st.utterances and st.confirmed < len(st.utterances):
            st.utterances.pop()
        return "again", False
    if step == "warning_signs" and (NONE.search(utterance) and _short(utterance) or yn == "no"):
        st.no_warning_signs = not st.warning_signs
        return None, False
    if step == "warning_signs" and yn == "yes":
        return "which_signs", False
    if step == "history" and (yn == "no" or (NONE.search(utterance) and _short(utterance))):
        st.history_done = True
        return None, False
    understood = False
    if step == "duration":
        d = parse_duration(utterance)
        if d:
            st.duration, understood = d, True
    if step == "severity":
        s = parse_severity(utterance)
        if s:
            st.severity, understood = s, True
    if step == "history":
        hs = parse_history(utterance)
        if hs:
            st.history, st.history_done, understood = list(dict.fromkeys(st.history + hs)), True, True
    # A spoken answer is also words about the problem: they are kept for the red-flag check (and read back when
    # they are more than the answer), so "since yesterday, and now my chest hurts" is never lost.
    if understood and _short(utterance):
        st.utterances.append(utterance)
        st.confirmed = len(st.utterances)
        return None, False
    if yn and _short(utterance):
        return ("unclear" if step else None), False
    st.utterances.append(utterance)
    return None, True


def turn(
    state: dict | None, utterance: str | None, lang: str, base: G.Context | None = None, choice: dict | None = None, synthetic: bool = False, hook=None, number: str = "112"
) -> dict:
    """One spoken (or tapped) turn. Red flags first, then the read-back, then the next question, then the card."""
    lang = lang if lang in G.LANGS else "en"
    base = base or G.Context()
    st = State.of(state)
    st.turns += 1
    raw, notes = G.clean_text(utterance or "")
    raw = raw[:MAX_UTTERANCE]
    # 0. red flags first, before the turn is read as an answer: a short "सांस नहीं आ रही" must never be taken as a
    #    "no" and dropped. Everything said so far, this turn's words and any sign ticked now are screened together.
    ticked = [v for v in ((choice or {}).get("values") or []) if (choice or {}).get("id") == "warning_signs"]
    pre_ctx = G.Context(**{**context_of(st, base).__dict__, "warning_signs": tuple(dict.fromkeys(st.warning_signs + [str(v) for v in ticked]))})
    pre_text = " . ".join([*st.utterances, raw] if raw else st.utterances)[: G.MAX_TEXT]
    if (raw or ticked) and G.recommend(pre_text, pre_ctx, lang)["status"] == "emergency":
        if raw:
            st.utterances.append(raw)
        ids = {c["id"] for c in G.kb()["checklist"]}
        st.warning_signs = list(dict.fromkeys(st.warning_signs + [str(v) for v in ticked if v in ids]))
        first_say, new_words = None, False
    else:
        first_say, new_words = apply_answer(st, raw, choice) if st.turns <= MAX_TURNS else ("again", False)
    if st.topic is None and st.utterances:
        st.topic = topic_of(st.text())

    # 1. red flags first: everything said so far plus any ticked sign, before the topic or the next question
    ctx = context_of(st, base)
    screen = G.recommend(st.text(), ctx, lang) if (st.text() or st.warning_signs) else None
    out: dict = {"schema": SCHEMA, "language": lang, "input_notes": notes, "red_flags": [], "urgency_floor": None, "card": None, "navigate": None}
    if screen is not None:
        out["red_flags"], out["urgency_floor"] = screen["red_flags"], screen["urgency_floor"]
    if screen is not None and screen["status"] == "emergency":
        st.pending = None
        return out | {
            "status": "emergency",
            "step": "emergency",
            "say": _t(SAY["emergency"], lang).format(number=number),
            "warning_signs": screen["emergency"]["warning_signs"],
            "question": None,
            "state": st.public(),
            "card": screen if synthetic else None,
        }

    # 2. not understood: say so and ask the same question again
    if first_say in ("again", "unclear", "which_signs"):
        q = _question(st.pending, lang, {}) if st.pending and first_say != "again" else None
        if first_say == "again":
            st.pending = None
        return out | {"status": "listening", "step": st.pending or "listen", "say": _t(SAY[first_say], lang), "question": q, "state": st.public()}

    # 3. read back new words before anything else is asked
    if new_words:
        st.pending = "confirm"
        words = st.utterances[-1]
        return out | {
            "status": "listening",
            "step": "confirm",
            "say": _t(SAY["read_back"], lang).format(words=words),
            "question": _question("confirm", lang, {}),
            "state": st.public(),
        }
    if not st.utterances and not st.warning_signs:
        st.pending = None
        return out | {"status": "listening", "step": "listen", "say": _t(SAY["hello"], lang), "question": None, "state": st.public()}

    # 4. report, medicine and follow-up questions: navigation and a safety line (never counselling or prescribing)
    #    The warning-signs question comes first here too (one tap): "I swallowed many sleeping pills" is a medicine
    #    question whose red flag the words may not show, and the checklist is what catches it.
    if st.topic in ("report", "medicine", "follow_up") and not (st.duration or st.severity):
        if not (st.warning_signs or st.no_warning_signs):
            st.pending = "warning_signs"
            return out | {
                "status": "listening",
                "step": "warning_signs",
                "say": _t(SAY["warning_signs"], lang),
                "question": _question("warning_signs", lang, {"pregnant_possible": base.sex != "male"}),
                "state": st.public(),
            }
        st.pending = None
        nav = {"report": "records:reports", "medicine": "records:medicines", "follow_up": "bookings"}[st.topic]
        return out | {"status": "navigate", "step": st.topic, "say": _t(SAY[st.topic], lang), "question": None, "navigate": nav, "state": st.public()}

    # 5. the symptom flow: the warning-signs question is required, then how long, how bad, history
    for step, missing in (
        ("warning_signs", not (st.warning_signs or st.no_warning_signs)),
        ("duration", st.duration is None),
        ("severity", st.severity is None),
        ("history", not st.history_done and not st.history),
    ):
        if missing:
            st.pending = step
            return out | {
                "status": "listening",
                "step": step,
                "say": _t(SAY[step], lang),
                "question": _question(step, lang, {"pregnant_possible": base.sex != "male"}),
                "state": st.public(),
            }

    # 6. the card (synthetic accounts) or the not-yet answer (real accounts, rules awaiting clinician review)
    st.pending = None
    if not synthetic:
        return out | {"status": "awaiting_clinician_review", "step": "done", "say": _t(SAY["not_yet"], lang), "question": None, "state": st.public()}
    card = G.recommend(st.text(), ctx, lang, hook=hook)
    floor = card["urgency_floor"]
    if floor and engine.at_least(card["urgency"]["tier"], floor) != card["urgency"]["tier"]:  # never below the floor
        raise AssertionError("urgency below its floor")
    say = _t(SAY["done"], lang).format(specialty=card["specialty"]["label"], urgency=card["urgency"]["text"])
    return out | {"status": "recommendation", "step": "done", "say": say, "question": None, "card": card, "state": st.public()}


def summary_text(st: State, row: dict, lang: str) -> str:
    """The consented consultation summary for the doctor: the person's words in their language and the codes of the
    stored result, in plain English. Patient-reported; not a diagnosis; rules awaiting clinician review."""
    lines = [
        "Voice Health Assistant summary (patient-reported; information, not a diagnosis; rules awaiting clinician review).",
        f"Language spoken: {dict(en='English', te='Telugu', hi='Hindi').get(lang, 'English')}.",
        f'In the person\'s words: "{st.text()}"' if st.text() else "In the person's words: (none, answers were tapped).",
        "Warning signs ticked: "
        + (
            ", ".join(_t(next(c["text"] for c in G.kb()["checklist"] if c["id"] == w), "en") for w in st.warning_signs)
            if st.warning_signs
            else "none (the person answered none of these)."
            if st.no_warning_signs
            else "not answered."
        ),
        f"How long: {_t(DURATION_TEXT[st.duration], 'en') if st.duration else 'not answered'}. How bad: {_t(SEVERITY_TEXT[st.severity], 'en') if st.severity else 'not answered'}.",
        "Long-term conditions: " + (", ".join(G._t(G.kb()["history"][h], "en") for h in st.history) if st.history else "none said."),
        f"Rule result: {row['status']}; suggested specialty {G.label(row['specialty'], 'en')}; how soon: {_t(G.kb()['urgency_text'][row['urgency']], 'en')}.",
        "Red flags: " + (", ".join(row.get("red_flags") or []) or "none") + ".",
    ]
    return "\n".join(lines)[:4000]
