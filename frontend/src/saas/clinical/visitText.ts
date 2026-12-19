// M10 Phase 2b: words of the redesigned doctor screens (mockups d-today, d-appointments, d-patients,
// d-chart, d-notes, d-rx, d-visit-1 to 5) in English, Telugu and Hindi. English is the reference; Telugu
// and Hindi need a human reviewer before real use (O10). Every key has all three languages
// (visitText.test.ts checks). {x} is filled in.
import { type Lang, pick, type T3 } from "../shell/i18n";

export const DV_TEXT = Object.freeze({
  visitsToday: ["Visits today", "ఈ రోజు సందర్శనలు", "आज की मुलाक़ातें"],
  notesToSign: ["Notes to sign", "సంతకం చేయాల్సిన నోట్స్", "हस्ताक्षर बाकी नोट्स"],
  followDue: ["Follow-ups due", "రావాల్సిన ఫాలో-అప్‌లు", "बाकी फ़ॉलो-अप"],
  consults7: ["Visits in the last 7 days", "గత 7 రోజుల సందర్శనలు", "पिछले 7 दिन की मुलाक़ातें"],
  needsYou: ["Needs you", "మీ కోసం ఎదురుచూస్తున్నవి", "आपका इंतज़ार"],
  notesWaitingN: ["{n} notes waiting for your signature", "మీ సంతకం కోసం {n} నోట్స్ ఎదురుచూస్తున్నాయి", "{n} नोट्स आपके हस्ताक्षर का इंतज़ार कर रहे हैं"],
  notesWaiting1: ["1 note waiting for your signature", "మీ సంతకం కోసం 1 నోట్ ఎదురుచూస్తోంది", "1 नोट आपके हस्ताक्षर का इंतज़ार कर रहा है"],
  dueFor: ["{name} due for follow-up", "{name} ఫాలో-అప్‌కు రావాలి", "{name} का फ़ॉलो-अप बाकी है"],
  dueBy: ["{title}, by {date}", "{title}, {date} లోపు", "{title}, {date} तक"],
  nothingNeeds: ["Nothing needs you now.", "ఇప్పుడు మీరు చేయాల్సింది ఏమీ లేదు.", "अभी आपके लिए कुछ नहीं है।"],
  laterToday: ["Later", "తర్వాత", "बाद में"],
  doneToday: ["Done today ({n})", "ఈ రోజు పూర్తయినవి ({n})", "आज पूरी हुईं ({n})"],
  visitSeen: ["Seen", "చూశారు", "देख लिया"],
  visitNoShow: ["Did not come", "రాలేదు", "नहीं आए"],
  online: ["Online", "ఆన్‌లైన్", "ऑनलाइन"],
  inClinic: ["In clinic", "క్లినిక్‌లో", "क्लिनिक में"],
  shared: ["{list} shared", "{list} పంచుకున్నారు", "{list} साझा"],
  nothingShared: ["Nothing shared yet", "ఇంకా ఏమీ పంచుకోలేదు", "अभी कुछ साझा नहीं"],
  reportsWord: ["Reports", "రిపోర్టులు", "रिपोर्ट"],
  medicinesWord: ["Medicines", "మందులు", "दवाइयाँ"],
  startVisit: ["Start visit", "సందర్శన ప్రారంభించండి", "मुलाक़ात शुरू करें"],
  start: ["Start", "ప్రారంభించండి", "शुरू करें"],
  chart: ["Chart", "చార్ట్", "चार्ट"],
  allDays: ["All", "అన్నీ", "सभी"],
  noVisitsDay: ["No visits on this day.", "ఈ రోజు సందర్శనలు లేవు.", "इस दिन कोई मुलाक़ात नहीं।"],
  // M10 final (GAPS track, gap 6): Schedule > My hours
  schedAppts: ["Appointments", "అపాయింట్‌మెంట్‌లు", "अपॉइंटमेंट"],
  schedHours: ["My hours", "నా సమయాలు", "मेरे घंटे"],
  weeklyHours: ["Weekly hours", "వారపు సమయాలు", "हफ़्ते के घंटे"],
  noWeekly: ["No weekly hours are set for you at this clinic yet.", "ఈ క్లినిక్‌లో మీకు ఇంకా వారపు సమయాలు నిర్ణయించలేదు.", "इस क्लिनिक में आपके हफ़्ते के घंटे अभी तय नहीं हैं।"],
  slotEvery: ["{start} to {end}, a visit every {n} minutes", "{start} నుండి {end} వరకు, ప్రతి {n} నిమిషాలకు ఒక సందర్శన", "{start} से {end}, हर {n} मिनट पर एक मुलाक़ात"],
  hoursOff: ["Not in use", "వాడుకలో లేదు", "उपयोग में नहीं"],
  daysOff: ["Days off ahead", "రాబోయే సెలవులు", "आगे की छुट्टियाँ"],
  noDaysOff: ["No days off ahead.", "రాబోయే సెలవులు లేవు.", "आगे कोई छुट्टी नहीं।"],
  wholeClinic: ["Whole clinic", "మొత్తం క్లినిక్", "पूरा क्लिनिक"],
  openTimes: ["Open times in the next 14 days", "రాబోయే 14 రోజుల్లో ఖాళీ సమయాలు", "अगले 14 दिनों में खाली समय"],
  bookedTimes: ["Booked in the next 14 days", "రాబోయే 14 రోజుల్లో బుక్ అయినవి", "अगले 14 दिनों में बुक"],
  nextOpen: ["Next open time: {when}", "తదుపరి ఖాళీ సమయం: {when}", "अगला खाली समय: {when}"],
  noOpen: ["No open times. Ask your clinic admin to open more in Schedules.", "ఖాళీ సమయాలు లేవు. షెడ్యూల్‌లలో మరిన్ని తెరవమని క్లినిక్ అడ్మిన్‌ను అడగండి.", "कोई खाली समय नहीं। क्लिनिक एडमिन से शेड्यूल में और खोलने को कहें।"],
  pausedNote: ["Your clinic has paused new bookings for you since {day}. Visits already booked stay.", "{day} నుండి మీ క్లినిక్ మీకు కొత్త బుకింగ్‌లను ఆపింది. ఇప్పటికే బుక్ అయిన సందర్శనలు అలాగే ఉంటాయి.", "{day} से आपके क्लिनिक ने आपकी नई बुकिंग रोक दी है। पहले से बुक मुलाक़ातें बनी रहती हैं।"],
  loadingHours: ["Loading your hours...", "మీ సమయాలు లోడ్ అవుతున్నాయి...", "आपके घंटे लोड हो रहे हैं..."],
  hoursNote: ["Your weekly hours, days off and open times are set by your clinic in Schedules. Ask your clinic admin to change them.", "మీ వారపు సమయాలు, సెలవులు, తెరిచిన సమయాలను మీ క్లినిక్ షెడ్యూల్‌లలో నిర్ణయిస్తుంది. మార్చడానికి క్లినిక్ అడ్మిన్‌ను అడగండి.", "आपके हफ़्ते के घंटे, छुट्टियाँ और खुले समय आपका क्लिनिक शेड्यूल में तय करता है। बदलने के लिए क्लिनिक एडमिन से कहें।"],
  visitOf: ["Visit: {name}", "సందర్శన: {name}", "मुलाक़ात: {name}"],
  permAsk: ["Ask {name} before recording. The recording is used only to draft your note.", "రికార్డ్ చేసే ముందు {name} ను అడగండి. రికార్డింగ్ మీ నోట్ డ్రాఫ్ట్ కోసం మాత్రమే.", "रिकॉर्ड करने से पहले {name} से पूछें। रिकॉर्डिंग सिर्फ़ आपके नोट का ड्राफ़्ट बनाने के लिए है।"],
  permAgreed: ["{name} agreed to recording for this visit", "ఈ సందర్శనకు రికార్డింగ్‌కు {name} అంగీకరించారు", "{name} इस मुलाक़ात की रिकॉर्डिंग के लिए मान गए"],
  permNeedTick: ["Tick this once {name} has clearly said yes.", "{name} స్పష్టంగా అవును అన్న తర్వాత దీన్ని టిక్ చేయండి.", "{name} के साफ़ हाँ कहने के बाद इसे टिक करें।"],
  startListening: ["Start listening", "వినడం ప్రారంభించండి", "सुनना शुरू करें"],
  writeWithout: ["Write without recording", "రికార్డ్ చేయకుండా రాయండి", "बिना रिकॉर्डिंग लिखें"],
  whatSaid: ["What was said", "మాట్లాడినది", "क्या कहा गया"],
  stopDraft: ["Stop and draft note", "ఆపి నోట్ డ్రాఫ్ట్ చేయండి", "रोकें और नोट का ड्राफ़्ट बनाएँ"],
  patientStop: ["Patient said stop", "రోగి ఆపమన్నారు", "मरीज़ ने रुकने को कहा"],
  aiDraftCheck: ["AI draft. Check every line before signing.", "AI డ్రాఫ్ట్. సంతకం చేసే ముందు ప్రతి లైన్ తనిఖీ చేయండి.", "AI ड्राफ़्ट। हस्ताक्षर से पहले हर पंक्ति जाँचें।"],
  saveDraft: ["Save draft", "డ్రాఫ్ట్ సేవ్ చేయండి", "ड्राफ़्ट सहेजें"],
  signNote: ["Sign note", "నోట్‌పై సంతకం చేయండి", "नोट पर हस्ताक्षर करें"],
  symptoms: ["Symptoms", "లక్షణాలు", "लक्षण"],
  findings: ["Findings", "పరీక్షలో కనుగొన్నవి", "जाँच के नतीजे"],
  assessment: ["Assessment", "అంచనా", "आकलन"],
  plan: ["Plan", "ప్రణాళిక", "योजना"],
  comeBackIn: ["Come back in", "మళ్లీ రావాల్సింది", "दोबारा आएँ"],
  reason: ["Reason", "కారణం", "कारण"],
  addToPlan: ["Add to care plan for {name}", "{name} కేర్ ప్లాన్‌లో జోడించండి", "{name} की देखभाल योजना में जोड़ें"],
  finishVisit: ["Finish visit", "సందర్శన ముగించండి", "मुलाक़ात पूरी करें"],
  joinVideo: ["Join video", "వీడియోలో చేరండి", "वीडियो में जुड़ें"],
  joinOpens: ["The video link opens at {t}.", "వీడియో లింక్ {t} కు తెరుచుకుంటుంది.", "वीडियो लिंक {t} पर खुलेगा।"],
  waiting: ["Waiting ({n})", "ఎదురుచూస్తున్నవి ({n})", "बाकी ({n})"],
  signed: ["Signed", "సంతకం చేసినవి", "हस्ताक्षर किए"],
  open: ["Open", "తెరవండి", "खोलें"],
  draftScribe: ["Draft from scribe", "స్క్రైబ్ డ్రాఫ్ట్", "स्क्राइब का ड्राफ़्ट"],
  draftTyped: ["Typed", "టైప్ చేసినది", "टाइप किया"],
  filterAll: ["All", "అందరూ", "सभी"],
  filterDue: ["Follow-up due", "ఫాలో-అప్ రావాల్సినవారు", "फ़ॉलो-अप बाकी"],
  noneDue: ["No patient is due for a follow-up.", "ఫాలో-అప్‌కు రావాల్సిన రోగులు లేరు.", "किसी मरीज़ का फ़ॉलो-अप बाकी नहीं।"],
  chartTitle: ["Patient chart", "రోగి చార్ట్", "मरीज़ का चार्ट"],
  accessUntil: ["{list} until {date}", "{date} వరకు {list}", "{date} तक {list}"],
  medRefShort: ["Medical reference", "వైద్య సమాచారం", "चिकित्सा संदर्भ"],
} satisfies Record<string, T3>);
export type DvKey = keyof typeof DV_TEXT;

export function dv(lang: Lang, k: DvKey, vars: Record<string, string | number> = {}): string {
  let s = pick(DV_TEXT[k], lang) || DV_TEXT[k][0];
  for (const [n, v] of Object.entries(vars)) s = s.split(`{${n}}`).join(String(v));
  return s;
}

/** Online or in clinic, the way the mockups say it (video, audio and text are all online). */
export function modeWord(lang: Lang, mode: string): string {
  return mode === "in_person" || mode === "in_clinic" ? dv(lang, "inClinic") : dv(lang, "online");
}

/** What a patient shares with the doctor, in the mockup's words ("Reports and medicines shared"). */
export function sharedLine(lang: Lang, scopes: readonly string[]): string {
  const words = [scopes.some((s) => s.includes("report")) ? dv(lang, "reportsWord") : null, scopes.some((s) => s.includes("medic")) ? dv(lang, "medicinesWord") : null].filter((x): x is string => !!x);
  if (!words.length) return dv(lang, "nothingShared");
  return dv(lang, "shared", { list: words.length === 2 ? (lang === "en" ? `${words[0]} and ${words[1].toLowerCase()}` : words.join(", ")) : words[0] });
}
