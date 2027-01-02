// WS6 realistic set: read each image with the same self-hosted tesseract.js engine and settings the device uses
// (frontend/src/app/lib/extract.ts ocrImage: eng, rotateAuto, per-line lowest number-word confidence). Skips images
// already read (--force reads them again). Each number line also keeps its words with their own confidences
// (numberWords), as ocrImage passes them to draftFromText since the per-word change (2027-01-01).
// Each line with no digit keeps its own line confidence (textLineConfidence), as ocrImage passes it so narrative and
// pathology sections read from a photo carry a confidence (WS6 part 2, 2027-01-02).
// --refresh reads again only images whose saved read has no numberWords or textLineConfidence yet; --limit=N stops after N images, so a
// long set is read in small sequential batches (the sandbox disk is RAM-backed).
// Usage: cd frontend && node ../scripts/docintel/ocr_realistic.mjs <IMG_DIR> [realistic|realistic-ho|realistic-fh] [--force|--refresh] [--limit=N]
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const T = createRequire(join(process.cwd(), "package.json"))("tesseract.js");

const IMG = process.argv[2];
const FORCE = process.argv.includes("--force");
const REFRESH = process.argv.includes("--refresh");
const LIMIT = Number((process.argv.find((x) => x.startsWith("--limit=")) ?? "--limit=0").slice(8)) || Infinity;
let done = 0;
const OUT = join(import.meta.dirname, "..", "..", "data", "samples", "docintel", process.argv[3] && !process.argv[3].startsWith("--") ? process.argv[3] : "realistic", "ocr");
mkdirSync(OUT, { recursive: true });
const w = await T.createWorker("eng", 1, { langPath: join(process.cwd(), "public", "ocr"), cachePath: "/tmp/tesscache" });
await w.setParameters({ debug_file: "/dev/null" }); // as the device (extract.ts getOcr)
for (const f of readdirSync(IMG).sort()) {
  const out = join(OUT, `${f}.json`);
  if (existsSync(out) && !FORCE && !(REFRESH && !("textLineConfidence" in JSON.parse(readFileSync(out, "utf8"))))) continue;
  if (done++ >= LIMIT) break;
  const { data } = await w.recognize(join(IMG, f), { rotateAuto: true }, { text: true, blocks: true });
  const lines = [];
  const words = [];
  const textLines = [];
  for (const b of data.blocks ?? [])
    for (const p of b.paragraphs)
      for (const l of p.lines) {
        const nums = l.words.filter((x) => /\d/.test(x.text));
        if (nums.length) {
          lines.push([l.text, Math.min(...nums.map((x) => x.confidence))]);
          words.push([l.text, nums.map((x) => [x.text, Math.round(x.confidence * 10) / 10])]);
        } else if (/[A-Za-z]/.test(l.text)) textLines.push([l.text, Math.round(l.confidence * 10) / 10]);
      }
  writeFileSync(out, JSON.stringify({ image: f, engine: "tesseract.js eng rotateAuto", confidence: data.confidence, text: data.text, numberLineConfidence: lines, numberWords: words, textLineConfidence: textLines }, null, 1) + "\n");
  console.log(f, Math.round(data.confidence));
}
await w.terminate();
