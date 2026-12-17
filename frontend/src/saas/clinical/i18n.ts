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
  // M9 QA-M9-03: the doctor's Today, Appointments and consultation step bar. Telugu and Hindi are
  // AI-written and NOT reviewed by a native speaker or a clinician (see M9_DOCTOR_KEYS below).
  goodMorning: ["Good morning", "శుభోదయం", "सुप्रभात"],
  goodAfternoon: ["Good afternoon", "శుభ మధ్యాహ్నం", "शुभ दोपहर"],
  goodEvening: ["Good evening", "శుభ సాయంత్రం", "शुभ संध्या"],
  loadingDay: ["Loading your day.", "మీ రోజు లోడ్ అవుతోంది.", "आपका दिन लोड हो रहा है।"],
  followUpsSoon: ["Follow-ups due soon", "త్వరలో ఉన్న ఫాలో-అప్‌లు", "जल्द होने वाले फ़ॉलो-अप"],
  nextUp: ["Next up", "తదుపరి రోగి", "अगला मरीज़"],
  openChart: ["Open chart", "చార్ట్ తెరవండి", "चार्ट खोलें"],
  startConsult: ["Start consultation", "సంప్రదింపు ప్రారంభించండి", "परामर्श शुरू करें"],
  later: ["Later", "తర్వాత", "बाद में"],
  notesWaiting: ["Notes waiting for your signature", "మీ సంతకం కోసం వేచి ఉన్న నోట్స్", "आपके हस्ताक्षर की प्रतीक्षा में नोट्स"],
  aiDraftCheck: ["AI draft, check and sign", "AI డ్రాఫ్ట్, తనిఖీ చేసి సంతకం చేయండి", "AI ड्राफ़्ट, जाँचें और हस्ताक्षर करें"],
  yourDraftFinish: ["your draft, finish and sign", "మీ డ్రాఫ్ట్, పూర్తి చేసి సంతకం చేయండి", "आपका ड्राफ़्ट, पूरा करें और हस्ताक्षर करें"],
  openNotes: ["Open notes", "నోట్స్ తెరవండి", "नोट्स खोलें"],
  noNotesWaiting: ["No notes waiting. Well done.", "వేచి ఉన్న నోట్స్ లేవు. బాగా చేశారు.", "कोई नोट बाकी नहीं। बहुत बढ़िया।"],
  nothingDue14: ["Nothing due in the next 14 days.", "రాబోయే 14 రోజుల్లో ఏమీ లేదు.", "अगले 14 दिनों में कुछ बाकी नहीं।"],
  loadingAppts: ["Loading appointments.", "అపాయింట్‌మెంట్లు లోడ్ అవుతున్నాయి.", "अपॉइंटमेंट लोड हो रहे हैं।"],
  apptToday: ["Today", "ఈ రోజు", "आज"],
  tomorrow: ["Tomorrow", "రేపు", "कल"],
  earlier: ["Earlier", "ఇంతకు ముందు", "पहले"],
  openPatient: ["Open patient", "రోగిని తెరవండి", "मरीज़ खोलें"],
  timesIndia: ["Times are India time. Only your next visit with each patient is listed here.", "సమయాలు భారత కాలమానంలో ఉన్నాయి. ప్రతి రోగితో మీ తదుపరి సందర్శన మాత్రమే ఇక్కడ ఉంటుంది.", "समय भारत के समय में हैं। यहाँ हर मरीज़ के साथ आपकी केवल अगली मुलाक़ात दिखती है।"],
  stepPatient: ["Permission", "అనుమతి", "अनुमति"],
  stepListen: ["Listen", "వినడం", "सुनें"],
  stepReview: ["Note", "నోట్", "नोट"],
  stepRx: ["Prescribe", "ప్రిస్క్రైబ్", "पर्चा लिखें"],
  stepFinish: ["Follow-up", "ఫాలో-అప్", "फ़ॉलो-अप"],
  stepOf: ["Step {n} of 5", "దశ {n} / 5", "चरण {n} / 5"],
  back: ["Back", "వెనుకకు", "पीछे"],
  next: ["Next", "తదుపరి", "आगे"],
  skipRx: ["Skip, no prescription needed", "దాటవేయండి, ప్రిస్క్రిప్షన్ అవసరం లేదు", "छोड़ें, पर्चे की ज़रूरत नहीं"],
  skipRec: ["Skip recording", "రికార్డింగ్ దాటవేయండి", "रिकॉर्डिंग छोड़ें"],
  langNote: ["", "తెలుగు పాఠం AI సహాయంతో రాయబడింది, వైద్యపరంగా సమీక్షించలేదు.", "हिंदी पाठ AI की मदद से लिखा गया है, चिकित्सकीय रूप से जाँचा नहीं गया।"],
} as const;
export type Key = keyof typeof S;
const IDX: Record<Lang, number> = { en: 0, te: 1, hi: 2 };
export function tr(lang: Lang, k: Key): string {
  return S[k][IDX[lang]] || S[k][0];
}
export const ALL_KEYS = Object.keys(S) as Key[];
export const RAW = S;
/** M9 (QA-M9-03): doctor Today, Appointments and consultation step-bar strings. Telugu and Hindi are
 * AI-written and unreviewed; the key-coverage test in logic.test.ts checks every one is translated and wired. */
// M10 Phase 2b: the redesigned Today and Schedule (d-today, d-appointments) say "Needs you", "Later" and the
// day strip in visitText.ts (all three languages checked by visitText.test.ts), so the M9 keys they replaced
// (followUpsSoon, startConsult, later, notesWaiting, yourDraftFinish, openNotes, noNotesWaiting, nothingDue14,
// apptToday, tomorrow, earlier, openPatient, aiDraftCheck) are no longer drawn on those screens.
export const M9_DOCTOR_KEYS = [
  "goodMorning", "goodAfternoon", "goodEvening", "loadingDay", "nextUp", "openChart",
  "loadingAppts",
  "timesIndia", "stepPatient", "stepListen", "stepReview", "stepRx", "stepFinish", "stepOf",
  "back", "next", "skipRx", "skipRec",
] as const satisfies readonly Key[];
