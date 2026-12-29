// M7 shell text in English, Telugu and Hindi: workspace names and purposes, every tab's label, short
// phone label, purpose line and empty state, the tooltips, and the shell's own words. English is the
// reference. Telugu and Hindi were written with AI help and are NOT reviewed by a translator, a doctor
// or a lawyer; the screen says so (AI_NOTE) whenever they are in use. Every key has all three
// languages (i18n.test.ts checks: same keys, nothing empty, nothing left in English).
import type { ShellWs } from "./workspaces";

export type Lang = "en" | "te" | "hi";
export type T3 = readonly [en: string, te: string, hi: string];
const IDX: Record<Lang, 0 | 1 | 2> = { en: 0, te: 1, hi: 2 };
export const pick = (t: T3, lang: Lang): string => t[IDX[lang]];

export const WS_TEXT: Readonly<Record<ShellWs, { name: T3; purpose: T3 }>> = Object.freeze({
  patient: {
    name: ["Patient", "రోగి", "मरीज़"],
    purpose: ["Your health records, visits and who can see them.", "మీ ఆరోగ్య రికార్డులు, సందర్శనలు, వాటిని ఎవరు చూడగలరు.", "आपके स्वास्थ्य रिकॉर्ड, मुलाक़ातें और उन्हें कौन देख सकता है।"],
  },
  family: {
    name: ["Family member", "కుటుంబ సభ్యులు", "परिवार का सदस्य"],
    purpose: ["Help the people who shared their health records with you.", "తమ ఆరోగ్య రికార్డులను మీతో పంచుకున్నవారికి సహాయం చేయండి.", "जिन्होंने अपने स्वास्थ्य रिकॉर्ड आपसे साझा किए हैं, उनकी मदद करें।"],
  },
  doctor: {
    name: ["Doctor", "డాక్టర్", "डॉक्टर"],
    purpose: ["See your patients, run consultations, sign notes and prescriptions.", "మీ రోగులను చూడండి, సంప్రదింపులు చేయండి, నోట్స్ మరియు ప్రిస్క్రిప్షన్లపై సంతకం చేయండి.", "अपने मरीज़ देखें, परामर्श करें, नोट्स और पर्चों पर हस्ताक्षर करें।"],
  },
  clinic_admin: {
    name: ["Clinic admin", "క్లినిక్ అడ్మిన్", "क्लिनिक एडमिन"],
    purpose: ["Run your clinic: today's queue, schedules, doctors and staff.", "మీ క్లినిక్ నడపండి: ఈ రోజు క్యూ, షెడ్యూల్‌లు, డాక్టర్లు, సిబ్బంది.", "अपना क्लिनिक चलाएँ: आज की कतार, समय-सारणी, डॉक्टर और स्टाफ़।"],
  },
  platform_admin: {
    name: ["Platform admin", "ప్లాట్‌ఫారమ్ అడ్మిన్", "प्लैटफ़ॉर्म एडमिन"],
    purpose: ["Run MedBridge for every clinic: check doctors, manage organisations, handle emergency access.", "అన్ని క్లినిక్‌ల కోసం MedBridge నడపండి: డాక్టర్లను తనిఖీ చేయండి, సంస్థలను చూసుకోండి, అత్యవసర యాక్సెస్ నిర్వహించండి.", "हर क्लिनिक के लिए MedBridge चलाएँ: डॉक्टरों की जाँच, संस्थाओं का प्रबंधन और आपातकालीन पहुँच।"],
  },
});

export const SHELL_TEXT = Object.freeze({
  switchWorkspace: ["Switch workspace", "వర్క్‌స్పేస్ మార్చండి", "वर्कस्पेस बदलें"],
  youAreHere: ["You are here", "మీరు ఇక్కడ ఉన్నారు", "आप यहाँ हैं"],
  roleInfo: ["What is this workspace?", "ఈ వర్క్‌స్పేస్ ఏమిటి?", "यह वर्कस्पेस क्या है?"],
  soloOwner: ["You run this practice, so you also manage its settings.", "మీరే ఈ ప్రాక్టీస్ నడుపుతున్నారు, అందుకే దాని సెట్టింగ్‌లు కూడా మీరే చూసుకుంటారు.", "आप यह प्रैक्टिस खुद चलाते हैं, इसलिए इसकी सेटिंग भी आप ही संभालते हैं।"],
  clinic: ["Clinic", "క్లినిక్", "क्लिनिक"],
  clinicHelp: ["You work at more than one clinic. Pick the one you are working for now.", "మీరు ఒకటి కంటే ఎక్కువ క్లినిక్‌లలో పని చేస్తారు. ఇప్పుడు ఏ క్లినిక్ కోసం పని చేస్తున్నారో ఎంచుకోండి.", "आप एक से ज़्यादा क्लिनिक में काम करते हैं। अभी जिस क्लिनिक के लिए काम कर रहे हैं, उसे चुनें।"],
  organisation: ["Organisation", "సంస్థ", "संस्था"],
  language: ["Language", "భాష", "भाषा"],
  signOut: ["Sign out", "సైన్ అవుట్", "साइन आउट"],
  more: ["More", "మరిన్ని", "और"],
  tip: ["What does this mean?", "దీని అర్థం ఏమిటి?", "इसका क्या मतलब है?"],
  canSee: ["You can see:", "మీరు చూడగలిగేవి:", "आप देख सकते हैं:"],
  notShared: ["Not shared:", "షేర్ చేయనివి:", "साझा नहीं:"],
  updates: ["Updates", "అప్‌డేట్‌లు", "अपडेट"],
  noUpdates: ["No new updates.", "కొత్త అప్‌డేట్‌లు లేవు.", "कोई नया अपडेट नहीं।"],
  medRef: ["Medical reference", "వైద్య సమాచారం", "चिकित्सा संदर्भ"],
  medRefPurpose: ["Look up trusted reference pages with their sources, from any screen.", "ఏ స్క్రీన్ నుండైనా, మూలాలతో కూడిన నమ్మదగిన సమాచార పేజీలు చూడండి.", "किसी भी स्क्रीन से, स्रोतों के साथ भरोसेमंद संदर्भ पेज देखें।"],
  close: ["Close", "మూసివేయండి", "बंद करें"],
  loading: ["Loading your workspace", "మీ వర్క్‌స్పేస్ తెరుచుకుంటోంది", "आपका वर्कस्पेस खुल रहा है"],
  skip: ["Skip to main content", "ప్రధాన భాగానికి వెళ్ళండి", "मुख्य हिस्से पर जाएँ"],
  demo: ["Demo: made-up people only. Closing this tab clears everything.", "డెమో: కల్పిత వ్యక్తులు మాత్రమే. ఈ ట్యాబ్ మూసివేస్తే అంతా తొలగిపోతుంది.", "डेमो: केवल काल्पनिक लोग। यह टैब बंद करने पर सब मिट जाता है।"],
  aiNote: [
    "",
    "ఈ తెలుగు పాఠం AI సహాయంతో రాయబడింది, ఇంకా సమీక్షించలేదు (AI-written, not medically or legally reviewed. English is the reference.)",
    "यह हिंदी पाठ AI की मदद से लिखा गया है, अभी जाँचा नहीं गया (AI-written, not medically or legally reviewed. English is the reference.)",
  ],
  noAccess: ["You have no access to this workspace. If you think this is wrong, ask your clinic admin.", "ఈ వర్క్‌స్పేస్‌కు మీకు యాక్సెస్ లేదు. ఇది తప్పు అనిపిస్తే, మీ క్లినిక్ అడ్మిన్‌ను అడగండి.", "इस वर्कस्पेस तक आपकी पहुँच नहीं है। अगर यह गलत लगे, तो अपने क्लिनिक एडमिन से पूछें।"],
} satisfies Record<string, T3>);
export type ShellKey = keyof typeof SHELL_TEXT;
export const ts = (lang: Lang, k: ShellKey): string => pick(SHELL_TEXT[k], lang) || SHELL_TEXT[k][0];

export interface TabText {
  label: T3;
  short?: T3;
  purpose: T3;
  empty: T3;
}

/** M10 Phase 2a: the level-1 groups of the redesign (navConfig.ts NAV_LEVEL1); each opens its first tab. */
export const GROUP_TEXT: Readonly<Record<string, { label: T3; short?: T3; purpose: T3 }>> = Object.freeze({
  profile: {
    label: ["Profile", "ప్రొఫైల్", "प्रोफ़ाइल"],
    purpose: ["Your family and sharing, privacy and account.", "మీ కుటుంబం, షేరింగ్, గోప్యత మరియు ఖాతా.", "आपका परिवार और साझा करना, निजता और खाता।"],
  },
  team: {
    label: ["Team", "టీమ్", "टीम"],
    purpose: ["Doctors and staff of this clinic.", "ఈ క్లినిక్ డాక్టర్లు, సిబ్బంది.", "इस क्लिनिक के डॉक्टर और स्टाफ़।"],
  },
  // M10 Phase 2b (NAVIGATION-MAP.md section 4): the doctor's Schedule (appointments and the visit steps) and
  // Patients (the patient list, follow-ups and shared documents) groups
  schedule: {
    label: ["Schedule", "షెడ్యూల్", "शेड्यूल"],
    purpose: ["Your appointments and the visit you are in.", "మీ అపాయింట్‌మెంట్లు, మీరు చేస్తున్న సందర్శన.", "आपके अपॉइंटमेंट और चल रही मुलाक़ात।"],
  },
  charts: {
    label: ["Patients", "రోగులు", "मरीज़"],
    purpose: ["Your patients, follow-ups due and the documents they shared.", "మీ రోగులు, రావాల్సిన ఫాలో-అప్‌లు, వారు పంచుకున్న పత్రాలు.", "आपके मरीज़, बाकी फ़ॉलो-अप और उनके साझा दस्तावेज़।"],
  },
  settings: {
    label: ["Settings", "సెట్టింగ్‌లు", "सेटिंग"],
    purpose: ["Settings, team and the activity log.", "సెట్టింగ్‌లు, టీమ్, యాక్టివిటీ లాగ్.", "सेटिंग, टीम और गतिविधि लॉग।"],
  },
  // P4.1: the platform admin's Accounts, Applications, Organisations and Doctor checks
  directory: {
    label: ["Directory", "డైరెక్టరీ", "डायरेक्टरी"],
    purpose: ["Accounts, applications, organisations and doctors.", "ఖాతాలు, దరఖాస్తులు, సంస్థలు, డాక్టర్లు.", "खाते, आवेदन, संस्थाएँ और डॉक्टर।"],
  },
});

/** Text of every tab, by workspace and tab id (tab ids match the page code and the test ids). */
export const TAB_TEXT: Readonly<Record<ShellWs, Readonly<Record<string, TabText>>>> = Object.freeze({
  doctor: {
    today: {
      label: ["Today", "ఈ రోజు", "आज"],
      purpose: ["Your day at a glance and what needs you next.", "మీ రోజు ఒక్క చూపులో, తర్వాత మీరు చేయాల్సినవి.", "आपका दिन एक नज़र में, और आगे क्या करना है।"],
      empty: ["Nothing needs you right now. New visits and notes to sign appear here.", "ఇప్పుడు మీరు చేయాల్సింది ఏమీ లేదు. కొత్త సందర్శనలు, సంతకం చేయాల్సిన నోట్స్ ఇక్కడ కనిపిస్తాయి.", "अभी आपके लिए कुछ नहीं है। नई मुलाक़ातें और हस्ताक्षर वाले नोट्स यहाँ दिखेंगे।"],
    },
    appointments: {
      label: ["Appointments", "అపాయింట్‌మెంట్లు", "अपॉइंटमेंट"],
      short: ["Visits", "సందర్శనలు", "मुलाक़ातें"],
      purpose: ["Your next visit with each patient. Start a consultation from here.", "ప్రతి రోగితో మీ తదుపరి సందర్శన. ఇక్కడి నుండే సంప్రదింపు ప్రారంభించండి.", "हर मरीज़ के साथ आपकी अगली मुलाक़ात। यहीं से परामर्श शुरू करें।"],
      empty: ["No visits booked yet. Patients book the open times your clinic sets.", "ఇంకా సందర్శనలు బుక్ కాలేదు. మీ క్లినిక్ తెరిచిన సమయాలను రోగులు బుక్ చేస్తారు.", "अभी कोई मुलाक़ात बुक नहीं है। मरीज़ आपके क्लिनिक के खुले समय बुक करते हैं।"],
    },
    patients: {
      label: ["Patients", "రోగులు", "मरीज़"],
      purpose: ["People who have shared their records with you, and what you can see.", "తమ రికార్డులను మీతో పంచుకున్నవారు, మీరు ఏమి చూడగలరు.", "जिन्होंने अपने रिकॉर्ड आपसे साझा किए हैं, और आप क्या देख सकते हैं।"],
      empty: ["No patients yet. When a patient books with you or shares their records, they appear here.", "ఇంకా రోగులు లేరు. రోగి మీతో బుక్ చేసినప్పుడు లేదా రికార్డులు పంచుకున్నప్పుడు ఇక్కడ కనిపిస్తారు.", "अभी कोई मरीज़ नहीं। जब कोई मरीज़ आपके साथ बुक करे या रिकॉर्ड साझा करे, तो यहाँ दिखेगा।"],
    },
    consultations: {
      label: ["Visit", "సందర్శన", "मुलाक़ात"],
      purpose: ["A visit step by step: permission, listening, note, prescription and follow-up.", "సందర్శన ఒక్కో దశగా: అనుమతి, వినడం, నోట్, ప్రిస్క్రిప్షన్, ఫాలో-అప్.", "मुलाक़ात एक-एक कदम: अनुमति, सुनना, नोट, पर्चा और फ़ॉलो-अप।"],
      empty: ["No consultation is open. Start one from Today, Appointments or Patients.", "ఏ సంప్రదింపూ తెరవలేదు. ఈ రోజు, అపాయింట్‌మెంట్లు లేదా రోగులు నుండి ప్రారంభించండి.", "कोई परामर्श खुला नहीं है। आज, अपॉइंटमेंट या मरीज़ से शुरू करें।"],
    },
    scribe: {
      label: ["AI Medical Scribe", "AI మెడికల్ స్క్రైబ్", "AI मेडिकल स्क्राइब"],
      short: ["Scribe", "స్క్రైబ్", "स्क्राइब"],
      purpose: ["Listens with the patient's permission and writes a draft note for you to check.", "రోగి అనుమతితో విని, మీరు తనిఖీ చేయడానికి డ్రాఫ్ట్ నోట్ రాస్తుంది.", "मरीज़ की अनुमति से सुनता है और आपके जाँचने के लिए नोट का ड्राफ़्ट लिखता है।"],
      empty: ["No recordings yet. Start one in step 2 of a consultation.", "ఇంకా రికార్డింగ్‌లు లేవు. సంప్రదింపు 2వ దశలో ప్రారంభించండి.", "अभी कोई रिकॉर्डिंग नहीं। परामर्श के दूसरे कदम में शुरू करें।"],
    },
    notes: {
      label: ["Notes", "నోట్స్", "नोट्स"],
      purpose: ["Notes waiting for your signature, and notes you signed.", "మీ సంతకం కోసం ఎదురుచూస్తున్న నోట్స్, మీరు సంతకం చేసిన నోట్స్.", "आपके हस्ताक्षर का इंतज़ार कर रहे नोट्स, और आपके हस्ताक्षर किए नोट्स।"],
      empty: ["No notes yet. Notes appear here after a consultation.", "ఇంకా నోట్స్ లేవు. సంప్రదింపు తర్వాత నోట్స్ ఇక్కడ కనిపిస్తాయి.", "अभी कोई नोट नहीं। परामर्श के बाद नोट्स यहाँ दिखेंगे।"],
    },
    prescriptions: {
      label: ["Prescriptions", "ప్రిస్క్రిప్షన్లు", "पर्चे"],
      short: ["Rx", "ప్రిస్క్రిప్షన్", "पर्चे"],
      purpose: ["Prescriptions you signed, and checking a printed one.", "మీరు సంతకం చేసిన ప్రిస్క్రిప్షన్లు, ముద్రించిన దాన్ని తనిఖీ చేయడం.", "आपके हस्ताक्षर किए पर्चे, और छपे पर्चे की जाँच।"],
      empty: ["No prescriptions yet. You can write one in step 4 of a consultation.", "ఇంకా ప్రిస్క్రిప్షన్లు లేవు. సంప్రదింపు 4వ దశలో రాయవచ్చు.", "अभी कोई पर्चा नहीं। परामर्श के चौथे कदम में लिख सकते हैं।"],
    },
    followups: {
      label: ["Follow-ups", "ఫాలో-అప్‌లు", "फ़ॉलो-अप"],
      purpose: ["Who should come back, and when.", "ఎవరు మళ్లీ రావాలి, ఎప్పుడు.", "किसे दोबारा आना है, और कब।"],
      empty: ["No follow-ups planned. Add one with the note in step 3 of a consultation, before you sign it.", "ఫాలో-అప్‌లు ఏవీ లేవు. సంప్రదింపులో 3వ దశలో, నోట్‌పై సంతకం చేసే ముందు జోడించండి.", "कोई फ़ॉलो-अप तय नहीं। परामर्श के तीसरे कदम में, नोट पर हस्ताक्षर करने से पहले जोड़ें।"],
    },
    documents: {
      label: ["Documents", "పత్రాలు", "दस्तावेज़"],
      short: ["Files", "ఫైళ్లు", "फ़ाइलें"],
      purpose: ["Reports patients have shared with you.", "రోగులు మీతో పంచుకున్న రిపోర్టులు.", "मरीज़ों ने आपसे साझा की रिपोर्टें।"],
      empty: ["No documents shared with you yet. Reports patients share with you appear here.", "ఇంకా పత్రాలు పంచుకోలేదు. రోగులు పంచుకున్న రిపోర్టులు ఇక్కడ కనిపిస్తాయి.", "अभी कोई दस्तावेज़ साझा नहीं। मरीज़ों की साझा रिपोर्टें यहाँ दिखेंगी।"],
    },
  },
  patient: {
    home: {
      label: ["Home", "హోమ్", "होम"],
      purpose: ["Your next visit, your records at a glance and quick actions.", "మీ తదుపరి సందర్శన, మీ రికార్డులు ఒక్క చూపులో, త్వరిత పనులు.", "आपकी अगली मुलाक़ात, रिकॉर्ड एक नज़र में और जल्दी के काम।"],
      empty: ["You have no visits booked. Find a doctor and pick a time that suits you.", "మీకు సందర్శనలు బుక్ కాలేదు. డాక్టర్‌ను వెతికి, మీకు సరిపడే సమయం ఎంచుకోండి.", "आपकी कोई मुलाक़ात बुक नहीं है। डॉक्टर खोजें और अपनी सुविधा का समय चुनें।"],
    },
    bookings: {
      label: ["Visits", "సందర్శనలు", "मुलाक़ातें"],
      purpose: ["Book, change or cancel visits with your doctors.", "మీ డాక్టర్లతో సందర్శనలు బుక్ చేయండి, మార్చండి లేదా రద్దు చేయండి.", "अपने डॉक्टरों के साथ मुलाक़ात बुक करें, बदलें या रद्द करें।"],
      empty: ["No visits booked. Find a doctor and pick a time that suits you.", "సందర్శనలు బుక్ కాలేదు. డాక్టర్‌ను వెతికి, మీకు సరిపడే సమయం ఎంచుకోండి.", "कोई मुलाक़ात बुक नहीं। डॉक्टर खोजें और अपनी सुविधा का समय चुनें।"],
    },
    account: {
      label: ["Profile", "ప్రొఫైల్", "प्रोफ़ाइल"],
      purpose: ["Your details, the people you manage, language and settings.", "మీ వివరాలు, మీరు చూసుకునే వ్యక్తులు, భాష, సెట్టింగ్‌లు.", "आपकी जानकारी, जिनकी देखभाल आप करते हैं, भाषा और सेटिंग।"],
      empty: ["No details yet.", "ఇంకా వివరాలు లేవు.", "अभी कोई जानकारी नहीं।"],
    },
    records: {
      label: ["My health records", "నా ఆరోగ్య రికార్డులు", "मेरे स्वास्थ्य रिकॉर्ड"],
      short: ["Records", "రికార్డులు", "रिकॉर्ड"],
      purpose: ["Reports, medicines, your Health Passport and your doctors' notes in one place.", "రిపోర్టులు, మందులు, మీ హెల్త్ పాస్‌పోర్ట్, మీ డాక్టర్ల నోట్స్ ఒకే చోట.", "रिपोर्ट, दवाइयाँ, आपका हेल्थ पासपोर्ट और डॉक्टरों के नोट्स एक जगह।"],
      empty: ["No reports yet. Add one by typing the values from your lab report.", "ఇంకా రిపోర్టులు లేవు. మీ ల్యాబ్ రిపోర్టులోని విలువలు టైప్ చేసి జోడించండి.", "अभी कोई रिपोर्ट नहीं। अपनी लैब रिपोर्ट के मान टाइप करके जोड़ें।"],
    },
    ask: {
      label: ["Ask MedBridge", "MedBridge ని అడగండి", "MedBridge से पूछें"],
      short: ["Ask", "అడగండి", "पूछें"],
      purpose: ["General health questions with trusted sources. Not medical advice.", "నమ్మదగిన మూలాలతో సాధారణ ఆరోగ్య ప్రశ్నలు. ఇది వైద్య సలహా కాదు.", "भरोसेमंद स्रोतों के साथ सामान्य स्वास्थ्य सवाल। यह डॉक्टरी सलाह नहीं है।"],
      empty: ["Ask a general health question. Answers come with their sources.", "సాధారణ ఆరోగ్య ప్రశ్న అడగండి. సమాధానాలు మూలాలతో వస్తాయి.", "कोई सामान्य स्वास्थ्य सवाल पूछें। जवाब स्रोतों के साथ आते हैं।"],
    },
    sharing: {
      label: ["Family and sharing", "కుటుంబం మరియు షేరింగ్", "परिवार और साझा करना"],
      short: ["Sharing", "షేరింగ్", "साझा"],
      purpose: ["Choose which family members, caregivers and doctors can see your records.", "మీ రికార్డులను ఏ కుటుంబ సభ్యులు, సంరక్షకులు, డాక్టర్లు చూడవచ్చో ఎంచుకోండి.", "चुनें कि कौन से परिवार वाले, देखभाल करने वाले और डॉक्टर आपके रिकॉर्ड देख सकते हैं।"],
      empty: ["You have not shared your records with anyone. Invite a family member or caregiver.", "మీరు మీ రికార్డులను ఎవరితోనూ పంచుకోలేదు. కుటుంబ సభ్యులను లేదా సంరక్షకులను ఆహ్వానించండి.", "आपने अपने रिकॉर्ड किसी से साझा नहीं किए। परिवार के किसी सदस्य या देखभाल करने वाले को बुलाएँ।"],
    },
    privacy: {
      label: ["Privacy", "గోప్యత", "गोपनीयता"],
      purpose: ["Who opened your records, your permissions and emergency access.", "మీ రికార్డులు ఎవరు తెరిచారు, మీ అనుమతులు, అత్యవసర యాక్సెస్.", "आपके रिकॉर्ड किसने खोले, आपकी अनुमतियाँ और आपातकालीन पहुँच।"],
      empty: ["No one else has opened your records yet.", "ఇంకా వేరెవరూ మీ రికార్డులు తెరవలేదు.", "अभी तक किसी और ने आपके रिकॉर्ड नहीं खोले।"],
    },
  },
  family: {
    people: {
      label: ["People", "వ్యక్తులు", "लोग"],
      purpose: ["Everyone who shared their records with you. Open a person to help them.", "తమ రికార్డులను మీతో పంచుకున్న అందరూ. సహాయం చేయడానికి ఒకరిని తెరవండి.", "जिन्होंने अपने रिकॉर्ड आपसे साझा किए। मदद के लिए किसी को खोलें।"],
      empty: ["No one has shared their records with you yet. When someone invites you, the invitation appears here.", "ఇంకా ఎవరూ తమ రికార్డులను మీతో పంచుకోలేదు. ఎవరైనా ఆహ్వానిస్తే, ఆహ్వానం ఇక్కడ కనిపిస్తుంది.", "अभी किसी ने अपने रिकॉर्ड आपसे साझा नहीं किए। कोई आपको बुलाए तो निमंत्रण यहाँ दिखेगा।"],
    },
    visits: {
      label: ["Visits", "సందర్శనలు", "मुलाक़ातें"],
      purpose: ["Visits for the people you care for, in India time and your time.", "మీరు చూసుకునే వారి సందర్శనలు, భారత సమయంలో మరియు మీ సమయంలో.", "जिनकी आप देखभाल करते हैं उनकी मुलाक़ातें, भारत के समय और आपके समय में।"],
      empty: ["No upcoming visits you can see. A person decides whether you see their visits.", "మీరు చూడగలిగే రాబోయే సందర్శనలు లేవు. మీరు వారి సందర్శనలు చూడాలా వద్దా అన్నది వారే నిర్ణయిస్తారు.", "आपको दिखने वाली कोई आने वाली मुलाक़ात नहीं। आप उनकी मुलाक़ातें देखें या नहीं, यह वही तय करते हैं।"],
    },
    updates: {
      label: ["Updates", "అప్‌డేట్‌లు", "अपडेट"],
      purpose: ["New notices for you, such as a prescription or an invitation.", "మీ కోసం కొత్త సమాచారం, ఉదాహరణకు ప్రిస్క్రిప్షన్ లేదా ఆహ్వానం.", "आपके लिए नई सूचनाएँ, जैसे कोई पर्चा या निमंत्रण।"],
      empty: ["No updates yet. New notices for you appear here.", "ఇంకా అప్‌డేట్‌లు లేవు. మీ కోసం కొత్త సమాచారం ఇక్కడ కనిపిస్తుంది.", "अभी कोई अपडेट नहीं। आपके लिए नई सूचनाएँ यहाँ दिखेंगी।"],
    },
    // M10 Phase 2b (NAVIGATION-MAP.md section 3): the family member's own account page
    profile: {
      label: ["Profile", "ప్రొఫైల్", "प्रोफ़ाइल"],
      purpose: ["Your language, your devices and signing out.", "మీ భాష, మీ పరికరాలు, సైన్ అవుట్.", "आपकी भाषा, आपके डिवाइस और साइन आउट।"],
      empty: ["Nothing to show here yet.", "ఇక్కడ చూపడానికి ఇంకా ఏమీ లేదు.", "यहाँ दिखाने के लिए अभी कुछ नहीं।"],
    },
  },
  clinic_admin: {
    // M10 Phase 2b (O9): the clinic opens on Appointments; Home keeps the day's numbers and what needs attention
    home: {
      label: ["Home", "హోమ్", "होम"],
      purpose: ["Today's numbers and what needs attention.", "ఈ రోజు సంఖ్యలు, శ్రద్ధ కావలసినవి.", "आज की गिनती और किस पर ध्यान देना है।"],
      empty: ["Nothing is waiting for you.", "మీ కోసం ఏదీ ఎదురుచూడటం లేదు.", "आपके लिए कुछ भी बाकी नहीं है।"],
    },
    appointments: {
      label: ["Appointments", "అపాయింట్‌మెంట్లు", "अपॉइंटमेंट"],
      short: ["Visits", "సందర్శనలు", "मुलाक़ातें"],
      purpose: ["Check patients in, mark a no-show, or cancel a visit.", "రోగులను చెక్ ఇన్ చేయండి, రాలేదని గుర్తించండి, లేదా సందర్శన రద్దు చేయండి.", "मरीज़ों को चेक इन करें, न आने पर दर्ज करें, या मुलाक़ात रद्द करें।"],
      empty: ["No visits booked today. Open more times in Schedules so patients can book.", "ఈ రోజు సందర్శనలు బుక్ కాలేదు. రోగులు బుక్ చేయడానికి షెడ్యూల్‌లలో మరిన్ని సమయాలు తెరవండి.", "आज कोई मुलाक़ात बुक नहीं। मरीज़ बुक कर सकें, इसके लिए समय-सारणी में और समय खोलें।"],
    },
    schedules: {
      label: ["Schedules", "షెడ్యూల్‌లు", "समय-सारणी"],
      short: ["Hours", "సమయాలు", "समय"],
      purpose: ["Doctors' weekly hours, open times for booking, and days off.", "డాక్టర్ల వారపు సమయాలు, బుకింగ్‌కు తెరిచిన సమయాలు, సెలవులు.", "डॉक्टरों के साप्ताहिक घंटे, बुकिंग के लिए खुले समय और छुट्टियाँ।"],
      empty: ["No hours set yet. Add each doctor's weekly hours so patients can book.", "ఇంకా సమయాలు పెట్టలేదు. రోగులు బుక్ చేయడానికి ప్రతి డాక్టర్ వారపు సమయాలు జోడించండి.", "अभी कोई समय तय नहीं। मरीज़ बुक कर सकें, इसके लिए हर डॉक्टर के साप्ताहिक घंटे जोड़ें।"],
    },
    doctors: {
      label: ["Doctors", "డాక్టర్లు", "डॉक्टर"],
      purpose: ["Doctors at your clinic and where their checks stand.", "మీ క్లినిక్‌లోని డాక్టర్లు, వారి తనిఖీలు ఎక్కడ ఉన్నాయి.", "आपके क्लिनिक के डॉक्टर और उनकी जाँच कहाँ तक हुई।"],
      empty: ["No doctors yet. Invite a doctor from Team, Staff.", "ఇంకా డాక్టర్లు లేరు. టీమ్‌లోని సిబ్బంది నుండి డాక్టర్‌ను ఆహ్వానించండి.", "अभी कोई डॉक्टर नहीं। टीम में स्टाफ़ से किसी डॉक्टर को आमंत्रित करें।"],
    },
    members: {
      label: ["Staff", "సిబ్బంది", "स्टाफ़"],
      purpose: ["Invite staff, see their roles and pause access.", "సిబ్బందిని ఆహ్వానించండి, వారి పాత్రలు చూడండి, యాక్సెస్ ఆపండి.", "स्टाफ़ को आमंत्रित करें, उनकी भूमिकाएँ देखें और पहुँच रोकें।"],
      empty: ["No invitations waiting.", "ఎదురుచూస్తున్న ఆహ్వానాలు లేవు.", "कोई निमंत्रण बाकी नहीं।"],
    },
    clinics: {
      label: ["Clinic details", "క్లినిక్ వివరాలు", "क्लिनिक की जानकारी"],
      short: ["Clinic", "క్లినిక్", "क्लिनिक"],
      purpose: ["Address, hours, fees, and the features on your plan.", "చిరునామా, సమయాలు, ఫీజులు, మీ ప్లాన్‌లోని ఫీచర్లు.", "पता, समय, फ़ीस और आपके प्लान की सुविधाएँ।"],
      empty: ["Add your clinic's city, hours and visit fee.", "మీ క్లినిక్ నగరం, సమయాలు, సందర్శన ఫీజు జోడించండి.", "अपने क्लिनिक का शहर, समय और मुलाक़ात की फ़ीस जोड़ें।"],
    },
    billing: {
      label: ["Payments and plan", "చెల్లింపులు మరియు ప్లాన్", "भुगतान और प्लान"],
      short: ["Payments", "చెల్లింపులు", "भुगतान"],
      purpose: ["Your plan, its limits, and payments received.", "మీ ప్లాన్, దాని పరిమితులు, అందిన చెల్లింపులు.", "आपका प्लान, उसकी सीमाएँ और मिले भुगतान।"],
      empty: ["No payments yet.", "ఇంకా చెల్లింపులు లేవు.", "अभी कोई भुगतान नहीं।"],
    },
    analytics: {
      label: ["Reports", "నివేదికలు", "रिपोर्ट"],
      purpose: ["Visit and consultation numbers over time. No patient names.", "కాలక్రమంలో సందర్శనలు, సంప్రదింపుల సంఖ్యలు. రోగి పేర్లు ఉండవు.", "समय के साथ मुलाक़ातों और परामर्शों की गिनती। मरीज़ों के नाम नहीं।"],
      empty: ["Not enough visits yet to show numbers.", "సంఖ్యలు చూపడానికి ఇంకా తగినన్ని సందర్శనలు లేవు.", "गिनती दिखाने के लिए अभी काफ़ी मुलाक़ातें नहीं हैं।"],
    },
    audit: {
      label: ["Activity log", "కార్యకలాపాల లాగ్", "गतिविधि लॉग"],
      short: ["Activity", "కార్యకలాపాలు", "गतिविधि"],
      purpose: ["Who did what and when. Nobody can change or delete it.", "ఎవరు ఏమి ఎప్పుడు చేశారు. దీన్ని ఎవరూ మార్చలేరు, తొలగించలేరు.", "किसने क्या और कब किया। इसे कोई बदल या मिटा नहीं सकता।"],
      empty: ["Nothing recorded yet for the dates you picked.", "మీరు ఎంచుకున్న తేదీలకు ఇంకా ఏమీ నమోదు కాలేదు.", "आपकी चुनी तारीख़ों में अभी कुछ दर्ज नहीं।"],
    },
  },
  platform_admin: {
    home: {
      label: ["Home", "హోమ్", "होम"],
      purpose: ["What needs a platform admin today, and numbers across clinics.", "ఈ రోజు ప్లాట్‌ఫారమ్ అడ్మిన్ చేయాల్సినవి, క్లినిక్‌లన్నింటి సంఖ్యలు.", "आज प्लैटफ़ॉर्म एडमिन को क्या करना है, और सभी क्लिनिकों की गिनती।"],
      empty: ["Nothing needs a platform admin right now.", "ఇప్పుడు ప్లాట్‌ఫారమ్ అడ్మిన్ చేయాల్సింది ఏమీ లేదు.", "अभी प्लैटफ़ॉर्म एडमिन के लिए कुछ नहीं है।"],
    },
    accounts: {
      label: ["Accounts", "ఖాతాలు", "खाते"],
      purpose: ["Everyone with a MedBridge account, and public registration.", "MedBridge ఖాతా ఉన్న అందరూ, పబ్లిక్ రిజిస్ట్రేషన్.", "MedBridge खाते वाले सभी लोग, और सार्वजनिक पंजीकरण।"],
      empty: ["No accounts match this search.", "ఈ శోధనకు సరిపోయే ఖాతాలు లేవు.", "इस खोज से मेल खाता कोई खाता नहीं।"],
    },
    applications: {
      label: ["Applications", "దరఖాస్తులు", "आवेदन"],
      purpose: ["Doctors and clinics who applied. Approve or reject them here.", "దరఖాస్తు చేసిన డాక్టర్లు, క్లినిక్‌లు. ఇక్కడ ఆమోదించండి లేదా తిరస్కరించండి.", "आवेदन करने वाले डॉक्टर और क्लिनिक। यहाँ मंज़ूर या अस्वीकार करें।"],
      empty: ["No applications are waiting.", "వేచి ఉన్న దరఖాస్తులు లేవు.", "कोई आवेदन इंतज़ार में नहीं।"],
    },
    doctors: {
      label: ["Doctor checks", "డాక్టర్ తనిఖీలు", "डॉक्टर की जाँच"],
      short: ["Doctors", "డాక్టర్లు", "डॉक्टर"],
      purpose: ["Check registrations. Two different admins must agree.", "రిజిస్ట్రేషన్లను తనిఖీ చేయండి. ఇద్దరు వేర్వేరు అడ్మిన్‌లు అంగీకరించాలి.", "पंजीकरण जाँचें। दो अलग एडमिन की सहमति ज़रूरी है।"],
      empty: ["No doctors are waiting for checks.", "తనిఖీ కోసం ఏ డాక్టరూ ఎదురుచూడటం లేదు.", "कोई डॉक्टर जाँच का इंतज़ार नहीं कर रहा।"],
    },
    organisations: {
      label: ["Organisations", "సంస్థలు", "संस्थाएँ"],
      short: ["Orgs", "సంస్థలు", "संस्थाएँ"],
      purpose: ["Clinics, groups and solo practices on MedBridge.", "MedBridge లోని క్లినిక్‌లు, గ్రూపులు, సొంత ప్రాక్టీసులు.", "MedBridge पर क्लिनिक, समूह और अकेले डॉक्टरों की प्रैक्टिस।"],
      empty: ["No organisations yet.", "ఇంకా సంస్థలు లేవు.", "अभी कोई संस्था नहीं।"],
    },
    breakglass: {
      label: ["Emergency access", "అత్యవసర యాక్సెస్", "आपातकालीन पहुँच"],
      short: ["Emergency", "అత్యవసరం", "आपात"],
      purpose: ["Urgent, time-limited access to one patient's records, approved by a second admin.", "ఒక రోగి రికార్డులకు అత్యవసర, సమయ పరిమితి గల యాక్సెస్, రెండో అడ్మిన్ ఆమోదంతో.", "एक मरीज़ के रिकॉर्ड तक तुरंत, सीमित समय की पहुँच, दूसरे एडमिन की मंज़ूरी से।"],
      empty: ["No emergency requests or sessions to review.", "సమీక్షించాల్సిన అత్యవసర అభ్యర్థనలు లేదా సెషన్‌లు లేవు.", "समीक्षा के लिए कोई आपातकालीन अनुरोध या सत्र नहीं।"],
    },
    flags: {
      label: ["Platform settings", "ప్లాట్‌ఫారమ్ సెట్టింగ్‌లు", "प्लैटफ़ॉर्म सेटिंग"],
      short: ["Settings", "సెట్టింగ్‌లు", "सेटिंग"],
      purpose: ["Features and service connections. Every change asks for your code.", "ఫీచర్లు, సేవల కనెక్షన్లు. ప్రతి మార్పుకు మీ కోడ్ అడుగుతుంది.", "सुविधाएँ और सेवा कनेक्शन। हर बदलाव पर आपका कोड माँगा जाता है।"],
      empty: ["Settings could not be loaded. Please try again in a minute.", "సెట్టింగ్‌లు లోడ్ కాలేదు. ఒక నిమిషం తర్వాత మళ్లీ ప్రయత్నించండి.", "सेटिंग नहीं खुलीं। एक मिनट बाद फिर कोशिश करें।"],
    },
    members: {
      label: ["Platform team", "ప్లాట్‌ఫారమ్ బృందం", "प्लैटफ़ॉर्म टीम"],
      short: ["Team", "బృందం", "टीम"],
      purpose: ["Platform admins, support and auditors.", "ప్లాట్‌ఫారమ్ అడ్మిన్‌లు, సహాయ బృందం, ఆడిటర్లు.", "प्लैटफ़ॉर्म एडमिन, सहायता टीम और ऑडिटर।"],
      empty: ["No one else in the platform team yet.", "ప్లాట్‌ఫారమ్ బృందంలో ఇంకా వేరెవరూ లేరు.", "प्लैटफ़ॉर्म टीम में अभी कोई और नहीं।"],
    },
    audit: {
      label: ["Activity log", "కార్యకలాపాల లాగ్", "गतिविधि लॉग"],
      short: ["Activity", "కార్యకలాపాలు", "गतिविधि"],
      purpose: ["Every action on the platform. Nobody can change or delete it.", "ప్లాట్‌ఫారమ్‌పై ప్రతి చర్య. దీన్ని ఎవరూ మార్చలేరు, తొలగించలేరు.", "प्लैटफ़ॉर्म पर हर काम। इसे कोई बदल या मिटा नहीं सकता।"],
      empty: ["Nothing recorded yet for the dates you picked.", "మీరు ఎంచుకున్న తేదీలకు ఇంకా ఏమీ నమోదు కాలేదు.", "आपकी चुनी तारीख़ों में अभी कुछ दर्ज नहीं।"],
    },
  },
});

/** Tooltips (HelpTip) for counts, statuses and anything a first-time user may not know. */
export const TIP_TEXT = Object.freeze({
  accessUntil: ["Patients choose how long you can see their records. After this date they need to share again.", "మీరు తమ రికార్డులు ఎంత కాలం చూడవచ్చో రోగులే నిర్ణయిస్తారు. ఈ తేదీ తర్వాత వారు మళ్లీ పంచుకోవాలి.", "मरीज़ तय करते हैं कि आप कितने समय तक उनके रिकॉर्ड देख सकते हैं। इस तारीख़ के बाद उन्हें फिर साझा करना होगा।"],
  notesToSign: ["Notes that need your review and signature, including AI drafts.", "మీ సమీక్ష మరియు సంతకం కావలసిన నోట్స్, AI డ్రాఫ్ట్‌లతో సహా.", "जिन नोट्स को आपकी जाँच और हस्ताक्षर चाहिए, AI ड्राफ़्ट सहित।"],
  aiDraft: ["Written by the AI Medical Scribe from the conversation. Nothing is final until you sign it.", "సంభాషణ నుండి AI మెడికల్ స్క్రైబ్ రాసింది. మీరు సంతకం చేసే వరకు ఏదీ ఖరారు కాదు.", "बातचीत से AI मेडिकल स्क्राइब ने लिखा है। आपके हस्ताक्षर तक कुछ भी पक्का नहीं है।"],
  followUpsDue: ["Follow-ups planned in the next 14 days at this clinic.", "ఈ క్లినిక్‌లో రాబోయే 14 రోజుల్లో ఉన్న ఫాలో-అప్‌లు.", "इस क्लिनिक में अगले 14 दिनों में तय फ़ॉलो-अप।"],
  fewerThanFive: ["Small numbers are hidden to protect privacy.", "గోప్యత కోసం చిన్న సంఖ్యలు దాచబడతాయి.", "निजता बचाने के लिए छोटी संख्याएँ छिपाई जाती हैं।"],
  signInSetup: ["Doctors and admins must add an authenticator app before they can open their workspace.", "డాక్టర్లు, అడ్మిన్‌లు తమ వర్క్‌స్పేస్ తెరవడానికి ముందు ఆథెంటికేటర్ యాప్ జోడించాలి.", "डॉक्टर और एडमिन को वर्कस्पेस खोलने से पहले ऑथेंटिकेटर ऐप जोड़ना होगा।"],
  doctorChecks: ["MedBridge checks each doctor's registration. Two different MedBridge admins must agree before the doctor can see patients.", "MedBridge ప్రతి డాక్టర్ రిజిస్ట్రేషన్ తనిఖీ చేస్తుంది. డాక్టర్ రోగులను చూడటానికి ముందు ఇద్దరు వేర్వేరు MedBridge అడ్మిన్‌లు అంగీకరించాలి.", "MedBridge हर डॉक्टर का पंजीकरण जाँचता है। डॉक्टर के मरीज़ देखने से पहले दो अलग MedBridge एडमिन की सहमति ज़रूरी है।"],
  emergencyAccess: ["In an emergency, two MedBridge admins together can open one patient's records for up to 60 minutes. The patient is always told afterwards.", "అత్యవసర సమయంలో, ఇద్దరు MedBridge అడ్మిన్‌లు కలిసి ఒక రోగి రికార్డులను గరిష్టంగా 60 నిమిషాలు తెరవగలరు. తర్వాత రోగికి ఎప్పుడూ తెలియజేస్తారు.", "आपात स्थिति में दो MedBridge एडमिन मिलकर एक मरीज़ के रिकॉर्ड ज़्यादा से ज़्यादा 60 मिनट के लिए खोल सकते हैं। बाद में मरीज़ को हमेशा बताया जाता है।"],
  recordNumber: ["The treating doctor or hospital reads this number from the patient's MedBridge record. MedBridge never lets admins search patients by name.", "చికిత్స చేసే డాక్టర్ లేదా ఆసుపత్రి ఈ నంబర్‌ను రోగి MedBridge రికార్డు నుండి చదువుతారు. అడ్మిన్‌లు పేరుతో రోగులను వెతకడానికి MedBridge ఎప్పుడూ అనుమతించదు.", "इलाज करने वाले डॉक्टर या अस्पताल यह नंबर मरीज़ के MedBridge रिकॉर्ड से पढ़ते हैं। MedBridge एडमिन को नाम से मरीज़ खोजने नहीं देता।"],
  openTimes: ["Open times are what patients can book. Add more by opening the next weeks.", "తెరిచిన సమయాలనే రోగులు బుక్ చేయగలరు. రాబోయే వారాలు తెరిచి మరిన్ని జోడించండి.", "खुले समय ही मरीज़ बुक कर सकते हैं। अगले हफ़्ते खोलकर और जोड़ें।"],
  nriTime: ["Times are shown in India time and in the time where you are now.", "సమయాలు భారత సమయంలో మరియు మీరు ఇప్పుడు ఉన్న చోటి సమయంలో చూపబడతాయి.", "समय भारत के समय में और जहाँ आप अभी हैं, वहाँ के समय में दिखाए जाते हैं।"],
  featureRequest: ["The MedBridge team reviews every request. Nothing changes until they do.", "MedBridge బృందం ప్రతి అభ్యర్థనను సమీక్షిస్తుంది. వారు చేసే వరకు ఏదీ మారదు.", "MedBridge टीम हर अनुरोध देखती है। उनके देखने तक कुछ नहीं बदलता।"],
  stepUp: ["Signing and other important steps ask for your authenticator code again. The code is good for 5 minutes.", "సంతకం మరియు ఇతర ముఖ్యమైన పనులకు మీ ఆథెంటికేటర్ కోడ్ మళ్లీ అడుగుతుంది. కోడ్ 5 నిమిషాలు పని చేస్తుంది.", "हस्ताक्षर और दूसरे ज़रूरी काम के लिए आपका ऑथेंटिकेटर कोड फिर माँगा जाता है। कोड 5 मिनट तक चलता है।"],
} satisfies Record<string, T3>);
export type TipKey = keyof typeof TIP_TEXT;
export const tip = (lang: Lang, k: TipKey): string => pick(TIP_TEXT[k], lang);

/** Solo practice question asked when a platform admin sets up an independent doctor's practice. */
export const SOLO_TEXT = Object.freeze({
  question: ["Does the doctor run this practice themselves?", "ఈ ప్రాక్టీస్‌ను డాక్టరే స్వయంగా నడుపుతారా?", "क्या डॉक्टर यह प्रैक्टिस खुद चलाते हैं?"],
  yes: ["Yes, the doctor runs it", "అవును, డాక్టరే నడుపుతారు", "हाँ, डॉक्टर खुद चलाते हैं"],
  yesHelp: ["Then the doctor also manages its settings: schedules, staff and payments. Invite them as Doctor and as Clinic admin.", "అప్పుడు డాక్టరే దాని సెట్టింగ్‌లు కూడా చూసుకుంటారు: షెడ్యూల్‌లు, సిబ్బంది, చెల్లింపులు. వారిని డాక్టర్‌గా మరియు క్లినిక్ అడ్మిన్‌గా ఆహ్వానించండి.", "तब डॉक्टर इसकी सेटिंग भी संभालेंगे: समय-सारणी, स्टाफ़ और भुगतान। उन्हें डॉक्टर और क्लिनिक एडमिन, दोनों रूप में आमंत्रित करें।"],
  no: ["No, someone else runs it", "లేదు, వేరొకరు నడుపుతారు", "नहीं, कोई और चलाते हैं"],
  noHelp: ["Invite the person who manages it as Clinic admin. The doctor only gets the Doctor workspace.", "దీన్ని చూసుకునే వ్యక్తిని క్లినిక్ అడ్మిన్‌గా ఆహ్వానించండి. డాక్టర్‌కు డాక్టర్ వర్క్‌స్పేస్ మాత్రమే.", "जो इसे संभालते हैं, उन्हें क्लिनिक एडमिन के रूप में आमंत्रित करें। डॉक्टर को सिर्फ़ डॉक्टर वर्कस्पेस मिलेगा।"],
} satisfies Record<string, T3>);

/** M9 DEC-7: "Sign out on other devices" (OtherDevices.tsx). Telugu and Hindi are AI-written and NOT
 * reviewed by a translator; the header's AI note says so whenever they are in use. */
export const DEVICES_TEXT = Object.freeze({
  open: ["Other devices", "ఇతర పరికరాలు", "दूसरे डिवाइस"],
  title: ["Sign out on other devices", "ఇతర పరికరాల్లో సైన్ అవుట్ చేయండి", "दूसरे डिवाइस पर साइन आउट करें"],
  explain: ["This ends your sign-in on every other phone, tablet and computer. You stay signed in here.", "ఇది మీ ఇతర ఫోన్‌లు, టాబ్లెట్‌లు, కంప్యూటర్లన్నింటిలో మీ సైన్ ఇన్‌ను ముగిస్తుంది. ఇక్కడ మీరు సైన్ ఇన్‌లోనే ఉంటారు.", "इससे आपके हर दूसरे फ़ोन, टैबलेट और कंप्यूटर पर साइन इन खत्म हो जाता है। यहाँ आप साइन इन रहते हैं।"],
  go: ["Sign out other devices", "ఇతర పరికరాల్లో సైన్ అవుట్", "दूसरे डिवाइस से साइन आउट"],
  who: ["First, confirm it is you.", "ముందుగా, ఇది మీరేనని నిర్ధారించండి.", "पहले पुष्टि करें कि यह आप ही हैं।"],
  send: ["Confirm it is me", "ఇది నేనేనని నిర్ధారించు", "पुष्टि करें कि यह मैं हूँ"],
  codeApp: ["Enter the 6-digit code your authenticator app shows now.", "మీ ఆథెంటికేటర్ యాప్ ఇప్పుడు చూపే 6 అంకెల కోడ్ నమోదు చేయండి.", "अपने ऑथेंटिकेटर ऐप में अभी दिख रहा 6 अंकों का कोड डालें।"],
  codeEmail: ["We sent a 6-digit code to your email. Enter it here.", "మీ ఈమెయిల్‌కు 6 అంకెల కోడ్ పంపాము. దాన్ని ఇక్కడ నమోదు చేయండి.", "हमने आपके ईमेल पर 6 अंकों का कोड भेजा है। उसे यहाँ डालें।"],
  codeLabel: ["Code", "కోడ్", "कोड"],
  check: ["Confirm and sign out other devices", "నిర్ధారించి ఇతర పరికరాల్లో సైన్ అవుట్ చేయండి", "पुष्टि करें और दूसरे डिवाइस से साइन आउट करें"],
  doneMany: ["Done. {n} other sign-ins were ended. You are still signed in here.", "పూర్తయింది. మరో {n} సైన్ ఇన్‌లు ముగిశాయి. ఇక్కడ మీరు ఇంకా సైన్ ఇన్‌లోనే ఉన్నారు.", "हो गया। {n} दूसरे साइन इन खत्म कर दिए गए। यहाँ आप अब भी साइन इन हैं।"],
  doneOne: ["Done. One other sign-in was ended. You are still signed in here.", "పూర్తయింది. మరో ఒక సైన్ ఇన్ ముగిసింది. ఇక్కడ మీరు ఇంకా సైన్ ఇన్‌లోనే ఉన్నారు.", "हो गया। एक दूसरा साइन इन खत्म कर दिया गया। यहाँ आप अब भी साइन इन हैं।"],
  doneNone: ["Done. You were not signed in anywhere else.", "పూర్తయింది. మీరు వేరే ఎక్కడా సైన్ ఇన్ అయి లేరు.", "हो गया। आप कहीं और साइन इन नहीं थे।"],
  close: ["Close", "మూసివేయండి", "बंद करें"],
  cancel: ["Cancel", "రద్దు చేయండి", "रद्द करें"],
  badCode: ["That code is not right. Please try again.", "ఆ కోడ్ సరైనది కాదు. దయచేసి మళ్లీ ప్రయత్నించండి.", "यह कोड सही नहीं है। कृपया फिर से कोशिश करें।"],
  oldCode: ["This code has expired or was tried too many times. Please ask for a new one.", "ఈ కోడ్ గడువు ముగిసింది లేదా చాలా సార్లు ప్రయత్నించారు. దయచేసి కొత్తది అడగండి.", "इस कोड की समय-सीमा खत्म हो गई या बहुत बार कोशिश हो चुकी है। कृपया नया कोड माँगें।"],
  tooMany: ["Too many tries. Please wait a few minutes and try again.", "చాలా ప్రయత్నాలు. దయచేసి కొన్ని నిమిషాలు ఆగి మళ్లీ ప్రయత్నించండి.", "बहुत सारी कोशिशें। कृपया कुछ मिनट रुककर फिर कोशिश करें।"],
  noApp: ["Please set up your authenticator app first.", "దయచేసి ముందుగా మీ ఆథెంటికేటర్ యాప్‌ను సెటప్ చేయండి.", "कृपया पहले अपना ऑथेंटिकेटर ऐप सेट करें।"],
  failed: ["Something went wrong. Please try again.", "ఏదో తప్పు జరిగింది. దయచేసి మళ్లీ ప్రయత్నించండి.", "कुछ गलत हो गया। कृपया फिर से कोशिश करें।"],
} satisfies Record<string, T3>);

/** Every string table in this file, for the copy and language checks. */
export function allShellTexts(): { key: string; t: T3 }[] {
  const out: { key: string; t: T3 }[] = [];
  for (const [w, v] of Object.entries(WS_TEXT)) out.push({ key: `ws.${w}.name`, t: v.name }, { key: `ws.${w}.purpose`, t: v.purpose });
  for (const [k, t] of Object.entries(SHELL_TEXT)) if (k !== "aiNote") out.push({ key: `shell.${k}`, t });
  for (const [w, tabs] of Object.entries(TAB_TEXT))
    for (const [id, x] of Object.entries(tabs)) {
      out.push({ key: `tab.${w}.${id}.label`, t: x.label }, { key: `tab.${w}.${id}.purpose`, t: x.purpose }, { key: `tab.${w}.${id}.empty`, t: x.empty });
      if (x.short) out.push({ key: `tab.${w}.${id}.short`, t: x.short });
    }
  for (const [k, t] of Object.entries(TIP_TEXT)) out.push({ key: `tip.${k}`, t });
  for (const [k, t] of Object.entries(SOLO_TEXT)) out.push({ key: `solo.${k}`, t });
  for (const [k, t] of Object.entries(DEVICES_TEXT)) out.push({ key: `devices.${k}`, t });
  for (const [k, g] of Object.entries(GROUP_TEXT)) out.push({ key: `group.${k}.label`, t: g.label }, { key: `group.${k}.purpose`, t: g.purpose });
  return out;
}
