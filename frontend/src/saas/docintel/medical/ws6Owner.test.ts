// WS6 owner requirements (2027-01-01): values with an inequality are kept as printed and never used as a number, the
// printed precision is kept ("2.0"), nothing unreadable is guessed ("Check on paper"), and the interpretive urgency is
// never lower than the red-flag line (ECG, spirometry, narrative and radiology).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { explain, interpretive, readMedicalDocument } from "./index";
import ECGJ from "../../../../../data/medical/docintel/interp_ecg.json";
import NARJ from "../../../../../data/medical/docintel/interp_narrative.json";
import SPIJ from "../../../../../data/medical/docintel/interp_spirometry.json";

const DIR = `${import.meta.dirname}/../../../../../data/samples/docintel`;
const ALL = { SPIROMETRY: true, ECG: true, RADIOLOGY: true, NARRATIVE: true };

const PFT = `SPIROMETRY REPORT (synthetic)
Sex: Male   Age: 45
Parameter        Pre     Pred    %Pred   LLN
FVC (L)          3.90    4.30    91      3.50
FEV1 (L)         2.0     3.40    59      2.75
FEV1/FVC (%)     <70     79      -       70
PEF (L/s)        7.90    8.60    92      6.90
Reference: GLI-2012`;

describe("inequality and precision in spirometry", () => {
  it("shows a cell printed with an operator as printed and never as a number", () => {
    const d = readMedicalDocument(PFT, { source: "pdf-text" });
    const ratio = d.spirometry.find((r) => r.param === "fev1_fvc");
    expect(ratio).toBeDefined();
    if (ratio!.status === "read") {
      expect(ratio!.printed?.pre).toBe("<70");
      expect(ratio!.values.pre).toBeUndefined();
    } else expect(ratio!.values).toEqual({});
    const fev1 = d.spirometry.find((r) => r.param === "fev1")!;
    if (fev1.status === "read") expect(fev1.printed?.pre).toBe("2.0");
  });

  it("keeps trailing zeros as printed", () => {
    const d = readMedicalDocument(PFT, { source: "pdf-text" });
    const fvc = d.spirometry.find((r) => r.param === "fvc")!;
    expect(fvc.status).toBe("read");
    expect(fvc.printed).toMatchObject({ pre: "3.90", pred: "4.30" });
    expect(fvc.values).toMatchObject({ pre: 3.9, pred: 4.3 });
  });
});

describe("never guess (Check on paper)", () => {
  it("a spirometry line the reader was unsure of keeps no numbers", () => {
    const line = "FEV1 (L)         2.0     3.40    59      2.75";
    const d = readMedicalDocument(PFT, { source: "ocr", ocrConfidence: 80, uncertainLines: [line] });
    const fev1 = d.spirometry.find((r) => r.param === "fev1")!;
    expect(fev1.status).toBe("uncertain");
    expect(fev1.values).toEqual({});
    expect(fev1.printed).toBeUndefined();
  });

  it("an ECG interval outside what a machine prints is not shown as read", () => {
    const d = readMedicalDocument("12 LEAD ECG REPORT\nVent. rate 72 bpm\nPR interval 1600 ms\nQRS duration 96 ms\nQT/QTc 380/410 ms\nSinus rhythm", { source: "pdf-text" });
    const pr = d.fields.find((f) => f.key === "pr");
    expect(pr?.status).not.toBe("read");
    expect(pr?.num ?? null).toBeNull();
  });
});

describe("urgency is never lower than the red-flag line", () => {
  it("ECG printing STEMI shows emergency, never one to two weeks", () => {
    const d = readMedicalDocument(readFileSync(`${DIR}/ecg-ge-03.txt`, "utf8"), { source: "pdf-text" });
    expect(d.redFlags.matched.length).toBeGreaterThan(0);
    for (const lang of ["en", "te", "hi"] as const) {
      const e = explain(d, lang, ALL);
      expect(e.emergency).not.toBeNull();
      expect(e.interpretive?.outcome.urgency).toBe("emergency");
    }
    const en = interpretive(d, "en");
    expect(en.urgency).toMatch(/emergency/i);
    // the emergency copy itself, word for word (it says "Do not wait for a routine visit", so no softer wording can slip in)
    expect(en.urgency).toBe(ECGJ.text.urgency_emergency.en);
    expect(en.next).toBe(ECGJ.text.next_emergency.en);
    expect(`${en.urgency} ${en.next}`).not.toMatch(/one to two weeks|next visit/i);
  });

  it("spirometry, discharge summary and pathology with a red flag show emergency", () => {
    // the rule holds whenever any red-flag phrase is matched (the printed DRAFT candidates are tested below)
    const flagged = { matched: ["test red flag"], lines: ["test red flag"] };
    const docs = [
      readMedicalDocument(PFT, { source: "pdf-text" }),
      readMedicalDocument(readFileSync(`${DIR}/dis-in-01.txt`, "utf8"), { source: "pdf-text" }),
      readMedicalDocument(readFileSync(`${DIR}/path-in-01.txt`, "utf8"), { source: "pdf-text" }),
    ];
    for (const d0 of docs) {
      expect(interpretive(d0, "en").outcome.urgency).not.toBe("emergency");
      const d = { ...d0, redFlags: flagged };
      for (const lang of ["en", "te", "hi"] as const) {
        const i = interpretive(d, lang);
        expect(i.outcome.urgency).toBe("emergency");
        expect(i.next).toBeTruthy();
        expect(i.urgency).toBeTruthy();
      }
      const en = interpretive(d, "en");
      const J = d.type === "spirometry" ? SPIJ : NARJ;
      expect(en.urgency).toBe(J.text.urgency_emergency.en);
      expect(en.next).toBe(J.text.next_emergency.en);
      expect(`${en.urgency} ${en.next}`).not.toMatch(/one to two weeks|next visit|as printed in the follow-up|discuss with your treating doctor soon/i);
    }
  });

  it("without a red flag the urgency stays as the rules say", () => {
    const d = readMedicalDocument(readFileSync(`${DIR}/ecg-ge-01.txt`, "utf8"), { source: "pdf-text" });
    expect(d.redFlags.matched).toEqual([]);
    expect(interpretive(d, "en").outcome.urgency).not.toBe("emergency");
  });

  it("radiology with a printed emergency gives the emergency next step, not a visit in one to two weeks", () => {
    const d = readMedicalDocument(readFileSync(`${DIR}/rad-xr-02.txt`, "utf8"), { source: "pdf-text" });
    expect(d.redFlags.matched.length).toBeGreaterThan(0);
    const i = interpretive(d, "en");
    expect(i.outcome.urgency).toBe("emergency");
    expect(i.next).not.toMatch(/one to two weeks/i);
  });
});

describe("DRAFT candidate red-flag phrases for spirometry, discharge summary and pathology (clinician review)", () => {
  const PFT_SEVERE = `${PFT}\nInterpretation: Severe obstruction.`;
  it("a spirometry report printing severe obstruction shows the urgent line and emergency urgency", () => {
    const d = readMedicalDocument(PFT_SEVERE, { source: "pdf-text" });
    expect(d.redFlags.matched).toContain("severe obstruction");
    expect(interpretive(d, "en").outcome.urgency).toBe("emergency");
  });
  it("spirometry: nothing is computed from numbers; a negated or absent statement gives no line", () => {
    expect(readMedicalDocument(PFT, { source: "pdf-text" }).redFlags.matched).toEqual([]);
    expect(readMedicalDocument(`${PFT}\nInterpretation: No severe obstruction.`, { source: "pdf-text" }).redFlags.matched).toEqual([]);
  });
  it("discharge summary: leaving against medical advice is flagged; a treated past infarction is not", () => {
    const base = readFileSync(`${DIR}/dis-in-01.txt`, "utf8");
    expect(readMedicalDocument(base, { source: "pdf-text" }).redFlags.matched).toEqual([]);
    const d = readMedicalDocument(base.replace("Condition at Discharge: Stable, ambulant.", "Condition at Discharge: Discharged against medical advice (DAMA)."), { source: "pdf-text" });
    expect(d.redFlags.matched).toContain("discharged against medical advice");
    expect(interpretive(d, "en").outcome.urgency).toBe("emergency");
  });
  it("pathology: a result printed as urgently communicated is flagged; the sample reports and 'non-urgent' are not", () => {
    for (const f of ["path-in-01.txt", "path-us-01.txt"]) expect(readMedicalDocument(readFileSync(`${DIR}/${f}`, "utf8"), { source: "pdf-text" }).redFlags.matched).toEqual([]);
    const base = readFileSync(`${DIR}/path-in-01.txt`, "utf8");
    expect(readMedicalDocument(`${base}\nNon-urgent review suggested.`, { source: "pdf-text" }).redFlags.matched).toEqual([]);
    const d = readMedicalDocument(`${base}\nCritical result telephoned to Dr. J. Example at 14:10.`, { source: "pdf-text" });
    expect(d.redFlags.matched).toEqual(expect.arrayContaining(["critical result", "telephoned to"]));
    expect(interpretive(d, "en").outcome.urgency).toBe("emergency");
  });
});
