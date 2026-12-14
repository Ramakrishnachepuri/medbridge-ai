// Readings and timeline lines in plain words for patients and families (M7).
import { MODE_WORD } from "../shell/format";
import type { TimelineItem } from "./types";

/** Readings in plain words for patients and families: "Sugar (glucose): 142 mg/dL". */
export const READING: Record<string, [string, string]> = {
  glucose_mg_dl: ["Sugar (glucose)", "mg/dL"],
  bp_systolic: ["Blood pressure, upper number", "mmHg"],
  bp_diastolic: ["Blood pressure, lower number", "mmHg"],
  pulse: ["Pulse", "beats a minute"],
  temperature_c: ["Temperature", "C"],
  spo2: ["Oxygen level", "%"],
  weight_kg: ["Weight", "kg"],
};
export const readingText = (kind: string, value: number | string) => {
  const r = READING[kind];
  const v = String(Number(value));
  return r ? `${r[0]}: ${v} ${r[1]}` : `Reading: ${v}`;
};
const KIND_WORD: Record<string, string> = { consultation: "Consultation", note: "Doctor's note", prescription: "Prescription", report: "Report", problem: "Health problem", vital: "Reading", care_plan: "Care plan" };
export const STATE_WORD: Record<string, string> = { open: "in progress", closed: "finished", signed: "signed", amended: "updated", issued: "given to you", approved: "approved", confirmed: "added", active: "current", resolved: "resolved", done: "done", ai_draft: "draft", draft: "draft", doctor: "by your doctor", patient: "by you", device: "from a device", clinic: "at the clinic" };
export function timelineText(i: TimelineItem): string {
  let title = i.title;
  if (i.kind === "vital") {
    const m = /^([a-z_0-9]+)\s+(-?[0-9.]+)$/.exec(i.title);
    title = m ? readingText(m[1], m[2]) : "A reading";
  } else if (i.kind === "note") title = i.title.replace(/^Clinical note v(\d+)$/, "Version $1");
  else if (i.kind === "consultation") title = i.title.replace(/, ([a-z_]+)$/, (_, mode: string) => `, ${(MODE_WORD[mode] ?? "online").toLowerCase()}`);
  const state = STATE_WORD[i.status] ?? "";
  return `${KIND_WORD[i.kind] ?? "Update"}: ${title}${state ? ` (${state})` : ""}`;
}

