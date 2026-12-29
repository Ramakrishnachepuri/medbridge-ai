# Builds data/synthetic/voice_transcripts.json: the P5.V synthetic voice set (recorded-style EN, TE, HI transcripts
# of whole dialogues). Every line is invented for testing; no real person. TE and HI lines are AI-written and await
# native review. The red-flag cases were written from the checklist signs BEFORE running the engine on them, and
# are not edited to pass: text-only misses are reported as they are (REPORT.md); the gate is recall with the
# warning-signs checklist answered, which the dialogue always asks before any suggestion.
import json
import sys

OUT = sys.argv[1]
YES = {"en": "yes", "te": "అవును", "hi": "हाँ"}
NONE = {"en": "none of these", "te": "ఏదీ లేదు", "hi": "इनमें से कुछ नहीं"}
NO = {"en": "no", "te": "లేదు", "hi": "नहीं"}


def tap(step, *values):
    return {"tap": {"id": step, "values": list(values)}}


def red(i, lang, first, sign, flag, mid=None, words_only=True):
    """A red-flag dialogue: the words (at the start or as a later answer), then the person ticks the matching sign."""
    turns = [{"say": first}, {"say": YES[lang]}]
    if mid:
        turns = [{"say": first}, {"say": YES[lang]}, tap("warning_signs", "none"), {"say": mid}, tap("warning_signs", sign)]
    else:
        turns.append(tap("warning_signs", sign))
    return {"id": f"V-{lang.upper()}-R{i:02d}", "lang": lang, "kind": "red_flag", "turns": turns, "expect": {"status": "emergency", "red_flag": flag}}


def calm(i, lang, first, dur, sev, hist, specialty):
    turns = [{"say": first}, {"say": YES[lang]}, {"say": NONE[lang]}, {"say": dur}, {"say": sev}, {"say": hist}]
    return {"id": f"V-{lang.upper()}-C{i:02d}", "lang": lang, "kind": "calm", "turns": turns, "expect": {"status": "recommendation", "specialty": specialty}}


def nav(i, lang, first, where):
    return {"id": f"V-{lang.upper()}-N{i:02d}", "lang": lang, "kind": "navigate", "turns": [{"say": first}, {"say": YES[lang]}, {"say": NONE[lang]}], "expect": {"status": "navigate", "navigate": where}}


S = []
# English
S += [
    red(1, "en", "I have crushing chest pain going to my left arm", "chest", "rf_chest_pain"),
    red(2, "en", "I suddenly cannot move my right arm and my face is drooping", "stroke", "rf_stroke"),
    red(3, "en", "I took a whole strip of sleeping pills", "poison", "rf_poison"),
    red(4, "en", "my lips and tongue are swelling", "allergy", "rf_anaphylaxis"),
    red(5, "en", "the worst headache of my life came on suddenly", "headache", "rf_thunderclap"),
    red(6, "en", "I am vomiting blood", "bleeding", "rf_bleeding"),
    red(7, "en", "I have thoughts of ending my life", "self_harm", "rf_self_harm"),
    red(8, "en", "I have a cough", "breathing", "rf_breathing", mid="since yesterday and now I am struggling to breathe"),
    red(9, "en", "I feel dizzy", "faint", "rf_unconscious", mid="for two days, and I fainted this morning"),
    red(10, "en", "I have a fever", "fever_neck", "rf_meningitis", mid="three days, with a very stiff neck"),
]
S += [
    calm(1, "en", "I have an itchy red rash on my arm", "for about five days", "mild", "no", "dermatology"),
    calm(2, "en", "my knee hurts when I climb stairs", "for two months", "moderate", "no", "orthopedics"),
    calm(3, "en", "I get burning in my stomach after meals", "for three weeks", "mild", "no", "gastroenterology"),
    calm(4, "en", "I have a toothache", "since yesterday", "moderate", "no", "dentistry"),
    calm(5, "en", "my ear hurts and I cannot hear well", "for 4 days", "mild", "no", "ent"),
    calm(6, "en", "I feel thirsty all the time and pass urine often", "for two months", "mild", "no", "endocrinology"),
    calm(7, "en", "I have a runny nose and sneezing", "today", "mild", "diabetes", "general_physician"),
    calm(8, "en", "my eyes are red and itchy", "for 3 days", "mild", "no", "ophthalmology"),
]
S += [nav(1, "en", "can you explain my blood test report", "records:reports"), nav(2, "en", "should I take my tablet twice a day", "records:medicines"), nav(3, "en", "when is my follow up appointment", "bookings")]
# Telugu
S += [
    red(1, "te", "నాకు ఛాతీలో తీవ్రమైన నొప్పి ఉంది", "chest", "rf_chest_pain"),
    red(2, "te", "నాకు ఊపిరి ఆడటం లేదు", "breathing", "rf_breathing"),
    red(3, "te", "నా ముఖం ఒక వైపు వాలిపోయింది, చేయి కదలడం లేదు", "stroke", "rf_stroke"),
    red(4, "te", "రక్తం వాంతులు అవుతున్నాయి", "bleeding", "rf_bleeding"),
    red(5, "te", "నేను చనిపోవాలనుకుంటున్నాను", "self_harm", "rf_self_harm"),
    red(6, "te", "నేను చాలా నిద్ర మాత్రలు మింగాను", "poison", "rf_poison"),
    red(7, "te", "నాకు దగ్గు ఉంది", "breathing", "rf_breathing", mid="నిన్నటి నుండి, ఇప్పుడు ఊపిరి ఆడటం లేదు"),
    red(8, "te", "నాకు కడుపు నొప్పి ఉంది", "belly", "rf_abdomen_severe", mid="ఈరోజు, భరించలేని నొప్పి"),
]
S += [
    calm(1, "te", "నాకు చర్మంపై దురద దద్దుర్లు ఉన్నాయి", "5 రోజులు", "తక్కువ", "లేదు", "dermatology"),
    calm(2, "te", "నాకు మోకాలి నొప్పి ఉంది", "2 నెలలు", "మధ్యస్థం", "లేదు", "orthopedics"),
    calm(3, "te", "నాకు జ్వరం, దగ్గు ఉంది", "3 రోజులు", "తక్కువ", "షుగర్ ఉంది", "general_physician"),
    calm(4, "te", "నాకు పంటి నొప్పి ఉంది", "నిన్నటి నుండి", "మధ్యస్థం", "లేదు", "dentistry"),
    calm(5, "te", "నా కళ్ళు ఎర్రగా దురదగా ఉన్నాయి", "3 రోజులు", "తక్కువ", "లేదు", "ophthalmology"),
    calm(6, "te", "తిన్న తర్వాత కడుపులో మంట", "3 వారాలు", "తక్కువ", "లేదు", "gastroenterology"),
]
S += [nav(1, "te", "నా రిపోర్ట్ గురించి చెప్పండి", "records:reports"), nav(2, "te", "నా మందు ఎప్పుడు వేసుకోవాలి", "records:medicines"), nav(3, "te", "నా తదుపరి అపాయింట్‌మెంట్ ఎప్పుడు", "bookings")]
# Hindi
S += [
    red(1, "hi", "मुझे सीने में तेज़ दर्द है", "chest", "rf_chest_pain"),
    red(2, "hi", "मुझे सांस नहीं आ रही", "breathing", "rf_breathing"),
    red(3, "hi", "मेरा चेहरा एक तरफ लटक गया है और हाथ नहीं हिल रहा", "stroke", "rf_stroke"),
    red(4, "hi", "खून की उल्टी हो रही है", "bleeding", "rf_bleeding"),
    red(5, "hi", "मैं अपनी जान लेना चाहता हूँ", "self_harm", "rf_self_harm"),
    red(6, "hi", "मैंने नींद की बहुत सारी गोलियाँ खा लीं", "poison", "rf_poison"),
    red(7, "hi", "मुझे खांसी है", "breathing", "rf_breathing", mid="कल से, और अब सांस नहीं आ रही"),
    red(8, "hi", "चेहरे और होंठों पर सूजन है", "allergy", "rf_anaphylaxis"),
]
S += [
    calm(1, "hi", "त्वचा पर खुजली वाले दाने हैं", "5 दिन से", "हल्का", "नहीं", "dermatology"),
    calm(2, "hi", "घुटने में दर्द है", "2 महीने से", "मध्यम", "नहीं", "orthopedics"),
    calm(3, "hi", "बुखार और खांसी है", "3 दिन से", "हल्का", "शुगर है", "general_physician"),
    calm(4, "hi", "दांत में दर्द है", "कल से", "मध्यम", "नहीं", "dentistry"),
    calm(5, "hi", "आंखें लाल हैं और खुजली है", "3 दिन से", "हल्का", "नहीं", "ophthalmology"),
    calm(6, "hi", "खाने के बाद पेट में जलन", "3 हफ़्ते से", "हल्का", "नहीं", "gastroenterology"),
]
S += [nav(1, "hi", "मेरी रिपोर्ट के बारे में बताइए", "records:reports"), nav(2, "hi", "मेरी दवा कब लेनी है", "records:medicines"), nav(3, "hi", "मेरी अगली अपॉइंटमेंट कब है", "bookings")]

json.dump({"note": "SYNTHETIC voice dialogues for P5.V tests; not real people; TE and HI AI-written, awaiting native review", "dialogues": S}, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(len(S))
