// Copies the files the static browser demo fetches into public/demo-data.
import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const out = path.join(root, "frontend/public/demo-data");
rmSync(out, { recursive: true, force: true });
for (const d of ["reports", "medicines", "ocr"]) mkdirSync(path.join(out, d), { recursive: true });
for (const f of readdirSync(path.join(root, "data/samples/reports"))) if (/\.(pdf|png)$/.test(f) && !f.includes("scanned")) cpSync(path.join(root, "data/samples/reports", f), path.join(out, "reports", f));
for (const f of readdirSync(path.join(root, "data/cache/medicines"))) cpSync(path.join(root, "data/cache/medicines", f), path.join(out, "medicines", f));
for (const f of readdirSync(path.join(root, "data/recorded/ocr"))) cpSync(path.join(root, "data/recorded/ocr", f), path.join(out, "ocr", f));
cpSync(path.join(root, "data/recorded/assistant-recorded.json"), path.join(out, "assistant-recorded.json"));
cpSync(path.join(root, "data/topics.json"), path.join(out, "topics.json"));
console.log(`demo data copied to ${path.relative(root, out)}`);

// OCR engine files for tesseract.js, served from this site so reading a photo needs no third-party
// download and the image never leaves the browser.
const ocr = path.join(root, "frontend/public/ocr");
rmSync(ocr, { recursive: true, force: true });
mkdirSync(ocr, { recursive: true });
const nm = path.join(root, "frontend/node_modules");
cpSync(path.join(nm, "tesseract.js/dist/worker.min.js"), path.join(ocr, "worker.min.js"));
for (const f of readdirSync(path.join(nm, "tesseract.js-core"))) if (/-lstm\.(wasm\.js|js|wasm)$/.test(f) && !f.includes("relaxedsimd")) cpSync(path.join(nm, "tesseract.js-core", f), path.join(ocr, f));
cpSync(path.join(nm, "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz"), path.join(ocr, "eng.traineddata.gz"));
console.log("OCR engine copied to frontend/public/ocr");
