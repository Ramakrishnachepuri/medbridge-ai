// WS6 accuracy table: per document type and per input route (clean text, PDF text layer, photo OCR clean, angled,
// low quality), the type accuracy and the field precision and recall against the synthetic ground truth.
// Precision counts a value shown as sure that differs from the truth as a false positive; a value withheld as
// "Check on paper" is a false negative (never a false positive).  cd frontend && npx jiti ../scripts/docintel/accuracy.ts
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { readMedicalDocument } from "../../frontend/src/saas/docintel/medical/index.ts";
import { pr, scoreDoc, type Truth } from "../../frontend/src/saas/docintel/medical/score.ts";

const DIR = `${import.meta.dirname}/../../data/samples/docintel`;
const GT = JSON.parse(readFileSync(`${DIR}/ground_truth.json`, "utf8")).docs as Record<string, Truth>;
type Acc = { docs: number; typeOk: number; fallback: number; tp: number; fp: number; fn: number; redOk: number };
const table: Record<string, Record<string, Acc>> = {};
const add = (type: string, route: string, t: Truth, text: string, opts: Parameters<typeof readMedicalDocument>[1]) => {
  const d = readMedicalDocument(text, opts);
  const a = ((table[type] ??= {})[route] ??= { docs: 0, typeOk: 0, fallback: 0, tp: 0, fp: 0, fn: 0, redOk: 0 });
  a.docs++;
  if (d.type === t.type) a.typeOk++;
  else if (d.type === "other_medical") a.fallback++;
  const s = scoreDoc(d, t);
  a.tp += s.tp;
  a.fp += s.fp;
  a.fn += s.fn;
  if ((d.redFlags.matched.length > 0) === t.red_flag || (t.red_flag && d.redFlags.matched.length > 0)) a.redOk++;
};
const pdfText = JSON.parse(readFileSync(process.argv[2] ?? "/tmp/ws6-pdftext.json", "utf8")) as Record<string, string>;
for (const [id, t] of Object.entries(GT)) {
  add(t.type, "text", t, readFileSync(`${DIR}/${id}.txt`, "utf8"), { source: "pdf-text", handwritten: t.handwritten });
  if (pdfText[id]) add(t.type, "pdf", t, pdfText[id], { source: "pdf-text", handwritten: t.handwritten });
  for (const [suffix, route] of [["", "photo"], ["-angled", "photo-angled"], ["-lowq", "photo-lowq"]] as const) {
    const f = `${DIR}/ocr/${id}${suffix}.txt`;
    if (existsSync(f)) add(t.type, route, t, readFileSync(f, "utf8"), { source: "ocr", ocrConfidence: 80, handwritten: t.handwritten });
  }
}
const rows: string[] = ["| Type | Route | Docs | Type correct | Fell back to other | Field precision | Field recall | Red flag correct |", "|---|---|---|---|---|---|---|---|"];
const f = (x: number | null) => (x === null ? "n/a" : x.toFixed(3));
const tot: Record<string, Acc> = {};
for (const [type, routes] of Object.entries(table))
  for (const [route, a] of Object.entries(routes)) {
    const p = pr(a);
    rows.push(`| ${type} | ${route} | ${a.docs} | ${a.typeOk}/${a.docs} | ${a.fallback} | ${f(p.precision)} | ${f(p.recall)} | ${a.redOk}/${a.docs} |`);
    const T = (tot[route] ??= { docs: 0, typeOk: 0, fallback: 0, tp: 0, fp: 0, fn: 0, redOk: 0 });
    for (const k of Object.keys(a) as (keyof Acc)[]) T[k] += a[k];
  }
for (const [route, a] of Object.entries(tot)) {
  const p = pr(a);
  rows.push(`| **all** | ${route} | ${a.docs} | ${a.typeOk}/${a.docs} | ${a.fallback} | ${f(p.precision)} | ${f(p.recall)} | ${a.redOk}/${a.docs} |`);
}
const out = rows.join("\n") + "\n";
writeFileSync(process.argv[3] ?? "/tmp/ws6-accuracy.md", out);
console.log(out);
