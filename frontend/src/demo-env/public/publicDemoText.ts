// M14 public demo words in English, Telugu and Hindi (owner 2026-12-23). English is the reference; Telugu and
// Hindi were written with AI help and are not reviewed by a translator. No em or en dashes.
import { type Lang, pick, type T3 } from "../../saas/shell/i18n";

export const PUBLIC_DEMO_TEXT = Object.freeze({
  brand: ["MedBridge Demo", "MedBridge డెమో", "MedBridge डेमो"],
  banner: [
    "Demo with made-up sample data. Not a healthcare service. Please do not enter real health or personal details.",
    "కల్పిత నమూనా డేటాతో డెమో. ఇది ఆరోగ్య సేవ కాదు. దయచేసి నిజమైన ఆరోగ్య లేదా వ్యక్తిగత వివరాలు నమోదు చేయవద్దు.",
    "बनावटी नमूना डेटा वाला डेमो। यह स्वास्थ्य सेवा नहीं है। कृपया असली स्वास्थ्य या निजी जानकारी न डालें।",
  ],
  chooserTitle: ["Try MedBridge with made-up data", "కల్పిత డేటాతో MedBridge ని ప్రయత్నించండి", "बनावटी डेटा के साथ MedBridge आज़माएँ"],
  chooserLead: [
    "Pick a workspace to open it. No sign up and no password. Everything runs in this browser with sample people only.",
    "ఒక వర్క్‌స్పేస్‌ను ఎంచుకుని తెరవండి. సైన్ అప్ లేదు, పాస్‌వర్డ్ లేదు. అంతా ఈ బ్రౌజర్‌లోనే, నమూనా వ్యక్తులతో మాత్రమే నడుస్తుంది.",
    "खोलने के लिए एक वर्कस्पेस चुनें। न साइन अप, न पासवर्ड। सब कुछ इसी ब्राउज़र में, सिर्फ़ नमूना लोगों के साथ चलता है।",
  ],
  wsPatient: ["Patient", "రోగి", "मरीज़"],
  wsPatientLine: ["Asha's reports, medicines, visits and who can see them", "ఆశా రిపోర్టులు, మందులు, సందర్శనలు, వాటిని ఎవరు చూడగలరు", "आशा की रिपोर्ट, दवाइयाँ, मुलाक़ातें और उन्हें कौन देख सकता है"],
  wsFamily: ["Family member", "కుటుంబ సభ్యులు", "परिवार का सदस्य"],
  wsFamilyLine: ["Meena helps her mother Asha from abroad", "మీనా విదేశాల నుంచి తన తల్లి ఆశాకు సహాయం చేస్తారు", "मीना विदेश से अपनी माँ आशा की मदद करती हैं"],
  wsDoctor: ["Doctor", "డాక్టర్", "डॉक्टर"],
  wsDoctorLine: ["Dr Farah's day, patients, notes and prescriptions", "డాక్టర్ ఫరా రోజు, రోగులు, నోట్స్, ప్రిస్క్రిప్షన్లు", "डॉ फ़राह का दिन, मरीज़, नोट्स और पर्चे"],
  wsClinic: ["Clinic admin", "క్లినిక్ అడ్మిన్", "क्लिनिक एडमिन"],
  wsClinicLine: ["City Clinic's queue, doctors' hours and team", "సిటీ క్లినిక్ క్యూ, డాక్టర్ల సమయాలు, బృందం", "सिटी क्लिनिक की कतार, डॉक्टरों के घंटे और टीम"],
  wsPlatform: ["Platform admin", "ప్లాట్‌ఫామ్ అడ్మిన్", "प्लेटफ़ॉर्म एडमिन"],
  wsPlatformLine: ["Organisations, doctor checks and the audit log", "సంస్థలు, డాక్టర్ తనిఖీలు, ఆడిట్ లాగ్", "संस्थाएँ, डॉक्टर जाँच और ऑडिट लॉग"],
  open: ["Open", "తెరవండి", "खोलें"],
  chooserNote: [
    "Inside a workspace, the Demo sign-in bar switches between the sample people. If a screen asks for an authenticator code, use 246810.",
    "వర్క్‌స్పేస్ లోపల, డెమో సైన్ ఇన్ బార్ నమూనా వ్యక్తుల మధ్య మారుస్తుంది. ఏదైనా స్క్రీన్ ఆథెంటికేటర్ కోడ్ అడిగితే 246810 వాడండి.",
    "वर्कस्पेस के अंदर, डेमो साइन इन पट्टी नमूना लोगों के बीच बदलती है। अगर कोई स्क्रीन ऑथेंटिकेटर कोड माँगे तो 246810 डालें।",
  ],
  chooser: ["All workspaces", "అన్ని వర్క్‌స్పేస్‌లు", "सभी वर्कस्पेस"],
  reset: ["Reset demo", "డెమో రీసెట్", "डेमो रीसेट"],
  resetTitle: ["Reset the demo?", "డెమోను రీసెట్ చేయాలా?", "डेमो रीसेट करें?"],
  resetBody: [
    "This removes every change you made in this browser and brings back the original sample data.",
    "ఈ బ్రౌజర్‌లో మీరు చేసిన ప్రతి మార్పు తొలగిపోయి, అసలు నమూనా డేటా తిరిగి వస్తుంది.",
    "इससे इस ब्राउज़र में किए गए आपके सभी बदलाव हट जाएँगे और मूल नमूना डेटा वापस आ जाएगा।",
  ],
  resetYes: ["Yes, reset", "అవును, రీసెట్ చేయండి", "हाँ, रीसेट करें"],
  cancel: ["Cancel", "రద్దు", "रद्द करें"],
  resetting: ["Resetting the demo", "డెమో రీసెట్ అవుతోంది", "डेमो रीसेट हो रहा है"],
  resetDone: ["The demo was reset to the original sample data.", "డెమో అసలు నమూనా డేటాకు రీసెట్ అయింది.", "डेमो मूल नमूना डेटा पर रीसेट हो गया।"],
  hint: ["Sample data only. Please type made-up words here.", "నమూనా డేటా మాత్రమే. ఇక్కడ కల్పిత పదాలు మాత్రమే టైప్ చేయండి.", "सिर्फ़ नमूना डेटा। यहाँ बनावटी शब्द ही लिखें।"],
  footer: [
    "MedBridge Demo. This is a demo, not the MedBridge service: nothing here reaches a real clinic, doctor or server, and nothing leaves this browser. Emails, Google, payments and AI are simulated.",
    "MedBridge డెమో. ఇది డెమో మాత్రమే, MedBridge సేవ కాదు: ఇక్కడి ఏదీ నిజమైన క్లినిక్, డాక్టర్ లేదా సర్వర్‌కు చేరదు, ఈ బ్రౌజర్ బయటకు వెళ్లదు. ఈమెయిల్స్, Google, చెల్లింపులు, AI అనుకరణ మాత్రమే.",
    "MedBridge डेमो। यह डेमो है, MedBridge सेवा नहीं: यहाँ से कुछ भी असली क्लिनिक, डॉक्टर या सर्वर तक नहीं पहुँचता और कुछ भी इस ब्राउज़र से बाहर नहीं जाता। ईमेल, Google, भुगतान और AI नकली हैं।",
  ],
  notFound: ["This demo page does not exist.", "ఈ డెమో పేజీ లేదు.", "यह डेमो पेज मौजूद नहीं है।"],
  language: ["Language", "భాష", "भाषा"],
} satisfies Record<string, T3>);

export type PublicDemoKey = keyof typeof PUBLIC_DEMO_TEXT;
export const pd = (lang: Lang, k: PublicDemoKey): string => pick(PUBLIC_DEMO_TEXT[k], lang) || PUBLIC_DEMO_TEXT[k][0];

/** The five workspaces of the chooser: the demo page (Ws) and the persona it opens as. */
export const CHOICES = Object.freeze([
  { id: "patient", ws: "patient", persona: "asha", name: "wsPatient", line: "wsPatientLine", icon: "folderheart" },
  { id: "family", ws: "family", persona: "meena", name: "wsFamily", line: "wsFamilyLine", icon: "users" },
  { id: "doctor", ws: "doctor", persona: "farah", name: "wsDoctor", line: "wsDoctorLine", icon: "steth" },
  { id: "clinic-admin", ws: "admin", persona: "clinicadmin", name: "wsClinic", line: "wsClinicLine", icon: "mapclinic" },
  { id: "platform-admin", ws: "admin", persona: "padmin1", name: "wsPlatform", line: "wsPlatformLine", icon: "building" },
] as const);

/** "#/w/admin?as=padmin1" -> { ws: "admin", persona: "padmin1" }; "#/" or "" -> chooser; else not found. */
export function parsePublicDemoHash(hash: string): { page: "chooser" } | { page: "ws"; ws: string; persona?: string } | { page: "not-found" } {
  const path = hash.replace(/^#/, "") || "/";
  const [p, q = ""] = path.split("?");
  const parts = p.split("/").filter(Boolean);
  if (parts.length === 0) return { page: "chooser" };
  if (parts[0] === "w" && parts.length === 2) {
    const as = new URLSearchParams(q).get("as") ?? undefined;
    return { page: "ws", ws: parts[1], persona: as && /^[a-z0-9]{1,20}$/.test(as) ? as : undefined };
  }
  return { page: "not-found" };
}
