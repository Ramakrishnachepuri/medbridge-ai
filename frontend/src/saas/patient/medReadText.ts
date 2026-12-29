// P5.4 words for the medicine read review (prescriptions, strips, boxes, bottle and pharmacy labels).
// English, Telugu and Hindi. Telugu and Hindi are AI-written and await review by a native medical
// translator (the screen says so). Plain words, no technical terms, no em or en dashes.
// medRead.test.ts checks every key in all three languages.
import type { Lang } from "./types";

type Entry = Record<Lang, string>;
export const MRT = {
  title: { en: "Check the medicines we read", te: "మేము చదివిన మందులు సరిచూడండి", hi: "हमने जो दवाएँ पढ़ीं, उन्हें जाँचें" },
  intro: { en: "Check every line against the paper or pack. Tick a medicine to add it to your list. We never guess a name or a dose.", te: "ప్రతి లైన్‌ను కాగితం లేదా ప్యాక్‌తో సరిచూడండి. మీ జాబితాలో చేర్చడానికి మందును టిక్ చేయండి. మేము పేరు లేదా మోతాదు ఎప్పుడూ ఊహించము.", hi: "हर पंक्ति को पर्चे या पैक से मिलाकर देखें। सूची में जोड़ने के लिए दवा पर टिक करें। हम कभी नाम या खुराक का अंदाज़ा नहीं लगाते।" },
  unclear_box: { en: "Not clear, please check", te: "స్పష్టంగా లేదు, దయచేసి సరిచూడండి", hi: "साफ़ नहीं है, कृपया जाँचें" },
  missing_box: { en: "Not on the paper, type it if the doctor told you", te: "కాగితంపై లేదు, డాక్టర్ చెప్పి ఉంటే టైప్ చేయండి", hi: "पर्चे पर नहीं है, डॉक्टर ने बताया हो तो लिखें" },
  as_read: { en: "What we could read", te: "మేము చదవగలిగింది", hi: "जो हम पढ़ पाए" },
  i_checked: { en: "I checked this against the paper", te: "కాగితంతో సరిచూశాను", hi: "मैंने पर्चे से मिलाकर देख लिया" },
  f_name: { en: "Medicine name", te: "మందు పేరు", hi: "दवा का नाम" },
  f_generic: { en: "Generic name", te: "జెనరిక్ పేరు", hi: "जेनेरिक नाम" },
  f_ingredient: { en: "What is in it", te: "ఇందులో ఉన్నది", hi: "इसमें क्या है" },
  f_strength: { en: "Strength", te: "శక్తి (స్ట్రెంగ్త్)", hi: "ताक़त (स्ट्रेंथ)" },
  f_form: { en: "Form", te: "రూపం", hi: "रूप" },
  f_dose: { en: "How many each time", te: "ప్రతిసారి ఎన్ని", hi: "हर बार कितनी" },
  f_frequency: { en: "How often", te: "ఎంత తరచుగా", hi: "कितनी बार" },
  f_duration: { en: "For how long", te: "ఎంత కాలం", hi: "कितने दिन" },
  f_food: { en: "With food", te: "ఆహారంతో", hi: "खाने के साथ" },
  f_exp: { en: "Expiry date", te: "గడువు తేదీ", hi: "एक्सपायरी तारीख" },
  f_storage: { en: "How to store", te: "ఎలా భద్రపరచాలి", hi: "कैसे रखें" },
  r_unreadable: { en: "This part could not be read.", te: "ఈ భాగం చదవలేకపోయాం.", hi: "यह हिस्सा पढ़ा नहीं जा सका।" },
  r_name_unclear: { en: "The name is not clear. Please check it against the paper.", te: "పేరు స్పష్టంగా లేదు. కాగితంతో సరిచూడండి.", hi: "नाम साफ़ नहीं है। पर्चे से मिलाकर देखें।" },
  r_not_listed: { en: "This name is not on our list. Please check it.", te: "ఈ పేరు మా జాబితాలో లేదు. దయచేసి సరిచూడండి.", hi: "यह नाम हमारी सूची में नहीं है। कृपया जाँचें।" },
  r_unusual_strength: { en: "This strength is unusual for this medicine. Please check the paper.", te: "ఈ మందుకు ఈ శక్తి సాధారణం కాదు. కాగితం సరిచూడండి.", hi: "इस दवा के लिए यह ताक़त असामान्य है। पर्चा जाँचें।" },
  r_disagree: { en: "Two parts of the paper or pack do not agree.", te: "కాగితం లేదా ప్యాక్‌లో రెండు భాగాలు సరిపోలడం లేదు.", hi: "पर्चे या पैक के दो हिस्से आपस में मेल नहीं खाते।" },
  r_expiry: { en: "The expiry date looks wrong. Please check the pack.", te: "గడువు తేదీ తప్పుగా ఉన్నట్టుంది. ప్యాక్ సరిచూడండి.", hi: "एक्सपायरी तारीख गलत लगती है। पैक जाँचें।" },
  w_line_missing: { en: "A numbered line may be missing. Check that every medicine on the paper is here.", te: "ఒక నంబర్ లైన్ తప్పిపోయి ఉండవచ్చు. కాగితంపై ఉన్న ప్రతి మందు ఇక్కడ ఉందో చూడండి.", hi: "एक नंबर वाली पंक्ति छूट गई हो सकती है। देखें कि पर्चे की हर दवा यहाँ है।" },
  w_handwriting: { en: "This was handwritten. Check every line carefully, even the clear ones.", te: "ఇది చేతిరాత. స్పష్టంగా ఉన్నవి కూడా ప్రతి లైన్ జాగ్రత్తగా సరిచూడండి.", hi: "यह हाथ से लिखा था। हर पंक्ति ध्यान से जाँचें, साफ़ वाली भी।" },
  w_none_found: { en: "We could not find any medicine lines. You can type them yourself.", te: "మందుల లైన్లు ఏవీ కనిపించలేదు. మీరే టైప్ చేయవచ్చు.", hi: "कोई दवा की पंक्ति नहीं मिली। आप खुद लिख सकते हैं।" },
  refused_loose: { en: "We do not identify loose tablets from a photo. Please use the strip, box or prescription, or ask your pharmacist.", te: "ఫోటో నుంచి విడి మాత్రలను మేము గుర్తించము. స్ట్రిప్, బాక్స్ లేదా ప్రిస్క్రిప్షన్ వాడండి, లేదా ఫార్మసిస్ట్‌ను అడగండి.", hi: "हम फ़ोटो से खुली गोलियों की पहचान नहीं करते। पत्ता, डिब्बा या पर्चा इस्तेमाल करें, या फ़ार्मासिस्ट से पूछें।" },
  refused_other: { en: "This does not look like a prescription or a medicine pack.", te: "ఇది ప్రిస్క్రిప్షన్ లేదా మందుల ప్యాక్ లాగా లేదు.", hi: "यह पर्चा या दवा का पैक नहीं लगता।" },
  handwriting_off: { en: "Reading handwriting is not available yet. You can type the medicines yourself.", te: "చేతిరాత చదవడం ఇంకా అందుబాటులో లేదు. మందులు మీరే టైప్ చేయవచ్చు.", hi: "हाथ की लिखावट पढ़ना अभी उपलब्ध नहीं है। आप दवाएँ खुद लिख सकते हैं।" },
  info_title: { en: "About this medicine", te: "ఈ మందు గురించి", hi: "इस दवा के बारे में" },
  info_uses: { en: "What it is used for", te: "దేనికి వాడతారు", hi: "किसलिए इस्तेमाल होती है" },
  info_side: { en: "Common side effects", te: "సాధారణ దుష్ప్రభావాలు", hi: "आम साइड इफ़ेक्ट" },
  info_care: { en: "Take care", te: "జాగ్రత్తలు", hi: "सावधानियाँ" },
  info_source: { en: "Source", te: "మూలం", hi: "स्रोत" },
  info_us_label: { en: "From the U.S. medicine label. Labels in India can differ.", te: "అమెరికా మందుల లేబుల్ నుంచి. భారతదేశంలో లేబుల్స్ వేరుగా ఉండవచ్చు.", hi: "अमेरिकी दवा लेबल से। भारत में लेबल अलग हो सकते हैं।" },
  info_review: { en: "Awaiting review by a pharmacist. Ask your doctor or pharmacist before you change anything.", te: "ఫార్మసిస్ట్ సమీక్ష కోసం వేచి ఉంది. ఏదైనా మార్చే ముందు డాక్టర్ లేదా ఫార్మసిస్ట్‌ను అడగండి.", hi: "फ़ार्मासिस्ट की समीक्षा बाकी है। कुछ भी बदलने से पहले डॉक्टर या फ़ार्मासिस्ट से पूछें।" },
  info_none: { en: "No information for this medicine yet.", te: "ఈ మందు గురించి ఇంకా సమాచారం లేదు.", hi: "इस दवा की जानकारी अभी नहीं है।" },
  mix_title: { en: "Taking these together", te: "వీటిని కలిపి వేసుకోవడం", hi: "इन्हें साथ में लेना" },
  mix_found: { en: "A medicine label mentions the other medicine. Ask your pharmacist or doctor.", te: "ఒక మందు లేబుల్ మరో మందును ప్రస్తావిస్తుంది. ఫార్మసిస్ట్ లేదా డాక్టర్‌ను అడగండి.", hi: "एक दवा के लेबल में दूसरी दवा का ज़िक्र है। फ़ार्मासिस्ट या डॉक्टर से पूछें।" },
  mix_none: { en: "Nothing found in our sources. That does not mean they are safe together. Ask your pharmacist.", te: "మా మూలాల్లో ఏమీ కనిపించలేదు. అంటే కలిపి వేసుకోవడం సురక్షితమని కాదు. ఫార్మసిస్ట్‌ను అడగండి.", hi: "हमारे स्रोतों में कुछ नहीं मिला। इसका मतलब यह नहीं कि साथ लेना सुरक्षित है। फ़ार्मासिस्ट से पूछें।" },
  add_ticked: { en: "Add ticked medicines", te: "టిక్ చేసిన మందులు చేర్చండి", hi: "टिक की गई दवाएँ जोड़ें" },
  check_first: { en: "Please check the boxes marked not clear before adding.", te: "చేర్చే ముందు స్పష్టంగా లేదు అని ఉన్న బాక్సులు సరిచూడండి.", hi: "जोड़ने से पहले 'साफ़ नहीं है' वाले बॉक्स जाँचें।" },
  added: { en: "Added to your medicines. You can turn on reminders there.", te: "మీ మందులకు చేర్చాం. అక్కడ రిమైండర్లు ఆన్ చేయవచ్చు.", hi: "आपकी दवाओं में जोड़ दिया। वहाँ रिमाइंडर चालू कर सकते हैं।" },
  photo_kept: { en: "The photo stays in your records.", te: "ఫోటో మీ రికార్డుల్లో ఉంటుంది.", hi: "फ़ोटो आपके रिकॉर्ड में रहती है।" },
  lang_note: { en: "", te: "ఈ తెలుగు పదాలు AI రాసినవి, వైద్య అనువాదకుడు ఇంకా సమీక్షించలేదు.", hi: "ये हिंदी शब्द AI ने लिखे हैं, चिकित्सा अनुवादक ने अभी समीक्षा नहीं की है।" },
} satisfies Record<string, Entry>;

export type MrtKey = keyof typeof MRT;
export const mrt = (lang: Lang, k: MrtKey): string => MRT[k][lang] || MRT[k].en;
