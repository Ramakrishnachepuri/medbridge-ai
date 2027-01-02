// WS6 realistic set: read each image with the same self-hosted tesseract.js engine and settings the device uses
// (frontend/src/app/lib/extract.ts ocrImage: eng, rotateAuto, per-line lowest number-word confidence). Skips images
// already read. Usage: cd frontend && node ../scripts/docintel/ocr_realistic.mjs <IMG_DIR> [realistic|realistic-ho]
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const T = createRequire(join(process.cwd(), "package.json"))("tesseract.js");

const IMG = process.argv[2];
const OUT = join(import.meta.dirname, "..", "..", "data", "samples", "docintel", process.argv[3] ?? "realistic", "ocr");
const w = await T.createWorker("eng", 1, { langPath: join(process.cwd(), "public", "ocr"), cachePath: "/tmp/tesscache" });
for (const f of readdirSync(IMG).sort()) {
  const out = join(OUT, `${f}.json`);
  if (existsSync(out)) continue;
  const { data } = await w.recognize(join(IMG, f), { rotateAuto: true }, { text: true, blocks: true });
  const lines = [];
  for (const b of data.blocks ?? [])
    for (const p of b.paragraphs)
      for (const l of p.lines) {
        const nums = l.words.filter((x) => /\d/.test(x.text));
        if (nums.length) lines.push([l.text, Math.min(...nums.map((x) => x.confidence))]);
      }
  writeFileSync(out, JSON.stringify({ image: f, engine: "tesseract.js eng rotateAuto", confidence: data.confidence, text: data.text, numberLineConfidence: lines }, null, 1) + "\n");
  console.log(f, Math.round(data.confidence));
}
await w.terminate();
