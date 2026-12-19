// M10 final (UI track, D-L5): the activity log's action words in Telugu and Hindi. i18n.ts keeps the English
// phrase of each action code (ACTION_NAME, longest prefix wins) and the filter kinds (AUDIT_KINDS); this file
// gives each English phrase its Telugu and Hindi, so a Telugu or Hindi activity log reads in that language.
// The phrases follow the person's name ("Asha (Patient) opened the activity log"), so TE and HI end in the verb.
// Telugu and Hindi are AI-written and need a human translator before real patients (said in the docs, not here).
import { ACTION_NAME, AUDIT_KINDS, type Lang } from "./i18n";

export const ACTION_WORDS: Readonly<Record<string, readonly [te: string, hi: string]>> = Object.freeze({
  "withdrew a prescription": ["ఒక ప్రిస్క్రిప్షన్‌ను ఉపసంహరించారు", "एक पर्चा वापस लिया"],
  "started a newer version of a prescription": ["ఒక ప్రిస్క్రిప్షన్‌కు కొత్త వెర్షన్ మొదలుపెట్టారు", "एक पर्चे का नया संस्करण शुरू किया"],
  "opened the activity log": ["కార్యకలాపాల లాగ్ తెరిచారు", "गतिविधि लॉग खोला"],
  "downloaded the activity log": ["కార్యకలాపాల లాగ్ డౌన్‌లోడ్ చేశారు", "गतिविधि लॉग डाउनलोड किया"],
  "checked the log had not been changed": ["లాగ్ మారలేదని తనిఖీ చేశారు", "जाँचा कि लॉग बदला नहीं गया"],
  "opened Reports": ["రిపోర్ట్స్ తెరిచారు", "रिपोर्ट खोलीं"],
  "opened the overview": ["సారాంశం తెరిచారు", "सारांश खोला"],
  "opened the admin workspace": ["అడ్మిన్ వర్క్‌స్పేస్ తెరిచారు", "एडमिन वर्कस्पेस खोला"],
  "opened a workspace": ["ఒక వర్క్‌స్పేస్ తెరిచారు", "एक वर्कस्पेस खोला"],
  "accepted an invitation": ["ఆహ్వానాన్ని అంగీకరించారు", "निमंत्रण स्वीकार किया"],
  "withdrew an invitation": ["ఆహ్వానాన్ని ఉపసంహరించారు", "निमंत्रण वापस लिया"],
  "sent an invitation": ["ఆహ్వానం పంపారు", "निमंत्रण भेजा"],
  "changed someone's access": ["ఒకరి యాక్సెస్ మార్చారు", "किसी की पहुँच बदली"],
  "looked at staff": ["సిబ్బందిని చూశారు", "स्टाफ़ देखा"],
  "changed clinic details": ["క్లినిక్ వివరాలు మార్చారు", "क्लिनिक की जानकारी बदली"],
  "verified a doctor": ["ఒక డాక్టర్‌ను ధృవీకరించారు", "एक डॉक्टर की पुष्टि की"],
  "recorded a doctor check": ["డాక్టర్ తనిఖీని నమోదు చేశారు", "डॉक्टर की जाँच दर्ज की"],
  "changed a doctor's status": ["డాక్టర్ స్థితి మార్చారు", "डॉक्टर की स्थिति बदली"],
  "sent a doctor for checks": ["డాక్టర్‌ను తనిఖీలకు పంపారు", "डॉक्टर को जाँच के लिए भेजा"],
  "updated a doctor's details": ["డాక్టర్ వివరాలు మార్చారు", "डॉक्टर की जानकारी बदली"],
  "opened Today": ["ఈ రోజు తెరిచారు", "आज खोला"],
  "opened Patients": ["రోగులు తెరిచారు", "मरीज़ खोले"],
  "looked at doctors": ["డాక్టర్లను చూశారు", "डॉक्टर देखे"],
  "opened times for booking": ["బుకింగ్‌కు సమయాలు తెరిచారు", "बुकिंग के लिए समय खोले"],
  "added a day off": ["సెలవు రోజు జోడించారు", "छुट्टी का दिन जोड़ा"],
  "removed a day off": ["సెలవు రోజు తీసేశారు", "छुट्टी का दिन हटाया"],
  "changed schedules": ["షెడ్యూల్‌లు మార్చారు", "समय-सारणी बदली"],
  "checked a patient in": ["రోగిని చెక్-ఇన్ చేశారు", "मरीज़ का चेक-इन किया"],
  "a patient cancelled a visit": ["ఒక రోగి సందర్శనను రద్దు చేశారు", "एक मरीज़ ने मुलाक़ात रद्द की"],
  "changed a visit": ["ఒక సందర్శనను మార్చారు", "एक मुलाक़ात बदली"],
  "refunded a payment": ["చెల్లింపును తిరిగి ఇచ్చారు", "भुगतान वापस किया"],
  "looked at payments": ["చెల్లింపులు చూశారు", "भुगतान देखे"],
  "looked at the plan": ["ప్లాన్ చూశారు", "प्लान देखा"],
  "asked for emergency access": ["అత్యవసర యాక్సెస్ అడిగారు", "आपातकालीन पहुँच माँगी"],
  "approved emergency access": ["అత్యవసర యాక్సెస్ ఆమోదించారు", "आपातकालीन पहुँच मंज़ूर की"],
  "ended emergency access": ["అత్యవసర యాక్సెస్ ముగించారు", "आपातकालीन पहुँच खत्म की"],
  "reviewed emergency access": ["అత్యవసర యాక్సెస్ సమీక్షించారు", "आपातकालीन पहुँच की समीक्षा की"],
  "told the patient about emergency access": ["అత్యవసర యాక్సెస్ గురించి రోగికి తెలిపారు", "मरीज़ को आपातकालीन पहुँच के बारे में बताया"],
  "read records during emergency access": ["అత్యవసర యాక్సెస్ సమయంలో రికార్డులు చదివారు", "आपातकालीन पहुँच के दौरान रिकॉर्ड पढ़े"],
  "looked at emergency access": ["అత్యవసర యాక్సెస్ చూశారు", "आपातकालीन पहुँच देखी"],
  "asked for a feature change": ["ఒక ఫీచర్ మార్పు అడిగారు", "किसी सुविधा में बदलाव माँगा"],
  "looked at feature requests": ["ఫీచర్ అభ్యర్థనలు చూశారు", "सुविधा के अनुरोध देखे"],
  "changed a platform setting": ["ప్లాట్‌ఫారమ్ సెట్టింగ్ మార్చారు", "प्लैटफ़ॉर्म की सेटिंग बदली"],
  "reset a platform setting": ["ప్లాట్‌ఫారమ్ సెట్టింగ్ మొదటి స్థితికి తెచ్చారు", "प्लैटफ़ॉर्म की सेटिंग पहले जैसी की"],
  "looked at settings": ["సెట్టింగ్‌లు చూశారు", "सेटिंग देखीं"],
  "created an organisation": ["ఒక సంస్థను సృష్టించారు", "एक संस्था बनाई"],
  "changed an organisation's status": ["సంస్థ స్థితి మార్చారు", "संस्था की स्थिति बदली"],
  "looked at organisations": ["సంస్థలను చూశారు", "संस्थाएँ देखीं"],
  "signed a note": ["నోట్‌పై సంతకం చేశారు", "नोट पर हस्ताक्षर किए"],
  "worked on a note": ["నోట్‌పై పని చేశారు", "नोट पर काम किया"],
  "signed a prescription": ["ప్రిస్క్రిప్షన్‌పై సంతకం చేశారు", "पर्चे पर हस्ताक्षर किए"],
  "worked on a prescription": ["ప్రిస్క్రిప్షన్‌పై పని చేశారు", "पर्चे पर काम किया"],
  "worked on a consultation": ["సంప్రదింపుపై పని చేశారు", "परामर्श पर काम किया"],
  "used the AI Medical Scribe": ["AI మెడికల్ స్క్రైబ్ ఉపయోగించారు", "AI मेडिकल स्क्राइब इस्तेमाल किया"],
  "gave consent": ["అనుమతి ఇచ్చారు", "सहमति दी"],
  "withdrew consent": ["అనుమతిని వెనక్కి తీసుకున్నారు", "सहमति वापस ली"],
  "changed family sharing": ["కుటుంబంతో పంచుకోవడం మార్చారు", "परिवार के साथ साझा करना बदला"],
  "stopped a doctor's access": ["డాక్టర్ యాక్సెస్ ఆపారు", "डॉक्टर की पहुँच रोकी"],
  "added a report": ["రిపోర్ట్ జోడించారు", "रिपोर्ट जोड़ी"],
  "added a medicine": ["మందు జోడించారు", "दवा जोड़ी"],
  "opened a patient's record": ["రోగి రికార్డు తెరిచారు", "मरीज़ का रिकॉर्ड खोला"],
  "opened a patient's timeline": ["రోగి టైమ్‌లైన్ తెరిచారు", "मरीज़ की टाइमलाइन खोली"],
  "worked on an attachment": ["అటాచ్‌మెంట్‌పై పని చేశారు", "अटैचमेंट पर काम किया"],
  "signed in": ["సైన్ ఇన్ చేశారు", "साइन इन किया"],
  "downloaded their records": ["తమ రికార్డులు డౌన్‌లోడ్ చేశారు", "अपने रिकॉर्ड डाउनलोड किए"],
  "used the medical reference": ["వైద్య సమాచార సూచిక ఉపయోగించారు", "मेडिकल संदर्भ इस्तेमाल किया"],
  // the filter's kinds (AUDIT_KINDS)
  "Any action": ["ఏ చర్య అయినా", "कोई भी काम"],
  "Staff and invitations": ["సిబ్బంది, ఆహ్వానాలు", "स्टाफ़ और निमंत्रण"],
  "Schedules": ["షెడ్యూల్‌లు", "समय-सारणी"],
  "Visits": ["సందర్శనలు", "मुलाक़ातें"],
  "Doctors": ["డాక్టర్లు", "डॉक्टर"],
  "Payments": ["చెల్లింపులు", "भुगतान"],
  "Clinic details": ["క్లినిక్ వివరాలు", "क्लिनिक की जानकारी"],
  "Activity log": ["కార్యకలాపాల లాగ్", "गतिविधि लॉग"],
  "Reports": ["రిపోర్ట్స్", "रिपोर्ट"],
  "Emergency access": ["అత్యవసర యాక్సెస్", "आपातकालीन पहुँच"],
  "Settings": ["సెట్టింగ్‌లు", "सेटिंग"],
  "Feature requests": ["ఫీచర్ అభ్యర్థనలు", "सुविधा के अनुरोध"],
  "Organisations": ["సంస్థలు", "संस्थाएँ"],
});

const inLang = (lang: Lang, en: string): string => {
  const w = ACTION_WORDS[en];
  return lang === "en" || !w ? en : w[lang === "te" ? 0 : 1];
};

/** What an action code means, in the person's language (longest matching prefix, as actionText). */
export function actionWords(lang: Lang, code: string): string {
  const hit = ACTION_NAME.filter(([k]) => code === k || code.startsWith(k)).sort((a, b) => b[0].length - a[0].length)[0];
  if (hit) return inLang(lang, hit[1]);
  const words = code.replace(/[._]+/g, " ").trim();
  if (!words) return lang === "te" ? "ఏదో చేశారు" : lang === "hi" ? "कुछ किया" : "did something";
  return lang === "te" ? `"${words}" చేశారు` : lang === "hi" ? `"${words}" किया` : `did "${words}"`;
}

/** A filter kind's label in the person's language. */
export function auditKindWords(lang: Lang, en: string): string {
  return inLang(lang, en);
}

/** Every English phrase that needs a Telugu and Hindi (for the test). */
export const ACTION_PHRASES: readonly string[] = [...new Set([...ACTION_NAME.map(([, en]) => en), ...AUDIT_KINDS.map(([, en]) => en)])];
