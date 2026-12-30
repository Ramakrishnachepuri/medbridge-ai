// P5.3 (requirement 8.1): the patient dashboard's ten modules, in the owner's order (OWNER-F0-P5-APPROVAL s2):
// 1 Upload Medical Report; 2 Upload Prescription; 3 Scan Medicine; 4 My Health Records; 5 Which Doctor to Consult?;
// 6 Voice Health Assistant; 7 Message a Doctor; 8 My Medicines and Reminders; 9 Book Appointment; 10 My Credits and
// Subscription. There is no What It Means module: terms are explained inside the features that show them.
//
// A module appears only when it is served. Four are part of every build (Upload Medical Report, My Health Records,
// My Medicines and Reminders, Book Appointment). Which Doctor and the Voice Health Assistant appear when GET
// /auth/options says which_doctor or voice_assistant. The other four are built on saas-int too (Upload Prescription
// and Scan Medicine from P5.4, Message a Doctor from MD, My Credits and Subscription from P5.C); each shows only
// when its own switch says it is on (HomeScreen props prescription, scanMedicine, messaging, credits), so a module
// that is switched off never shows a tile and never probes a route that would answer 404 (e2e: saas-p53-dashboard).
// Telugu and Hindi are drafts a human reviewer checks before real patient use. No em or en dashes.
import type { DsIconName } from "../../ds";
import { type Lang, pick, type T3 } from "../../shell/i18n";

export type ModuleId = "upload_report" | "upload_prescription" | "scan_medicine" | "records" | "which_doctor" | "voice" | "messages" | "medicines" | "book" | "credits";

export interface ModuleDef {
  id: ModuleId;
  icon: DsIconName;
  label: T3;
  testId: string;
  /** Part of every build (true), or shown only when its hook says it is served (false). */
  always: boolean;
}

export const MODULES: readonly ModuleDef[] = Object.freeze([
  { id: "upload_report", icon: "upload", label: ["Upload Medical Report", "వైద్య రిపోర్ట్ అప్‌లోడ్", "मेडिकल रिपोर्ट अपलोड करें"], testId: "pa-quick-report", always: true },
  { id: "upload_prescription", icon: "rx", label: ["Upload Prescription", "ప్రిస్క్రిప్షన్ అప్‌లోడ్", "पर्चा अपलोड करें"], testId: "pa-tile-prescription", always: false },
  { id: "scan_medicine", icon: "camera", label: ["Scan Medicine", "మందును స్కాన్ చేయండి", "दवा स्कैन करें"], testId: "pa-tile-scan", always: false },
  { id: "records", icon: "folderheart", label: ["My Health Records", "నా ఆరోగ్య రికార్డులు", "मेरे स्वास्थ्य रिकॉर्ड"], testId: "pa-tile-records", always: true },
  { id: "which_doctor", icon: "search", label: ["Which Doctor to Consult?", "ఏ డాక్టర్‌ను సంప్రదించాలి?", "किस डॉक्टर को दिखाएँ?"], testId: "pa-tile-which-doctor", always: false },
  { id: "voice", icon: "mic", label: ["Voice Health Assistant", "వాయిస్ హెల్త్ అసిస్టెంట్", "वॉइस हेल्थ असिस्टेंट"], testId: "pa-tile-voice", always: false },
  { id: "messages", icon: "mail", label: ["Message a Doctor", "డాక్టర్‌కు సందేశం", "डॉक्टर को संदेश"], testId: "pa-tile-messages", always: false },
  { id: "medicines", icon: "pill", label: ["My Medicines and Reminders", "నా మందులు, రిమైండర్లు", "मेरी दवाइयाँ और रिमाइंडर"], testId: "pa-quick-medicines", always: true },
  { id: "book", icon: "steth", label: ["Book Appointment", "అపాయింట్‌మెంట్ బుక్ చేయండి", "अपॉइंटमेंट बुक करें"], testId: "pa-quick-book", always: true },
  { id: "credits", icon: "star", label: ["My Credits and Subscription", "నా క్రెడిట్లు, సబ్‌స్క్రిప్షన్", "मेरे क्रेडिट और सदस्यता"], testId: "pa-tile-credits", always: false },
] as ModuleDef[]);

/** Which of the modules that are not part of every build are served now (from auth/options or their hooks). */
export type ModuleAvail = Partial<Record<ModuleId, boolean>>;

/** The modules to show, in the owner's order: every always module, and each other one only when it is served. */
export function visibleModules(avail: ModuleAvail): ModuleDef[] {
  return MODULES.filter((m) => m.always || avail[m.id] === true);
}

export const moduleLabel = (m: ModuleDef, lang: Lang): string => pick(m.label, lang);
