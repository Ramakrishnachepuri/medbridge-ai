// P5.L My Health Records library: the words of the library screens in English, Telugu and Hindi. Plain, short and
// elderly-friendly (owner section 13). Telugu and Hindi are drafts that a human reviewer checks before real patient
// use. No em or en dashes in any string (a unit test checks).
import { type Lang, pick, type T3 } from "../shell/i18n";

export const REC = Object.freeze({
  title: ["My Health Records", "నా ఆరోగ్య రికార్డులు", "मेरे स्वास्थ्य रिकॉर्ड"],
  rowTitle: ["My Health Records library", "నా ఆరోగ్య రికార్డుల లైబ్రరీ", "मेरे स्वास्थ्य रिकॉर्ड की लाइब्रेरी"],
  rowSub: ["Keep every report, prescription and photo in one safe place", "ప్రతి రిపోర్ట్, ప్రిస్క్రిప్షన్, ఫోటోను ఒకే సురక్షిత చోట ఉంచండి", "हर रिपोर्ट, पर्चा और फ़ोटो एक सुरक्षित जगह रखें"],
  lead: ["Your files are kept encrypted. Only you, and the people you choose, can open them.", "మీ ఫైళ్లు ఎన్‌క్రిప్ట్ చేసి ఉంచబడతాయి. మీరు, మీరు ఎంచుకున్నవారు మాత్రమే వాటిని తెరవగలరు.", "आपकी फ़ाइलें एन्क्रिप्ट करके रखी जाती हैं। सिर्फ़ आप और जिन्हें आप चुनें, वही इन्हें खोल सकते हैं।"],
  add: ["Add files", "ఫైళ్లు జోడించండి", "फ़ाइलें जोड़ें"],
  addHint: ["PDF, JPG or PNG. Up to {mb} MB each. You can pick several at once.", "PDF, JPG లేదా PNG. ఒక్కొక్కటి {mb} MB వరకు. ఒకేసారి చాలా ఎంచుకోవచ్చు.", "PDF, JPG या PNG. हर फ़ाइल {mb} MB तक। एक साथ कई चुन सकते हैं।"],
  takePhoto: ["Take a photo", "ఫోటో తీయండి", "फ़ोटो लें"],
  search: ["Search your records", "మీ రికార్డులలో వెతకండి", "अपने रिकॉर्ड में खोजें"],
  searchHint: ["Title, hospital or doctor", "శీర్షిక, ఆసుపత్రి లేదా డాక్టర్", "शीर्षक, अस्पताल या डॉक्टर"],
  all: ["All", "అన్నీ", "सभी"],
  sort: ["Sort", "క్రమం", "क्रम"],
  sortNew: ["Newest first", "కొత్తవి ముందు", "नए पहले"],
  sortOld: ["Oldest first", "పాతవి ముందు", "पुराने पहले"],
  sortTitle: ["By title", "శీర్షిక ప్రకారం", "शीर्षक से"],
  storage: ["{used} of {limit} used", "{limit}లో {used} వాడారు", "{limit} में से {used} इस्तेमाल"],
  empty: ["No files here yet. Add your first report or prescription.", "ఇక్కడ ఇంకా ఫైళ్లు లేవు. మీ మొదటి రిపోర్ట్ లేదా ప్రిస్క్రిప్షన్ జోడించండి.", "यहाँ अभी कोई फ़ाइल नहीं है। अपनी पहली रिपोर्ट या पर्चा जोड़ें।"],
  noMatch: ["Nothing matches your search.", "మీ వెతుకులాటకు ఏదీ సరిపోలలేదు.", "आपकी खोज से कुछ नहीं मिला।"],
  untitled: ["Untitled file", "పేరు లేని ఫైల్", "बिना नाम की फ़ाइल"],
  uploading: ["Adding {n} of {total}", "{total}లో {n} జోడిస్తున్నాం", "{total} में से {n} जोड़ रहे हैं"],
  added: ["Added: {name}", "జోడించబడింది: {name}", "जोड़ा गया: {name}"],
  held: ["Held for a safety check: {name}. It cannot be opened for now.", "భద్రతా తనిఖీ కోసం ఆపాం: {name}. ప్రస్తుతం తెరవలేరు.", "सुरक्षा जाँच के लिए रोकी गई: {name}. अभी नहीं खुलेगी।"],
  duplicate: ["Already in your records: {name}", "ఇప్పటికే మీ రికార్డులలో ఉంది: {name}", "पहले से आपके रिकॉर्ड में है: {name}"],
  keepBoth: ["Keep both", "రెండూ ఉంచండి", "दोनों रखें"],
  tooBig: ["{name} is larger than {mb} MB. Please choose a smaller file.", "{name} {mb} MB కంటే పెద్దది. చిన్న ఫైల్ ఎంచుకోండి.", "{name} {mb} MB से बड़ी है। छोटी फ़ाइल चुनें।"],
  failed: ["Could not add {name}: {why}", "{name} జోడించలేకపోయాం: {why}", "{name} नहीं जुड़ी: {why}"],
  heldBadge: ["Safety check", "భద్రతా తనిఖీ", "सुरक्षा जाँच"],
  open: ["Open", "తెరవండి", "खोलें"],
  download: ["Download", "డౌన్‌లోడ్", "डाउनलोड"],
  details: ["Details", "వివరాలు", "विवरण"],
  fTitle: ["Title", "శీర్షిక", "शीर्षक"],
  fFolder: ["Folder", "ఫోల్డర్", "फ़ोल्डर"],
  fDate: ["Date on the document", "పత్రంలోని తేదీ", "दस्तावेज़ की तारीख़"],
  fHospital: ["Hospital or lab", "ఆసుపత్రి లేదా ల్యాబ్", "अस्पताल या लैब"],
  fDoctor: ["Doctor", "డాక్టర్", "डॉक्टर"],
  fUploaded: ["Added on", "జోడించిన తేదీ", "जोड़ने की तारीख़"],
  fSize: ["Size", "పరిమాణం", "आकार"],
  fPages: ["Pages", "పేజీలు", "पन्ने"],
  save: ["Save", "సేవ్ చేయండి", "सेव करें"],
  saved: ["Saved", "సేవ్ అయింది", "सेव हो गया"],
  toBin: ["Move to bin", "బిన్‌కు తరలించండి", "बिन में डालें"],
  toBinDone: ["Moved to the bin. You can restore it for 30 days.", "బిన్‌కు తరలించాం. 30 రోజుల్లో తిరిగి పొందవచ్చు.", "बिन में डाल दी। 30 दिन तक वापस ला सकते हैं।"],
  bin: ["Bin", "బిన్", "बिन"],
  binLead: ["Files in the bin are removed for good after 30 days.", "బిన్‌లోని ఫైళ్లు 30 రోజుల తర్వాత శాశ్వతంగా తొలగించబడతాయి.", "बिन की फ़ाइलें 30 दिन बाद हमेशा के लिए हट जाती हैं।"],
  restore: ["Restore", "తిరిగి పొందండి", "वापस लाएँ"],
  restored: ["Restored", "తిరిగి వచ్చింది", "वापस आ गई"],
  forever: ["Delete for good", "శాశ్వతంగా తొలగించండి", "हमेशा के लिए हटाएँ"],
  foreverSure: ["This cannot be undone. Delete this file for good?", "దీన్ని తిరిగి పొందలేరు. ఈ ఫైల్‌ను శాశ్వతంగా తొలగించాలా?", "यह वापस नहीं होगा। यह फ़ाइल हमेशा के लिए हटाएँ?"],
  forevered: ["Deleted for good", "శాశ్వతంగా తొలగించాం", "हमेशा के लिए हटा दी"],
  folders: ["Folders", "ఫోల్డర్లు", "फ़ोल्डर"],
  newFolder: ["New folder name", "కొత్త ఫోల్డర్ పేరు", "नए फ़ोल्डर का नाम"],
  addFolder: ["Add folder", "ఫోల్డర్ జోడించండి", "फ़ोल्डर जोड़ें"],
  removeFolder: ["Remove folder", "ఫోల్డర్ తీసివేయండి", "फ़ोल्डर हटाएँ"],
  removeFolderHint: ["Files in it move to Other. Nothing is deleted.", "అందులోని ఫైళ్లు ఇతరాలకు వెళ్తాయి. ఏదీ తొలగించబడదు.", "इसकी फ़ाइलें अन्य में चली जाती हैं। कुछ नहीं हटता।"],
  timeline: ["Timeline", "కాలక్రమం", "समय-रेखा"],
  timelineLead: ["Your files, saved reports and prescriptions by date.", "మీ ఫైళ్లు, సేవ్ చేసిన రిపోర్టులు, ప్రిస్క్రిప్షన్లు తేదీ ప్రకారం.", "आपकी फ़ाइलें, सेव रिपोर्ट और पर्चे तारीख़ के हिसाब से।"],
  tlDocument: ["File", "ఫైల్", "फ़ाइल"],
  tlReport: ["Saved report", "సేవ్ చేసిన రిపోర్ట్", "सेव रिपोर्ट"],
  tlPrescription: ["Prescription", "ప్రిస్క్రిప్షన్", "पर्चा"],
  share: ["Share with a doctor", "డాక్టర్‌తో పంచుకోండి", "डॉक्टर के साथ साझा करें"],
  shareLead: ["The doctor can open only this file, only for the days you choose. You can stop it any time.", "డాక్టర్ ఈ ఫైల్‌ను మాత్రమే, మీరు ఎంచుకున్న రోజుల వరకే తెరవగలరు. ఎప్పుడైనా ఆపవచ్చు.", "डॉक्टर सिर्फ़ यही फ़ाइल, सिर्फ़ आपके चुने दिनों तक खोल सकते हैं। आप कभी भी रोक सकते हैं।"],
  shareDoctor: ["Doctor", "డాక్టర్", "डॉक्टर"],
  shareDays: ["For how many days", "ఎన్ని రోజుల పాటు", "कितने दिन के लिए"],
  days: ["{n} days", "{n} రోజులు", "{n} दिन"],
  shareConsent: ["I agree to share this file with this doctor for the days chosen.", "ఎంచుకున్న రోజుల పాటు ఈ ఫైల్‌ను ఈ డాక్టర్‌తో పంచుకోవడానికి అంగీకరిస్తున్నాను.", "मैं चुने गए दिनों के लिए यह फ़ाइल इस डॉक्टर के साथ साझा करने के लिए सहमत हूँ।"],
  shareGo: ["Share", "పంచుకోండి", "साझा करें"],
  shared: ["Shared until {when}", "{when} వరకు పంచుకున్నారు", "{when} तक साझा"],
  sharesTitle: ["Shared with doctors", "డాక్టర్లతో పంచుకున్నవి", "डॉक्टरों के साथ साझा"],
  shareRow: ["{doctor}, {files} files, until {when}", "{doctor}, {files} ఫైళ్లు, {when} వరకు", "{doctor}, {files} फ़ाइलें, {when} तक"],
  stopShare: ["Stop sharing", "పంచుకోవడం ఆపండి", "साझा करना बंद करें"],
  stopped: ["Sharing stopped", "పంచుకోవడం ఆపాం", "साझा करना बंद हुआ"],
  onlyOwner: ["Only the person can share or delete for good.", "పంచుకోవడం లేదా శాశ్వతంగా తొలగించడం ఆ వ్యక్తి మాత్రమే చేయగలరు.", "साझा करना या हमेशा के लिए हटाना सिर्फ़ वही व्यक्ति कर सकते हैं।"],
  viewOnly: ["You can view these records. Adding or changing files has not been shared with you.", "మీరు ఈ రికార్డులు చూడగలరు. ఫైళ్లు జోడించడం లేదా మార్చడం మీతో పంచుకోలేదు.", "आप ये रिकॉर्ड देख सकते हैं। फ़ाइलें जोड़ना या बदलना आपके साथ साझा नहीं है।"],
  heldText: ["This file is held for a safety check and cannot be opened. You can move it to the bin.", "ఈ ఫైల్ భద్రతా తనిఖీ కోసం ఆపబడింది, తెరవలేరు. దీన్ని బిన్‌కు తరలించవచ్చు.", "यह फ़ाइल सुरक्षा जाँच के लिए रुकी है और नहीं खुलेगी। आप इसे बिन में डाल सकते हैं।"],
  previous: ["Earlier files of this kind", "ఈ రకమైన పాత ఫైళ్లు", "इसी तरह की पुरानी फ़ाइलें"],
  loading: ["Loading", "లోడ్ అవుతోంది", "लोड हो रहा है"],
  library: ["Library", "లైబ్రరీ", "लाइब्रेरी"],
});

export const FOLDER_NAMES: Readonly<Record<string, T3>> = Object.freeze({
  medical_reports: ["Medical reports", "వైద్య రిపోర్టులు", "मेडिकल रिपोर्ट"],
  handwritten_prescriptions: ["Handwritten prescriptions", "చేతితో రాసిన ప్రిస్క్రిప్షన్లు", "हाथ से लिखे पर्चे"],
  printed_prescriptions: ["Digital and printed prescriptions", "డిజిటల్, ముద్రించిన ప్రిస్క్రిప్షన్లు", "डिजिटल और छपे पर्चे"],
  medicine_photos: ["Medicine and tablet photos", "మందులు, మాత్రల ఫోటోలు", "दवा और गोलियों की फ़ोटो"],
  discharge_summaries: ["Discharge summaries", "డిశ్చార్జ్ సారాంశాలు", "डिस्चार्ज सारांश"],
  consultation_notes: ["Consultation notes", "సంప్రదింపు నోట్లు", "परामर्श नोट"],
  referral_letters: ["Referral letters", "రిఫరల్ లేఖలు", "रेफ़रल पत्र"],
  other: ["Other", "ఇతరాలు", "अन्य"],
});

export type RecKey = keyof typeof REC;

export function rt(lang: Lang, k: RecKey, vars: Record<string, string | number> = {}): string {
  return pick(REC[k] as T3, lang).replace(/\{(\w+)\}/g, (m, n: string) => (n in vars ? String(vars[n]) : m));
}

export function folderName(lang: Lang, f: { kind: string; system_key: string | null; name: string }): string {
  return f.kind === "system" && f.system_key && FOLDER_NAMES[f.system_key] ? pick(FOLDER_NAMES[f.system_key], lang) : f.name;
}
