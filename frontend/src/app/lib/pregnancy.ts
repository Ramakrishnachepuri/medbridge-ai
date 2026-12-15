// Fixed safety guidance for pregnancy questions answered on the device (v1.1.1): server asleep,
// 429, offline, or no server configured. Same texts and same rules as the server
// (backend/medbridge/hosted/pregnancy.py), checked by scripts/parity.ts against parity-reference.json.
//
// Based only on the NHS pages "Pregnancy symptoms you need to get help for" (fetched 2026-12-13, page
// last reviewed 24 June 2026) and "High temperature (fever) in adults" (fetched 2026-12-13). No AI
// model, no temperature threshold, no medicine or dose. The emergency line comes from
// data/emergency.json for the person's CONFIRMED country; no confirmed country = no phone number.
// Telugu/Hindi written for this project, not reviewed by a medical translator. No em dashes.
import table from "../../../../data/emergency.json";
import type { Lang } from "../../lib/types";
import type { Country } from "./country";

export const SOURCE_URL = "https://www.nhs.uk/pregnancy/common-symptoms/pregnancy-symptoms-you-need-to-get-help-for/";
export const SOURCE_TITLE = "Pregnancy symptoms you need to get help for (NHS)";
export const FEVER_URL = "https://www.nhs.uk/symptoms/fever-in-adults/";
export const FEVER_TITLE = "High temperature (fever) in adults (NHS)";

// Pregnancy in English, Hinglish/Tenglish (garbh..., garbhini), Telugu and Hindi script. Contraception
// (garbh nirodh, గర్భనిరోధ, गर्भनिरोधक, contraceptive) is not pregnancy. Same patterns as the server.
const PREGNANCY = /\bpregnan\w*|\bpregnent\w*|\bexpecting\s+a\s+baby\b|\bgarbh(?!\s*nirodh)\w*|\bgarbini\b|గర్భ(?!\s*నిరోధ)|ప్రెగ్నెం|ప్రెగ్నన్|गर्भ(?!\s*निरोध)|प्रेग्नें|प्रेगनें|प्रेग्नन/i;
const FEVER = /\bfever\w*|\btemperature\b|\bj[wv]aram\w*|\bbukh?aa?r\w*|\btaap\b|జ్వర|టెంపరేచర్|ఫీవర్|बुखार|बुख़ार|ज्वर|तापमान|फीवर/i;

export const mentionsPregnancy = (text: string | null | undefined): boolean => !!text && PREGNANCY.test(text);
export const isPregnancyFever = (text: string | null | undefined): boolean => mentionsPregnancy(text) && FEVER.test(text ?? "");

type L = Record<Lang, string>;
const FEVER_TEXT: L = {
  "en": "A high temperature (fever) in pregnancy can be a sign of an infection, so it is important to get it checked. Please contact your doctor or midwife promptly about a fever in pregnancy. Get urgent medical help straight away if your temperature is very high or will not come down, or if you have warning signs such as sudden breathlessness, sudden swelling of your face, hands, legs or feet, sudden vision problems, a severe headache or vaginal bleeding.",
  "te": "గర్భధారణ సమయంలో అధిక జ్వరం ఇన్ఫెక్షన్‌కు సంకేతం కావచ్చు, కాబట్టి దాన్ని తప్పకుండా పరీక్ష చేయించుకోవాలి. గర్భంలో జ్వరం గురించి వెంటనే మీ డాక్టర్‌ను లేదా మిడ్‌వైఫ్‌ను సంప్రదించండి. జ్వరం చాలా ఎక్కువగా ఉంటే లేదా తగ్గకపోతే, లేదా అకస్మాత్తుగా ఊపిరి ఆడకపోవడం, ముఖం, చేతులు, కాళ్లు లేదా పాదాల్లో అకస్మాత్తు వాపు, అకస్మాత్తుగా చూపు సమస్యలు, తీవ్రమైన తలనొప్పి లేదా యోని నుంచి రక్తస్రావం వంటి హెచ్చరిక సంకేతాలు ఉంటే వెంటనే అత్యవసర వైద్య సహాయం పొందండి.",
  "hi": "गर्भावस्था में तेज़ बुखार किसी संक्रमण का संकेत हो सकता है, इसलिए इसकी जाँच करवाना ज़रूरी है। गर्भावस्था में बुखार के बारे में जल्द से जल्द अपने डॉक्टर या मिडवाइफ़ से संपर्क करें। अगर बुखार बहुत तेज़ है या कम नहीं हो रहा, या अचानक साँस फूलना, चेहरे, हाथों, पैरों या तलवों में अचानक सूजन, अचानक देखने में परेशानी, तेज़ सिरदर्द या योनि से खून आने जैसे चेतावनी संकेत हों, तो तुरंत आपातकालीन चिकित्सा सहायता लें।"
};

const GENERAL_TEXT: L = {
  "en": "The trusted pages this assistant uses do not cover this pregnancy question. Please ask your doctor or midwife about it. If you have symptoms you are worried about, such as a high temperature, vaginal bleeding, a change in your baby's movements, sudden swelling, sudden vision problems, a severe headache or sudden breathlessness, get help straight away.",
  "te": "ఈ అసిస్టెంట్ వాడే విశ్వసనీయ పేజీల్లో ఈ గర్భధారణ ప్రశ్నకు సమాచారం లేదు. దయచేసి మీ డాక్టర్‌ను లేదా మిడ్‌వైఫ్‌ను అడగండి. అధిక జ్వరం, యోని నుంచి రక్తస్రావం, బిడ్డ కదలికల్లో మార్పు, అకస్మాత్తు వాపు, అకస్మాత్తుగా చూపు సమస్యలు, తీవ్రమైన తలనొప్పి లేదా అకస్మాత్తుగా ఊపిరి ఆడకపోవడం వంటి ఆందోళన కలిగించే లక్షణాలు ఉంటే వెంటనే సహాయం పొందండి.",
  "hi": "यह असिस्टेंट जिन भरोसेमंद पेजों का इस्तेमाल करता है, उनमें गर्भावस्था के इस सवाल की जानकारी नहीं है। कृपया अपने डॉक्टर या मिडवाइफ़ से पूछें। अगर आपको चिंता वाले लक्षण हों, जैसे तेज़ बुखार, योनि से खून आना, बच्चे की हलचल में बदलाव, अचानक सूजन, अचानक देखने में परेशानी, तेज़ सिरदर्द या अचानक साँस फूलना, तो तुरंत मदद लें।"
};

/** The note shown with a fixed answer (server NOTICES["pregnancy_fixed"]). */
export const PREGNANCY_NOTE: L = {
  "en": "This is fixed safety guidance based on the NHS page listed below, given without any AI model.",
  "te": "ఇది కింద ఇచ్చిన NHS పేజీ ఆధారంగా ముందే రాసిన భద్రతా సూచన, ఏ AI మోడల్ లేకుండా ఇచ్చినది.",
  "hi": "यह नीचे दिए NHS पेज पर आधारित पहले से लिखी सुरक्षा सलाह है, जो बिना किसी AI मॉडल के दी गई है।"
};

type Entry = { topic_numbers: L };
const countries = table.countries as unknown as Record<string, Entry>;
const common = table.common as unknown as Record<"pregnancy_call" | "pregnancy_unknown", L>;
const pick = (d: L, lang: Lang) => d[lang] || d.en;

/** Life-threatening-emergency line for the confirmed country; none confirmed: no phone number. */
export function pregnancyEmergencyLine(country: Country | null, lang: Lang): string {
  const c = country ? countries[country] : undefined;
  if (!c) return pick(common.pregnancy_unknown, lang);
  return pick(common.pregnancy_call, lang).replace("{n}", pick(c.topic_numbers, lang));
}

export const feverText = (country: Country | null, lang: Lang) => `${pick(FEVER_TEXT, lang)} ${pregnancyEmergencyLine(country, lang)}`;
export const generalText = (country: Country | null, lang: Lang) => `${pick(GENERAL_TEXT, lang)} ${pregnancyEmergencyLine(country, lang)}`;
export const feverCitations = () => [{ title: SOURCE_TITLE, url: SOURCE_URL }, { title: FEVER_TITLE, url: FEVER_URL }];
export const generalCitations = () => [{ title: SOURCE_TITLE, url: SOURCE_URL }];
