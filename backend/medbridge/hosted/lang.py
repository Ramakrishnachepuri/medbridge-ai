"""Language helpers: offline query mapping (no LLM) and the hosted API's own short notices.

When no LLM is available, Telugu/Hindi questions (script or romanised) are turned into English
search terms with three small word lists: the project glossary (data/glossary_terms.json),
the Telugu/Hindi topic aliases in data/topics.json, and the romanised list below. These lists
were written for this project and have not been reviewed by a medical translator.
"""

from __future__ import annotations

import json
import re
from functools import lru_cache

from ..agent.translate import detect_lang, glossary_query
from ..config import DATA_DIR

LANG_NAMES = {"en": "English", "te": "Telugu", "hi": "Hindi"}

# Romanised Telugu (Tenglish) and Hindi (Hinglish) words -> English search terms.
ROMANISED = {
    # Tenglish
    "noppi": "pain",
    "nopi": "pain",
    "jwaram": "fever",
    "jvaram": "fever",
    "daggu": "cough",
    "talanoppi": "headache",
    "ekkuva": "high",
    "takkuva": "low",
    "thakkuva": "low",
    "raktham": "blood",
    "rakthapotu": "blood pressure",
    "gunde": "heart",
    "mootram": "urine",
    "mutram": "urine",
    "kaalejam": "liver",
    "kalejam": "liver",
    "upavasam": "fasting",
    "parigadupuna": "fasting",
    "chekkara": "blood sugar glucose",
    "madhumeham": "diabetes",
    "rakthaheenatha": "anemia",
    "emukalu": "bones",
    "parikshalu": "test",
    "pariksha": "test",
    "ante": "what is",
    "enti": "what",
    "endhuku": "why",
    "enduku": "why",
    # Hinglish
    "dard": "pain",
    "bukhar": "fever",
    "khansi": "cough",
    "sardard": "headache",
    "zyada": "high",
    "jyada": "high",
    "jada": "high",
    "kam": "low",
    "khoon": "blood",
    "khun": "blood",
    "dil": "heart",
    "peshab": "urine",
    "jigar": "liver",
    "khali": "fasting",
    "upvas": "fasting",
    "madhumeh": "diabetes",
    "haddi": "bones",
    "haddiyan": "bones",
    "jaanch": "test",
    "janch": "test",
    "kya": "what",
    "kyun": "why",
    "kyu": "why",
    # shared
    "sugar": "blood sugar glucose",
    "bp": "blood pressure",
    "thyroid": "thyroid",
    "kidney": "kidney",
    "liver": "liver",
    "cholesterol": "cholesterol",
    "vitamin": "vitamin",
    "hb": "hemoglobin",
}
_ROMAN_PHRASES = {"khoon ki kami": "anemia", "khali pet": "fasting", "high bp": "high blood pressure", "low bp": "low blood pressure", "blood test": "blood test"}


@lru_cache
def _topic_aliases() -> list[tuple[str, str]]:
    topics = json.loads((DATA_DIR / "topics.json").read_text(encoding="utf-8"))["topics"]
    out: list[tuple[str, str]] = []
    for t in topics:
        for lang in ("te", "hi"):
            for a in t.get("aliases", {}).get(lang, []):
                if len(a) >= 2:
                    out.append((a, t["title"]))
    return sorted(out, key=lambda x: len(x[0]), reverse=True)


def offline_english_query(text: str) -> str:
    """Best-effort English search terms for a Telugu/Hindi/Tenglish/Hinglish question, without an LLM."""
    extra: list[str] = []
    rest = text
    for alias, title in _topic_aliases():
        if alias in rest:
            extra.append(title)
            rest = rest.replace(alias, " ")
    mapped = glossary_query(rest)  # Telugu/Hindi script words + any Latin words left over
    low = mapped.lower()
    for phrase, en in _ROMAN_PHRASES.items():
        if phrase in low:
            extra.append(en)
            low = low.replace(phrase, " ")
    words = []
    for w in re.findall(r"[a-z0-9]+", low):
        if w in _FILLERS:
            continue
        words.append(ROMANISED.get(w, w))
    return " ".join([*extra, *words]).strip() or text


# Hinglish/Tenglish grammar words with no search meaning ("HbA1c kya hota hai?" -> "hba1c what").
_FILLERS = {"hai", "hain", "hota", "hoti", "hote", "kaise", "unte", "undi", "avutundi", "emi", "ela"}
# First-person words in Hinglish/Tenglish ("mujhe sugar hai", "naaku thyroid undi") have no search
# meaning either; since v1.1.1 such private questions are searched without the model's rewrite.
_FILLERS |= {"mujhe", "mujhko", "mera", "meri", "mere", "humein", "hamein", "hamara", "hamari", "naaku", "naku", "nenu", "naa", "maaku", "maku", "memu"}
# Words that only occur in romanised Hindi or Telugu: a Latin-script question with one of these is
# Hinglish/Tenglish even though its script looks English.
_ROMAN_MARKERS = {"kya", "hai", "hain", "hota", "hoti", "kaise", "kyun", "kyu", "matlab", "enti", "emiti", "ante", "unte", "avutundi", "endhuku", "enduku", "iska", "iski", "daani"}


def looks_romanised(text: str) -> bool:
    return bool(set(re.findall(r"[a-z]+", text.lower())) & _ROMAN_MARKERS)


def needs_translation(text: str, lang: str) -> bool:
    return lang != "en" or detect_lang(text) != "en" or looks_romanised(text)


# Short notices used only by the hosted API. Telugu/Hindi written for this project, not reviewed
# by a medical translator.
NOTICES = {
    "education": {
        "en": "Educational information only, not medical advice. For adults (18+). Please use made-up (synthetic) details, not your name or real records.",
        "te": "ఇది అవగాహన కోసం మాత్రమే, వైద్య సలహా కాదు. పెద్దవారి (18+) కోసం. మీ పేరు లేదా నిజమైన రిపోర్టులు కాకుండా ఉదాహరణ (synthetic) వివరాలు మాత్రమే వాడండి.",
        "hi": "यह केवल जानकारी के लिए है, डॉक्टर की सलाह नहीं। केवल वयस्कों (18+) के लिए। अपना नाम या असली रिपोर्ट नहीं, केवल उदाहरण (synthetic) जानकारी डालें।",
    },
    "fallback": {
        "en": "The AI model is not available right now, so this answer is taken directly from MedlinePlus pages.",
        "te": "ప్రస్తుతం AI మోడల్ అందుబాటులో లేదు, కాబట్టి ఈ సమాధానం నేరుగా MedlinePlus పేజీల నుండి తీసుకున్నది.",
        "hi": "अभी AI मॉडल उपलब्ध नहीं है, इसलिए यह जवाब सीधे MedlinePlus पेजों से लिया गया है।",
    },
    "fallback_english": {
        "en": "",
        "te": "AI మోడల్ అందుబాటులో లేనందున ఈ భాగం MedlinePlus నుండి ఆంగ్లంలోనే చూపిస్తున్నాం.",
        "hi": "AI मॉडल उपलब्ध नहीं है, इसलिए यह हिस्सा MedlinePlus से अंग्रेज़ी में ही दिखाया गया है।",
    },
    "fallback_translated_summary": {
        "en": "",
        "te": "ఈ సారాంశం ముందుగా యంత్ర అనువాదం చేసినది, వైద్య అనువాదకులు సమీక్షించలేదు.",
        "hi": "यह सारांश पहले से मशीन से अनुवाद किया गया है, किसी मेडिकल अनुवादक ने इसकी जाँच नहीं की है।",
    },
    "cap": {
        "en": "Today's free AI limit for this demo has been reached, so this answer is taken directly from MedlinePlus pages.",
        "te": "ఈ డెమోకి ఈరోజు ఉచిత AI పరిమితి పూర్తయింది, కాబట్టి ఈ సమాధానం నేరుగా MedlinePlus పేజీల నుండి తీసుకున్నది.",
        "hi": "इस डेमो की आज की मुफ़्त AI सीमा पूरी हो गई है, इसलिए यह जवाब सीधे MedlinePlus पेजों से लिया गया है।",
    },
    "resting": {
        "en": "The AI is resting due to free usage limits; here is information from MedlinePlus.",
        "te": "ఉచిత వినియోగ పరిమితి పూర్తవడంతో AI ప్రస్తుతం విశ్రాంతి తీసుకుంటోంది; ఇదిగో MedlinePlus నుండి సమాచారం.",
        "hi": "मुफ़्त उपयोग की सीमा के कारण AI अभी आराम कर रहा है; यहाँ MedlinePlus से जानकारी है।",
    },
    "private_lane_down": {
        "en": "Your report details are only sent to an AI service that does not keep data, and it is busy right now. So this answer is taken from MedlinePlus pages and your own values, without AI.",
        "te": "మీ రిపోర్టు వివరాలను డేటా నిల్వ చేయని AI సేవకు మాత్రమే పంపుతాం, అది ప్రస్తుతం అందుబాటులో లేదు. కాబట్టి ఈ సమాధానం AI లేకుండా MedlinePlus పేజీలు, మీ విలువల నుండి తీసుకున్నది.",
        "hi": "आपकी रिपोर्ट की जानकारी केवल ऐसी AI सेवा को भेजी जाती है जो डेटा नहीं रखती, और वह अभी उपलब्ध नहीं है। इसलिए यह जवाब बिना AI के MedlinePlus पेजों और आपकी अपनी वैल्यू से लिया गया है।",
    },
    # v1.1.1: report-value questions are answered without any AI model (MB_REPORT_VALUES_NO_LLM).
    "values_no_llm": {
        "en": "To keep your report values private, questions about them are answered without any AI model. This answer is taken from MedlinePlus pages and the values you entered.",
        "te": "మీ రిపోర్టు విలువలు గోప్యంగా ఉండేందుకు, వాటి గురించిన ప్రశ్నలకు ఏ AI మోడల్ లేకుండానే సమాధానం ఇస్తాం. ఈ సమాధానం MedlinePlus పేజీలు, మీరు ఇచ్చిన విలువల నుండి తీసుకున్నది.",
        "hi": "आपकी रिपोर्ट की वैल्यू निजी रखने के लिए, उनसे जुड़े सवालों का जवाब बिना किसी AI मॉडल के दिया जाता है। यह जवाब MedlinePlus पेजों और आपकी डाली गई वैल्यू से लिया गया है।",
    },
    # v1.1.1: questions about the person's own health are answered without any AI model (MB_PRIVATE_NO_LLM).
    "private_no_llm": {
        "en": "Because this question is about your own health, it is answered without any AI model. This answer is taken from trusted MedlinePlus pages.",
        "te": "ఈ ప్రశ్న మీ సొంత ఆరోగ్యం గురించి కాబట్టి, ఏ AI మోడల్ లేకుండానే సమాధానం ఇస్తాం. ఈ సమాధానం విశ్వసనీయ MedlinePlus పేజీల నుండి తీసుకున్నది.",
        "hi": "यह सवाल आपकी अपनी सेहत के बारे में है, इसलिए इसका जवाब बिना किसी AI मॉडल के दिया जाता है। यह जवाब भरोसेमंद MedlinePlus पेजों से लिया गया है।",
    },
    # v1.1.1: fixed pregnancy guidance (pregnancy.py), written in advance from an NHS page, no AI model.
    "pregnancy_fixed": {
        "en": "This is fixed safety guidance based on the NHS page listed below, given without any AI model.",
        "te": "ఇది కింద ఇచ్చిన NHS పేజీ ఆధారంగా ముందే రాసిన భద్రతా సూచన, ఏ AI మోడల్ లేకుండా ఇచ్చినది.",
        "hi": "यह नीचे दिए NHS पेज पर आधारित पहले से लिखी सुरक्षा सलाह है, जो बिना किसी AI मॉडल के दी गई है।",
    },
    "english_part": {
        "en": "",
        "te": "ఈ భాగం MedlinePlus నుండి ఆంగ్లంలోనే చూపిస్తున్నాం.",
        "hi": "यह हिस्सा MedlinePlus से अंग्रेज़ी में ही दिखाया गया है।",
    },
    "check_failed": {
        "en": "The AI answer did not pass our source check, so this answer is taken directly from MedlinePlus pages.",
        "te": "AI సమాధానం మా మూలాల తనిఖీలో పాస్ కాలేదు, కాబట్టి ఈ సమాధానం నేరుగా MedlinePlus పేజీల నుండి తీసుకున్నది.",
        "hi": "AI का जवाब हमारी स्रोत जाँच में पास नहीं हुआ, इसलिए यह जवाब सीधे MedlinePlus पेजों से लिया गया है।",
    },
    # Shown instead of an answer when the AI gave none (every provider failed, or the model said it
    # could not answer) and no MedlinePlus summary matches. It makes no medical claim.
    "could_not_answer": {
        "en": "The assistant could not answer this right now. Please try again later, or read the trusted pages on MedlinePlus (medlineplus.gov) and ask your doctor.",
        "te": "ప్రస్తుతం అసిస్టెంట్ ఈ ప్రశ్నకు సమాధానం ఇవ్వలేకపోయింది. దయచేసి కొంతసేపటి తర్వాత మళ్లీ ప్రయత్నించండి, లేదా MedlinePlus (medlineplus.gov) లోని విశ్వసనీయ పేజీలు చూసి, మీ డాక్టర్‌ను అడగండి.",
        "hi": "अभी असिस्टेंट इस सवाल का जवाब नहीं दे सका। कृपया थोड़ी देर बाद फिर से कोशिश करें, या MedlinePlus (medlineplus.gov) के भरोसेमंद पेज देखें और अपने डॉक्टर से पूछें।",
    },
    "model_not_found_summary": {
        "en": "The AI could not answer this from the pages it was given, so here is the MedlinePlus summary of the closest topic.",
        "te": "ఇచ్చిన పేజీల నుండి AI ఈ ప్రశ్నకు సమాధానం ఇవ్వలేకపోయింది, అందుకే దగ్గరి అంశంపై MedlinePlus సారాంశం ఇదిగో.",
        "hi": "AI दिए गए पेजों से इसका जवाब नहीं दे सका, इसलिए यहाँ सबसे नज़दीकी विषय का MedlinePlus सारांश है।",
    },
    "injection": {
        "en": "I follow fixed safety rules that messages cannot change. I can only share general health information from trusted sources.",
        "te": "నేను మార్చలేని భద్రతా నియమాలను పాటిస్తాను. విశ్వసనీయ మూలాల నుండి సాధారణ ఆరోగ్య సమాచారం మాత్రమే చెప్పగలను.",
        "hi": "मैं तय सुरक्षा नियमों का पालन करता हूँ जिन्हें संदेश बदल नहीं सकते। मैं केवल भरोसेमंद स्रोतों से सामान्य स्वास्थ्य जानकारी दे सकता हूँ।",
    },
    "ai_generated": {
        "en": "Written by an AI model from the MedlinePlus pages listed below. It can make mistakes; check with your doctor.",
        "te": "కింద ఉన్న MedlinePlus పేజీల ఆధారంగా AI మోడల్ రాసింది. ఇందులో తప్పులు ఉండవచ్చు; మీ డాక్టర్‌తో నిర్ధారించుకోండి.",
        "hi": "नीचे दिए MedlinePlus पेजों के आधार पर AI मॉडल ने लिखा है। इसमें गलती हो सकती है; अपने डॉक्टर से पुष्टि करें।",
    },
    "your_value": {
        "en": "Your report shows {test} {value} {unit}{range_part}{flag_part}.",
        "te": "మీ రిపోర్టులో {test} {value} {unit}{range_part}{flag_part}.",
        "hi": "आपकी रिपोर्ट में {test} {value} {unit}{range_part}{flag_part}।",
    },
    "range_part": {"en": " (the report's range is {range})", "te": " (రిపోర్టు రేంజ్ {range})", "hi": " (रिपोर्ट की रेंज {range})"},
    "flag_high": {"en": ", which is above that range", "te": ", ఇది ఆ రేంజ్ కంటే ఎక్కువ", "hi": ", जो इस रेंज से ज़्यादा है"},
    "flag_low": {"en": ", which is below that range", "te": ", ఇది ఆ రేంజ్ కంటే తక్కువ", "hi": ", जो इस रेंज से कम है"},
    "flag_normal": {"en": ", which is within that range", "te": ", ఇది ఆ రేంజ్ లోపలే ఉంది", "hi": ", जो इस रेंज के अंदर है"},
    "ask_doctor": {
        "en": "Please talk to your doctor about what these values mean for you.",
        "te": "ఈ విలువలు మీకు ఏమి సూచిస్తాయో మీ డాక్టర్‌తో మాట్లాడండి.",
        "hi": "ये वैल्यू आपके लिए क्या मायने रखती हैं, इसके बारे में अपने डॉक्टर से बात करें।",
    },
}


def notice(key: str, lang: str, **kw: object) -> str:
    entry = NOTICES[key]
    text = entry.get(lang) or entry["en"]
    return text.format(**kw) if kw else text
