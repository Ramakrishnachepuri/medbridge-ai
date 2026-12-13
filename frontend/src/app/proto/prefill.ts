// Hands a question from the Home search or the Voice Assistant to the Ask page (prefilled, not sent,
// so the person still reviews it and the consent rules of Ask apply as before).
import { safeSession } from "../lib/safeStorage";
import { DOCTORS, type DraftDoctor } from "./doctors";

const K = "mb.ask.prefill";
export const setAskPrefill = (q: string) => safeSession.setItem(K, q);
/** Reads the handed-over question without consuming it. Safe as a useState initializer: React may
 *  render a component and throw that render away (an interrupted or retried mount) and then call
 *  the initializer again, so reading must not remove the value. */
export const peekAskPrefill = (): string => safeSession.getItem(K) ?? "";
/** Consumes the handed-over question; call it once the Ask page has mounted (in an effect). */
export const clearAskPrefill = (): void => safeSession.removeItem(K);

// Search words mapped to the specialties the doctors have given (nothing else).
const DOCTOR_WORDS: [RegExp, string][] = [
  [/child|kid|baby|infant|paediat|pediat/i, "Pediatrics"],
  [/internal medicine|internist/i, "Internal Medicine"],
  [/emergenc|accident|injur/i, "Emergency Medicine"],
  [/neuro|brain|spine|head injury/i, "Neurosurgery"],
];
/** The specialty a search names, if any of the listed doctors has it. */
export function specialtyFor(q: string): string | null {
  for (const [re, s] of DOCTOR_WORDS) if (re.test(q) && DOCTORS.some((d) => d.specialty === s)) return s;
  return null;
}
/** The listed doctor a search names ("Dr. Karthik", "karthik"), if any. */
export function doctorNamed(q: string): DraftDoctor | null {
  const s = q.toLowerCase();
  return DOCTORS.find((d) => s.includes(d.name.replace("Dr. ", "").toLowerCase())) ?? null;
}
/** True when a Home search is about finding a doctor rather than a health question. */
export function isDoctorSearch(q: string): boolean {
  const s = q.trim();
  if (!s) return false;
  if (doctorNamed(s)) return true;
  if (/\b(doctor|dr\.?|specialist|clinic|appointment|consult|book|\w+ologist|\w*ician)\b/i.test(s)) return true;
  if (/^(what|why|how|is|can|should|does|do|when|which)\b/i.test(s) || s.endsWith("?")) return false;
  return specialtyFor(s) !== null && s.split(/\s+/).length <= 3;
}
/**
 * Where a doctor search goes: the named doctor's page, the doctors with the named specialty, or
 * null when no listed doctor matches (the caller then opens Ask with the words prefilled, not sent).
 */
export function doctorRoute(q: string): string | null {
  const d = doctorNamed(q);
  if (d) return `/consult/doctor/${d.id}`;
  const sp = specialtyFor(q);
  return sp ? `/consult?specialty=${encodeURIComponent(sp)}` : null;
}
