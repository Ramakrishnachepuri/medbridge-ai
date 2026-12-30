// P5.2 Which Doctor: the screen's pure rules (unit tested in logic.test.ts). The server decides the result;
// these only decide what may be sent and in which order the answer is drawn.
import type { WdCard, WdDuration, WdRequest, WdSeverity } from "./types";

export interface WdForm {
  text: string;
  ticks: string[];
  none: boolean;
  duration: WdDuration | "";
  severity: WdSeverity | "";
  history: string[];
  pregnant: boolean;
  voice: boolean;
}

export const EMPTY_FORM: WdForm = { text: "", ticks: [], none: false, duration: "", severity: "", history: [], pregnant: false, voice: false };

/** Tapping a warning sign clears "None of these"; tapping "None of these" clears every sign. */
export function toggleTick(f: WdForm, id: string): WdForm {
  const ticks = f.ticks.includes(id) ? f.ticks.filter((x) => x !== id) : [...f.ticks, id];
  return { ...f, ticks, none: false };
}
export function toggleNone(f: WdForm): WdForm {
  return { ...f, none: !f.none, ticks: [] };
}

/** What stops a send: the checklist must be answered (a sign or "None of these"), and there must be something
 * to go on (words, or a ticked sign). A ticked sign alone is always enough: an emergency is never held back. */
export function blocker(f: WdForm, maxText: number): "checklist" | "text" | "too_long" | null {
  if (f.ticks.length) return null;
  if (!f.none) return "checklist";
  if (f.text.trim().length < 2) return "text";
  if (f.text.length > maxText) return "too_long";
  return null;
}

export function toRequest(f: WdForm, lang: string, analysisId?: string): WdRequest {
  return {
    text: f.text.trim(),
    language: lang,
    warning_signs: f.ticks,
    no_warning_signs: f.none && f.ticks.length === 0,
    ...(f.duration ? { duration: f.duration } : {}),
    ...(f.severity ? { severity: f.severity } : {}),
    history: f.history,
    ...(f.pregnant ? { pregnant: true } : {}),
    source: f.voice ? "voice" : "text",
    ...(analysisId ? { analysis_id: analysisId } : {}),
  };
}

export type Section = "emergency" | "doctor" | "why" | "urgency" | "next" | "documents" | "questions" | "doctors";

/** The order the answer is drawn in: the emergency guidance always first when present. */
export function sections(c: WdCard): Section[] {
  const out: Section[] = [];
  if (c.status === "emergency") out.push("emergency");
  out.push("doctor", "why", "urgency", "next");
  if (c.documents.length) out.push("documents");
  if (c.questions.length) out.push("questions");
  if (c.status !== "emergency" || c.doctors.length) out.push("doctors");
  return out;
}

/** The Visits address that opens booking filtered to the suggested specialty (and one doctor, when picked). */
export function bookSub(c: WdCard, doctorId?: string, kind: "wd" | "vs" = "wd"): string {
  const q = new URLSearchParams();
  q.set("spec", c.directory_specialties.join("|"));
  q.set(kind, c.session_id); // wd: a Which Doctor result; vs: a P5.V voice session
  if (doctorId) q.set("doc", doctorId);
  return `book:${q.toString()}`;
}

export interface BookHandOff {
  spec: string[];
  wd?: string;
  vs?: string;
  doc?: string;
}

export function parseBookSub(sub: string | undefined): BookHandOff | null {
  if (!sub || !sub.startsWith("book:")) return null;
  const q = new URLSearchParams(sub.slice(5));
  const spec = (q.get("spec") ?? "").split("|").map((s) => s.trim()).filter(Boolean);
  return { spec, wd: q.get("wd") || undefined, vs: q.get("vs") || undefined, doc: q.get("doc") || undefined };
}

/** The directory chip to start on: the first of the suggested specialty's names that a listed doctor uses. */
export function startChip(listed: string[], wanted: string[]): string {
  const low = new Map(listed.map((s) => [s.toLowerCase(), s]));
  for (const w of wanted) {
    const hit = low.get(w.toLowerCase());
    if (hit) return hit;
  }
  return "";
}

export function numbersOf(g: WdCard["emergency_guidance"]): string[] {
  return g && Array.isArray(g.numbers) ? g.numbers.map(String) : [];
}
