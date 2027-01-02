// Checks that the browser port (src/demo) gives the same results as the Python backend.
// Reference: scripts/parity-reference.json, written by ../scripts/parity_reference.py.
// Run: npx jiti scripts/parity.ts
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { labelMentions, view } from "../src/demo/medicines";
import { analyzeText, parseText, stripLabCodes } from "../src/demo/parse";
import { itemsToLines } from "../src/demo/pdf";
import { check } from "../src/demo/safety";
import type { Country } from "../src/app/lib/country";
import { FEVER_TITLE, FEVER_URL, PREGNANCY_NOTE, SOURCE_TITLE, SOURCE_URL, feverText, generalText, isPregnancyFever, mentionsPregnancy } from "../src/app/lib/pregnancy";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const ref = JSON.parse(readFileSync(path.join(here, "parity-reference.json"), "utf8"));
let pass = 0,
  fail = 0;
const same = (label: string, a: unknown, b: unknown) => {
  if (JSON.stringify(a) === JSON.stringify(b)) pass++;
  else {
    fail++;
    console.log(`DIFF ${label}\n  python: ${JSON.stringify(b)}\n  ts:     ${JSON.stringify(a)}`);
  }
};

async function pdfText(file: string) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(file)), verbosity: 0 }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const c = await doc.getPage(i).then((p) => p.getTextContent());
    const items = (c.items as { str: string; transform: number[]; width: number }[]).map((x) => ({ str: x.str, x: x.transform[4], y: x.transform[5], w: x.width }));
    pages.push(itemsToLines(items).join("\n"));
  }
  return { text: pages.join("\n"), pages };
}

for (const [name, exp] of Object.entries(ref.reports) as [string, { values: unknown[]; issues: string[]; explanations_hi: string[] }][]) {
  const { text, pages } = await pdfText(path.join(root, "data/samples/reports", name));
  const a = analyzeText(text, "en", "pdf-text", pages);
  same(`${name} values`, a.values.map((v) => [v.raw_name, v.name, v.value, v.unit, v.ref?.text ?? null, v.flag]), exp.values);
  same(`${name} issues`, a.issues.map((i) => `${i.code}:${i.test}`).sort(), exp.issues);
  same(`${name} hindi explanations`, analyzeText(text, "hi", "pdf-text", pages).explanations.map((e) => e.text), exp.explanations_hi);
}

// Round 6: ranges printed per sex (data/samples/sex-ranges.json), each synthetic page read as one page.
const sexPages = JSON.parse(readFileSync(path.join(root, "data/samples/sex-ranges.json"), "utf8")).pages as string[];
same("sex-range pages count", sexPages.length, (ref.sex_ranges as unknown[]).length);
sexPages.forEach((p, i) => {
  const rows = parseText(p).values.map((v) => [v.raw_name, v.name, v.value, v.unit, v.ref?.text ?? null, v.flag]);
  same(`sex-range page ${i + 1}`, rows, ref.sex_ranges[i]);
});

// saas-reader-fix: close spelling matches (data/samples/close-match.json); a short word with one letter changed is a
// different test (WBC/RBC, HDL/LDL) and is never matched to it.
const closePages = JSON.parse(readFileSync(path.join(root, "data/samples/close-match.json"), "utf8")).pages as string[];
same("close-match pages count", closePages.length, (ref.close_match as unknown[]).length);
closePages.forEach((p, i) => {
  const rows = parseText(p).values.map((v) => [v.raw_name, v.name, v.value, v.unit, v.ref?.text ?? null, v.flag]);
  same(`close-match page ${i + 1}`, rows, ref.close_match[i]);
});

// rc2 lab-code fix: a lab's own code beside the test name (data/samples/lab-codes.json) is dropped by the same rule
const labCodes = JSON.parse(readFileSync(path.join(root, "data/samples/lab-codes.json"), "utf8")) as { pages: string[]; strip: [string, string][] };
same("lab-codes pages count", labCodes.pages.length, (ref.lab_codes as unknown[]).length);
labCodes.pages.forEach((p, i) => {
  const rows = parseText(p).values.map((v) => [v.raw_name, v.name, v.test_id, v.value, v.unit, v.ref?.text ?? null, v.flag]);
  same(`lab-codes page ${i + 1}`, rows, ref.lab_codes[i]);
});
for (const [n] of labCodes.strip) same(`lab-code strip ${n}`, stripLabCodes(n), ref.lab_code_strip[n]);

for (const [q, exp] of Object.entries(ref.safety)) same(`safety: ${q}`, check(q), exp);

const raw = (n: string) => JSON.parse(readFileSync(path.join(root, "data/cache/medicines", `${n}.json`), "utf8"));
for (const [m, exp] of Object.entries(ref.medicines)) {
  const v = view(m, raw(m), "cache");
  same(`medicine ${m}`, Object.fromEntries(Object.entries(v.sections).map(([k, items]) => [k, items!.map((i) => i.text)])), exp);
}
for (const [a, b, ab, ba] of ref.interactions as [string, string, string[], string[]][]) {
  same(`interaction ${a}+${b}`, [labelMentions(raw(a), b).map((x) => x.text), labelMentions(raw(b), a).map((x) => x.text)], [ab, ba]);
}
// v1.1.1: fixed pregnancy guidance on the device = the server's (backend/medbridge/hosted/pregnancy.py).
const preg = ref.pregnancy as { detect: Record<string, [boolean, boolean]>; texts: Record<string, [string, string]>; note: Record<string, string>; sources: string[][] };
for (const [q, exp] of Object.entries(preg.detect)) same(`pregnancy detect: ${q}`, [mentionsPregnancy(q), isPregnancyFever(q)], exp);
for (const [key, exp] of Object.entries(preg.texts)) {
  const [c, lang] = key.split(":") as [string, "en" | "te" | "hi"];
  const country = (c === "None" ? null : c) as Country | null;
  same(`pregnancy texts ${key}`, [feverText(country, lang), generalText(country, lang)], exp);
}
same("pregnancy note", PREGNANCY_NOTE, preg.note);
same("pregnancy sources", [[SOURCE_TITLE, SOURCE_URL], [FEVER_TITLE, FEVER_URL]], preg.sources);
console.log(`parity: ${pass} checks match, ${fail} differ (${readdirSync(path.join(root, "data/samples/reports")).length} sample files in data/samples/reports)`);
process.exit(fail ? 1 : 0);
