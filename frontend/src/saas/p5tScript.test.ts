// P5.T multilingual pack (11.14, owner section 15): the P5 screens' Telugu and Hindi are written in their own scripts,
// not copies of the English. i18nParity.test.ts already proves every table is filled in with the same {placeholders}
// and no em or en dash; this adds the script check for the P5 tables (Which Doctor, Voice assistant, the result screens
// of the dashboard and the doctor's voice summary): every Telugu entry has Telugu letters and every Hindi entry has
// Devanagari, unless the English has no letters at all (a number or a placeholder). Form only: a native medical
// translator still reviews the meaning (D11).
import { describe, expect, it } from "vitest";
import { VS } from "./clinical/voiceSummaryText";
import { RESULT_TEXT } from "./patient/v2/resultsText";
import { VA } from "./patient/voiceAssistant/text";
import { WD } from "./patient/whichDoctor/text";

type Entry = { where: string; en: string; te: string; hi: string };
const isStr = (v: unknown): v is string => typeof v === "string";

function walk(v: unknown, where: string, out: Entry[]): void {
  if (v === null || typeof v !== "object") return;
  if (Array.isArray(v)) {
    if (v.length === 3 && v.every(isStr)) out.push({ where, en: v[0], te: v[1], hi: v[2] });
    else v.forEach((x, i) => walk(x, `${where}[${i}]`, out));
    return;
  }
  const o = v as Record<string, unknown>;
  if (isStr(o.en) && isStr(o.te) && isStr(o.hi)) {
    out.push({ where, en: o.en, te: o.te, hi: o.hi });
    return;
  }
  for (const [k, x] of Object.entries(o)) walk(x, `${where}.${k}`, out);
}

const TABLES: Record<string, unknown> = { WD, VA, RESULT_TEXT, VS };
const ENTRIES: Entry[] = Object.entries(TABLES).flatMap(([name, t]) => {
  const out: Entry[] = [];
  walk(t, name, out);
  return out;
});
const letters = (s: string) => /[A-Za-z]/.test(s.replace(/\{\w+\}/g, ""));

describe("P5 screens: Telugu and Hindi in their own scripts (P5.T multilingual pack)", () => {
  it("finds the four P5 text tables", () => {
    for (const name of Object.keys(TABLES)) expect(ENTRIES.some((e) => e.where.startsWith(`${name}.`)), name).toBe(true);
    expect(ENTRIES.length).toBeGreaterThan(80);
  });

  it("every Telugu entry has Telugu letters and every Hindi entry has Devanagari", () => {
    const bad = ENTRIES.filter((e) => letters(e.en) && (!/[\u0C00-\u0C7F]/.test(e.te) || !/[\u0900-\u097F]/.test(e.hi))).map((e) => e.where);
    expect(bad).toEqual([]);
  });

  it("no Telugu or Hindi entry is a copy of the English", () => {
    const bad = ENTRIES.filter((e) => letters(e.en) && (e.te.trim() === e.en.trim() || e.hi.trim() === e.en.trim())).map((e) => e.where);
    expect(bad).toEqual([]);
  });
});
