// WS6 part 2: a red flag on a document whose type could not be recognised still raises the emergency line (WS4 handoff
// item 5, new synthetic text), and a poor photo or an unsure type gets its safety line.
import { describe, expect, it } from "vitest";
import { readMedicalDocument } from "./index";
import { routeUpload } from "./route";
import { ui } from "./uiText";

const damaged = (finding: string) => `Xq#z R3p0rt ~~\nPatient: Sample Person Age 61\nFindings: ${finding}\nSigned Dr Example`;

describe("red flags on a document of unrecognised type", () => {
  it("'compressing the spinal cord' raises the emergency line; a negated one does not", () => {
    const d = readMedicalDocument(damaged("Disc extrusion at L1 compressing the spinal cord."), { source: "ocr", ocrConfidence: 70 });
    expect(d.type).toBe("other_medical");
    expect(d.redFlags.matched).toContain("compressing the spinal cord");
    expect(readMedicalDocument(damaged("No cord compression is seen."), { source: "ocr", ocrConfidence: 70 }).redFlags.matched).toEqual([]);
  });
  it("an MRI report keeps the cord compression red flag", () => {
    const d = readMedicalDocument("MRI LUMBAR SPINE\nImpression: Large disc extrusion with cord compression at T12-L1.", { source: "pdf-text" });
    expect(d.redFlags.matched).toContain("cord compression");
  });
  it("a lab-looking photo with no readable rows, shown as other, keeps a printed red flag", () => {
    const r = routeUpload("LABORATORY REPORT Haemoglobin Platelet Count\nCritical value telephoned to Dr Example\nPneumothorax noted on chest film", 0, { source: "ocr", ocrConfidence: 40 });
    expect(r.kind).toBe("doc");
    if (r.kind === "doc") expect(r.doc.redFlags.matched.length).toBeGreaterThan(0);
  });
});

describe("poor-photo and unsure-type safety lines", () => {
  it("a poor photo and an unsure type are flagged; a clear PDF is not", () => {
    expect(readMedicalDocument(damaged("Mild degenerative change."), { source: "ocr", ocrConfidence: 35 }).quality).toEqual({ fromPicture: true, poorPhoto: true, typeUnsure: true });
    const ok = readMedicalDocument("SPIROMETRY REPORT\nFEV1 2.10 L 78 %\nFVC 3.00 L 85 %\nFEV1/FVC 0.70\nInterpretation: Normal spirometry.", { source: "pdf-text" });
    expect(ok.quality?.poorPhoto).toBe(false);
    expect(ok.quality?.fromPicture).toBe(false);
  });
  it("the lines exist in English, Telugu and Hindi", () => {
    for (const k of ["poorPhoto", "typeUnsureLine", "retakeTip"] as const) {
      const all = (["en", "te", "hi"] as const).map((l) => ui(l, k));
      expect(new Set(all).size).toBe(3);
      expect(all.every((x) => x.length > 20 && !/[\u2013\u2014]/.test(x))).toBe(true);
    }
  });
});
