// WS6: writes data/samples/docintel/parity.json, the device engine's reading of every corpus text (clean and OCR), so
// the server port is held to the same results (backend/tests/test_ws6_docintel.py) and the device engine to its own
// golden file (corpus.test.ts). Run after changing the engine:  cd frontend && npx jiti ../scripts/docintel/golden.ts
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { readMedicalDocument } from "../../frontend/src/saas/docintel/medical/index.ts";
import { parityView } from "../../frontend/src/saas/docintel/medical/parity.ts";

const DIR = `${import.meta.dirname}/../../data/samples/docintel`;
const GT = JSON.parse(readFileSync(`${DIR}/ground_truth.json`, "utf8")).docs as Record<string, { handwritten?: boolean }>;
const out: Record<string, unknown> = {};
for (const f of readdirSync(DIR).filter((x) => x.endsWith(".txt")).sort()) {
  const id = f.replace(/\.txt$/, "");
  out[f] = parityView(readMedicalDocument(readFileSync(`${DIR}/${f}`, "utf8"), { source: "pdf-text", handwritten: GT[id]?.handwritten }));
}
for (const f of readdirSync(`${DIR}/ocr`).filter((x) => x.endsWith(".txt")).sort()) {
  const id = f.replace(/\.txt$/, "").replace(/-(angled|lowq)$/, "");
  out[`ocr/${f}`] = parityView(readMedicalDocument(readFileSync(`${DIR}/ocr/${f}`, "utf8"), { source: "ocr", ocrConfidence: 80, handwritten: GT[id]?.handwritten }));
}
writeFileSync(`${DIR}/parity.json`, JSON.stringify({ note: "Device engine output on the WS6 corpus (scripts/docintel/golden.ts); the server port must match.", docs: out }, null, 1) + "\n");
console.log(`${Object.keys(out).length} readings written`);
