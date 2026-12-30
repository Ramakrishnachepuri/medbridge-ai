// M5 Patient and Family workspace strings in English, Telugu and Hindi. Telugu and Hindi were written
// with AI help and are NOT reviewed by a translator, a doctor or a lawyer (the screen says so whenever
// they are in use). Messages from the server (refusal reasons) stay in English for now.
import type { Lang } from "./types";

export const LANG_NOTE = "AI-written, not medically or legally reviewed";
export const DRAFT_LABEL = "Draft profile, pending verification";

const S = {
  home: ["Home", "హోమ్", "होम"],
  records: ["My health records", "నా ఆరోగ్య రికార్డులు", "मेरे स्वास्थ्य रिकॉर्ड"],
  bookings: ["Visits", "సందర్శనలు", "मुलाक़ातें"],
  ask: ["Ask MedBridge", "MedBridge ని అడగండి", "MedBridge से पूछें"],
  sharing: ["Family and sharing", "కుటుంబం మరియు షేరింగ్", "परिवार और साझा करना"],
  consents: ["Your permissions", "మీ అనుమతులు", "आपकी अनुमतियाँ"],
  history: ["Who opened your records", "మీ రికార్డులు ఎవరు తెరిచారు", "आपके रिकॉर्ड किसने खोले"],
  privacy: ["Privacy", "గోప్యత", "गोपनीयता"],
  people: ["People I care for", "నేను చూసుకునే వారు", "जिनकी मैं देखभाल करता/करती हूँ"],
  reports: ["Reports", "రిపోర్టులు", "रिपोर्ट"],
  medicines: ["Medicines", "మందులు", "दवाइयाँ"],
  prescriptions: ["Signed prescriptions", "సంతకం చేసిన ప్రిస్క్రిప్షన్లు", "हस्ताक्षरित पर्चे"],
  nextVisit: ["Next visit", "తదుపరి సందర్శన", "अगली मुलाक़ात"],
  findDoctor: ["Find a doctor", "డాక్టర్‌ను వెతకండి", "डॉक्टर खोजें"],
  myVisits: ["My visits", "నా సందర్శనలు", "मेरी मुलाक़ातें"],
  book: ["Book this time", "ఈ సమయం బుక్ చేయండి", "यह समय बुक करें"],
  cancel: ["Cancel visit", "సందర్శన రద్దు", "मुलाक़ात रद्द करें"],
  rebook: ["Rebook", "మళ్లీ బుక్ చేయండి", "फिर से बुक करें"],
  notShared: ["Not shared with you", "మీతో షేర్ చేయలేదు", "आपसे साझा नहीं किया गया"],
  addReport: ["Add a report", "రిపోర్టు జోడించండి", "रिपोर्ट जोड़ें"],
  addMedicine: ["Add a medicine", "మందు జోడించండి", "दवा जोड़ें"],
  invite: ["Invite", "ఆహ్వానించండి", "आमंत्रित करें"],
  remove: ["Remove", "తొలగించండి", "हटाएँ"],
  save: ["Save", "సేవ్ చేయండి", "सहेजें"],
  withdraw: ["Withdraw", "ఉపసంహరించండి", "वापस लें"],
  give: ["Give consent", "సమ్మతి ఇవ్వండి", "सहमति दें"],
  revoke: ["Stop access", "యాక్సెస్ ఆపండి", "एक्सेस रोकें"],
  accept: ["Accept", "అంగీకరించండి", "स्वीकार करें"],
  decline: ["Decline", "తిరస్కరించండి", "अस्वीकार करें"],
  leave: ["Stop helping", "సహాయం ఆపండి", "मदद बंद करें"],
  askButton: ["Ask", "అడగండి", "पूछें"],
  // Ask MedBridge screen (M9 Ask verification); Telugu and Hindi AI-written, not reviewed
  askPrivacy: [
    "Your privacy comes first: a question with your own values, name or phone number is never sent to any AI. Ask general questions here; ask your doctor about your own results.",
    "మీ గోప్యతే ముందు: మీ స్వంత విలువలు, పేరు లేదా ఫోన్ నంబర్ ఉన్న ప్రశ్న ఏ AI కీ పంపబడదు. ఇక్కడ సాధారణ ప్రశ్నలు అడగండి; మీ స్వంత ఫలితాల గురించి మీ డాక్టర్‌ను అడగండి.",
    "आपकी निजता सबसे पहले: आपकी अपनी वैल्यू, नाम या फ़ोन नंबर वाला सवाल किसी AI को नहीं भेजा जाता। यहाँ सामान्य सवाल पूछें; अपने नतीजों के बारे में अपने डॉक्टर से पूछें।",
  ],
  askLabel: ["Your question", "మీ ప్రశ్న", "आपका सवाल"],
  askExample: ["For example: What is HbA1c and why is it tested?", "ఉదాహరణకు: HbA1c అంటే ఏమిటి, ఈ పరీక్ష ఎందుకు చేస్తారు?", "उदाहरण के लिए: HbA1c क्या है और यह जाँच क्यों होती है?"],
  askAiChip: ["AI, not reviewed by a doctor", "AI, డాక్టర్ సమీక్షించలేదు", "AI, डॉक्टर ने समीक्षा नहीं की"],
  askKeptPrivate: ["Kept private, no AI used", "గోప్యంగా ఉంచాము, AI వాడలేదు", "निजी रखा गया, AI इस्तेमाल नहीं हुआ"],
  askNoAi: ["No AI used", "AI వాడలేదు", "AI इस्तेमाल नहीं हुआ"],
  emergencyTitle: ["Emergency access to your records", "మీ రికార్డులకు అత్యవసర యాక్సెస్", "आपके रिकॉर्ड तक आपातकालीन पहुँच"],
  familyTitle: ["Family and caregivers", "కుటుంబం మరియు సంరక్షకులు", "परिवार और देखभाल करने वाले"],
  doctorsTitle: ["Doctors who can see your records", "మీ రికార్డులు చూడగల డాక్టర్లు", "डॉक्टर जो आपके रिकॉर्ड देख सकते हैं"],
  langNote: [
    "",
    "తెలుగు మరియు హిందీ పదాలు AI సహాయంతో రాశాము; ఇంకా అనువాదకుడు, డాక్టర్ లేదా న్యాయవాది సమీక్షించలేదు (AI-written, not medically or legally reviewed).",
    "तेलुगु और हिंदी शब्द AI की मदद से लिखे गए हैं; अभी किसी अनुवादक, डॉक्टर या वकील ने इनकी समीक्षा नहीं की है (AI-written, not medically or legally reviewed).",
  ],
} as const;

export type Key = keyof typeof S;
export const PATIENT_RAW = S;
export function tp(lang: Lang, k: Key): string {
  const i = lang === "te" ? 1 : lang === "hi" ? 2 : 0;
  return S[k][i] || S[k][0];
}

/** The Ask MedBridge fixed answers; the same text as backend/medbridge/saas/patient.py (a unit test checks). */
/** The emergency answer is country-specific: emergency.ts (M9). */
export const ASK_TEXT: Record<"private" | "scope" | "notCovered", Record<Lang, string>> = {
  private: {
    en: "Your question has your own details in it, so we kept it private: no AI saw it. Please ask your doctor about your own values, or ask a general question without your numbers or name.",
    te: "మీ ప్రశ్నలో మీ స్వంత వివరాలు ఉన్నాయి, అందుకే దీన్ని గోప్యంగా ఉంచాము: ఏ AI కూ ఇది చూపలేదు. మీ విలువల గురించి మీ డాక్టర్‌ను అడగండి, లేదా మీ సంఖ్యలు, పేరు లేకుండా సాధారణ ప్రశ్న అడగండి.",
    hi: "आपके सवाल में आपकी अपनी जानकारी है, इसलिए हमने इसे निजी रखा: किसी AI ने इसे नहीं देखा। अपनी वैल्यू के बारे में अपने डॉक्टर से पूछें, या अपने नंबर और नाम के बिना सामान्य सवाल पूछें।",
  },
  scope: {
    en: "MedBridge cannot advise on doses, medicine changes, diagnosis or prescriptions. Please ask your doctor or pharmacist.",
    te: "మోతాదు, మందుల మార్పు, రోగ నిర్ధారణ లేదా ప్రిస్క్రిప్షన్ గురించి MedBridge సలహా ఇవ్వదు. దయచేసి మీ డాక్టర్ లేదా ఫార్మసిస్ట్‌ను అడగండి.",
    hi: "MedBridge खुराक, दवा बदलने, बीमारी पहचानने या पर्चे के बारे में सलाह नहीं दे सकता। कृपया अपने डॉक्टर या फार्मासिस्ट से पूछें।",
  },
  notCovered: {
    en: "The MedlinePlus library here does not cover this question. Please ask your doctor.",
    te: "ఇక్కడి MedlinePlus లైబ్రరీలో ఈ ప్రశ్నకు సమాచారం లేదు. దయచేసి మీ డాక్టర్‌ను అడగండి.",
    hi: "यहाँ की MedlinePlus लाइब्रेरी में इस सवाल की जानकारी नहीं है। कृपया अपने डॉक्टर से पूछें।",
  },
};

export const SCOPE_TEXT: Record<string, string> = {
  view_summary: "Summary",
  view_reports: "Reports",
  view_medicines: "Medicines",
  view_prescriptions: "Signed prescriptions",
  view_appointments: "Visits",
  manage_records: "Add reports",
  manage_medicines: "Add medicines",
  book_appointments: "Book visits",
  pay: "Pay",
  join_consult: "Join visits",
  receive_notifications: "Get reminders",
  ask_ai_on_behalf: "Ask for them",
  message_doctors: "Message doctors",
  demographics: "Profile",
  reports: "Reports",
  medicines: "Medicines",
  notes: "Visit notes",
  prescriptions: "Prescriptions",
  appointments: "Visits",
};

export const STATUS_TEXT: Record<string, string> = {
  pending_payment: "Waiting for payment",
  confirmed: "Confirmed",
  checked_in: "Checked in",
  in_progress: "In progress",
  completed: "Completed",
  cancelled_by_patient: "Cancelled by you",
  cancelled_by_clinic: "Cancelled by the clinic",
  no_show: "Missed",
  refunded: "Refunded",
};
export const MODE_TEXT: Record<string, string> = { video: "Video", audio: "Phone", text: "Chat", in_person: "In clinic" };

/** Plain words for what happened in Access history. */
export const ACTION_TEXT: Record<string, string> = {
  "patient.read": "Opened your profile",
  "reports.read": "Looked at your reports",
  "medicines.read": "Looked at your medicines",
  "appointments.read": "Looked at your visits",
  "notes.read": "Looked at your visit notes",
  "prescriptions.read": "Looked at your prescriptions",
  "family.records.read": "Looked at what you share",
  "family.summary.read": "Opened your summary",
  "break_glass.read": "Emergency access: looked at your records",
  "break_glass.patient_notified": "Told you about an emergency review",
  "appointment.check_in": "Checked you in at the clinic",
  "appointment.cancelled_by_clinic": "Cancelled your visit",
  "appointment.no_show": "Marked a visit as missed",
  "appointment.book": "Booked a visit for you",
  "appointment.rebook": "Rebooked a visit for you",
  "appointment.cancelled_by_patient": "Cancelled a visit",
  "report.add": "Added a report",
  "medicine.add": "Added a medicine",
  "family.accept": "Accepted your invitation",
  "family.leave": "Stopped helping you",
};
