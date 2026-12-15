// M9 parity: the new words on Ask MedBridge (conversation, From your report, offline answer, waking notice,
// country, adults-only line) in English, Telugu and Hindi. Words v1.1.1 already had and that still fit the
// SaaS (suggestions, Clear conversation, the clarifying question, "From your report", the country picker)
// come from the v1.1.1 strings (src/app/i18n/strings.ts) so both say the same thing. Telugu and Hindi were
// written with AI help and are NOT reviewed by a translator or a doctor (the workspace shows the AI note).
import type { Lang } from "./types";

const S = {
  thinking: ["Looking in the MedlinePlus library…", "MedlinePlus లైబ్రరీలో వెతుకుతున్నాము…", "MedlinePlus लाइब्रेरी में देख रहे हैं…"],
  waking: [
    "Still working on it. If MedBridge was asleep, it can take up to a minute to start.",
    "ఇంకా పని జరుగుతోంది. MedBridge నిద్రలో ఉంటే, మొదలవ్వడానికి ఒక నిమిషం వరకు పట్టవచ్చు.",
    "अभी काम चल रहा है। अगर MedBridge सोया हुआ था, तो शुरू होने में एक मिनट तक लग सकता है।",
  ],
  connecting: [
    "Connecting to MedBridge. If it was asleep, this can take up to a minute.",
    "MedBridge కు కనెక్ట్ అవుతోంది. అది నిద్రలో ఉంటే ఒక నిమిషం వరకు పట్టవచ్చు.",
    "MedBridge से जुड़ रहे हैं। अगर वह सोया हुआ था, तो एक मिनट तक लग सकता है।",
  ],
  offlineChip: ["Offline answer, made on this device", "ఆఫ్‌లైన్ సమాధానం, ఈ పరికరంలోనే తయారైంది", "ऑफ़लाइन जवाब, इसी डिवाइस पर बना"],
  offlineNetwork: [
    "We could not reach MedBridge (check the internet connection), so this answer was made on this device.",
    "MedBridge ను చేరుకోలేకపోయాము (ఇంటర్నెట్ చూడండి), అందుకే ఈ సమాధానం ఈ పరికరంలోనే తయారైంది.",
    "MedBridge तक नहीं पहुँच पाए (इंटरनेट जाँचें), इसलिए यह जवाब इसी डिवाइस पर बना है।",
  ],
  offlineBusy: [
    "MedBridge is busy right now (too many questions at once), so this answer was made on this device.",
    "MedBridge ఇప్పుడు బిజీగా ఉంది (ఒకేసారి చాలా ప్రశ్నలు), అందుకే ఈ సమాధానం ఈ పరికరంలోనే తయారైంది.",
    "MedBridge अभी व्यस्त है (एक साथ बहुत सवाल), इसलिए यह जवाब इसी डिवाइस पर बना है।",
  ],
  offlineDown: [
    "MedBridge is not answering right now, so this answer was made on this device.",
    "MedBridge ఇప్పుడు స్పందించడం లేదు, అందుకే ఈ సమాధానం ఈ పరికరంలోనే తయారైంది.",
    "MedBridge अभी जवाब नहीं दे रहा, इसलिए यह जवाब इसी डिवाइस पर बना है।",
  ],
  offlineBody: [
    "General health answers need MedBridge, so please try again later. If you feel very unwell, do not wait.",
    "సాధారణ ఆరోగ్య సమాధానాలకు MedBridge అవసరం, కాబట్టి దయచేసి తర్వాత మళ్లీ ప్రయత్నించండి. మీకు చాలా బాగాలేకపోతే, ఆగవద్దు.",
    "सामान्य स्वास्थ्य जवाबों के लिए MedBridge चाहिए, इसलिए कृपया बाद में फिर कोशिश करें। अगर आपकी तबीयत बहुत ख़राब है, तो इंतज़ार न करें।",
  ],
  tryAgain: ["Try again", "మళ్లీ ప్రయత్నించండి", "फिर कोशिश करें"],
  followup: ["Follow-up on your earlier question", "మీ ముందటి ప్రశ్నకు కొనసాగింపు", "आपके पिछले सवाल से जुड़ा"],
  useData: [
    "Add \"From your report\" to answers, using {name}'s saved results",
    "{name} సేవ్ చేసిన ఫలితాలతో సమాధానాలకు \"మీ రిపోర్ట్ నుంచి\" జోడించండి",
    "{name} के सेव नतीजों से जवाबों में \"आपकी रिपोर्ट से\" जोड़ें",
  ],
  dataOn: [
    "On: your saved results are read on this device only. They are not sent with your question and never go to any AI service.",
    "ఆన్: మీ సేవ్ చేసిన ఫలితాలు ఈ పరికరంలోనే చదవబడతాయి. అవి మీ ప్రశ్నతో పంపబడవు, ఏ AI సేవకీ వెళ్ళవు.",
    "चालू: आपके सेव नतीजे सिर्फ़ इसी डिवाइस पर पढ़े जाते हैं। ये आपके सवाल के साथ नहीं भेजे जाते और किसी AI सेवा को नहीं जाते।",
  ],
  consentTitle: ["Use your saved results in answers?", "మీ సేవ్ చేసిన ఫలితాలను సమాధానాల్లో వాడాలా?", "जवाबों में आपके सेव नतीजे इस्तेमाल करें?"],
  consentBody: [
    "If you agree, answers get a \"From your report\" part with {name}'s latest saved result for the test you ask about. It is made on this device from the results you already see under My health records. Your values are not sent with your question, are not kept with the conversation on any server, and never go to any AI service. The general answer still comes from MedlinePlus pages. You can turn this off at any time; it ends when you leave or reload the page.",
    "మీరు ఒప్పుకుంటే, మీరు అడిగిన టెస్ట్‌కు {name} సేవ్ చేసిన తాజా ఫలితంతో సమాధానాలకు \"మీ రిపోర్ట్ నుంచి\" భాగం జోడించబడుతుంది. ఇది నా ఆరోగ్య రికార్డుల్లో మీరు ఇప్పటికే చూసే ఫలితాల నుంచి ఈ పరికరంలోనే తయారవుతుంది. మీ విలువలు మీ ప్రశ్నతో పంపబడవు, ఏ సర్వర్‌లోనూ సంభాషణతో ఉంచబడవు, ఏ AI సేవకీ వెళ్ళవు. సాధారణ సమాధానం ఇంకా MedlinePlus పేజీల నుంచే వస్తుంది. ఎప్పుడైనా ఆపేయవచ్చు; పేజీ వదిలినప్పుడు లేదా రీలోడ్ చేసినప్పుడు ఇది ముగుస్తుంది.",
    "अगर आप सहमत हैं, तो जिस टेस्ट के बारे में आप पूछते हैं, उसका {name} का ताज़ा सेव नतीजा जवाब में \"आपकी रिपोर्ट से\" हिस्से में जुड़ेगा। यह उन्हीं नतीजों से इसी डिवाइस पर बनता है जो आप मेरे स्वास्थ्य रिकॉर्ड में पहले से देखते हैं। आपके मान सवाल के साथ नहीं भेजे जाते, किसी सर्वर पर बातचीत के साथ नहीं रखे जाते और किसी AI सेवा को नहीं जाते। सामान्य जवाब अब भी MedlinePlus पेजों से आता है। आप इसे कभी भी बंद कर सकते हैं; पेज छोड़ने या रीलोड करने पर यह ख़त्म हो जाता है।",
  ],
  consentYes: ["Yes, use my saved results", "అవును, నా సేవ్ చేసిన ఫలితాలు వాడండి", "हाँ, मेरे सेव नतीजे इस्तेमाल करें"],
  consentNo: ["No, thanks", "వద్దు", "नहीं, धन्यवाद"],
  yoursNone: [
    "No saved result for this test yet.",
    "ఈ టెస్ట్‌కు ఇంకా సేవ్ చేసిన ఫలితం లేదు.",
    "इस टेस्ट का अभी कोई सेव नतीजा नहीं है।",
  ],
  conversation: ["Conversation", "సంభాషణ", "बातचीत"],
  kept: [
    "This conversation stays on this screen until you clear it, sign out or reload the page. It is not saved on any server.",
    "మీరు తుడిచే వరకు, సైన్ అవుట్ చేసే వరకు లేదా పేజీ రీలోడ్ చేసే వరకు ఈ సంభాషణ ఈ స్క్రీన్‌పైనే ఉంటుంది. ఇది ఏ సర్వర్‌లోనూ సేవ్ కాదు.",
    "यह बातचीत तब तक इसी स्क्रीन पर रहती है जब तक आप इसे साफ़ न करें, साइन आउट न करें या पेज रीलोड न करें। यह किसी सर्वर पर सेव नहीं होती।",
  ],
  countrySaved: [
    "Kept on this device only, to show the right emergency numbers.",
    "సరైన అత్యవసర నంబర్లు చూపించడానికి, ఈ పరికరంలోనే ఉంచుతాము.",
    "सही इमरजेंसी नंबर दिखाने के लिए, सिर्फ़ इसी डिवाइस पर रखा जाता है।",
  ],
} satisfies Record<string, readonly [string, string, string]>;

export type AskKey = keyof typeof S;
export const ASK_STRINGS = S;
const IDX: Record<Lang, number> = { en: 0, te: 1, hi: 2 };
export function at(lang: Lang, k: AskKey, vars?: Record<string, string>): string {
  let s: string = S[k][IDX[lang]] || S[k][0];
  if (vars) for (const [n, v] of Object.entries(vars)) s = s.replaceAll(`{${n}}`, v);
  return s;
}
