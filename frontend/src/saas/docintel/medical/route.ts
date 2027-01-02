// WS6: where an uploaded file goes after it has been read on the device. A blood or urine test with rows goes to the
// existing lab review (unchanged). Any other medical document (spirometry, ECG, scan report, discharge summary,
// pathology, prescription, medicine pack) gets its structured result card, and a file with no lab rows is never left
// with a bare "could not be read" message when it has readable text: it is shown as "other medical document".
import { ctxOf, genericSections } from "./extract";
import { qualityOf, readMedicalDocument } from "./index";
import { redFlagsFor } from "./redflags";
import { normLines } from "./text";
import type { MedDoc, ReadOptions } from "./types";

export type UploadRoute = { kind: "lab" } | { kind: "doc"; doc: MedDoc; alsoLab: boolean } | { kind: "nothing" };

export function routeUpload(text: string | undefined, labRows: number, opts: ReadOptions = {}): UploadRoute {
  const t = (text ?? "").trim();
  if (t.replace(/\s/g, "").length < 20) return labRows ? { kind: "lab" } : { kind: "nothing" };
  const doc = readMedicalDocument(t, opts);
  if (labRows > 0) {
    // a lab report, or a document the classifier is unsure of, keeps the lab review it has today
    if (doc.type === "lab" || doc.type === "other_medical" || doc.typeConfidence < 0.5) return { kind: "lab" };
    return { kind: "doc", doc, alsoLab: true };
  }
  if (doc.type === "lab") {
    // looks like a lab report but no test row could be read (for example a poor photo): its text, as printed
    const lines = normLines(t).filter(Boolean);
    // shown as "other": its red flags are checked against every type's phrases, as any other document of unknown type
    return { kind: "doc", doc: { ...doc, type: "other_medical", redFlags: redFlagsFor("other_medical", lines), quality: qualityOf("other_medical", doc.typeConfidence, opts), sections: genericSections(lines, ctxOf(opts.source, opts.ocrConfidence, opts.uncertainLines)), textLines: lines }, alsoLab: false };
  }
  return { kind: "doc", doc, alsoLab: false };
}
