// Strings for the common review sign-in page (build:review) in English, Telugu and Hindi.
// Telugu and Hindi were written with AI help and are NOT reviewed by a native speaker yet; the page
// says so whenever one of them is in use. English is the reference. Plain punctuation only (no em
// dashes). Kept import-light so vitest and the review e2e can import it.
import { NETWORK_MESSAGES } from "./networkError";
import { ApiError } from "./types";
import type { DestId } from "./signinRoutes";

export type SignInLang = "en" | "te" | "hi";
export const SIGNIN_LANGS: { id: SignInLang; label: string; htmlLang: string }[] = [
  { id: "en", label: "English", htmlLang: "en" },
  { id: "te", label: "తెలుగు", htmlLang: "te" },
  { id: "hi", label: "हिन्दी", htmlLang: "hi" },
];

const S = {
  title: ["Sign in to MedBridge", "MedBridge లోకి సైన్ ఇన్ చేయండి", "MedBridge में साइन इन करें"],
  subtitle: [
    "One sign-in for every MedBridge review workspace.",
    "అన్ని MedBridge రివ్యూ వర్క్‌స్పేస్‌లకు ఒకే సైన్ ఇన్.",
    "MedBridge के सभी रिव्यू वर्कस्पेस के लिए एक ही साइन इन.",
  ],
  language: ["Language", "భాష", "भाषा"],
  about: ["About MedBridge", "MedBridge గురించి", "MedBridge के बारे में"],
  email: ["Email", "ఈమెయిల్", "ईमेल"],
  password: ["Password", "పాస్‌వర్డ్", "पासवर्ड"],
  code: ["6-digit code from your authenticator app", "మీ ఆథెంటికేటర్ యాప్‌లోని 6 అంకెల కోడ్", "आपके ऑथेंटिकेटर ऐप का 6 अंकों का कोड"],
  submit: ["Sign in", "సైన్ ఇన్", "साइन इन"],
  busy: ["Signing in...", "సైన్ ఇన్ అవుతోంది...", "साइन इन हो रहा है..."],
  checking: ["Checking your sign-in...", "మీ సైన్ ఇన్‌ను తనిఖీ చేస్తోంది...", "आपका साइन इन जाँचा जा रहा है..."],
  // P1 (2026-12-28, D9, D10): the free API may be asleep when the page first asks it something; never "not available"
  wakeUp: ["MedBridge is waking up. This can take up to a minute.", "MedBridge మేల్కొంటోంది. దీనికి ఒక నిమిషం వరకు పట్టవచ్చు.", "MedBridge जाग रहा है। इसमें एक मिनट तक लग सकता है।"],
  wakeFailed: ["MedBridge did not answer yet. Please press Try again.", "MedBridge ఇంకా స్పందించలేదు. దయచేసి మళ్ళీ ప్రయత్నించండి నొక్కండి.", "MedBridge ने अभी जवाब नहीं दिया। कृपया फिर से कोशिश करें दबाएँ।"],
  wakeRetry: ["Try again", "మళ్ళీ ప్రయత్నించండి", "फिर से कोशिश करें"],
  // M12: /signin.html when the server cannot be asked which sign-in it offers
  unavailable: ["Sign-in is not available right now. Please try again in a few minutes.", "ప్రస్తుతం సైన్ ఇన్ అందుబాటులో లేదు. దయచేసి కొన్ని నిమిషాల తర్వాత మళ్ళీ ప్రయత్నించండి.", "अभी साइन इन उपलब्ध नहीं है। कृपया कुछ मिनट बाद फिर कोशिश करें।"],
  invite: [
    "Invite-only review. Accounts were set up by the project owner. Every sign-in needs the password and a fresh authenticator code.",
    "ఆహ్వానం ఉన్నవారికి మాత్రమే రివ్యూ. ఖాతాలను ప్రాజెక్ట్ యజమాని సెటప్ చేశారు. ప్రతి సైన్ ఇన్‌కు పాస్‌వర్డ్ మరియు కొత్త ఆథెంటికేటర్ కోడ్ కావాలి.",
    "केवल आमंत्रित लोगों के लिए रिव्यू. खाते प्रोजेक्ट के मालिक ने बनाए हैं. हर साइन इन के लिए पासवर्ड और नया ऑथेंटिकेटर कोड चाहिए.",
  ],
  chooseTitle: ["Choose a workspace", "వర్క్‌స్పేస్‌ను ఎంచుకోండి", "वर्कस्पेस चुनें"],
  chooseHelp: [
    "Your account has more than one role. Pick where to go now.",
    "మీ ఖాతాకు ఒకటి కంటే ఎక్కువ పాత్రలు ఉన్నాయి. ఇప్పుడు ఎక్కడికి వెళ్లాలో ఎంచుకోండి.",
    "आपके खाते में एक से अधिक भूमिकाएँ हैं. अभी कहाँ जाना है, चुनें.",
  ],
  noRole: [
    "This account has no workspace you can open from here. If you think this is wrong, ask the project owner.",
    "ఈ ఖాతాకు ఇక్కడి నుండి తెరవగల వర్క్‌స్పేస్ లేదు. ఇది తప్పు అనిపిస్తే, ప్రాజెక్ట్ యజమానిని అడగండి.",
    "इस खाते के लिए यहाँ से खुलने वाला कोई वर्कस्पेस नहीं है. अगर यह गलत लगे, तो प्रोजेक्ट के मालिक से पूछें.",
  ],
  signOut: ["Sign out", "సైన్ అవుట్", "साइन आउट"],
  // M16 UAT-03: signin.html?join=doctor|clinic opened while another account is still signed in on this browser
  // P3 (assessment section 6 item 3): the same account can apply; another email needs a sign out first
  joinSignedIn: [
    "You are already signed in. You can apply with this same account, and your other workspaces stay as they are. To apply with a different email, sign out first.",
    "మీరు ఇప్పటికే సైన్ ఇన్ అయి ఉన్నారు. ఇదే ఖాతాతో దరఖాస్తు చేయవచ్చు, మీ ఇతర వర్క్‌స్పేస్‌లు యథావిధిగా ఉంటాయి. వేరే ఈమెయిల్‌తో దరఖాస్తు చేయాలంటే ముందు సైన్ అవుట్ చేయండి.",
    "आप पहले से साइन इन हैं। आप इसी खाते से आवेदन कर सकते हैं, और आपके दूसरे वर्कस्पेस वैसे ही रहते हैं। किसी दूसरे ईमेल से आवेदन करने के लिए पहले साइन आउट करें।",
  ],
  joinApply: ["Apply with this account", "ఈ ఖాతాతో దరఖాస్తు చేయండి", "इस खाते से आवेदन करें"],
  joinSignOut: ["Sign out and apply", "సైన్ అవుట్ చేసి దరఖాస్తు చేయండి", "साइन आउट करके आवेदन करें"],
  joinStay: ["Open my workspace instead", "బదులుగా నా వర్క్‌స్పేస్ తెరవండి", "इसके बजाय मेरा वर्कस्पेस खोलें"],
  // M10 Phase 2b (owner acceptance): checked when Sign in is pressed, each message under its field
  needEmail: ["Enter your email address.", "మీ ఈమెయిల్ చిరునామా ఇవ్వండి.", "अपना ईमेल पता लिखें."],
  needPassword: ["Enter your password.", "మీ పాస్‌వర్డ్ ఇవ్వండి.", "अपना पासवर्ड लिखें."],
  needCode: ["Enter the 6-digit code from your authenticator app.", "మీ ఆథెంటికేటర్ యాప్‌లోని 6 అంకెల కోడ్ ఇవ్వండి.", "अपने ऑथेंटिकेटर ऐप का 6 अंकों का कोड लिखें."],
  invalid: ["That email, password or code is not right.", "ఆ ఈమెయిల్, పాస్‌వర్డ్ లేదా కోడ్ సరైనది కాదు.", "वह ईमेल, पासवर्ड या कोड सही नहीं है."],
  tooMany: [
    "Too many tries. Please wait a few minutes and try again.",
    "చాలా ఎక్కువ ప్రయత్నాలు. దయచేసి కొన్ని నిమిషాలు ఆగి మళ్లీ ప్రయత్నించండి.",
    "बहुत ज़्यादा कोशिशें. कृपया कुछ मिनट रुककर फिर कोशिश करें.",
  ],
  unreachable: [
    "The review server did not answer. It may be waking up, so wait a minute and try again.",
    "రివ్యూ సర్వర్ స్పందించలేదు. అది ప్రారంభమవుతూ ఉండవచ్చు, ఒక నిమిషం ఆగి మళ్లీ ప్రయత్నించండి.",
    "रिव्यू सर्वर ने जवाब नहीं दिया. वह शुरू हो रहा होगा, एक मिनट रुककर फिर कोशिश करें.",
  ],
  aiNote: [
    "",
    "తెలుగు పాఠం AI సహాయంతో రాయబడింది, ఇంకా సమీక్షించలేదు. (AI-written, not yet reviewed. English is the reference.)",
    "हिंदी पाठ AI की मदद से लिखा गया है, अभी जाँचा नहीं गया. (AI-written, not yet reviewed. English is the reference.)",
  ],
  dest_patient: ["Patient", "రోగి", "मरीज़"],
  dest_family: ["Family", "కుటుంబం", "परिवार"],
  dest_doctor: ["Doctor", "డాక్టర్", "डॉक्टर"],
  dest_clinic_admin: ["Clinic admin", "క్లినిక్ అడ్మిన్", "क्लिनिक एडमिन"],
  dest_platform_admin: ["Platform admin", "ప్లాట్‌ఫారమ్ అడ్మిన్", "प्लेटफ़ॉर्म एडमिन"],
} as const;

export type SignInKey = keyof typeof S;
const IDX: Record<SignInLang, number> = { en: 0, te: 1, hi: 2 };
export const SIGNIN_RAW = S;
export const SIGNIN_KEYS = Object.keys(S) as SignInKey[];

export function st(lang: SignInLang, k: SignInKey): string {
  return S[k][IDX[lang]] || S[k][0];
}
export function destLabel(lang: SignInLang, id: DestId): string {
  return st(lang, `dest_${id}` as SignInKey);
}

/**
 * Same rule as the per-page review sign-in: any refusal reads the same; never which factor. M10 Phase 1
 * (FUNC-07): a request that never got an answer (status 0, code "network": offline, DNS, TLS, CORS) is
 * "We couldn't reach MedBridge. Check your connection" (networkError.ts, in the chosen language), never "wrong password", so nobody retries their codes during an outage.
 */
export function signInErrorText(lang: SignInLang, e: unknown): string {
  if (e instanceof ApiError && (e.status === 0 || e.code === "network")) return NETWORK_MESSAGES[lang];
  if (e instanceof ApiError) return st(lang, e.status === 429 ? "tooMany" : e.status >= 500 ? "unreachable" : "invalid");
  return st(lang, "unreachable");
}

/** M10 Phase 2b: what is missing when Sign in is pressed, by field (shared with the per-page review sign-in). */
export function signInProblems(email: string, password: string, code: string): [string, SignInKey][] {
  const out: [string, SignInKey][] = [];
  if (!email.trim()) out.push(["review-email", "needEmail"]);
  if (!password) out.push(["review-password", "needPassword"]);
  if (code.replace(/\s+/g, "").length < 6) out.push(["review-code", "needCode"]);
  return out;
}
