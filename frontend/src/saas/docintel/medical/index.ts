// WS6 comprehensive medical document intelligence (development; synthetic data only outside the device).
// readMedicalDocument(text) finds the document type and reads its findings with per-field confidence; explain()
// builds the factual layer (always), the red-flag line (always, never gated) and the interpretive layer (only when the
// area is clinically approved for the account, CA-1). Pure functions: runs on the device, nothing is sent anywhere.
import { classify } from "./classify";
import { ageOf, ctxOf, dates, DISCHARGE_SECTIONS, extractEcg, extractPackage, extractRx, extractSpirometry, genericSections, gradeStage, modalityOf, PATHOLOGY_SECTIONS, printedInterpretation, RADIOLOGY_SECTIONS, sections, sexOf } from "./extract";
import { redFlagsFor } from "./redflags";
import { POOR_PHOTO_BELOW } from "../../../app/lib/ocrChecks";
import { flat, normLines } from "./text";
import type { MedDoc, ReadOptions } from "./types";

export * from "./types";
export { classify } from "./classify";
export { explain, interpretive, type Explanation } from "./explain";

const HAND_OCR_BELOW = 55;
export { POOR_PHOTO_BELOW };

/** The poor-photo and unsure-type flags for a reading (see MedDoc.quality). */
export function qualityOf(type: MedDoc["type"], typeConfidence: number, opts: ReadOptions): NonNullable<MedDoc["quality"]> {
  const fromPicture = opts.source === "ocr";
  return { fromPicture, poorPhoto: fromPicture && typeof opts.ocrConfidence === "number" && opts.ocrConfidence < POOR_PHOTO_BELOW, typeUnsure: type === "other_medical" || typeConfidence < 0.6 };
}

export function readMedicalDocument(text: string, opts: ReadOptions = {}): MedDoc {
  const lines = normLines(text);
  const nonEmpty = lines.filter((l) => l.length);
  const guess = classify(text);
  const c = ctxOf(opts.source, opts.ocrConfidence, opts.uncertainLines);
  const doc: MedDoc = {
    engine: "ws6.docintel.v1",
    type: guess.type,
    typeConfidence: guess.confidence,
    alternatives: guess.alternatives,
    modality: null,
    title: null,
    fields: [],
    spirometry: [],
    sections: [],
    items: [],
    redFlags: { matched: [], lines: [] },
    handwritten: false,
    textLines: [],
  };
  switch (guess.type) {
    case "spirometry": {
      const s = extractSpirometry(nonEmpty, c);
      doc.spirometry = s.rows;
      doc.fields = s.fields;
      const sx = sexOf(nonEmpty);
      if (sx) doc.fields.push({ key: "sex", value: sx, num: null, unit: null, status: "read", confidence: c.base, line: null });
      break;
    }
    case "ecg": {
      const e = extractEcg(nonEmpty, c);
      doc.fields = e.fields;
      const sx = sexOf(nonEmpty);
      const age = ageOf(nonEmpty);
      doc.fields.push({ key: "sex", value: sx, num: null, unit: null, status: sx ? "read" : "missing", confidence: sx ? c.base : 0, line: null });
      doc.fields.push({ key: "age", value: age === null ? null : String(age), num: age, unit: "years", status: age === null ? "missing" : "read", confidence: age === null ? 0 : c.base, line: null });
      break;
    }
    case "radiology": {
      const m = modalityOf(nonEmpty);
      doc.modality = m.modality;
      doc.title = m.title;
      const s = sections(nonEmpty, RADIOLOGY_SECTIONS, c);
      doc.sections = s.sections;
      doc.textLines = s.rest;
      break;
    }
    case "discharge_summary": {
      const s = sections(nonEmpty, DISCHARGE_SECTIONS, c);
      doc.sections = s.sections;
      doc.textLines = s.rest;
      doc.fields = dates(nonEmpty, c);
      const meds = s.sections.find((x) => x.key === "discharge_medications");
      doc.items = meds ? extractRx(meds.text.split("\n"), c, false) : [];
      break;
    }
    case "pathology": {
      const s = sections(nonEmpty, PATHOLOGY_SECTIONS, c);
      doc.sections = s.sections;
      doc.textLines = s.rest;
      doc.fields = [gradeStage(nonEmpty, c)];
      break;
    }
    case "prescription": {
      // handwriting: the person said so, or the device reader was far from sure; every field then waits for checking
      doc.handwritten = !!opts.handwritten || (opts.source === "ocr" && typeof opts.ocrConfidence === "number" && opts.ocrConfidence < HAND_OCR_BELOW);
      doc.items = extractRx(nonEmpty, c, doc.handwritten);
      doc.textLines = nonEmpty.map(flat).filter((l) => !doc.items.some((i) => i.line.startsWith(l)));
      break;
    }
    case "medicine_package":
      doc.fields = extractPackage(nonEmpty, c);
      break;
    case "lab":
      break;
    default: {
      doc.sections = genericSections(nonEmpty, c);
      const pi = printedInterpretation(nonEmpty, c);
      if (pi.value) doc.fields = [pi];
      doc.textLines = nonEmpty.map(flat);
    }
  }
  doc.redFlags = redFlagsFor(doc.type, nonEmpty);
  doc.quality = qualityOf(doc.type, doc.typeConfidence, opts);
  return doc;
}
