// Named testers: the Platform Admin card's words in English, Telugu and Hindi (Telugu and Hindi written with AI help,
// not yet reviewed by a native speaker). No em or en dashes (tester.test.ts checks every line).
import { type Lang, pick, type T3 } from "../shell/i18n";

export const TESTER_ADMIN_TEXT = Object.freeze({
  title: ["Named testers", "పేరున్న టెస్టర్లు", "नामित टेस्टर"],
  intro: [
    "Up to 5 people you name can try the features that are still off for everyone else, with made-up patient data only. Each account needs two-step sign-in. Access ends on the date you set.",
    "మీరు పేరు పెట్టిన 5 మంది వరకు, ఇతరులందరికీ ఇంకా ఆపివేసిన ఫీచర్లను కల్పిత రోగి సమాచారంతో మాత్రమే ప్రయత్నించవచ్చు. ప్రతి ఖాతాకు రెండు దశల సైన్ ఇన్ అవసరం. మీరు పెట్టిన తేదీన యాక్సెస్ ముగుస్తుంది.",
    "आपके नाम दिए गए 5 लोग तक, बाकी सभी के लिए अभी बंद सुविधाएँ केवल काल्पनिक मरीज़ डेटा के साथ आज़मा सकते हैं। हर खाते में दो चरणों वाला साइन इन ज़रूरी है। आपकी तय की गई तारीख़ को एक्सेस समाप्त होगा।",
  ],
  masterOn: [
    "Tester access is on for this server.",
    "ఈ సర్వర్‌లో టెస్టర్ యాక్సెస్ ఆన్‌లో ఉంది.",
    "इस सर्वर पर टेस्टर एक्सेस चालू है।",
  ],
  masterOff: [
    "Tester access is off for this server (SAAS_NAMED_TESTERS). You can prepare the list now; nothing changes until the owner turns it on.",
    "ఈ సర్వర్‌లో టెస్టర్ యాక్సెస్ ఆఫ్‌లో ఉంది (SAAS_NAMED_TESTERS). మీరు ఇప్పుడే జాబితా సిద్ధం చేయవచ్చు; యజమాని ఆన్ చేసే వరకు ఏదీ మారదు.",
    "इस सर्वर पर टेस्टर एक्सेस बंद है (SAAS_NAMED_TESTERS)। आप अभी सूची तैयार कर सकते हैं; मालिक के चालू करने तक कुछ नहीं बदलेगा।",
  ],
  count: [
    "{n} of {max} places in use.",
    "{max} లో {n} స్థానాలు వాడుకలో ఉన్నాయి.",
    "{max} में से {n} जगहें इस्तेमाल में हैं।",
  ],
  email: ["Account email", "ఖాతా ఇమెయిల్", "खाते का ईमेल"],
  reason: ["Reason", "కారణం", "कारण"],
  until: ["Access ends on", "యాక్సెస్ ముగిసే తేదీ", "एक्सेस समाप्ति की तारीख़"],
  add: ["Add tester", "టెస్టర్‌ను జోడించండి", "टेस्टर जोड़ें"],
  added: ["Tester added.", "టెస్టర్ జోడించబడ్డారు.", "टेस्टर जोड़ा गया।"],
  revoke: ["Revoke", "రద్దు చేయండి", "रद्द करें"],
  revokeReason: ["Reason for revoking", "రద్దు చేయడానికి కారణం", "रद्द करने का कारण"],
  revokeConfirm: ["Revoke access", "యాక్సెస్ రద్దు చేయండి", "एक्सेस रद्द करें"],
  revoked: ["Access revoked.", "యాక్సెస్ రద్దు చేయబడింది.", "एक्सेस रद्द किया गया।"],
  cancel: ["Cancel", "రద్దు", "रद्द"],
  reasonShort: [
    "Please give a reason (5 to 200 characters).",
    "దయచేసి కారణం ఇవ్వండి (5 నుండి 200 అక్షరాలు).",
    "कृपया कारण दें (5 से 200 अक्षर)।",
  ],
  empty: [
    "No named testers yet.",
    "ఇంకా పేరున్న టెస్టర్లు లేరు.",
    "अभी कोई नामित टेस्टर नहीं है।",
  ],
  readOnly: [
    "Read only on this site.",
    "ఈ సైట్‌లో చదవడానికి మాత్రమే.",
    "इस साइट पर केवल पढ़ने के लिए।",
  ],
  endsOn: ["ends {d}", "{d}న ముగుస్తుంది", "{d} को समाप्त"],
  active: ["Active", "యాక్టివ్", "सक्रिय"],
  expired: ["Ended", "ముగిసింది", "समाप्त"],
  revokedTag: ["Revoked", "రద్దు చేయబడింది", "रद्द"],
  mfa_off: [
    "Two-step sign-in off",
    "రెండు దశల సైన్ ఇన్ ఆఫ్",
    "दो चरणों वाला साइन इन बंद",
  ],
  account_inactive: ["Account not active", "ఖాతా యాక్టివ్‌గా లేదు", "खाता सक्रिय नहीं"],
} satisfies Record<string, T3>);

export type TesterAdminKey = keyof typeof TESTER_ADMIN_TEXT;

export function ta(
  lang: Lang,
  k: TesterAdminKey,
  vars: Record<string, string | number> = {},
): string {
  return pick(TESTER_ADMIN_TEXT[k], lang).replace(
    /\{(\w+)\}/g,
    (_, v: string) => String(vars[v] ?? ""),
  );
}

export type TesterStatus =
  "active" | "expired" | "revoked" | "mfa_off" | "account_inactive";

export interface TesterRow {
  id: string;
  user_id: string;
  email: string;
  display_name: string;
  added_at: string;
  expires_at: string;
  reason: string;
  revoked_at: string | null;
  status: TesterStatus;
  mfa_on: boolean;
}

export interface TestersView {
  items: TesterRow[];
  max: number;
  open: number;
  master_switch: boolean;
  default_until: string;
  editable: boolean;
}

/** GET/POST /admin/platform/testers and POST /admin/platform/testers/{id}/revoke (platform admin, two-step session). */
export interface TestersApi {
  list(t: string): Promise<TestersView>;
  add(
    t: string,
    email: string,
    reason: string,
    expiresAt?: string,
  ): Promise<TesterRow>;
  revoke(t: string, id: string, reason: string): Promise<TesterRow>;
}

export function statusLabel(lang: Lang, s: TesterStatus): string {
  return ta(lang, s === "revoked" ? "revokedTag" : s);
}

/** The date input's value (YYYY-MM-DD) as the end of that day in India, the default end of access. */
export function endOfDayIndia(day: string): string | null {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? `${day}T23:59:00+05:30` : null;
}
