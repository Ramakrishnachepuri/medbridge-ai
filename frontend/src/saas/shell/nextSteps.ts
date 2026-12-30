// wire-ux 8.6 (SAAS_FLAG_NEXT_STEPS, off by default): one plain "next step" line under each tab of the five
// workspaces, in English, Telugu and Hindi, drawn by WorkspaceShell only when GET /auth/options says next_steps.
// Words only: no request, no data. Telugu and Hindi are drafts a native reviewer checks before real use (the flag is
// pinned off in production until then). No em or en dashes (nextSteps.test.ts checks every line).
import type { ShellWs } from "./workspaces";
import { type Lang, pick, type T3 } from "./i18n";

export const NEXT_LABEL: T3 = ["Next step", "తదుపరి దశ", "अगला कदम"];

export const NEXT_STEPS: Readonly<Record<ShellWs, Readonly<Record<string, T3>>>> = Object.freeze({
  patient: {
    home: [
      "Upload your latest report or check your next visit.",
      "మీ తాజా రిపోర్టును అప్‌లోడ్ చేయండి లేదా మీ తదుపరి అపాయింట్‌మెంట్ చూడండి.",
      "अपनी नई रिपोर्ट अपलोड करें या अपनी अगली मुलाक़ात देखें।",
    ],
    bookings: [
      "Choose a doctor and a time, then confirm the booking.",
      "డాక్టర్‌ను, సమయాన్ని ఎంచుకుని, బుకింగ్ నిర్ధారించండి.",
      "डॉक्टर और समय चुनें, फिर बुकिंग पक्की करें।",
    ],
    records: [
      "Open a report to see what each value means, or add a new one.",
      "ప్రతి విలువ అర్థం తెలుసుకోవడానికి రిపోర్టు తెరవండి, లేదా కొత్తది జోడించండి.",
      "हर मान का मतलब जानने के लिए रिपोर्ट खोलें, या नई रिपोर्ट जोड़ें।",
    ],
    ask: [
      "Type or say your question about a report or a medicine.",
      "రిపోర్టు లేదా మందు గురించి మీ ప్రశ్నను టైప్ చేయండి లేదా చెప్పండి.",
      "रिपोर्ट या दवा के बारे में अपना सवाल लिखें या बोलें।",
    ],
    sharing: [
      "Check who can see your records and stop any sharing you no longer want.",
      "మీ రికార్డులు ఎవరు చూడగలరో చూసి, వద్దనుకున్న పంచుకోవడాన్ని ఆపండి.",
      "देखें कि आपके रिकॉर्ड कौन देख सकता है, और जो साझा करना नहीं चाहते उसे बंद करें।",
    ],
    privacy: [
      "Review your consents and your access history.",
      "మీ అంగీకారాలను, మీ యాక్సెస్ చరిత్రను పరిశీలించండి.",
      "अपनी सहमतियाँ और अपना एक्सेस इतिहास देखें।",
    ],
    account: [
      "Check your details and the people you look after.",
      "మీ వివరాలను, మీరు చూసుకునే వ్యక్తులను సరిచూడండి.",
      "अपनी जानकारी और जिनकी आप देखभाल करते हैं उन्हें जाँचें।",
    ],
  },
  family: {
    people: [
      "Choose a person to see what they shared with you.",
      "వారు మీతో ఏం పంచుకున్నారో చూడడానికి ఒక వ్యక్తిని ఎంచుకోండి.",
      "किसी व्यक्ति को चुनें और देखें कि उन्होंने आपके साथ क्या साझा किया है।",
    ],
    visits: [
      "Check the next visit and help get ready for it.",
      "తదుపరి అపాయింట్‌మెంట్ చూసి, దానికి సిద్ధం కావడంలో సహాయం చేయండి.",
      "अगली मुलाक़ात देखें और उसकी तैयारी में मदद करें।",
    ],
    updates: [
      "Read the newest updates first.",
      "ముందుగా కొత్త అప్‌డేట్లను చదవండి.",
      "पहले नए अपडेट पढ़ें।",
    ],
    profile: [
      "Check your language and your details.",
      "మీ భాషను, మీ వివరాలను సరిచూడండి.",
      "अपनी भाषा और अपनी जानकारी जाँचें।",
    ],
  },
  doctor: {
    today: [
      "Start with the first patient waiting.",
      "వేచి ఉన్న మొదటి రోగితో ప్రారంభించండి.",
      "इंतज़ार कर रहे पहले मरीज़ से शुरू करें।",
    ],
    appointments: [
      "Check today's list and open the next visit.",
      "ఈ రోజు జాబితా చూసి, తదుపరి అపాయింట్‌మెంట్ తెరవండి.",
      "आज की सूची देखें और अगली मुलाक़ात खोलें।",
    ],
    patients: [
      "Search for a patient and open their chart.",
      "రోగిని వెతికి, వారి చార్ట్ తెరవండి.",
      "मरीज़ को खोजें और उनका चार्ट खोलें।",
    ],
    consultations: [
      "Finish the visit and review the note before you sign.",
      "అపాయింట్‌మెంట్ పూర్తి చేసి, సంతకం చేసే ముందు నోట్‌ను పరిశీలించండి.",
      "मुलाक़ात पूरी करें और हस्ताक्षर से पहले नोट जाँचें।",
    ],
    scribe: [
      "Review the draft note and correct anything before you approve it.",
      "డ్రాఫ్ట్ నోట్‌ను పరిశీలించి, ఆమోదించే ముందు ఏదైనా సరిదిద్దండి.",
      "ड्राफ़्ट नोट जाँचें और मंज़ूरी से पहले जो ज़रूरी हो सुधारें।",
    ],
    notes: [
      "Sign the notes still waiting for your approval.",
      "మీ ఆమోదం కోసం ఇంకా వేచి ఉన్న నోట్లపై సంతకం చేయండి.",
      "जो नोट अभी आपकी मंज़ूरी का इंतज़ार कर रहे हैं उन पर हस्ताक्षर करें।",
    ],
    prescriptions: [
      "Check each medicine and dose, then sign the prescription.",
      "ప్రతి మందును, మోతాదును సరిచూసి, ప్రిస్క్రిప్షన్‌పై సంతకం చేయండి.",
      "हर दवा और खुराक जाँचें, फिर पर्चे पर हस्ताक्षर करें।",
    ],
    followups: [
      "Contact the patients whose follow-up is due.",
      "ఫాలో అప్ సమయం వచ్చిన రోగులను సంప్రదించండి.",
      "जिन मरीज़ों का फ़ॉलो अप बाकी है उनसे संपर्क करें।",
    ],
    documents: [
      "Open the files patients shared with you before the visit.",
      "అపాయింట్‌మెంట్ ముందు రోగులు మీతో పంచుకున్న ఫైళ్లను తెరవండి.",
      "मुलाक़ात से पहले मरीज़ों की साझा की गई फ़ाइलें खोलें।",
    ],
  },
  clinic_admin: {
    home: [
      "Check today's appointments and anything that needs your attention.",
      "ఈ రోజు అపాయింట్‌మెంట్లను, మీ దృష్టి అవసరమైన వాటిని చూడండి.",
      "आज की मुलाक़ातें और जिन पर ध्यान देना है वे देखें।",
    ],
    appointments: [
      "Confirm or move the appointments that need a change.",
      "మార్పు అవసరమైన అపాయింట్‌మెంట్లను నిర్ధారించండి లేదా మార్చండి.",
      "जिन मुलाक़ातों में बदलाव चाहिए उन्हें पक्का करें या बदलें।",
    ],
    schedules: [
      "Add or change the doctors' available times.",
      "డాక్టర్లు అందుబాటులో ఉండే సమయాలను జోడించండి లేదా మార్చండి.",
      "डॉक्टरों के उपलब्ध समय जोड़ें या बदलें।",
    ],
    doctors: [
      "Check each doctor's details and verification.",
      "ప్రతి డాక్టర్ వివరాలను, ధృవీకరణను సరిచూడండి.",
      "हर डॉक्टर की जानकारी और सत्यापन जाँचें।",
    ],
    members: [
      "Invite staff and give each person only the role they need.",
      "సిబ్బందిని ఆహ్వానించి, ప్రతి ఒక్కరికీ అవసరమైన పాత్ర మాత్రమే ఇవ్వండి.",
      "स्टाफ़ को आमंत्रित करें और हर व्यक्ति को सिर्फ़ ज़रूरी भूमिका दें।",
    ],
    clinics: [
      "Keep the clinic's address and hours up to date.",
      "క్లినిక్ చిరునామాను, సమయాలను తాజాగా ఉంచండి.",
      "क्लिनिक का पता और समय अपडेट रखें।",
    ],
    billing: [
      "Check the latest payments and your plan.",
      "తాజా చెల్లింపులను, మీ ప్లాన్‌ను చూడండి.",
      "नए भुगतान और अपना प्लान देखें।",
    ],
    analytics: [
      "Pick a period to see how the clinic is doing.",
      "క్లినిక్ ఎలా నడుస్తోందో చూడడానికి ఒక కాలాన్ని ఎంచుకోండి.",
      "क्लिनिक का हाल देखने के लिए एक अवधि चुनें।",
    ],
    audit: [
      "Look for any access you do not recognise.",
      "మీకు తెలియని యాక్సెస్ ఏదైనా ఉందేమో చూడండి.",
      "कोई ऐसा एक्सेस देखें जिसे आप नहीं पहचानते।",
    ],
  },
  platform_admin: {
    home: [
      "Check the items waiting for a decision.",
      "నిర్ణయం కోసం వేచి ఉన్న అంశాలను చూడండి.",
      "जिन बातों पर फ़ैसला बाकी है उन्हें देखें।",
    ],
    accounts: [
      "Find an account to help with, and record why you opened it.",
      "సహాయం చేయాల్సిన ఖాతాను కనుగొని, దాన్ని ఎందుకు తెరిచారో నమోదు చేయండి.",
      "जिस खाते में मदद करनी है उसे खोजें, और उसे खोलने की वजह दर्ज करें।",
    ],
    applications: [
      "Review the oldest application first.",
      "ముందుగా అన్నింటికంటే పాత దరఖాస్తును పరిశీలించండి.",
      "सबसे पुराना आवेदन पहले देखें।",
    ],
    doctors: [
      "Check the registration of doctors waiting for verification.",
      "ధృవీకరణ కోసం వేచి ఉన్న డాక్టర్ల రిజిస్ట్రేషన్‌ను సరిచూడండి.",
      "सत्यापन का इंतज़ार कर रहे डॉक्टरों का पंजीकरण जाँचें।",
    ],
    organisations: [
      "Check new organisations and their details.",
      "కొత్త సంస్థలను, వాటి వివరాలను సరిచూడండి.",
      "नए संगठन और उनकी जानकारी जाँचें।",
    ],
    breakglass: [
      "Review every emergency access and close the ones that are done.",
      "ప్రతి అత్యవసర యాక్సెస్‌ను పరిశీలించి, పూర్తయినవాటిని మూసివేయండి.",
      "हर आपातकालीन एक्सेस देखें और जो पूरे हो गए उन्हें बंद करें।",
    ],
    flags: [
      "Change a setting only with the owner's approval.",
      "యజమాని ఆమోదంతో మాత్రమే సెట్టింగ్ మార్చండి.",
      "सेटिंग सिर्फ़ मालिक की मंज़ूरी से बदलें।",
    ],
    members: [
      "Check who is on the platform team and their roles.",
      "ప్లాట్‌ఫారమ్ బృందంలో ఎవరున్నారో, వారి పాత్రలను సరిచూడండి.",
      "देखें कि प्लेटफ़ॉर्म टीम में कौन है और उनकी भूमिकाएँ क्या हैं।",
    ],
    audit: [
      "Look for any access you do not recognise.",
      "మీకు తెలియని యాక్సెస్ ఏదైనా ఉందేమో చూడండి.",
      "कोई ऐसा एक्सेस देखें जिसे आप नहीं पहचानते।",
    ],
  },
});

/** The next-step line for one tab of a workspace, or null when there is none. */
export function nextStepOf(ws: ShellWs, tab: string, lang: Lang): string | null {
  const t = NEXT_STEPS[ws]?.[tab];
  return t ? pick(t, lang) : null;
}

// One GET /auth/options per client (the answer does not change while the page is open). The in-browser demo has no
// HTTP client, so the lines stay off there.
const seen = new WeakMap<object, Promise<boolean>>();

/** True when this server has the next-step lines on (GET /auth/options says "next_steps": true). */
export function nextStepsOn(client: unknown): Promise<boolean> {
  const t = client as { request?: <T>(method: string, path: string) => Promise<T> } | null;
  if (!t || typeof t.request !== "function") return Promise.resolve(false);
  let p = seen.get(t);
  if (!p) {
    p = t.request<{ next_steps?: boolean }>("GET", "/auth/options").then(
      (o) => o?.next_steps === true,
      () => false,
    );
    seen.set(t, p);
  }
  return p;
}
