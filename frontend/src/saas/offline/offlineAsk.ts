// M9 WP-O: Ask MedBridge with no network, from the health library built into the app. The same order
// of rules as the API (backend/medbridge/saas/patient.py ask) and the demo environment
// (demo-env/pglitePatient.ts ask), run on the device with nothing stored and nothing sent later:
//   1. red flags (demo/safety.ts, the port of medbridge/safety.py): the emergency text for the
//      confirmed country only (data/emergency.json via ../patient/emergency.ts); unknown: no number;
//   2. doses, medicine changes, diagnosis, prescriptions: refused, ask your doctor or pharmacist;
//   3. a question with the person's own values or identifiers: kept private, not answered;
//   4. the bundled MedlinePlus library (../patient/askLibrary.ts, parity-tested against
//      ask_library.py) and the fixed pregnancy guidance; not covered: "ask your doctor".
// saas-m9-parity calls offlineLibraryAnswer from its own on-device answer (patient/askLocal.ts).
import { check as safetyCheck } from "../../demo/safety";
import { askPatient } from "../patient/askLibrary";
import { emergencyNumbers, emergencyText } from "../patient/emergency";
import { ASK_TEXT, LANG_NOTE } from "../patient/i18n";
import { isPrivateQuestion } from "../patient/logic";
import type { AskAnswer, AskOpts, EmergencyNumbers, Lang, PatientApi } from "../patient/types";
import { ApiError } from "../types";
import table from "../../../../data/emergency.json";
import { isOnline } from "./online";

export type OfflineAskAnswer = AskAnswer & { offline?: true };

const COUNTRIES = Object.keys(table.countries);
/** localStorage key saas-m9-parity uses for the country the person confirmed (shell/prefs.ts COUNTRY_KEY). */
export const COUNTRY_KEY = "mb.country";

/**
 * The confirmed country choice on this device (read only, the same rule as saas-m9-parity
 * shell/prefs.ts storedCountry): a code of data/emergency.json, "other" (confirmed: none of them), or
 * null (not confirmed). Anything else under the key is ignored.
 */
export function deviceCountryChoice(): string | null {
  try {
    const v = typeof window !== "undefined" ? window.localStorage.getItem(COUNTRY_KEY) : null;
    return v !== null && (v === "other" || COUNTRIES.includes(v)) ? v : null;
  } catch {
    return null;
  }
}

// The country the server said for this signed-in person (GET /patient/emergency), in this tab's memory
// only, so the offline answer can name the same numbers. Cleared at sign-out (resetOfflineState).
let serverCountry: string | null = null;
export function rememberServerCountry(c: string | null | undefined) {
  serverCountry = c && COUNTRIES.includes(c) ? c : null;
}
export function resetOfflineState() {
  serverCountry = null;
}

/** The person's own confirmed choice wins ("other": no number); without one, the server's country. */
export function offlineCountry(choice: string | null = deviceCountryChoice(), server: string | null = serverCountry): string | null {
  if (choice === "other") return null;
  if (choice && COUNTRIES.includes(choice)) return choice;
  return server && COUNTRIES.includes(server) ? server : null;
}

/** The library answer made on this device. Needs no network, stores nothing. */
export function offlineLibraryAnswer(question: string, lang: Lang, country: string | null): OfflineAskAnswer {
  const q = question.split(/\s+/).filter(Boolean).join(" ");
  const base = { language: lang, language_note: lang === "en" ? null : LANG_NOTE, citations: [] as AskAnswer["citations"], offline: true as const };
  const s = safetyCheck(q);
  if (s.emergency) return { ...base, kind: "emergency", private: false, ai_used: false, answer: emergencyText(country, lang), emergency_country: country };
  if (s.scope) return { ...base, kind: "refusal", private: false, ai_used: false, answer: ASK_TEXT.scope[lang] };
  if (isPrivateQuestion(q)) return { ...base, kind: "private", private: true, ai_used: false, answer: ASK_TEXT.private[lang] };
  const res = askPatient(q, lang, country);
  if (res.route === "fixed") return { ...base, kind: "guidance", private: false, ai_used: false, answer: res.answer, citations: res.citations };
  // Labelled as the API labels the same library answer online ("AI, not reviewed by a doctor").
  return { ...base, kind: res.covered ? "library" : "not_covered", private: false, ai_used: true, answer: res.covered ? res.answer : ASK_TEXT.notCovered[lang], citations: res.citations };
}

const isNetworkError = (e: unknown) => e instanceof ApiError && e.status === 0;

const wrapped = new WeakMap<PatientApi, PatientApi>();
/**
 * The patient API with an offline Ask: with the device offline, Ask answers from the built-in library;
 * online, nothing changes (an unreachable API is Ask's own outage answer, askLocal.ts). Every other call
 * is the API's own.
 */
export function offlineAware(api: PatientApi): PatientApi {
  const hit = wrapped.get(api);
  if (hit) return hit;
  const out: PatientApi = Object.create(api);
  // M9 final (with saas-m9-parity): with the device offline, the library answer without calling the API.
  // Online, the API's own answer with parity's options (the country picked in Ask, the conversation so far)
  // unchanged; when it cannot be reached (status 0, 429, 5xx) parity's Ask makes its own outage answer
  // (patient/askLocal.ts askOnce: "MedBridge could not be reached", red flags get the emergency text), so
  // there is one outage path and one offline path. Offline, the country picked in Ask wins, as online.
  out.ask = async (question: string, lang: Lang, opts?: AskOpts) => {
    if (!isOnline()) return offlineLibraryAnswer(question, lang, offlineCountry(opts?.country ?? deviceCountryChoice()));
    return api.ask(question, lang, opts);
  };
  out.emergency = async (): Promise<EmergencyNumbers> => {
    const local = () => {
      const c = offlineCountry();
      return { country: c, numbers: emergencyNumbers(c) };
    };
    if (!isOnline()) return local();
    try {
      const r = await api.emergency();
      rememberServerCountry(r.country);
      return r;
    } catch (e) {
      if (isNetworkError(e)) return local();
      throw e;
    }
  };
  wrapped.set(api, out);
  return out;
}
