// wire-docs: words for reading a stored record (report values with their source, unclear parts, charts, abbreviations,
// comparison) and for the medicine read of a prescription or medicine photo. English, Telugu and Hindi. Telugu and
// Hindi are AI-written drafts that await review by a native medical translator (the screen says so). Plain words,
// no em or en dashes. docintel.test.ts checks every key in all three languages and the dash rule.
import type { Lang } from "../shell/i18n";

type Entry = Record<Lang, string>;
export const DIT = {
  section: { en: "Read this document", te: "ఈ పత్రాన్ని చదవండి", hi: "यह दस्तावेज़ पढ़ें" },
  readReport: { en: "Read the values", te: "విలువలు చదవండి", hi: "मान पढ़ें" },
  readMedicines: { en: "Read the medicines", te: "మందులు చదవండి", hi: "दवाएँ पढ़ें" },
  reading: { en: "Reading on your device. The file does not leave MedBridge.", te: "మీ పరికరంలో చదువుతున్నాం. ఫైల్ MedBridge దాటి వెళ్ళదు.", hi: "आपके डिवाइस पर पढ़ रहे हैं। फ़ाइल MedBridge से बाहर नहीं जाती।" },
  typeFound: { en: "Type found", te: "కనుగొన్న రకం", hi: "पहचाना गया प्रकार" },
  typeUnsureLine: { en: "MedBridge is not sure what kind of document this is, so it may have missed something. Please read the paper itself, and show it to your doctor.", te: "ఇది ఏ రకమైన పత్రమో MedBridgeకు ఖచ్చితంగా తెలియదు, అందుకే ఏదైనా తప్పిపోయి ఉండవచ్చు. కాగితాన్నే చదవండి, మీ డాక్టర్‌కు చూపించండి.", hi: "MedBridge पक्का नहीं है कि यह किस तरह का दस्तावेज़ है, इसलिए कुछ छूट गया हो सकता है। काग़ज़ ख़ुद पढ़ें और अपने डॉक्टर को दिखाएँ।" },
  typeOther: { en: "Not one of the usual types. We kept its own title.", te: "సాధారణ రకాల్లో ఒకటి కాదు. దాని శీర్షికనే ఉంచాము.", hi: "यह सामान्य प्रकारों में से नहीं है। हमने इसका अपना शीर्षक रखा है।" },
  sure: { en: "How sure", te: "ఎంత ఖచ్చితం", hi: "कितना पक्का" },
  picture: {
    en: "This looks like a picture, such as a photo or a scan film, not a written report. MedBridge never interprets medical images. It stays in your records.",
    te: "ఇది రాసిన రిపోర్ట్ కాదు, ఫోటో లేదా స్కాన్ ఫిల్మ్ లాంటి చిత్రంలా ఉంది. MedBridge వైద్య చిత్రాలను ఎప్పుడూ వివరించదు. ఇది మీ రికార్డుల్లో ఉంటుంది.",
    hi: "यह लिखी हुई रिपोर्ट नहीं, बल्कि फ़ोटो या स्कैन फ़िल्म जैसी तस्वीर लगती है। MedBridge मेडिकल तस्वीरों को कभी नहीं पढ़ता। यह आपके रिकॉर्ड में रहती है।",
  },
  values: { en: "Values we read", te: "మేము చదివిన విలువలు", hi: "जो मान हमने पढ़े" },
  fromLine: { en: "From page {p}: {line}", te: "పేజీ {p} నుంచి: {line}", hi: "पेज {p} से: {line}" },
  unclear: { en: "Not clear, check it on the paper", te: "స్పష్టంగా లేదు, కాగితంపై సరిచూడండి", hi: "साफ़ नहीं है, पर्चे पर जाँचें" },
  unclearTitle: { en: "Parts we could not read", te: "మేము చదవలేని భాగాలు", hi: "जो हिस्से हम पढ़ नहीं पाए" },
  unsureLine: { en: "Your device was not sure of this line", te: "ఈ లైన్ గురించి మీ పరికరానికి ఖచ్చితత లేదు", hi: "आपका डिवाइस इस पंक्ति को लेकर पक्का नहीं था" },
  chartsTitle: { en: "Charts and graphs", te: "చార్టులు, గ్రాఫ్‌లు", hi: "चार्ट और ग्राफ़" },
  abbrTitle: { en: "Short forms on this report", te: "ఈ రిపోర్ట్‌లోని సంక్షిప్త పదాలు", hi: "इस रिपोर्ट के छोटे रूप" },
  compareTitle: { en: "Compared with your earlier reports", te: "మీ మునుపటి రిపోర్టులతో పోలిక", hi: "आपकी पिछली रिपोर्टों से तुलना" },
  compareNone: { en: "No earlier result of the same test to compare with.", te: "పోల్చడానికి అదే పరీక్ష మునుపటి ఫలితం లేదు.", hi: "तुलना के लिए उसी जाँच का कोई पिछला नतीजा नहीं है।" },
  was: { en: "was {before} on {date}, now {now}", te: "{date} న {before}, ఇప్పుడు {now}", hi: "{date} को {before} था, अब {now}" },
  higher: { en: "higher", te: "ఎక్కువ", hi: "ज़्यादा" },
  lower: { en: "lower", te: "తక్కువ", hi: "कम" },
  same: { en: "the same", te: "అదే", hi: "उतना ही" },
  st_low: { en: "Low", te: "తక్కువ", hi: "कम" },
  st_high: { en: "High", te: "ఎక్కువ", hi: "ज़्यादा" },
  st_normal: { en: "In range", te: "పరిధిలో", hi: "सीमा में" },
  st_abnormal: { en: "Outside range", te: "పరిధి బయట", hi: "सीमा से बाहर" },
  st_unknown: { en: "No range printed", te: "పరిధి ముద్రించలేదు", hi: "सीमा छपी नहीं है" },
  emergency: {
    en: "One value needs urgent care. Please go to the nearest emergency department or call your emergency number now.",
    te: "ఒక విలువకు అత్యవసర సంరక్షణ అవసరం. దయచేసి ఇప్పుడే దగ్గరలోని అత్యవసర విభాగానికి వెళ్ళండి లేదా అత్యవసర నంబర్‌కు కాల్ చేయండి.",
    hi: "एक मान को तुरंत देखभाल चाहिए। कृपया अभी नज़दीकी आपातकालीन विभाग जाएँ या आपातकालीन नंबर पर कॉल करें।",
  },
  urgency_within_24_hours: { en: "See a doctor within 24 hours.", te: "24 గంటల్లో డాక్టర్‌ను కలవండి.", hi: "24 घंटे के अंदर डॉक्टर को दिखाएँ।" },
  urgency_within_1_2_weeks: { en: "See a doctor within 1 to 2 weeks.", te: "1 నుంచి 2 వారాల్లో డాక్టర్‌ను కలవండి.", hi: "1 से 2 हफ़्ते में डॉक्टर को दिखाएँ।" },
  urgency_routine: { en: "Show this at your next routine visit.", te: "మీ తదుపరి సాధారణ సందర్శనలో దీన్ని చూపించండి.", hi: "अगली सामान्य मुलाक़ात में इसे दिखाएँ।" },
  explain: { en: "What this report says", te: "ఈ రిపోర్ట్ ఏమి చెబుతోంది", hi: "यह रिपोर्ट क्या कहती है" },
  draft: {
    en: "A draft explanation that awaits review by a doctor. Ask your doctor before you change anything.",
    te: "డాక్టర్ సమీక్ష కోసం వేచి ఉన్న ముసాయిదా వివరణ. ఏదైనా మార్చే ముందు మీ డాక్టర్‌ను అడగండి.",
    hi: "डॉक्टर की समीक्षा के इंतज़ार में एक मसौदा व्याख्या। कुछ भी बदलने से पहले अपने डॉक्टर से पूछें।",
  },
  awaitingReview: {
    en: "Explanations are not shown yet: they await review by a doctor. The values and where they came from are shown.",
    te: "వివరణలు ఇంకా చూపించడం లేదు: అవి డాక్టర్ సమీక్ష కోసం వేచి ఉన్నాయి. విలువలు, అవి ఎక్కడి నుంచి వచ్చాయో చూపిస్తాము.",
    hi: "व्याख्याएँ अभी नहीं दिखाई जातीं: वे डॉक्टर की समीक्षा के इंतज़ार में हैं। मान और वे कहाँ से आए, यह दिखाया जाता है।",
  },
  checked: { en: "I checked these values against the paper", te: "ఈ విలువలను కాగితంతో సరిచూశాను", hi: "मैंने ये मान पर्चे से मिलाकर देख लिए" },
  checkedDone: { en: "Marked as checked.", te: "సరిచూసినట్టు గుర్తించాము.", hi: "जाँचा हुआ चिह्नित किया।" },
  failed: {
    en: "This document could not be read safely, so nothing is shown. Please read it yourself or ask your doctor.",
    te: "ఈ పత్రాన్ని సురక్షితంగా చదవలేకపోయాం, కాబట్టి ఏమీ చూపించడం లేదు. మీరే చదవండి లేదా మీ డాక్టర్‌ను అడగండి.",
    hi: "यह दस्तावेज़ सुरक्षित रूप से पढ़ा नहीं जा सका, इसलिए कुछ नहीं दिखाया गया। खुद पढ़ें या अपने डॉक्टर से पूछें।",
  },
  pagesNotRead: {
    en: "This file has {total} pages. Only the first {read} were read on this device, so pages {next} to {total} are not in this reading. Please check those pages yourself in the original.",
    te: "ఈ ఫైల్‌లో {total} పేజీలు ఉన్నాయి. ఈ పరికరంలో మొదటి {read} పేజీలు మాత్రమే చదివాము, కాబట్టి {next} నుంచి {total} వరకు పేజీలు ఈ చదువులో లేవు. ఆ పేజీలను అసలు పత్రంలో మీరే చూడండి.",
    hi: "इस फ़ाइल में {total} पेज हैं। इस डिवाइस पर सिर्फ़ पहले {read} पेज पढ़े गए, इसलिए पेज {next} से {total} तक इस पढ़ाई में नहीं हैं। कृपया वे पेज मूल दस्तावेज़ में खुद देखें।",
  },
  noText: {
    en: "We could not find written text in this file. It stays in your records.",
    te: "ఈ ఫైల్‌లో రాసిన అక్షరాలు కనిపించలేదు. ఇది మీ రికార్డుల్లో ఉంటుంది.",
    hi: "इस फ़ाइल में लिखा हुआ पाठ नहीं मिला। यह आपके रिकॉर्ड में रहती है।",
  },
  rateLimited: {
    en: "You have read many documents in the last hour. Please try again later. Emergency guidance never waits.",
    te: "గత గంటలో మీరు చాలా పత్రాలు చదివారు. దయచేసి తర్వాత మళ్ళీ ప్రయత్నించండి. అత్యవసర మార్గదర్శనం ఎప్పుడూ ఆగదు.",
    hi: "पिछले एक घंटे में आपने कई दस्तावेज़ पढ़े हैं। कृपया बाद में फिर कोशिश करें। आपातकालीन मार्गदर्शन कभी नहीं रुकता।",
  },
  credits: {
    en: "You have no credits left for this right now. Emergency guidance, safety information, your records and booking never need credits.",
    te: "దీనికి ఇప్పుడు మీకు క్రెడిట్లు లేవు. అత్యవసర మార్గదర్శనం, భద్రతా సమాచారం, మీ రికార్డులు, బుకింగ్ కు క్రెడిట్లు ఎప్పుడూ అవసరం లేదు.",
    hi: "अभी इसके लिए आपके पास क्रेडिट नहीं हैं। आपातकालीन मार्गदर्शन, सुरक्षा जानकारी, आपके रिकॉर्ड और बुकिंग के लिए क्रेडिट कभी नहीं लगते।",
  },
  medsOff: {
    en: "This looks like a prescription or a medicine. Reading medicines is not turned on.",
    te: "ఇది ప్రిస్క్రిప్షన్ లేదా మందులా ఉంది. మందులు చదవడం ఆన్ చేయలేదు.",
    hi: "यह पर्चा या दवा लगती है। दवाएँ पढ़ना चालू नहीं है।",
  },
  error: { en: "That did not work. Please try again.", te: "అది పని చేయలేదు. దయచేసి మళ్ళీ ప్రయత్నించండి.", hi: "यह नहीं हुआ। कृपया फिर कोशिश करें।" },
  earlierReads: { en: "Earlier readings of this document", te: "ఈ పత్రం మునుపటి చదువులు", hi: "इस दस्तावेज़ की पिछली पढ़ाइयाँ" },
  openReading: { en: "Open", te: "తెరవండి", hi: "खोलें" },
  original: { en: "Open the original document", te: "అసలు పత్రాన్ని తెరవండి", hi: "मूल दस्तावेज़ खोलें" },
  kind_report: { en: "Report values", te: "రిపోర్ట్ విలువలు", hi: "रिपोर्ट के मान" },
  kind_prescription: { en: "Prescription medicines", te: "ప్రిస్క్రిప్షన్ మందులు", hi: "पर्चे की दवाएँ" },
  kind_medicine: { en: "Medicine photo", te: "మందు ఫోటో", hi: "दवा की फ़ोटो" },
  confirmed: { en: "Checked", te: "సరిచూసారు", hi: "जाँचा गया" },
  times: { en: "Reminder time (optional)", te: "రిమైండర్ సమయం (ఐచ్ఛికం)", hi: "रिमाइंडर का समय (वैकल्पिक)" },
  medName: { en: "Name as written", te: "రాసిన విధంగా పేరు", hi: "जैसा लिखा है वैसा नाम" },
  langNote: { en: "", te: "ఈ తెలుగు పదాలు AI రాసినవి, వైద్య అనువాదకుడు ఇంకా సమీక్షించలేదు.", hi: "ये हिंदी शब्द AI ने लिखे हैं, चिकित्सा अनुवादक ने अभी समीक्षा नहीं की है।" },
} satisfies Record<string, Entry>;

export type DitKey = keyof typeof DIT;
export const dit = (lang: Lang, k: DitKey, vars: Record<string, string | number> = {}): string =>
  Object.entries(vars).reduce((s, [k2, v]) => s.split(`{${k2}}`).join(String(v)), DIT[k][lang] || DIT[k].en);

// WS4 handoff (2027-01-01): the identified document type in the reader's language. The server sends its English
// label with the type key; Telugu and Hindi are AI-written drafts that await native review (the screen says so).
export const DOC_TYPE_NAMES: Record<string, Entry> = {
  blood_test: { en: "blood test report", te: "రక్త పరీక్ష రిపోర్ట్", hi: "ख़ून की जाँच की रिपोर्ट" },
  urine_test: { en: "urine test report", te: "మూత్ర పరీక్ష రిపోర్ట్", hi: "पेशाब की जाँच की रिपोर्ट" },
  xray: { en: "X-ray report", te: "ఎక్స్‌రే రిపోర్ట్", hi: "एक्स-रे रिपोर्ट" },
  ct: { en: "CT scan report", te: "CT స్కాన్ రిపోర్ట్", hi: "CT स्कैन रिपोर्ट" },
  mri: { en: "MRI report", te: "MRI రిపోర్ట్", hi: "MRI रिपोर्ट" },
  ultrasound: { en: "ultrasound report", te: "అల్ట్రాసౌండ్ రిపోర్ట్", hi: "अल्ट्रासाउंड रिपोर्ट" },
  ecg: { en: "ECG report", te: "ECG రిపోర్ట్", hi: "ECG रिपोर्ट" },
  echo: { en: "echocardiogram report", te: "ఎకోకార్డియోగ్రామ్ రిపోర్ట్", hi: "इकोकार्डियोग्राम रिपोर्ट" },
  tmt: { en: "treadmill test report", te: "ట్రెడ్‌మిల్ టెస్ట్ రిపోర్ట్", hi: "ट्रेडमिल टेस्ट रिपोर्ट" },
  holter: { en: "Holter monitor report", te: "హోల్టర్ మానిటర్ రిపోర్ట్", hi: "होल्टर मॉनिटर रिपोर्ट" },
  pft: { en: "breathing test (spirometry) report", te: "శ్వాస పరీక్ష (స్పైరోమెట్రీ) రిపోర్ట్", hi: "साँस की जाँच (स्पाइरोमेट्री) रिपोर्ट" },
  pathology: { en: "biopsy (histopathology) report", te: "బయాప్సీ (హిస్టోపాథాలజీ) రిపోర్ట్", hi: "बायोप्सी (हिस्टोपैथोलॉजी) रिपोर्ट" },
  endoscopy: { en: "endoscopy report", te: "ఎండోస్కోపీ రిపోర్ట్", hi: "एंडोस्कोपी रिपोर्ट" },
  colonoscopy: { en: "colonoscopy report", te: "కొలనోస్కోపీ రిపోర్ట్", hi: "कोलोनोस्कोपी रिपोर्ट" },
  eye: { en: "eye examination report", te: "కంటి పరీక్ష రిపోర్ట్", hi: "आँखों की जाँच की रिपोर्ट" },
  dental: { en: "dental examination report", te: "దంత పరీక్ష రిపోర్ట్", hi: "दाँतों की जाँच की रिपोर्ट" },
  discharge_summary: { en: "hospital discharge summary", te: "ఆసుపత్రి డిశ్చార్జ్ సారాంశం", hi: "अस्पताल डिस्चार्ज सारांश" },
  referral_letter: { en: "referral letter", te: "రెఫరల్ లేఖ", hi: "रेफ़रल पत्र" },
  consultation_note: { en: "consultation note", te: "సంప్రదింపు నోట్", hi: "परामर्श नोट" },
  prescription: { en: "prescription", te: "ప్రిస్క్రిప్షన్", hi: "पर्चा (प्रिस्क्रिप्शन)" },
  medicine_package: { en: "medicine package", te: "మందు ప్యాకెట్", hi: "दवा का पैकेट" },
};
/** The type's name in this language; the server's own label when the type is not one of the known ones. */
export function docTypeName(type: string, serverLabel: string, lang: Lang): string {
  const e = DOC_TYPE_NAMES[type];
  return lang === "en" || !e ? serverLabel : e[lang] || serverLabel;
}
