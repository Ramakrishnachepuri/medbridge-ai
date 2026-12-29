// P5.5 words for the connected history on My health records (one timeline of reports, prescriptions,
// medicines and visits, and how results changed). English, Telugu and Hindi. Telugu and Hindi are
// AI-written and await review by a native medical translator (the screen says so). Plain words, no
// technical terms, no em or en dashes and no hyphen used as a dash. history.test.ts checks every key.
import type { Lang } from "./types";

type Entry = Record<Lang, string>;
export const HT = {
  title: { en: "Your health story", te: "మీ ఆరోగ్య చరిత్ర", hi: "आपकी सेहत का सफ़र" },
  title_family: { en: "Health story", te: "ఆరోగ్య చరిత్ర", hi: "सेहत का सफ़र" },
  intro: {
    en: "Your reports, prescriptions, medicines and visits in one place, newest first. Only what you have saved or a doctor has signed is shown.",
    te: "మీ రిపోర్టులు, ప్రిస్క్రిప్షన్లు, మందులు, సందర్శనలు ఒకే చోట, కొత్తవి ముందు. మీరు సేవ్ చేసినవి లేదా డాక్టర్ సంతకం చేసినవి మాత్రమే కనిపిస్తాయి.",
    hi: "आपकी रिपोर्ट, पर्चे, दवाइयाँ और मुलाक़ातें एक जगह, नई सबसे पहले। सिर्फ़ वही दिखता है जो आपने सेव किया या डॉक्टर ने हस्ताक्षर किया।",
  },
  note: {
    en: "This puts your own records in order. It is not a diagnosis. Please talk to your doctor about any change.",
    te: "ఇది మీ స్వంత రికార్డులను క్రమంలో చూపుతుంది. ఇది రోగ నిర్ధారణ కాదు. ఏ మార్పు గురించైనా మీ డాక్టర్‌తో మాట్లాడండి.",
    hi: "यह आपके अपने रिकॉर्ड को क्रम में दिखाता है। यह बीमारी की पहचान नहीं है। किसी भी बदलाव के बारे में अपने डॉक्टर से बात करें।",
  },
  ai_note: { en: "", te: "ఈ తెలుగు పదాలు AI సహాయంతో రాసినవి, ఇంకా అనువాదకుడు సరిచూడలేదు.", hi: "ये हिंदी शब्द AI की मदद से लिखे गए हैं, अभी अनुवादक ने नहीं जाँचे।" },
  tab_timeline: { en: "Timeline", te: "కాలక్రమం", hi: "समय के क्रम में" },
  tab_trends: { en: "How results changed", te: "ఫలితాలు ఎలా మారాయి", hi: "नतीजे कैसे बदले" },
  tab_medicines: { en: "Medicines and where they came from", te: "మందులు, అవి ఎక్కడి నుంచి వచ్చాయి", hi: "दवाइयाँ और वे कहाँ से आईं" },
  empty: { en: "Nothing saved yet. Reports, medicines and visits you add will appear here.", te: "ఇంకా ఏమీ సేవ్ చేయలేదు. మీరు జోడించే రిపోర్టులు, మందులు, సందర్శనలు ఇక్కడ కనిపిస్తాయి.", hi: "अभी कुछ सेव नहीं है। आप जो रिपोर्ट, दवाइयाँ और मुलाक़ातें जोड़ेंगे, वे यहाँ दिखेंगी।" },
  no_trends: { en: "A result needs to be saved on two different days before we can show how it changed.", te: "ఫలితం ఎలా మారిందో చూపడానికి అది రెండు వేర్వేరు రోజుల్లో సేవ్ అయి ఉండాలి.", hi: "नतीजा कैसे बदला, यह दिखाने के लिए उसे दो अलग दिनों पर सेव होना चाहिए।" },
  no_medicines: { en: "No medicines saved yet.", te: "ఇంకా మందులు సేవ్ చేయలేదు.", hi: "अभी कोई दवा सेव नहीं है।" },
  not_shared: { en: "Not shared with you: {what}.", te: "మీతో పంచుకోలేదు: {what}.", hi: "आपके साथ साझा नहीं: {what}।" },
  area_reports: { en: "reports", te: "రిపోర్టులు", hi: "रिपोर्ट" },
  area_prescriptions: { en: "signed prescriptions", te: "సంతకం చేసిన ప్రిస్క్రిప్షన్లు", hi: "हस्ताक्षरित पर्चे" },
  area_medicines: { en: "medicines", te: "మందులు", hi: "दवाइयाँ" },
  area_visits: { en: "visits", te: "సందర్శనలు", hi: "मुलाक़ातें" },
  k_report: { en: "Report", te: "రిపోర్ట్", hi: "रिपोर्ट" },
  k_prescription: { en: "Signed prescription", te: "సంతకం చేసిన ప్రిస్క్రిప్షన్", hi: "हस्ताक्षरित पर्चा" },
  k_medicine: { en: "Medicine started", te: "మందు మొదలైంది", hi: "दवा शुरू हुई" },
  k_visit: { en: "Visit", te: "సందర్శన", hi: "मुलाक़ात" },
  k_visit_upcoming: { en: "Coming visit", te: "రాబోయే సందర్శన", hi: "आने वाली मुलाक़ात" },
  report_line: { en: "{n} results saved", te: "{n} ఫలితాలు సేవ్ అయ్యాయి", hi: "{n} नतीजे सेव हैं" },
  report_line_one: { en: "1 result saved", te: "1 ఫలితం సేవ్ అయింది", hi: "1 नतीजा सेव है" },
  outside: { en: "{n} outside the usual range", te: "{n} సాధారణ పరిధికి బయట", hi: "{n} सामान्य सीमा से बाहर" },
  unclear: { en: "{n} not clear, check the paper", te: "{n} స్పష్టంగా లేవు, కాగితం సరిచూడండి", hi: "{n} साफ़ नहीं, काग़ज़ देखें" },
  rx_line: { en: "Signed by {doctor}, {n} medicines", te: "{doctor} సంతకం చేశారు, {n} మందులు", hi: "{doctor} ने हस्ताक्षर किए, {n} दवाइयाँ" },
  rx_line_one: { en: "Signed by {doctor}, 1 medicine", te: "{doctor} సంతకం చేశారు, 1 మందు", hi: "{doctor} ने हस्ताक्षर किए, 1 दवा" },
  visit_with: { en: "With {doctor}", te: "{doctor} తో", hi: "{doctor} के साथ" },
  s_self: { en: "Added by you or your family", te: "మీరు లేదా మీ కుటుంబం జోడించారు", hi: "आपने या आपके परिवार ने जोड़ा" },
  s_device_confirmed: { en: "Read from your photo or file and checked by you", te: "మీ ఫోటో లేదా ఫైల్ నుంచి చదివి, మీరు సరిచూశారు", hi: "आपकी फ़ोटो या फ़ाइल से पढ़ा और आपने जाँचा" },
  s_sample_data: { en: "Made up sample, not a real result", te: "కల్పిత నమూనా, నిజమైన ఫలితం కాదు", hi: "बनाया हुआ नमूना, असली नतीजा नहीं" },
  s_doctor_confirmed: { en: "From a prescription your doctor signed", te: "మీ డాక్టర్ సంతకం చేసిన ప్రిస్క్రిప్షన్ నుంచి", hi: "आपके डॉक्टर के हस्ताक्षर वाले पर्चे से" },
  s_photo: { en: "Read from a photo and checked by you", te: "ఫోటో నుంచి చదివి, మీరు సరిచూశారు", hi: "फ़ोटो से पढ़ा और आपने जाँचा" },
  s_imported: { en: "Brought in from your earlier app", te: "మీ పాత యాప్ నుంచి తెచ్చినది", hi: "आपके पुराने ऐप से लाया गया" },
  s_doctor_signed: { en: "Signed by a doctor", te: "డాక్టర్ సంతకం చేశారు", hi: "डॉक्टर ने हस्ताक्षर किए" },
  s_visit: { en: "Booked visit", te: "బుక్ చేసిన సందర్శన", hi: "बुक की गई मुलाक़ात" },
  d_higher: { en: "Higher than last time", te: "క్రితంసారి కంటే ఎక్కువ", hi: "पिछली बार से ज़्यादा" },
  d_lower: { en: "Lower than last time", te: "క్రితంసారి కంటే తక్కువ", hi: "पिछली बार से कम" },
  d_same: { en: "Same as last time", te: "క్రితంసారి లాగే", hi: "पिछली बार जैसा" },
  f_low: { en: "below the usual range", te: "సాధారణ పరిధి కంటే తక్కువ", hi: "सामान्य सीमा से कम" },
  f_high: { en: "above the usual range", te: "సాధారణ పరిధి కంటే ఎక్కువ", hi: "सामान्य सीमा से ज़्यादा" },
  f_normal: { en: "in the usual range", te: "సాధారణ పరిధిలో", hi: "सामान्य सीमा में" },
  f_unknown: { en: "no range to compare", te: "పోల్చడానికి పరిధి లేదు", hi: "तुलना के लिए सीमा नहीं" },
  latest: { en: "Latest {value} {unit} on {date}, {flag}", te: "తాజాగా {date}న {value} {unit}, {flag}", hi: "ताज़ा {date} को {value} {unit}, {flag}" },
  readings: { en: "{n} results, from {first} to {last}", te: "{n} ఫలితాలు, {first} నుంచి {last} వరకు", hi: "{n} नतीजे, {first} से {last} तक" },
  corrected: { en: "changed by you", te: "మీరు మార్చారు", hi: "आपने बदला" },
  since: { en: "Since {date}", te: "{date} నుంచి", hi: "{date} से" },
  no_start: { en: "Start day not saved", te: "మొదలైన రోజు సేవ్ కాలేదు", hi: "शुरू होने का दिन सेव नहीं" },
  show_more: { en: "Show more", te: "మరిన్ని చూపించు", hi: "और दिखाएँ" },
  loading: { en: "Loading your health story", te: "మీ ఆరోగ్య చరిత్ర లోడ్ అవుతోంది", hi: "आपकी सेहत का सफ़र लोड हो रहा है" },
  failed: { en: "We could not load this now. Please try again later.", te: "ఇప్పుడు దీన్ని లోడ్ చేయలేకపోయాం. కొంతసేపటి తర్వాత మళ్లీ ప్రయత్నించండి.", hi: "अभी इसे लोड नहीं कर सके। थोड़ी देर बाद फिर कोशिश करें।" },
} satisfies Record<string, Entry>;

export type HKey = keyof typeof HT;

export function ht(lang: Lang, key: HKey, vars: Record<string, string | number> = {}): string {
  const e: Entry = HT[key];
  const raw = e[lang] || e.en;
  return raw.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}
