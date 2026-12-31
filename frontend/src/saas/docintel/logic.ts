// wire-docs: pure helpers for the reading screen (unit tested in docintel.test.ts). The server marks a value it could
// not read with value null; this screen never shows a number for it, and never shows an uncertain reading as
// confirmed. Urgency is shown as the server gave it (never lowered).
import type { Lang } from "../shell/i18n";
import type { Change, Measurement, ReportReading } from "./api";
import { dit, type DitKey } from "./text";

/** The value as printed, or "" for a value that could not be read (never a guess). */
export function valueText(m: Measurement): string {
  if (m.value === null || m.value === undefined || m.status === "cannot_determine") return "";
  const v = m.value_text ?? String(m.value);
  return `${v}${m.unit ? ` ${m.unit}` : ""}`;
}

export function isUnclear(m: Measurement): boolean {
  return m.value === null || m.value === undefined || m.status === "cannot_determine";
}

/** 4.3: where the value came from on the paper. */
export function sourceText(lang: Lang, m: { source_page?: number | null; source_line?: string | null }): string {
  if (!m.source_line) return "";
  return dit(lang, "fromLine", { p: m.source_page ?? 1, line: m.source_line });
}

export function statusKey(status: string): DitKey {
  const k = `st_${status}` as DitKey;
  return ["st_low", "st_high", "st_normal", "st_abnormal"].includes(k) ? k : "st_unknown";
}

export function changeText(lang: Lang, c: Change): string {
  const unit = c.unit ? ` ${c.unit}` : "";
  return `${c.name}: ${dit(lang, "was", { before: `${c.before}${unit}`, date: c.before_date ?? "", now: `${c.now}${unit}` })} (${dit(lang, c.change)})`;
}

/** The urgency line: emergency is the burgundy alert; the other tiers a plain line; nothing for an unknown tier. */
export function urgencyKey(tier: string | null | undefined): DitKey | null {
  if (!tier) return null;
  if (tier === "emergency") return "emergency";
  const k = `urgency_${tier}` as DitKey;
  return ["urgency_within_24_hours", "urgency_within_1_2_weeks", "urgency_routine"].includes(k) ? k : null;
}

/** The tier to show: the stored row's urgency, or the answer's, whichever is more urgent (never lowered). */
export function urgencyOf(r: ReportReading): string | null {
  const order = ["routine", "within_1_2_weeks", "within_24_hours", "emergency"];
  const a = r.urgency ?? null;
  const b = (r.answers?.a11_urgency?.tier as string | undefined) ?? null;
  if (!a) return b;
  if (!b) return a;
  return order.indexOf(a) >= order.indexOf(b) ? a : b;
}

export function confidencePct(c: number): string {
  return `${Math.round(Math.max(0, Math.min(1, c)) * 100)}%`;
}

/** Which reading the screen offers for a record: report values for reports, medicines for prescriptions and medicine photos. */
export function offerFor(folderKey: string | null | undefined, sourceKind: string | null | undefined): "report" | "medicines" {
  const meds = ["handwritten_prescriptions", "printed_prescriptions", "medicine_photos"];
  if (meds.includes(folderKey ?? "")) return "medicines";
  if (["prescription_handwritten", "prescription_printed", "prescription_digital", "medicine_photo"].includes(sourceKind ?? "")) return "medicines";
  return "report";
}

export function isHandwritten(folderKey: string | null | undefined, sourceKind: string | null | undefined): boolean {
  return folderKey === "handwritten_prescriptions" || sourceKind === "prescription_handwritten";
}

/** A server error to the words on screen. */
export function errorKey(code: string | undefined): DitKey {
  if (code === "rate_limited") return "rateLimited";
  if (code === "credits_needed" || code === "credits_limit") return "credits";
  if (code === "medicine_reads_off") return "medsOff";
  if (code === "read_on_device" || code === "no_text") return "noText";
  return "error";
}

/** Lines the device reader was unsure of (confidence below 60 of 100), as sent to the server. */
export function unsureLines(lineConfidence: Map<string, number> | null | undefined, threshold = 60): string[] {
  if (!lineConfidence) return [];
  const out: string[] = [];
  lineConfidence.forEach((v, k) => {
    if (v < threshold && k.trim().length > 3) out.push(k.trim());
  });
  return out;
}

/**
 * 8.5: the words read aloud for a report reading, in the screen's language: the urgency as given (never lowered), the
 * type found, then each value with its status, and an unclear value only as "not clear" (never a number). The same
 * words the screen shows; the existing SpeakButton reads them with an on-device voice.
 */
export function reportSpeech(lang: Lang, r: ReportReading): string {
  if (r.status === "failed") return dit(lang, r.failure_code === "not_a_written_report" ? "picture" : "failed");
  const parts: string[] = [];
  const uk = urgencyKey(urgencyOf(r));
  if (uk) parts.push(dit(lang, uk));
  if (r.type) parts.push(`${dit(lang, "typeFound")}: ${r.type.label}.`);
  for (const m of r.measurements ?? []) {
    parts.push(isUnclear(m) ? `${m.name}: ${dit(lang, "unclear")}.` : `${m.name}: ${valueText(m)}, ${dit(lang, statusKey(m.status))}.`);
  }
  return parts.join(" ");
}
