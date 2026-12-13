// M4 Clinic and Admin workspace strings in English, Telugu and Hindi. Telugu and Hindi were written
// with AI help and are NOT reviewed by a translator (the screen says so whenever they are in use).
// Messages from the server (refusal reasons) stay in English for now.
export type Lang = "en" | "te" | "hi";
const S = {
  overview: ["Overview", "అవలోకనం", "सारांश"],
  frontDesk: ["Front desk", "ఫ్రంట్ డెస్క్", "फ़्रंट डेस्क"],
  members: ["Members", "సభ్యులు", "सदस्य"],
  clinics: ["Clinics", "క్లినిక్‌లు", "क्लिनिक"],
  doctors: ["Doctors", "డాక్టర్లు", "डॉक्टर"],
  schedules: ["Schedules", "షెడ్యూల్‌లు", "समय-सारणी"],
  billing: ["Plan and billing", "ప్లాన్ మరియు బిల్లింగ్", "प्लान और बिलिंग"],
  analytics: ["Analytics", "విశ్లేషణ", "विश्लेषण"],
  audit: ["Audit log", "ఆడిట్ లాగ్", "ऑडिट लॉग"],
  breakGlass: ["Break-glass", "బ్రేక్-గ్లాస్", "ब्रेक-ग्लास"],
  flags: ["Feature flags", "ఫీచర్ ఫ్లాగ్‌లు", "फ़ीचर फ़्लैग"],
  organisations: ["Organisations", "సంస్థలు", "संस्थाएँ"],
  checkIn: ["Check in", "చెక్ ఇన్", "चेक इन"],
  noShow: ["No-show", "రాలేదు", "नहीं आए"],
  cancel: ["Cancel", "రద్దు", "रद्द करें"],
  invite: ["Send invitation", "ఆహ్వానం పంపండి", "निमंत्रण भेजें"],
  suspend: ["Suspend", "నిలిపివేయండి", "निलंबित करें"],
  reactivate: ["Reactivate", "మళ్లీ ప్రారంభించండి", "फिर से चालू करें"],
  save: ["Save", "సేవ్ చేయండి", "सहेजें"],
  verify: ["Verify as second reviewer", "రెండవ సమీక్షకుడిగా ధృవీకరించండి", "दूसरे समीक्षक के रूप में सत्यापित करें"],
  sendReview: ["Send for review", "సమీక్షకు పంపండి", "समीक्षा के लिए भेजें"],
  generate: ["Open slots", "స్లాట్‌లు తెరవండి", "स्लॉट खोलें"],
  refund: ["Refund (test mode)", "రీఫండ్ (టెస్ట్ మోడ్)", "रिफ़ंड (टेस्ट मोड)"],
  download: ["Download CSV", "CSV డౌన్‌లోడ్", "CSV डाउनलोड"],
  noPatientData: [
    "Admins see times, doctors, status and counts only. Patient names, reasons and notes are never shown here.",
    "అడ్మిన్‌లకు సమయం, డాక్టర్, స్థితి, సంఖ్యలు మాత్రమే కనిపిస్తాయి. రోగి పేర్లు, కారణాలు, నోట్స్ ఇక్కడ ఎప్పుడూ కనిపించవు.",
    "एडमिन को केवल समय, डॉक्टर, स्थिति और गिनती दिखती है। मरीज़ के नाम, कारण और नोट्स यहाँ कभी नहीं दिखते।",
  ],
  billingOff: ["Billing is not active. No card or payment details are collected here.", "బిల్లింగ్ ప్రారంభించలేదు. ఇక్కడ కార్డు లేదా చెల్లింపు వివరాలు తీసుకోరు.", "बिलिंग चालू नहीं है। यहाँ कार्ड या भुगतान का कोई विवरण नहीं लिया जाता।"],
  langNote: ["", "తెలుగు పాఠం AI సహాయంతో రాయబడింది, అనువాదకుడు ఇంకా సమీక్షించలేదు.", "हिंदी पाठ AI की मदद से लिखा गया है, अनुवादक ने अभी नहीं जाँचा।"],
} as const;
export type Key = keyof typeof S;
const IDX: Record<Lang, number> = { en: 0, te: 1, hi: 2 };
export function ta(lang: Lang, k: Key): string {
  return S[k][IDX[lang]] || S[k][0];
}
export const ADMIN_KEYS = Object.keys(S) as Key[];
export const ADMIN_RAW = S;

export const ROLE_NAME: Record<string, string> = {
  doctor: "Doctor",
  doctor_assistant: "Doctor's assistant",
  front_desk: "Front desk",
  tenant_admin: "Clinic admin",
  billing_admin: "Billing admin",
  platform_admin: "Platform admin",
  platform_support: "Platform support",
  auditor: "Auditor",
};
export const STATUS_NAME: Record<string, string> = {
  applied: "Applied",
  under_review: "Under review",
  verified: "Verified",
  suspended: "Suspended",
  rejected: "Rejected",
  pending_payment: "Waiting for payment",
  confirmed: "Confirmed",
  checked_in: "Checked in",
  in_progress: "In consultation",
  completed: "Completed",
  cancelled_by_patient: "Cancelled by patient",
  cancelled_by_clinic: "Cancelled by clinic",
  no_show: "No-show",
  refunded: "Refunded",
  captured: "Paid (test mode)",
  partially_refunded: "Part refunded",
  active: "Active",
  invited: "Invited",
  accepted: "Accepted",
  revoked: "Withdrawn",
  expired: "Expired",
  awaiting_approval: "Waiting for a second admin",
  ended: "Ended, to review",
  reviewed: "Reviewed, patient told",
};
export const CHECK_NAME: Record<string, string> = {
  nmr_search: "National Medical Register search",
  imr_search: "Indian Medical Register search",
  smc_certificate: "State Medical Council certificate",
  govt_id: "Government ID",
  degree: "Medical degree",
  telemedicine_course: "Telemedicine course",
  video_interview: "Video interview",
  blacklist_check: "Removed or suspended list check",
};
export const WEEKDAY = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const MODE_NAME: Record<string, string> = { video: "Video", audio: "Audio", text: "Chat", in_person: "In clinic" };
