// M9 WP-O: offline texts. English is the source; Telugu and Hindi are AI-written and not yet reviewed
// by a translator, a doctor or a lawyer (marked on screen by aiNote, as the rest of the workspace).
export type Lang = "en" | "te" | "hi";
type T = Record<Lang, string>;

export const OFFLINE_TEXT = {
  title: { en: "You are offline", te: "మీరు ఆఫ్‌లైన్‌లో ఉన్నారు", hi: "आप ऑफ़लाइन हैं" },
  body: {
    en: "You can still ask a general health question: the answer comes from the health library built into this app, with emergency guidance. Signing in, bookings, changes, deletes, sharing and prescriptions need the internet and are paused. Nothing is saved on this device or sent later.",
    te: "మీరు ఇప్పటికీ సాధారణ ఆరోగ్య ప్రశ్న అడగవచ్చు: సమాధానం ఈ యాప్‌లో ఉన్న ఆరోగ్య లైబ్రరీ నుండి, అత్యవసర సూచనలతో వస్తుంది. సైన్ ఇన్, బుకింగ్‌లు, మార్పులు, తొలగింపులు, షేరింగ్, ప్రిస్క్రిప్షన్‌లకు ఇంటర్నెట్ కావాలి, అవి ఆగి ఉన్నాయి. ఈ పరికరంలో ఏదీ దాచబడదు, తర్వాత పంపబడదు.",
    hi: "आप अब भी सामान्य स्वास्थ्य सवाल पूछ सकते हैं: जवाब इस ऐप में मौजूद स्वास्थ्य लाइब्रेरी से, आपातकालीन सलाह के साथ आता है। साइन इन, बुकिंग, बदलाव, हटाना, शेयर करना और पर्चे के लिए इंटरनेट चाहिए, ये अभी रुके हैं। इस डिवाइस पर कुछ सेव नहीं होता और बाद में कुछ नहीं भेजा जाता।",
  },
  back: { en: "You are back online.", te: "మీరు మళ్లీ ఆన్‌లైన్‌లో ఉన్నారు.", hi: "आप फिर से ऑनलाइन हैं।" },
  dismiss: { en: "Close", te: "మూసివేయి", hi: "बंद करें" },
  needsNetwork: {
    en: "This part needs the internet. Its buttons come back when you are online again.",
    te: "ఈ భాగానికి ఇంటర్నెట్ కావాలి. మీరు మళ్లీ ఆన్‌లైన్‌లోకి వచ్చినప్పుడు దీని బటన్‌లు పని చేస్తాయి.",
    hi: "इस हिस्से के लिए इंटरनेट चाहिए। आपके फिर से ऑनलाइन होने पर इसके बटन काम करेंगे।",
  },
  signInNeedsNetwork: {
    en: "Signing in needs the internet. You can still ask a general health question below.",
    te: "సైన్ ఇన్ చేయడానికి ఇంటర్నెట్ కావాలి. మీరు కింద సాధారణ ఆరోగ్య ప్రశ్న అడగవచ్చు.",
    hi: "साइन इन के लिए इंटरनेट चाहिए। आप नीचे सामान्य स्वास्थ्य सवाल पूछ सकते हैं।",
  },
  askTitle: { en: "Ask a general health question (offline)", te: "సాధారణ ఆరోగ్య ప్రశ్న అడగండి (ఆఫ్‌లైన్)", hi: "सामान्य स्वास्थ्य सवाल पूछें (ऑफ़लाइन)" },
  askLabel: { en: "Your question", te: "మీ ప్రశ్న", hi: "आपका सवाल" },
  askButton: { en: "Ask", te: "అడగండి", hi: "पूछें" },
  offlineChip: {
    en: "Offline answer from the built-in health library",
    te: "అంతర్నిర్మిత ఆరోగ్య లైబ్రరీ నుండి ఆఫ్‌లైన్ సమాధానం",
    hi: "अंदर मौजूद स्वास्थ्य लाइब्रेरी से ऑफ़लाइन जवाब",
  },
  updateReady: { en: "A new version of MedBridge is ready.", te: "MedBridge కొత్త వెర్షన్ సిద్ధంగా ఉంది.", hi: "MedBridge का नया संस्करण तैयार है।" },
  updateButton: { en: "Reload to update", te: "అప్‌డేట్ కోసం రీలోడ్ చేయండి", hi: "अपडेट के लिए फिर से लोड करें" },
  aiNote: {
    en: "",
    te: "తెలుగు పదాలు AI సహాయంతో రాశాము; ఇంకా సమీక్షించలేదు (AI-written, not reviewed).",
    hi: "हिंदी शब्द AI की मदद से लिखे गए हैं; अभी समीक्षा नहीं हुई है (AI-written, not reviewed).",
  },
} satisfies Record<string, T>;

export type OfflineKey = keyof typeof OFFLINE_TEXT;
export const ot = (lang: Lang, k: OfflineKey): string => OFFLINE_TEXT[k][lang] || OFFLINE_TEXT[k].en;
