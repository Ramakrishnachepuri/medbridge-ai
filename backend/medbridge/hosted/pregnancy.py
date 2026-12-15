"""Fixed safety guidance for pregnancy questions the MedlinePlus pages here do not cover (v1.1.1).

The index has no pregnancy topic, so a question such as "I am pregnant and have a fever" used to get
"not in my sources". Instead it now gets a short fixed text, written without any AI model, based only
on the NHS page "Pregnancy symptoms you need to get help for" (fetched 2026-12-13, page last reviewed
24 June 2026) and the NHS page "High temperature (fever) in adults" (fetched 2026-12-13):

* SOURCE_URL: "A high temperature can be a sign of an infection, so it's important to get it checked
  out." / "If you have any other symptoms or you're worried about your health or your baby's health,
  get help." / sudden breathlessness, sudden vision problems and sudden swelling in the face, hands,
  legs or feet "need to be checked immediately"; severe headache and vaginal bleeding are listed as
  symptoms to get help for; "Always call 999 if you think it's a life-threatening emergency".
* FEVER_URL: "it could be a sign of something more serious if your temperature is very high or will
  not come down."

No temperature threshold, medicine or dose is given. The emergency line comes from data/emergency.json
for the person's confirmed country (the UK's 999 in the NHS page is replaced by the local number);
unknown country = no phone number at all. Telugu/Hindi written for this project, not reviewed by a
medical translator. No em dashes.
"""

from __future__ import annotations

import re

from . import emergency

SOURCE_URL = "https://www.nhs.uk/pregnancy/common-symptoms/pregnancy-symptoms-you-need-to-get-help-for/"
SOURCE_TITLE = "Pregnancy symptoms you need to get help for (NHS)"
FEVER_URL = "https://www.nhs.uk/symptoms/fever-in-adults/"
FEVER_TITLE = "High temperature (fever) in adults (NHS)"

# Pregnancy in English, Hinglish/Tenglish (garbh..., garbhini), Telugu (గర్భం, గర్భిణి, గర్భవతి) and
# Hindi (गर्भवती, गर्भावस्था, प्रेग्नेंट). Contraception (गर्भनिरोधक, contraceptive) is not pregnancy.
_PREGNANCY = re.compile(
    r"\bpregnan\w*|\bpregnent\w*|\bexpecting\s+a\s+baby\b|\bgarbh(?!\s*nirodh)\w*|\bgarbini\b"
    r"|గర్భ(?!\s*నిరోధ)|ప్రెగ్నెం|ప్రెగ్నన్"
    r"|गर्भ(?!\s*निरोध)|प्रेग्नें|प्रेगनें|प्रेग्नन",
    re.I,
)
# Fever / high temperature in the same languages (jwaram, bukhar, జ్వరం, बुखार ...).
_FEVER = re.compile(
    r"\bfever\w*|\btemperature\b|\bj[wv]aram\w*|\bbukh?aa?r\w*|\btaap\b"
    r"|జ్వర|టెంపరేచర్|ఫీవర్"
    r"|बुखार|बुख़ार|ज्वर|तापमान|फीवर",
    re.I,
)


def mentions_pregnancy(text: str | None) -> bool:
    return bool(text) and bool(_PREGNANCY.search(text))


def is_pregnancy_fever(text: str | None) -> bool:
    return mentions_pregnancy(text) and bool(_FEVER.search(text or ""))


_FEVER_TEXT = {
    "en": (
        "A high temperature (fever) in pregnancy can be a sign of an infection, so it is important to get it checked. "
        "Please contact your doctor or midwife promptly about a fever in pregnancy. "
        "Get urgent medical help straight away if your temperature is very high or will not come down, or if you have warning signs "
        "such as sudden breathlessness, sudden swelling of your face, hands, legs or feet, sudden vision problems, a severe headache "
        "or vaginal bleeding."
    ),
    "te": (
        "గర్భధారణ సమయంలో అధిక జ్వరం ఇన్ఫెక్షన్‌కు సంకేతం కావచ్చు, కాబట్టి దాన్ని తప్పకుండా పరీక్ష చేయించుకోవాలి. "
        "గర్భంలో జ్వరం గురించి వెంటనే మీ డాక్టర్‌ను లేదా మిడ్‌వైఫ్‌ను సంప్రదించండి. "
        "జ్వరం చాలా ఎక్కువగా ఉంటే లేదా తగ్గకపోతే, లేదా అకస్మాత్తుగా ఊపిరి ఆడకపోవడం, ముఖం, చేతులు, కాళ్లు లేదా పాదాల్లో అకస్మాత్తు వాపు, "
        "అకస్మాత్తుగా చూపు సమస్యలు, తీవ్రమైన తలనొప్పి లేదా యోని నుంచి రక్తస్రావం వంటి హెచ్చరిక సంకేతాలు ఉంటే వెంటనే అత్యవసర వైద్య సహాయం పొందండి."
    ),
    "hi": (
        "गर्भावस्था में तेज़ बुखार किसी संक्रमण का संकेत हो सकता है, इसलिए इसकी जाँच करवाना ज़रूरी है। "
        "गर्भावस्था में बुखार के बारे में जल्द से जल्द अपने डॉक्टर या मिडवाइफ़ से संपर्क करें। "
        "अगर बुखार बहुत तेज़ है या कम नहीं हो रहा, या अचानक साँस फूलना, चेहरे, हाथों, पैरों या तलवों में अचानक सूजन, "
        "अचानक देखने में परेशानी, तेज़ सिरदर्द या योनि से खून आने जैसे चेतावनी संकेत हों, तो तुरंत आपातकालीन चिकित्सा सहायता लें।"
    ),
}

_GENERAL_TEXT = {
    "en": (
        "The trusted pages this assistant uses do not cover this pregnancy question. Please ask your doctor or midwife about it. "
        "If you have symptoms you are worried about, such as a high temperature, vaginal bleeding, a change in your baby's movements, "
        "sudden swelling, sudden vision problems, a severe headache or sudden breathlessness, get help straight away."
    ),
    "te": (
        "ఈ అసిస్టెంట్ వాడే విశ్వసనీయ పేజీల్లో ఈ గర్భధారణ ప్రశ్నకు సమాచారం లేదు. దయచేసి మీ డాక్టర్‌ను లేదా మిడ్‌వైఫ్‌ను అడగండి. "
        "అధిక జ్వరం, యోని నుంచి రక్తస్రావం, బిడ్డ కదలికల్లో మార్పు, అకస్మాత్తు వాపు, అకస్మాత్తుగా చూపు సమస్యలు, తీవ్రమైన తలనొప్పి "
        "లేదా అకస్మాత్తుగా ఊపిరి ఆడకపోవడం వంటి ఆందోళన కలిగించే లక్షణాలు ఉంటే వెంటనే సహాయం పొందండి."
    ),
    "hi": (
        "यह असिस्टेंट जिन भरोसेमंद पेजों का इस्तेमाल करता है, उनमें गर्भावस्था के इस सवाल की जानकारी नहीं है। कृपया अपने डॉक्टर या मिडवाइफ़ से पूछें। "
        "अगर आपको चिंता वाले लक्षण हों, जैसे तेज़ बुखार, योनि से खून आना, बच्चे की हलचल में बदलाव, अचानक सूजन, अचानक देखने में परेशानी, "
        "तेज़ सिरदर्द या अचानक साँस फूलना, तो तुरंत मदद लें।"
    ),
}


def _pick(d: dict, lang: str) -> str:
    return d.get(lang) or d["en"]


def emergency_line(country: str | None, lang: str) -> str:
    """The life-threatening-emergency line for the person's confirmed country (data/emergency.json);
    unknown country gives no phone number."""
    data = emergency.table()
    c = data["countries"].get(country or "")
    common = data["common"]
    if c is None:
        return _pick(common["pregnancy_unknown"], lang)
    return _pick(common["pregnancy_call"], lang).format(n=_pick(c["topic_numbers"], lang))


def fever_text(country: str | None, lang: str) -> str:
    return f"{_pick(_FEVER_TEXT, lang)} {emergency_line(country, lang)}"


def general_text(country: str | None, lang: str) -> str:
    return f"{_pick(_GENERAL_TEXT, lang)} {emergency_line(country, lang)}"
