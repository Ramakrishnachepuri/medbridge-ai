// M10 Phase 2a: the few words the shared components say themselves, in English, Telugu and Hindi (O10:
// natural, plain wording). Each workspace passes its own labels; these are only the built-in ones.
import { type Lang, pick, type T3 } from "../shell/i18n";

export const DS_TEXT = Object.freeze({
  back: ["Back", "వెనక్కి", "वापस"],
  close: ["Close", "మూసివేయండి", "बंद करें"],
  loading: ["Loading", "లోడ్ అవుతోంది", "लोड हो रहा है"],
  showPassword: ["Show password", "పాస్‌వర్డ్ చూపించండి", "पासवर्ड दिखाएँ"],
  hidePassword: ["Hide password", "పాస్‌వర్డ్ దాచండి", "पासवर्ड छिपाएँ"],
  optional: ["optional", "ఐచ్ఛికం", "वैकल्पिक"],
  codeDigits: ["6-digit code", "6 అంకెల కోడ్", "6 अंकों का कोड"],
  profile: ["Profile", "ప్రొఫైల్", "प्रोफ़ाइल"],
  notifications: ["Notifications", "నోటిఫికేషన్లు", "सूचनाएँ"],
  // M10 UAT 2026-12-17: {n} is the emergency sentence of patient/emergency.ts (confirmed country, else no number)
  safety: ["Not a diagnosis. {n}", "ఇది వ్యాధి నిర్ధారణ కాదు. {n}", "यह निदान नहीं है। {n}"],
  tryAgain: ["Try again", "మళ్ళీ ప్రయత్నించండి", "फिर से कोशिश करें"],
} satisfies Record<string, T3>);
export type DsKey = keyof typeof DS_TEXT;

export const dsT = (lang: Lang, k: DsKey, n?: string): string => pick(DS_TEXT[k], lang).replace("{n}", n ?? "");
