// P5.4 pure helpers for the medicine read review (unit tested in medRead.test.ts). The server read
// (medbridge.medical.medicines) marks each field read, uncertain or missing; this screen never fills an
// unclear field, and a medicine is added only when it is ticked and every unclear field it uses is checked.
import type { MrtKey } from "./medReadText";

export type FieldStatus = "read" | "uncertain" | "missing";
export interface ReadField { value: unknown; status: FieldStatus; as_read: string | null; reason: string | null; origin: string | null }
export interface ReadItem { line_no: number | null; source_line: string; page: number; fields: Record<string, ReadField> }
export interface MedicineReadView { kind: string; handwritten: boolean; items: ReadItem[]; warnings: string[]; refused: string | null; uncertain_count: number }
export interface ItemAnswer { index: number; ticked: boolean; name: string; strength: string; instructions: string; times: string[]; confirmed_fields: string[] }

export const SHOWN_FIELDS = ["name", "generic", "strength", "form", "dose", "frequency", "duration", "food", "exp", "storage"] as const;
const CHECKED = ["name", "strength", "frequency", "duration", "food"] as const;

/** The words for a server reason (reasons are plain English sentences; matched by their meaning). */
export function reasonKey(reason: string | null): MrtKey {
  const r = (reason || "").toLowerCase();
  if (r.includes("not on our list")) return "r_not_listed";
  if (r.includes("name is not clear")) return "r_name_unclear";
  if (r.includes("unusual")) return "r_unusual_strength";
  if (r.includes("expiry")) return "r_expiry";
  if (r.includes("do not agree") || r.includes("does not match") || r.includes("two different")) return "r_disagree";
  return "r_unreadable";
}

export function warningKeys(w: string[]): MrtKey[] {
  const map: Record<string, MrtKey> = { line_numbers_skip: "w_line_missing", handwriting_check_every_line: "w_handwriting", no_medicine_lines_found: "w_none_found" };
  return w.map((x) => map[x]).filter((k): k is MrtKey => Boolean(k));
}

export function refusedKey(code: string | null): MrtKey | null {
  if (!code) return null;
  if (code === "loose_tablet_not_identified") return "refused_loose";
  if (code === "handwriting_needs_provider") return "handwriting_off";
  return "refused_other";
}

/** What a field shows: its value when read, never a value for an unclear or missing field. */
export function fieldText(f: ReadField | undefined): string {
  if (!f || f.status !== "read" || f.value == null) return "";
  const v = f.value as { value?: number; unit?: string; per_time?: number } | string | number;
  if (typeof v === "object") {
    if (v.value != null) return `${v.value} ${v.unit ?? ""}`.trim();
    if (v.per_time != null) return String(v.per_time);
  }
  return String(v);
}

/** The starting answer for one item: nothing ticked, the name and strength only when they were read. */
export function initialAnswer(item: ReadItem, index: number): ItemAnswer {
  return { index, ticked: false, name: fieldText(item.fields.name), strength: fieldText(item.fields.strength), instructions: "", times: [], confirmed_fields: [] };
}

/** The unclear fields the person still has to check before this item can be added (same rule as the server). */
export function stillToCheck(item: ReadItem, a: ItemAnswer): string[] {
  const out: string[] = [];
  for (const k of CHECKED) {
    const f = item.fields[k];
    const unclear = k === "name" ? !f || f.status !== "read" : f?.status === "uncertain";
    if (unclear && !a.confirmed_fields.includes(k)) out.push(k);
  }
  if (item.fields.name?.status === "read" && a.name.trim() !== fieldText(item.fields.name) && !a.confirmed_fields.includes("name")) out.push("name");
  return [...new Set(out)];
}

export function canAdd(items: ReadItem[], answers: ItemAnswer[]): boolean {
  const ticked = answers.filter((a) => a.ticked);
  return ticked.length > 0 && ticked.every((a) => a.name.trim().length >= 2 && stillToCheck(items[a.index], a).length === 0);
}
