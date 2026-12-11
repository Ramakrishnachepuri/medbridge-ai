// Hands a question from the Home search or the Voice Assistant to the Ask page (prefilled, not sent,
// so the person still reviews it and the consent rules of Ask apply as before).
const K = "mb.ask.prefill";
export function setAskPrefill(q: string) {
  try {
    sessionStorage.setItem(K, q);
  } catch {
    /* ignore */
  }
}
export function takeAskPrefill(): string {
  try {
    const v = sessionStorage.getItem(K) ?? "";
    sessionStorage.removeItem(K);
    return v;
  } catch {
    return "";
  }
}

const DOCTOR_WORDS: [RegExp, string][] = [
  [/heart|cardio|chest pain|bp\b|blood pressure/i, "Cardiologist"],
  [/diabet|sugar|thyroid|endocrin|hormone/i, "Endocrinologist"],
  [/skin|derma|rash|acne|hair fall/i, "Dermatologist"],
  [/child|kid|baby|paediat|pediat/i, "Pediatrician"],
  [/bone|knee|joint|back pain|ortho|fracture/i, "Orthopedic"],
  [/women|gyn|pregnan|period/i, "Gynecologist"],
  [/anxiety|depress|sleep|stress|psychiat|mental/i, "Psychiatrist"],
  [/general physician|family doctor|\bgp\b|fever|cold|cough/i, "General Physician"],
];
/** The specialty a search names, if any. */
export function specialtyFor(q: string): string | null {
  for (const [re, s] of DOCTOR_WORDS) if (re.test(q)) return s;
  return null;
}
/** True when a Home search is about finding a doctor rather than a health question. */
export function isDoctorSearch(q: string): boolean {
  const s = q.trim();
  if (!s) return false;
  if (/\b(doctor|dr\.?|specialist|clinic|appointment|consult|book)\b/i.test(s)) return true;
  if (/^(what|why|how|is|can|should|does|do|when|which)\b/i.test(s) || s.endsWith("?")) return false;
  return specialtyFor(s) !== null && s.split(/\s+/).length <= 3;
}
