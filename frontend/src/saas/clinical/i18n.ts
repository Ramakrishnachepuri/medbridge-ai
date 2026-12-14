// New M2 UI strings in English, Telugu and Hindi. Telugu and Hindi were written with AI help and
// are NOT medically or linguistically reviewed (shown on screen whenever they are in use).
export type Lang = "en" | "te" | "hi";
const S = {
  dashboard: ["Today", "ఈ రోజు", "आज"],
  patients: ["Patients", "రోగులు", "मरीज़"],
  consultation: ["Consultation", "సంప్రదింపు", "परामर्श"],
  assistant: ["Medical reference", "వైద్య సమాచారం", "चिकित्सा संदर्भ"],
  verify: ["Check a printed prescription", "ముద్రించిన ప్రిస్క్రిప్షన్ తనిఖీ", "छपा पर्चा जाँचें"],
  todays: ["Today's appointments", "ఈ రోజు అపాయింట్‌మెంట్లు", "आज के अपॉइंटमेंट"],
  consults7: ["Consultations this week", "ఈ వారం సంప్రదింపులు", "इस हफ़्ते के परामर्श"],
  pending: ["Notes to sign", "సంతకం చేయాల్సిన నోట్స్", "हस्ताक्षर बाकी नोट्स"],
  scribeActive: ["Recordings in progress", "జరుగుతున్న రికార్డింగ్‌లు", "चल रही रिकॉर्डिंग"],
  followUps: ["Follow-ups due", "ఫాలో-అప్‌లు", "फ़ॉलो-अप बाकी"],
  scribe: ["AI Medical Scribe", "AI మెడికల్ స్క్రైబ్", "AI मेडिकल स्क्राइब"],
  recording: ["Recording (with consent)", "రికార్డింగ్ (అనుమతితో)", "रिकॉर्डिंग (सहमति से)"],
  aiDraft: ["AI draft, not reviewed by a doctor", "AI డ్రాఫ్ట్, డాక్టర్ ఇంకా చూడలేదు", "AI ड्राफ़्ट, डॉक्टर ने अभी नहीं देखा"],
  reviewApprove: ["Review and approve", "సమీక్షించి ఆమోదించండి", "जाँचें और मंज़ूर करें"],
  notSubstitute: ["Not a substitute for clinical judgement.", "ఇది డాక్టర్ నిర్ణయానికి ప్రత్యామ్నాయం కాదు.", "यह डॉक्टर के निर्णय का विकल्प नहीं है।"],
  passport: ["Health Passport", "హెల్త్ పాస్‌పోర్ట్", "हेल्थ पासपोर्ट"],
  careJourney: ["My Care Journey", "నా కేర్ జర్నీ", "मेरी केयर जर्नी"],
  carePlan: ["Care plan", "కేర్ ప్లాన్", "केयर प्लान"],
  fromDoctors: ["From your doctors (signed)", "మీ డాక్టర్ల నుండి (సంతకం చేసినవి)", "आपके डॉक्टरों से (हस्ताक्षरित)"],
  timeline: ["Timeline", "కాలక్రమం", "समय-रेखा"],
  done: ["Done", "పూర్తయింది", "हो गया"],
  demoRx: ["DEMO ONLY - NOT A VALID PRESCRIPTION", "డెమో మాత్రమే - ఇది చెల్లుబాటు అయ్యే ప్రిస్క్రిప్షన్ కాదు", "केवल डेमो - यह मान्य पर्चा नहीं है"],
  langNote: ["", "తెలుగు పాఠం AI సహాయంతో రాయబడింది, వైద్యపరంగా సమీక్షించలేదు.", "हिंदी पाठ AI की मदद से लिखा गया है, चिकित्सकीय रूप से जाँचा नहीं गया।"],
} as const;
export type Key = keyof typeof S;
const IDX: Record<Lang, number> = { en: 0, te: 1, hi: 2 };
export function tr(lang: Lang, k: Key): string {
  return S[k][IDX[lang]] || S[k][0];
}
export const ALL_KEYS = Object.keys(S) as Key[];
export const RAW = S;
