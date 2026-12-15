// M9 parity #3 (WP-I sweep): the patient and family screens' remaining words in English, Telugu and Hindi:
// visit modes and states, what someone can see or do, access history actions, and the visits, sharing,
// permissions and history screens. English is the reference and stays word for word what it was. Telugu
// and Hindi were written with AI help and are NOT reviewed by a translator, a doctor or a lawyer (the
// workspace shows the AI-written note whenever they are in use). ptText.test.ts checks every entry.
import { ACTION_TEXT, MODE_TEXT, SCOPE_TEXT, STATUS_TEXT } from "./i18n";
import type { Lang } from "./types";

type T3 = readonly [string, string, string];
const IDX: Record<Lang, number> = { en: 0, te: 1, hi: 2 };
const p3 = (t: T3 | undefined, lang: Lang, fallback: string) => (t ? t[IDX[lang]] || t[0] : fallback);

export const MODE_T3: Record<string, T3> = {
  video: ["Video", "వీడియో", "वीडियो"],
  audio: ["Phone", "ఫోన్", "फ़ोन"],
  text: ["Chat", "చాట్", "चैट"],
  in_person: ["In clinic", "క్లినిక్‌లో", "क्लिनिक में"],
};
export const STATUS_T3: Record<string, T3> = {
  pending_payment: ["Waiting for payment", "చెల్లింపు కోసం వేచి ఉంది", "भुगतान का इंतज़ार"],
  confirmed: ["Confirmed", "నిర్ధారించబడింది", "पक्की"],
  checked_in: ["Checked in", "చెక్-ఇన్ అయ్యారు", "चेक-इन हुआ"],
  in_progress: ["In progress", "జరుగుతోంది", "चल रही है"],
  completed: ["Completed", "పూర్తయింది", "पूरी हुई"],
  cancelled_by_patient: ["Cancelled by you", "మీరు రద్దు చేశారు", "आपने रद्द की"],
  cancelled_by_clinic: ["Cancelled by the clinic", "క్లినిక్ రద్దు చేసింది", "क्लिनिक ने रद्द की"],
  no_show: ["Missed", "హాజరు కాలేదు", "छूट गई"],
  refunded: ["Refunded", "డబ్బు తిరిగి ఇచ్చారు", "पैसे वापस हुए"],
};
export const SCOPE_T3: Record<string, T3> = {
  view_summary: ["Summary", "సారాంశం", "सारांश"],
  view_reports: ["Reports", "రిపోర్టులు", "रिपोर्ट"],
  view_medicines: ["Medicines", "మందులు", "दवाइयाँ"],
  view_prescriptions: ["Signed prescriptions", "సంతకం చేసిన ప్రిస్క్రిప్షన్లు", "हस्ताक्षरित पर्चे"],
  view_appointments: ["Visits", "సందర్శనలు", "मुलाक़ातें"],
  manage_records: ["Add reports", "రిపోర్టులు జోడించడం", "रिपोर्ट जोड़ना"],
  manage_medicines: ["Add medicines", "మందులు జోడించడం", "दवाइयाँ जोड़ना"],
  book_appointments: ["Book visits", "సందర్శనలు బుక్ చేయడం", "मुलाक़ात बुक करना"],
  pay: ["Pay", "చెల్లించడం", "भुगतान करना"],
  join_consult: ["Join visits", "సందర్శనల్లో చేరడం", "मुलाक़ात में जुड़ना"],
  receive_notifications: ["Get reminders", "రిమైండర్లు పొందడం", "रिमाइंडर पाना"],
  ask_ai_on_behalf: ["Ask for them", "వారి తరఫున అడగడం", "उनकी ओर से पूछना"],
  demographics: ["Profile", "ప్రొఫైల్", "प्रोफ़ाइल"],
  reports: ["Reports", "రిపోర్టులు", "रिपोर्ट"],
  medicines: ["Medicines", "మందులు", "दवाइयाँ"],
  notes: ["Visit notes", "సందర్శన నోట్స్", "मुलाक़ात के नोट्स"],
  prescriptions: ["Prescriptions", "ప్రిస్క్రిప్షన్లు", "पर्चे"],
  appointments: ["Visits", "సందర్శనలు", "मुलाक़ातें"],
};
export const ACTION_T3: Record<string, T3> = {
  "patient.read": ["Opened your profile", "మీ ప్రొఫైల్ తెరిచారు", "आपकी प्रोफ़ाइल खोली"],
  "reports.read": ["Looked at your reports", "మీ రిపోర్టులు చూశారు", "आपकी रिपोर्ट देखीं"],
  "medicines.read": ["Looked at your medicines", "మీ మందులు చూశారు", "आपकी दवाइयाँ देखीं"],
  "appointments.read": ["Looked at your visits", "మీ సందర్శనలు చూశారు", "आपकी मुलाक़ातें देखीं"],
  "notes.read": ["Looked at your visit notes", "మీ సందర్శన నోట్స్ చూశారు", "आपकी मुलाक़ात के नोट्स देखे"],
  "prescriptions.read": ["Looked at your prescriptions", "మీ ప్రిస్క్రిప్షన్లు చూశారు", "आपके पर्चे देखे"],
  "family.records.read": ["Looked at what you share", "మీరు పంచుకున్నవి చూశారు", "आपकी साझा जानकारी देखी"],
  "family.summary.read": ["Opened your summary", "మీ సారాంశం తెరిచారు", "आपका सारांश खोला"],
  "break_glass.read": ["Emergency access: looked at your records", "అత్యవసర యాక్సెస్: మీ రికార్డులు చూశారు", "आपातकालीन पहुँच: आपके रिकॉर्ड देखे"],
  "break_glass.patient_notified": ["Told you about an emergency review", "అత్యవసర పరిశీలన గురించి మీకు తెలిపారు", "आपको आपातकालीन जाँच के बारे में बताया"],
  "appointment.check_in": ["Checked you in at the clinic", "క్లినిక్‌లో మిమ్మల్ని చెక్-ఇన్ చేశారు", "क्लिनिक में आपका चेक-इन किया"],
  "appointment.cancelled_by_clinic": ["Cancelled your visit", "మీ సందర్శనను రద్దు చేశారు", "आपकी मुलाक़ात रद्द की"],
  "appointment.no_show": ["Marked a visit as missed", "సందర్శనకు హాజరు కాలేదని గుర్తించారు", "मुलाक़ात को छूटी हुई लिखा"],
  "appointment.book": ["Booked a visit for you", "మీ కోసం సందర్శన బుక్ చేశారు", "आपके लिए मुलाक़ात बुक की"],
  "appointment.rebook": ["Rebooked a visit for you", "మీ కోసం సందర్శన మళ్లీ బుక్ చేశారు", "आपके लिए मुलाक़ात फिर से बुक की"],
  "appointment.cancelled_by_patient": ["Cancelled a visit", "సందర్శన రద్దు చేశారు", "मुलाक़ात रद्द की"],
  "report.add": ["Added a report", "రిపోర్ట్ జోడించారు", "रिपोर्ट जोड़ी"],
  "medicine.add": ["Added a medicine", "మందు జోడించారు", "दवा जोड़ी"],
  "family.accept": ["Accepted your invitation", "మీ ఆహ్వానాన్ని అంగీకరించారు", "आपका निमंत्रण स्वीकार किया"],
  "family.leave": ["Stopped helping you", "మీకు సహాయం ఆపేశారు", "आपकी मदद बंद की"],
};

export const modeText = (lang: Lang, m: string) => p3(MODE_T3[m], lang, MODE_TEXT[m] ?? m);
export const statusText = (lang: Lang, s: string) => p3(STATUS_T3[s], lang, STATUS_TEXT[s] ?? s);
export const scopeText = (lang: Lang, s: string) => p3(SCOPE_T3[s], lang, SCOPE_TEXT[s] ?? s);
export const actionText = (lang: Lang, a: string) => p3(ACTION_T3[a], lang, ACTION_TEXT[a] ?? a);
