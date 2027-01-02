// WS3 (owner decision D1, 2026-12-31): regression tests for the two limited edits in the frozen reader
// frontend/src/app/lib/extract.ts (draftFromText, extractFile): the patient's sex reaches the line reader (page sex
// first, then the profile's), and a test name printed on its own line above its result leaves no empty row.
// Synthetic lines only.
import { describe, expect, it } from "vitest";
import { draftFromText } from "../../../app/lib/extract";
import { readerSex } from "./ReportUpload";

const HCT = "Haematocrit (PCV)   46.4   %   M: 40.0-50.0 / F: 36.0-46.0"; // high for a woman, normal for a man
const opts = { source: "pdf" as const, fileName: "synthetic.pdf", method: "pdf-text" as const };
const draft = (text: string, extra: Partial<Parameters<typeof draftFromText>[1]> = {}) => draftFromText(text, { ...opts, ...extra });
const hct = (d: ReturnType<typeof draftFromText>) => d.rows.find((r) => /haematocrit|hematocrit/i.test(r.name))!;

describe("extract.ts: the patient's sex reaches the reader (D1 item a)", () => {
  it("a page that prints the sex: that pair, as the server reader", () => {
    const d = draft(`SYNTHETIC LAB\nPatient: Test Person  Sex: Female\n${HCT}`);
    expect(hct(d).flag).toBe("high");
    expect([hct(d).refLow, hct(d).refHigh]).toEqual([36, 46]);
  });
  it("no sex on the page: the profile sex picks the pair (female high, male normal)", () => {
    expect(hct(draft(`SYNTHETIC LAB\n${HCT}`, { sex: "F" })).flag).toBe("high");
    const m = hct(draft(`SYNTHETIC LAB\n${HCT}`, { sex: "M" }));
    expect(m.flag).toBe("normal");
    expect([m.refLow, m.refHigh]).toEqual([40, 50]);
  });
  it("the page's own sex wins over the profile's", () => {
    expect(hct(draft(`SYNTHETIC LAB\nSex: Male\n${HCT}`, { sex: "F" })).flag).toBe("normal");
  });
  it("neither: unchanged rule, no status when the sexes disagree (never Normal by guess)", () => {
    const r = hct(draft(`SYNTHETIC LAB\n${HCT}`));
    expect(r.flag).toBe("unknown");
    expect(r.refLow).toBeNull();
  });
  it("each page is read with its own printed sex", () => {
    const p1 = `SYNTHETIC LAB\nSex: Male\n${HCT}`;
    const p2 = `SYNTHETIC LAB\nSex: Female\nHemoglobin  16.8  g/dL  M: 13.0-17.0 / F: 12.0-15.0`;
    const d = draft(`${p1}\n${p2}`, { pages: [p1, p2] });
    expect(hct(d).flag).toBe("normal");
    expect(d.rows.find((r) => /h(a)?emoglobin/i.test(r.name) && !/a1c/i.test(r.name))!.flag).toBe("high");
  });
  it("the profile answer maps to the reader's M or F only", () => {
    expect([readerSex("female"), readerSex("male"), readerSex("other"), readerSex(null), readerSex(undefined), readerSex("")]).toEqual(["F", "M", null, null, null, null]);
  });
});

describe("extract.ts: a heading line above its result leaves no empty row (D1 item b, UAT triage RC3)", () => {
  it("'Hemoglobin A1c' on its own line, then its result: one row, with the value", () => {
    const d = draft("SYNTHETIC LAB\nHemoglobin A1c\nHemoglobin A1c   6.1   %   4.0-5.6");
    const a1c = d.rows.filter((r) => r.testId === d.rows.find((x) => x.value === 6.1)!.testId);
    expect(a1c).toHaveLength(1);
    expect(a1c[0].unreadable).toBe(false);
    expect(d.rows.filter((r) => r.unreadable && r.value === null)).toEqual([]);
  });
  it("the heading on page 1 and the result on page 2: still one row", () => {
    const p1 = "SYNTHETIC LAB\nHemoglobin A1c";
    const p2 = "Hemoglobin A1c   6.1   %   4.0-5.6";
    const d = draft(`${p1}\n${p2}`, { pages: [p1, p2] });
    expect(d.rows.filter((r) => r.value === null)).toEqual([]);
    expect(d.rows).toHaveLength(1);
  });
  it("a test named with no readable number anywhere still gets its empty row to type in (never guessed)", () => {
    const d = draft("SYNTHETIC LAB\nHemoglobin A1c\nPlatelet count   250   10^3/uL   150-400");
    const empty = d.rows.filter((r) => r.unreadable && r.value === null);
    expect(empty).toHaveLength(1);
    expect(empty[0].name).toMatch(/a1c|glycated/i);
  });
});
