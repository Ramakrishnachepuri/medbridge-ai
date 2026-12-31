// UAT 2026-12-31 production triage (saas-uat-triage): the patient upload reader on layouts seen in owner UAT.
// Fixtures are synthetic look-alikes made by scripts/make_uat_layout_samples.py (invented names, numbers and dates).
//   us-lab-code-column.pdf: a performing-lab code "01" sits between the test name and the result. Before the fix every
//     row read "01" with no unit and was flagged against the real range (abnormal shown as normal and the reverse); a
//     panel name line above its result gave a second, empty row; urine WBC/Bilirubin words were read as blood "01".
//   in-hospital-cbc.pdf: zero padded results and ranges ("Eosinophils 01 % 01 - 06") and "01" codes in the header must
//     still read as before.
//   spirometry-pft.pdf: a lung function report has no blood test values; the upload says what is read and what is not.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { catalog } from "../../../demo/parse";
import { itemsToLines } from "../../../demo/pdf";
import { draftFromText, plausibility } from "../../../app/lib/extract";
import { tidyDraftRows } from "./logic";
import { R_STRINGS } from "./text";

const DIR = "../data/samples/uat-layout";

async function read(file: string) {
  const m = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = m.getDocument({ data: new Uint8Array(readFileSync(`${DIR}/${file}`)), verbosity: 0 });
  const doc = await task.promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const c = await (await doc.getPage(i)).getTextContent();
    const items = (c.items as { str?: string; transform: number[]; width: number }[]).filter((x) => typeof x.str === "string").map((x) => ({ str: x.str!, x: x.transform[4], y: x.transform[5], w: x.width }));
    pages.push(itemsToLines(items).join("\n"));
  }
  await task.destroy();
  const d = draftFromText(pages.join("\n"), { source: "pdf", fileName: file, method: "pdf-text", pages });
  return tidyDraftRows(plausibility(d.rows, catalog()));
}

const byName = (rows: Awaited<ReturnType<typeof read>>, name: string) => rows.filter((r) => r.line.toLowerCase().startsWith(name.toLowerCase()));

describe("a lab code column between the name and the result", () => {
  it("reads the result, its unit and its status, never the code", async () => {
    const rows = await read("us-lab-code-column.pdf");
    const expected: [string, number, string, string][] = [
      ["WBC", 6.2, "x10E3/uL", "normal"],
      ["RBC", 4.71, "x10E6/uL", "normal"],
      ["Hemoglobin", 11.1, "g/dL", "low"],
      ["Hematocrit", 35.2, "%", "normal"],
      ["Platelets", 201, "x10E3/uL", "normal"],
      ["Glucose", 131, "mg/dL", "high"],
      ["Creatinine", 0.84, "mg/dL", "normal"],
      ["Sodium", 139, "mmol/L", "normal"],
      ["ALT (SGPT)", 61, "IU/L", "high"],
      ["Cholesterol, Total", 236, "mg/dL", "high"],
      ["HDL Cholesterol", 52, "mg/dL", "normal"],
      ["Hemoglobin A1c", 6.1, "%", "high"],
      ["Homocyst(e)ine", 16.9, "umol/L", "high"],
    ];
    for (const [name, value, unit, flag] of expected) {
      const hit = byName(rows, name).filter((r) => r.value !== null);
      expect(hit.length, name).toBeGreaterThan(0);
      expect([hit[0].value, hit[0].unit, hit[0].flag], name).toEqual([value, unit, flag]);
    }
  });

  it("no value is the lab code and no row lost its unit to it", async () => {
    const rows = await read("us-lab-code-column.pdf");
    expect(rows.filter((r) => r.valueText === "01" || r.valueText === "02")).toEqual([]);
  });

  it("a result in words after the code is left out, not read as 01", async () => {
    const rows = await read("us-lab-code-column.pdf");
    expect(rows.some((r) => /negative|none seen/i.test(r.line))).toBe(false);
    expect(rows.filter((r) => r.testId === "bilirubin_total")).toEqual([]);
  });

  it("a panel name above its result gives one row, not an empty second one", async () => {
    const rows = await read("us-lab-code-column.pdf");
    expect(rows.filter((r) => r.testId === "hba1c")).toHaveLength(1);
    expect(rows.filter((r) => r.unreadable && r.value === null)).toEqual([]);
  });

  it("a previous result and its date between the result and the unit are read past", async () => {
    const rows = await read("us-lab-code-column.pdf");
    const hb = byName(rows, "Hemoglobin ").find((r) => r.testId === "hemoglobin")!;
    expect([hb.value, hb.unit, hb.refLow, hb.refHigh, hb.flag]).toEqual([11.1, "g/dL", 11.6, 15.9, "low"]);
  });
});

describe("zero padded results in an Indian hospital layout still read as before", () => {
  it("Eosinophils 01 % 01 - 06 and the header codes", async () => {
    const rows = await read("in-hospital-cbc.pdf");
    expect(rows).toHaveLength(12);
    const eos = byName(rows, "Eosinophils")[0];
    expect([eos.value, eos.unit, eos.refLow, eos.refHigh, eos.flag]).toEqual([1, "%", 1, 6, "normal"]);
    const plt = rows.find((r) => r.testId === "platelets")!;
    expect([plt.value, plt.unit, plt.flag]).toEqual([1.42, "10^5/uL", "low"]);
    expect(rows.some((r) => /sample no|visit no|age/i.test(r.line))).toBe(false);
  });
});

describe("a spirometry report", () => {
  it("has no blood test values and the message says lung function reports are not read yet", async () => {
    const rows = await read("spirometry-pft.pdf");
    expect(rows).toEqual([]);
    const [en, te, hi] = R_STRINGS.noValuesHelp;
    expect(en).toMatch(/spirometry/i);
    for (const s of [en, te, hi, ...R_STRINGS.checkDuplicate]) {
      expect(s.length).toBeGreaterThan(20);
      expect(s).not.toMatch(/[\u2013\u2014]/);
    }
  });
});

describe("tidyDraftRows", () => {
  const row = (p: Partial<Parameters<typeof tidyDraftRows>[0][number]>) => ({ id: Math.random().toString(), testId: null, name: "", value: null, valueText: "", comparator: null, unit: "", refLow: null, refHigh: null, refText: null, unreadable: false, flag: "unknown" as const, needsCheck: null, ocrConfidence: null, line: "", ...p });
  it("two values for one test both stay and are marked to be checked", () => {
    const out = tidyDraftRows([row({ testId: "wbc", value: 6.2, line: "WBC 6.2" }), row({ testId: "wbc", value: 3, line: "WBC 3 /hpf" })]);
    expect(out).toHaveLength(2);
    expect(out.map((r) => r.needsCheck)).toEqual(["check_duplicate", "check_duplicate"]);
  });
  it("an empty row with the printed name of a row with a value is dropped; others stay", () => {
    const out = tidyDraftRows([row({ testId: "ferritin", unreadable: true, line: "Ferritin, Serum Panel" }), row({ value: 88, line: "Ferritin, Serum Panel 88 ng/mL 30-400" }), row({ testId: "tsh", unreadable: true, line: "TSH" })]);
    expect(out.map((r) => r.line)).toEqual(["Ferritin, Serum Panel 88 ng/mL 30-400", "TSH"]);
  });
  it("a printed High or Low that the range does not confirm is asked about", () => {
    const out = tidyDraftRows([
      row({ testId: "glucose", value: 131, flag: "unknown", line: "Glucose 131 High 128 07/01/2026 mg/dL 70-99" }),
      row({ testId: "alt", value: 61, flag: "high", line: "ALT 61 High IU/L 0-32" }),
      row({ testId: "bun", value: 9, flag: "normal", line: "BUN 9 L mg/dL 6-20" }),
    ]);
    expect(out.map((r) => r.needsCheck)).toEqual(["check_flag", null, "check_flag"]);
    for (const s of R_STRINGS.checkFlag) expect(s).not.toMatch(/[\u2013\u2014]/);
  });

  it("a value already marked implausible keeps that note", () => {
    const out = tidyDraftRows([row({ testId: "wbc", value: 600, needsCheck: "check_implausible" }), row({ testId: "wbc", value: 6 })]);
    expect(out.map((r) => r.needsCheck)).toEqual(["check_implausible", "check_duplicate"]);
  });
});
