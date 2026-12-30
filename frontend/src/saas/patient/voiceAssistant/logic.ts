// P5.V Voice Health Assistant: pure helpers for the screen (unit tested without a DOM).
import type { VaQuestion, VaState, VaTurn } from "./types";

export const EMPTY_STATE: VaState = { utterances: [], confirmed: 0, topic: null, warning_signs: [], no_warning_signs: false, duration: null, severity: null, history: [], history_done: false, pending: null, turns: 0 };

/** Toggle a choice in a multi-select question; "none" clears the others and the others clear "none". */
export function toggleChoice(picked: string[], id: string): string[] {
  if (id === "none") return picked.includes("none") ? [] : ["none"];
  const rest = picked.filter((x) => x !== "none");
  return rest.includes(id) ? rest.filter((x) => x !== id) : [...rest, id];
}

/** What a tap on a single-choice question sends. */
export function choiceOf(q: VaQuestion, values: string[]): { id: string; values: string[] } {
  return { id: q.id, values: q.multi ? values : values.slice(0, 1) };
}

/** Where a navigation answer goes in the patient app. */
export function navTarget(n: VaTurn["navigate"]): { tab: "records" | "bookings"; sub?: string } | null {
  if (n === "records:reports") return { tab: "records", sub: "reports" };
  if (n === "records:medicines") return { tab: "records", sub: "medicines" };
  if (n === "bookings") return { tab: "bookings" };
  return null;
}

/** The conversation can be finished (saved, with doctors) only on a suggestion or an emergency. */
export function canFinish(t: VaTurn | null): boolean {
  return !!t && (t.status === "recommendation" || t.status === "emergency");
}

/** Trim and cap what is sent as one utterance (the server caps it too). */
export function cleanUtterance(s: string, max: number): string {
  return s.replace(/\s+/g, " ").trim().slice(0, max);
}

/** The speaking rate: slow speech for older listeners, else normal. */
export function rateOf(slow: boolean, slowRate: number): number {
  return slow ? Math.min(1, Math.max(0.5, slowRate)) : 1;
}
