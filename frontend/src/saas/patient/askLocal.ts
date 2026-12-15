// M9 parity, Ask MedBridge on the device (no network, no AI):
// * #24 "From your report": the person's latest saved value of each test the question names, worded as
//   v1.1.1 did (app/lib/answer.ts fromYourData, same "yours_value" sentence). Built only from the results
//   the workspace already shows under My health records, after the person agreed; nothing of it is sent.
// * #25 one conversation per person: kept in this page's memory only (never localStorage, never a server),
//   so a shared phone does not keep health questions after sign-out or reload. Clear empties it at once,
//   and an answer that arrives after Clear is never added back (each Clear starts a new epoch).
// * #29 the safe offline answer: red-flag words get the emergency guidance for the confirmed country,
//   anything else says MedBridge could not be reached and to try again later.
import { tr, type Key } from "../../app/i18n/strings";
import { matchTest } from "../../demo/parse";
import { check as safetyCheck } from "../../demo/safety";
import { at } from "./askText";
import { EDUCATIONAL, emergencyEdu, emergencyText } from "./emergency";
import { ApiError } from "../types";
import type { CountryChoice } from "../shell/prefs";
import type { AskAnswer, Lang, PatientApi, Report, ReportValue } from "./types";

// ---------------------------------------------------------------- From your report
const SKIP = new Set(["is", "it", "in", "na", "k", "hb", "my", "me", "ki", "ka"]);
/** Lab tests a question names (the v1.1.1 testsInQuestion rule: longest names first, everyday words for sugar and thyroid). */
export function testsInQuestion(q: string): string[] {
  const words = q.match(/[A-Za-z0-9]+(?:-[A-Za-z0-9]+)?/g) ?? [];
  const found: string[] = [];
  const used = new Set<number>();
  for (const n of [3, 2, 1])
    for (let i = 0; i + n <= words.length; i++) {
      const span = Array.from({ length: n }, (_, k) => i + k);
      const cand = words.slice(i, i + n).join(" ");
      if (span.some((x) => used.has(x)) || cand.length < 2 || SKIP.has(cand.toLowerCase())) continue;
      const m = matchTest(cand);
      if (m && (n > 1 || m.aliases.includes(cand.toLowerCase()))) {
        span.forEach((x) => used.add(x));
        if (!found.includes(m.id)) found.push(m.id);
      }
    }
  const low = q.toLowerCase();
  if (/\bsugar\b|షుగర్|शुगर/.test(low) && !found.some((x) => x.startsWith("glucose") || x === "hba1c")) found.push("glucose_fasting", "hba1c");
  if (/\bthyroid\b|థైరాయిడ్|थायरॉइड/.test(low) && !found.includes("tsh")) found.push("tsh");
  return found;
}

const testIdOf = (v: ReportValue): string | null => v.test_id || matchTest(v.name)?.id || null;
function rangeOf(v: ReportValue): string | null {
  if (v.ref_text) return v.ref_text;
  if (v.ref_low !== null && v.ref_high !== null) return `${v.ref_low} - ${v.ref_high}`;
  if (v.ref_high !== null) return `<= ${v.ref_high}`;
  if (v.ref_low !== null) return `>= ${v.ref_low}`;
  return null;
}

/** "From your report": the latest saved value of each test the question names; null when none matches. */
export function fromYourReports(question: string, reports: Report[], lang: Lang): string | null {
  const ids = testsInQuestion(question);
  if (!ids.length || !reports.length) return null;
  const lines: string[] = [];
  for (const id of ids) {
    const hits = reports.flatMap((r) => r.values.filter((v) => testIdOf(v) === id && !v.unreadable && v.value !== null).map((v) => ({ r, v })));
    if (!hits.length) continue;
    const { r, v } = hits.sort((a, b) => b.r.report_date.localeCompare(a.r.report_date))[0];
    lines.push(tr("yours_value", lang, { test: v.name, date: r.report_date, value: v.value_text || String(v.value), unit: v.unit, flag: tr(`flag_${v.flag}` as Key, lang), range: rangeOf(v) ?? tr("range_not_on_report", lang) }));
  }
  return lines.length ? lines.join(" ") : null;
}

// ---------------------------------------------------------------- offline answer
export type Offline = "network" | "busy" | "down";
/** Which outage an Ask error is: no answer at all, too many requests, or the service failing. Anything else is a real refusal. */
export function outageOf(status: number): Offline | null {
  if (status === 0) return "network";
  if (status === 429) return "busy";
  if (status >= 500) return "down";
  return null;
}
/** The answer made on this device when MedBridge cannot answer. Needs no network. */
export function offlineAnswer(question: string, lang: Lang, country: string | null): AskAnswer {
  const base = { private: false, ai_used: false, citations: [], language: lang, language_note: null };
  if (safetyCheck(question).emergency) return { ...base, kind: "emergency", answer: emergencyText(country, lang), emergency_country: country };
  return { ...base, kind: "guidance", answer: `${at(lang, "offlineBody")} ${EDUCATIONAL[lang]} ${emergencyEdu(country, lang)}` };
}

/** Turns one question into an answer: the server's, or the offline one when it cannot be reached. */
export async function askOnce(api: PatientApi, q: string, lang: Lang, choice: CountryChoice | null, country: string | null, history: string[]) {
  try {
    return { a: await api.ask(q, lang, { country: choice, history }), offline: null as Offline | null };
  } catch (e) {
    const out = e instanceof ApiError ? outageOf(e.status) : null;
    if (!out) throw e;
    return { a: offlineAnswer(q, lang, country), offline: out };
  }
}

// ---------------------------------------------------------------- one conversation per person
export type Turn = { id: number; q: string; a: AskAnswer | null; yours: string | null; offline: Offline | null; clarify: boolean; startedAt: number };
type Thread = { epoch: number; turns: Turn[]; useData: boolean };
const threads = new Map<string, Thread>();
const consented = new Set<string>();
const listeners = new Set<() => void>();
let nextId = 1;
const emit = () => listeners.forEach((f) => f());
// The same object until it changes (useSyncExternalStore needs a stable snapshot).
function thread(pid: string): Thread {
  let t = threads.get(pid);
  if (!t) threads.set(pid, (t = { epoch: 0, turns: [], useData: false }));
  return t;
}
const put = (pid: string, t: Thread) => (threads.set(pid, t), emit());

export const conversations = {
  subscribe(f: () => void) {
    listeners.add(f);
    return () => void listeners.delete(f);
  },
  get: thread,
  /** Adds a question waiting for its answer; returns its id and the epoch it belongs to. */
  start(pid: string, q: string, now = Date.now()): { id: number; epoch: number } {
    const t = thread(pid);
    const id = nextId++;
    put(pid, { ...t, turns: [...t.turns, { id, q, a: null, yours: null, offline: null, clarify: false, startedAt: now }] });
    return { id, epoch: t.epoch };
  },
  /** Fills in the answer, unless the conversation was cleared since the question was asked. */
  finish(pid: string, epoch: number, id: number, patch: Pick<Turn, "a" | "yours" | "offline" | "clarify">): boolean {
    const t = thread(pid);
    if (t.epoch !== epoch || !t.turns.some((x) => x.id === id)) return false;
    put(pid, { ...t, turns: t.turns.map((x) => (x.id === id ? { ...x, ...patch } : x)) });
    return true;
  },
  /** Takes back a question that got a refusal shown as an error (not an answer). */
  drop(pid: string, epoch: number, id: number) {
    const t = thread(pid);
    if (t.epoch === epoch) put(pid, { ...t, turns: t.turns.filter((x) => x.id !== id) });
  },
  clear(pid: string) {
    const t = thread(pid);
    put(pid, { ...t, epoch: t.epoch + 1, turns: [] });
  },
  /** The earlier general questions to send with a follow-up (newest last, at most 6): never a private,
   * emergency, refused or offline one, and never a "From your report" part (questions only). */
  history(pid: string): string[] {
    return thread(pid)
      .turns.filter((x) => x.a && !x.offline && (x.a.kind === "library" || x.a.kind === "not_covered" || x.a.kind === "guidance"))
      .map((x) => x.q)
      .slice(-6);
  },
  setUseData(pid: string, on: boolean) {
    if (!on) consented.delete(pid);
    put(pid, { ...thread(pid), useData: on });
  },
  consent(pid: string) {
    consented.add(pid);
    put(pid, { ...thread(pid), useData: true });
  },
  hasConsent: (pid: string) => consented.has(pid),
  /** Sign-out: every conversation and every agreement goes. */
  reset() {
    threads.clear();
    consented.clear();
    emit();
  },
};
