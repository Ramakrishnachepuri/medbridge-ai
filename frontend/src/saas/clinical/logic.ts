// Deterministic clinical helpers shared by the demo adapter and the UI. They mirror
// backend/medbridge/saas/clinical_ai.py exactly (mock scribe, SOAP draft, keyword retrieval) so
// the offline preview gives the same answers as the API's fallback path (parity test in vitest).
import scriptsJson from "../../../../data/synthetic/consultations.json";
import corpusRaw from "../../../../data/corpus/medlineplus.jsonl?raw";
import type { AskResult, Note, Rx, Soap } from "./types";

export interface Script {
  id: string;
  language: "en" | "te" | "hi";
  title: string;
  segments: { speaker: string; text: string; en?: string; tag: string | null }[];
  suggested: { generic: string; dose: string; frequency: string; days: number }[];
  care_plan: { kind: string; title: string; due_days: number | null }[];
}
export const SCRIPTS: Script[] = (scriptsJson as { scripts: Script[] }).scripts;
export const AI_LABEL = "AI draft";
export const DISCLAIMER = "AI draft from the reference library. Not a substitute for clinical judgement.";
export const NOT_COVERED = "This is not covered in the reference library here. Please use your clinical judgement and current guidelines.";

export function transcribeMock(scriptId: string) {
  const s = SCRIPTS.find((x) => x.id === scriptId);
  if (!s) throw new Error("unknown_script");
  return { language: s.language, segments: s.segments.map((x) => ({ speaker: x.speaker, text: x.text, en: x.en ?? x.text, tag: x.tag })), script_id: scriptId, provider: "mock", model: "scripted-v1" };
}

export function draftNoteMock(t: { language: string; segments: { text: string; en?: string; tag: string | null }[] }): Soap {
  const by: Record<string, string[]> = { S: [], O: [], A: [], P: [] };
  for (const seg of t.segments) if (seg.tag && by[seg.tag]) by[seg.tag].push(seg.en || seg.text);
  return { subjective: by.S.join(" "), objective: by.O.join(" "), assessment: by.A.join(" "), plan: by.P.join(" "), language: "en", transcript_language: t.language, label: "Simulated response, demo only" };
}

export const SIMULATED = "Simulated, demo only";
export function noteLabel(n: Pick<Note, "status" | "provenance" | "doctor_name"> & { is_simulated?: boolean }): string {
  return n.is_simulated ? `${SIMULATED}. ${baseNoteLabel(n)}` : baseNoteLabel(n);
}
export function rxLabel(r: Pick<Rx, "status" | "doctor_name" | "council" | "registration_number"> & { is_simulated?: boolean }): string {
  return r.is_simulated ? `${SIMULATED}. ${baseRxLabel(r)}` : baseRxLabel(r);
}
function baseNoteLabel(n: Pick<Note, "status" | "provenance" | "doctor_name">): string {
  if (n.status === "ai_draft") return "AI draft, not reviewed by a doctor";
  if (n.status === "draft") return n.provenance === "ai" || n.provenance === "ai_edited" ? "AI draft, edited by the doctor, not signed yet" : "Draft, not signed yet";
  if (n.status === "signed") return `Signed by ${n.doctor_name}`;
  if (n.status === "amended") return "Replaced by a newer signed version";
  return "Discarded";
}

function baseRxLabel(r: Pick<Rx, "status" | "doctor_name" | "council" | "registration_number">): string {
  if (r.status === "ai_draft") return "AI draft, not reviewed by a doctor";
  if (r.status === "draft") return "Draft, not approved";
  if (r.status === "signed" || r.status === "issued") return `Signed by ${r.doctor_name} (${r.council} ${r.registration_number}). Demo signature, not a valid prescription`;
  return r.status[0].toUpperCase() + r.status.slice(1);
}

// ---------------- keyword retrieval (port of clinical_ai.ask_keyword) ----------------
const STOP = new Set(
  ("a an and are as at be been but by can could do does for from had has have how i if in into is it its me my of on or our should so than that the their " +
    "them then there these they this to was we were what when which who why will with would you your about after before more most much many any some other " +
    "such also may might very patient doctor").split(" "),
);
export function tok(t: string): string[] {
  const out: string[] = [];
  for (let w of t.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    if (STOP.has(w) || w.length < 2) continue;
    for (const suf of ["ing", "es", "s"]) {
      if (w.endsWith(suf) && w.length - suf.length >= 3) {
        w = w.slice(0, -suf.length);
        break;
      }
    }
    out.push(w);
  }
  return out;
}
interface Passage {
  url: string;
  title: string;
  section: string;
  text: string;
  toks: string[];
}
let CORPUS: Passage[] | null = null;
function corpus(): Passage[] {
  if (!CORPUS) {
    CORPUS = [];
    for (const line of corpusRaw.split("\n")) {
      if (!line.trim()) continue;
      const r = JSON.parse(line) as { url: string; title: string; section: string; text: string };
      if (/^(other names|references)/.test(r.section.toLowerCase())) continue;
      CORPUS.push({ ...r, toks: tok(`${r.title} ${r.section} ${r.text}`) });
    }
  }
  return CORPUS;
}
function extract(question: string, text: string): string {
  const qs = new Set(tok(question));
  const sents = text.split(/(?<=[.!?])\s+|\n/).map((s) => s.trim()).filter((s) => s.length > 30);
  const score = (s: string) => new Set(tok(s).filter((w) => qs.has(w))).size;
  return [...sents].sort((a, b) => score(b) - score(a) || sents.indexOf(a) - sents.indexOf(b)).slice(0, 2).join(" ");
}
const count = (a: string[], t: string) => a.reduce((n, x) => n + (x === t ? 1 : 0), 0);

export function askKeyword(question: string, k = 3): AskResult {
  const docs = corpus();
  const q = [...new Set(tok(question))];
  const n = docs.length;
  const avg = docs.reduce((s, d) => s + d.toks.length, 0) / n;
  const df: Record<string, number> = {};
  for (const t of q) df[t] = docs.filter((d) => d.toks.includes(t)).length;
  const scored: [number, Passage][] = [];
  for (const d of docs) {
    let s = 0;
    for (const t of q) {
      const f = count(d.toks, t);
      if (f) {
        const idf = Math.log(1 + (n - df[t] + 0.5) / (df[t] + 0.5));
        s += (idf * f * 2.2) / (f + 1.2 * (0.25 + (0.75 * d.toks.length) / avg));
      }
    }
    if (s > 0) scored.push([Math.round(s * 1e6) / 1e6, d]);
  }
  scored.sort((a, b) => b[0] - a[0] || (a[1].url < b[1].url ? -1 : a[1].url > b[1].url ? 1 : a[1].section < b[1].section ? -1 : a[1].section > b[1].section ? 1 : 0));
  const need = Math.max(1, Math.ceil(q.length / 2));
  const known = q.filter((t) => df[t]).length;
  const top = scored.slice(0, k).filter(([s, d]) => s >= 2.5 && q.filter((t) => d.toks.includes(t)).length >= need);
  if (!q.length || known / q.length < 0.6 || !top.length) return { covered: false, answer: NOT_COVERED, citations: [], label: AI_LABEL, disclaimer: DISCLAIMER, retrieval: "keyword" };
  return {
    covered: true,
    answer: top.map(([, d], i) => `${extract(question, d.text)} [${i + 1}]`).join("\n"),
    citations: top.map(([, d], i) => ({ n: i + 1, title: d.title, section: d.section, url: d.url })),
    label: AI_LABEL,
    disclaimer: DISCLAIMER,
    retrieval: "keyword",
  };
}

export async function sha256hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const h = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const VITAL_LABEL: Record<string, string> = {
  bp_systolic: "BP systolic (mmHg)",
  bp_diastolic: "BP diastolic (mmHg)",
  pulse: "Pulse (per minute)",
  temperature_c: "Temperature (C)",
  spo2: "SpO2 (%)",
  weight_kg: "Weight (kg)",
  glucose_mg_dl: "Glucose (mg/dL)",
};

/** Plain feature detection (no user-agent sniffing): the browser can record when it has MediaRecorder
 * and navigator.mediaDevices.getUserMedia. Safari 14.1+ (iPhone, iPad, Mac) has both, so it gets the
 * microphone button; a browser without them (for example Playwright's WebKit build on Linux) gets the
 * not-available note and the practice conversation. A refused or failing microphone at runtime also
 * falls back to the note (see Recorder). */
export function canRecordAudio(w: { MediaRecorder?: unknown; navigator?: { mediaDevices?: { getUserMedia?: unknown } } } | undefined = typeof window === "undefined" ? undefined : (window as never)): boolean {
  return !!w && typeof w.MediaRecorder === "function" && typeof w.navigator?.mediaDevices?.getUserMedia === "function";
}

// ---------------- M10 G7: amending a signed note (d-sign, d-notes) ----------------
/** The note a visit works on now: its newest version that is not discarded or replaced (an amendment draft
 * comes after the signed version it amends, so it is the one that opens). */
export function currentNoteOf<N extends Pick<Note, "encounter_id" | "status" | "version">>(notes: N[], eid: string): N | null {
  const live = notes.filter((n) => n.encounter_id === eid && n.status !== "discarded" && n.status !== "amended");
  return live.reduce<N | null>((best, n) => (!best || n.version > best.version ? n : best), null);
}
/** An amendment of this signed note that is not signed yet, so a second press opens it instead of adding another. */
export function openAmendmentOf<N extends Pick<Note, "supersedes_id" | "status">>(notes: N[], signedId: string): N | null {
  return notes.find((n) => n.supersedes_id === signedId && (n.status === "draft" || n.status === "approved" || n.status === "ai_draft")) ?? null;
}
/** The amendment starts as the signed text, every part sent (the API stores the body it is given). */
export function amendBodyOf(b: Partial<Soap>): Soap {
  return { subjective: String(b.subjective ?? ""), objective: String(b.objective ?? ""), assessment: String(b.assessment ?? ""), plan: String(b.plan ?? "") };
}
/** Only a signed note can be amended (0004 note_amend); a replaced one already has a newer version. */
export const canAmend = (n: Pick<Note, "status" | "unreadable"> | null | undefined) => n?.status === "signed" && n.unreadable !== true; // M10 docfix: never amend from unreadable text

