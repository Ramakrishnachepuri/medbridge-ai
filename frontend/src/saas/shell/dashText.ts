// M9 UI (owner design direction, 14 Dec 2026): the words on the redesigned dashboards, in English,
// Telugu and Hindi. English is the reference; Telugu and Hindi were written with AI help and are NOT
// reviewed by a translator (the workspace shows the AI-written note whenever they are in use).
// dashText.test.ts checks every key has three non-empty, different languages and passes the copy rules.
import { type Lang, pick, type T3 } from "./i18n";
import { CLINIC_TZ } from "./zone";

export const DASH_TEXT = Object.freeze({
  goodMorning: ["Good morning", "శుభోదయం", "सुप्रभात"],
  goodAfternoon: ["Good afternoon", "శుభ మధ్యాహ్నం", "नमस्कार"],
  goodEvening: ["Good evening", "శుభ సాయంత్రం", "शुभ संध्या"],
  patientSummary: ["Here is your health at a glance.", "మీ ఆరోగ్యం ఒక్క చూపులో.", "आपकी सेहत एक नज़र में।"],
  doctorSummary: ["Your day at a glance and what needs you next.", "ఒక్క చూపులో మీ రోజు, తర్వాత మీరు చేయాల్సింది.", "एक नज़र में आपका दिन और आगे क्या करना है।"],
  quickActions: ["Quick actions", "త్వరిత చర్యలు", "जल्दी के काम"],
  addReport: ["Add a report", "రిపోర్ట్ జోడించండి", "रिपोर्ट जोड़ें"],
  addReportSub: ["Type the values from your lab report", "మీ ల్యాబ్ రిపోర్ట్‌లోని విలువలు నమోదు చేయండి", "अपनी लैब रिपोर्ट के मान लिखें"],
  bookVisit: ["Book a visit", "సందర్శన బుక్ చేయండి", "मुलाक़ात बुक करें"],
  bookVisitSub: ["Pick a doctor and a time", "డాక్టర్‌ను, సమయాన్ని ఎంచుకోండి", "डॉक्टर और समय चुनें"],
  askSub: ["General health questions with sources", "మూలాలతో సాధారణ ఆరోగ్య ప్రశ్నలు", "स्रोतों के साथ सामान्य स्वास्थ्य सवाल"],
  myMedicines: ["My medicines", "నా మందులు", "मेरी दवाइयाँ"],
  myMedicinesSub: ["What you take and when", "మీరు ఏమి, ఎప్పుడు వేసుకుంటారు", "आप क्या और कब लेते हैं"],
  passport: ["Health Passport", "హెల్త్ పాస్‌పోర్ట్", "हेल्थ पासपोर्ट"],
  passportSub: ["Problems, vitals and prescriptions your doctors signed", "మీ డాక్టర్లు సంతకం చేసిన సమస్యలు, వైటల్స్, ప్రిస్క్రిప్షన్లు", "आपके डॉक्टरों के हस्ताक्षर वाली समस्याएँ, वाइटल्स और पर्चे"],
  shareFamily: ["Share with family", "కుటుంబంతో పంచుకోండి", "परिवार के साथ साझा करें"],
  shareFamilySub: ["Choose who sees what", "ఎవరు ఏమి చూడాలో ఎంచుకోండి", "कौन क्या देखे, चुनें"],
  trendsTitle: ["Recent health trends", "ఇటీవలి ఆరోగ్య ధోరణులు", "हाल के स्वास्थ्य रुझान"],
  trendsEmpty: ["Your trends appear here once you have two or more reports with the same test.", "ఒకే పరీక్షతో రెండు లేదా అంతకంటే ఎక్కువ రిపోర్టులు ఉన్నప్పుడు మీ ధోరణులు ఇక్కడ కనిపిస్తాయి.", "एक ही जाँच की दो या ज़्यादा रिपोर्ट होने पर आपके रुझान यहाँ दिखेंगे।"],
  yourPrivacy: ["Your privacy", "మీ గోప్యత", "आपकी निजता"],
  todaysSchedule: ["Your schedule", "మీ షెడ్యూల్", "आपका कार्यक्रम"],
  scheduleEmpty: ["No visits coming up. Patients book the open times your clinic sets.", "రాబోయే సందర్శనలు లేవు. మీ క్లినిక్ ఇచ్చిన ఖాళీ సమయాల్లో రోగులు బుక్ చేస్తారు.", "कोई आने वाली मुलाक़ात नहीं। मरीज़ आपके क्लिनिक के खुले समय में बुक करते हैं।"],
  viewAll: ["View all", "అన్నీ చూడండి", "सब देखें"],
  time: ["Time", "సమయం", "समय"],
  patient: ["Patient", "రోగి", "मरीज़"],
  visit: ["Visit", "సందర్శన", "मुलाक़ात"],
  mode: ["Where", "ఎక్కడ", "कहाँ"],
  inClinic: ["In clinic", "క్లినిక్‌లో", "क्लिनिक में"],
  video: ["Video", "వీడియో", "वीडियो"],
  scribeTitle: ["AI Medical Scribe", "AI మెడికల్ స్క్రైబ్", "AI मेडिकल स्क्राइब"],
  scribeLine: ["Listens with the patient's permission and writes a draft note for you to check. Audio is never kept.", "రోగి అనుమతితో విని, మీరు తనిఖీ చేయడానికి డ్రాఫ్ట్ నోట్ రాస్తుంది. ఆడియో ఎప్పుడూ ఉంచబడదు.", "मरीज़ की अनुमति से सुनता है और आपके जाँचने के लिए नोट का मसौदा लिखता है। ऑडियो कभी नहीं रखा जाता।"],
  scribeOpen: ["Open the scribe", "స్క్రైబ్ తెరవండి", "स्क्राइब खोलें"],
  newConsult: ["Consultations", "సంప్రదింపులు", "परामर्श"],
  prescriptions: ["Prescriptions", "ప్రిస్క్రిప్షన్లు", "पर्चे"],
  followUps: ["Follow-ups", "ఫాలో-అప్‌లు", "फ़ॉलो-अप"],
  documents: ["Documents", "పత్రాలు", "दस्तावेज़"],
  notes: ["Clinical notes", "క్లినికల్ నోట్స్", "क्लिनिकल नोट्स"],
  familyTitle: ["Family care", "కుటుంబ సంరక్షణ", "परिवार की देखभाल"],
  familySummary: ["See and support the people who shared their health with you.", "తమ ఆరోగ్య వివరాలు మీతో పంచుకున్నవారిని చూసి, సహాయం చేయండి.", "जिन्होंने अपनी सेहत की जानकारी आपसे साझा की है, उन्हें देखें और मदद करें।"],
  sharedSummary: ["What is shared with you", "మీతో పంచుకున్నవి", "आपसे क्या साझा है"],
  peopleCount: ["People you help", "మీరు సహాయం చేసేవారు", "जिनकी आप मदद करते हैं"],
  nextVisitShort: ["Next visit", "తదుపరి సందర్శన", "अगली मुलाक़ात"],
  noneYet: ["None yet", "ఇంకా లేదు", "अभी नहीं"],
  visitsThisWeek: ["Visits this week", "ఈ వారం సందర్శనలు", "इस हफ़्ते की मुलाक़ातें"],
  visitsChartHelp: ["Booked visits per day, India time. Cancelled visits are not counted.", "రోజుకు బుక్ అయిన సందర్శనలు, భారత కాలమానం. రద్దయినవి లెక్కలో లేవు.", "हर दिन बुक हुई मुलाक़ातें, भारत का समय। रद्द मुलाक़ातें नहीं गिनी गईं।"],
  todayActivity: ["Today at the clinic", "ఈ రోజు క్లినిక్‌లో", "आज क्लिनिक में"],
  activityEmpty: ["Nothing booked today yet.", "ఈ రోజు ఇంకా ఏమీ బుక్ కాలేదు.", "आज अभी कुछ बुक नहीं हुआ।"],
  checkedIn: ["Checked in", "చెక్-ఇన్ అయ్యారు", "चेक-इन हुआ"],
  booked: ["Booked", "బుక్ అయింది", "बुक हुई"],
  noShow: ["Did not come", "రాలేదు", "नहीं आए"],
  completed: ["Finished", "పూర్తయింది", "पूरी हुई"],
  cancelled: ["Cancelled", "రద్దయింది", "रद्द"],
  overviewFor: ["Overview for", "అవలోకనం:", "इसका सारांश:"],
  chartTable: ["Numbers behind the chart", "చార్ట్ వెనుక ఉన్న సంఖ్యలు", "चार्ट के पीछे की संख्याएँ"],
  day: ["Day", "రోజు", "दिन"],
  sources: ["Sources", "మూలాలు", "स्रोत"],
  you: ["You", "మీరు", "आप"],
} satisfies Record<string, T3>);

export type DashKey = keyof typeof DASH_TEXT;
export const td = (lang: Lang, k: DashKey): string => pick(DASH_TEXT[k], lang);

/** Morning, afternoon or evening on a clock: the clinic's (India) for doctors and staff, the person's own
 * device clock for a patient (M9-TZ: patient views use the patient's zone). */
export function greetingKey(now: number, tz: string = CLINIC_TZ): "goodMorning" | "goodAfternoon" | "goodEvening" {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(now));
  return hour < 12 ? "goodMorning" : hour < 17 ? "goodAfternoon" : "goodEvening";
}

/** "Good evening, Asha": the first name only, without "(synthetic)" or similar notes in brackets. */
export function greeting(lang: Lang, name: string, now: number, tz: string = CLINIC_TZ): string {
  const first = name.replace(/\s*\(.*?\)/g, "").trim();
  return `${td(lang, greetingKey(now, tz))}${first ? `, ${first}` : ""}`;
}
