// Reads a prescription photo in the browser: decode (with the camera's EXIF rotation), scale to a
// size the reader handles well, grey + contrast stretch, OCR with the self-hosted tesseract.js
// engine, and when the reading is poor, quick tries at 90, 180 and 270 degrees, keeping the
// rotation with the most confident text. The photo is never uploaded anywhere.
import type { Page } from "tesseract.js";
import { loadOcr, recognizeRaw, sniff } from "./extract";
import type { RxLine } from "./meds";
import { BLUR_LIMIT, grayToRgba, isHeic, lineDirection, PROBE_SIDE, RX_MAX_MB, scaleFor, sharpness, stretchContrast, textScore, toGray, type ScoredWord } from "./rxImage";

export type RxErrorCode = "empty" | "too_big" | "unsupported" | "heic" | "damaged" | "ocr_load" | "ocr_failed" | "no_text" | "blurry" | "handwriting" | "no_medicines";
export class RxError extends Error {
  constructor(public code: RxErrorCode, message?: string) {
    super(message ?? code);
  }
}

export type RxStage = "reading" | "loading_ocr" | "ocr" | "rotating";
export type RxRead = {
  lines: RxLine[];
  text: string;
  /** Mean confidence of the words of three or more letters (0-100). */
  confidence: number;
  /** Confident words of three or more letters. */
  goodWords: number;
  rotation: 0 | 90 | 180 | 270;
  sharpness: number;
  blurred: boolean;
  ms: number;
  size: { w: number; h: number };
};

type Source = { width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; close: () => void };

async function decode(file: Blob): Promise<Source> {
  if (typeof createImageBitmap === "function") {
    try {
      // "from-image" applies the EXIF orientation a phone camera writes (the default in current browsers)
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { width: bmp.width, height: bmp.height, draw: (c, w, h) => c.drawImage(bmp, 0, 0, w, h), close: () => bmp.close() };
    } catch {
      /* fall back to an <img> below */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return { width: img.naturalWidth, height: img.naturalHeight, draw: (c, w, h) => c.drawImage(img, 0, 0, w, h), close: () => URL.revokeObjectURL(url) };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

/** Draws the photo at `scale`, rotated by `rot` degrees, in grey with stretched contrast. */
function prepare(src: Source, scale: number, rot: 0 | 90 | 180 | 270): { canvas: HTMLCanvasElement; gray: Uint8ClampedArray } {
  const w = Math.max(1, Math.round(src.width * scale));
  const h = Math.max(1, Math.round(src.height * scale));
  const side = rot === 90 || rot === 270;
  const canvas = document.createElement("canvas");
  canvas.width = side ? h : w;
  canvas.height = side ? w : h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((rot * Math.PI) / 180);
  ctx.translate(-w / 2, -h / 2);
  src.draw(ctx, w, h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const id = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const gray = stretchContrast(toGray(id.data));
  grayToRgba(gray, id.data);
  ctx.putImageData(id, 0, 0);
  return { canvas, gray };
}

function words(p: Page): ScoredWord[] {
  const out: ScoredWord[] = [];
  for (const b of p.blocks ?? []) for (const para of b.paragraphs) for (const l of para.lines) for (const w of l.words) out.push({ text: w.text, confidence: w.confidence });
  return out;
}
function lines(p: Page): RxLine[] {
  const out: RxLine[] = [];
  for (const b of p.blocks ?? []) for (const para of b.paragraphs) for (const l of para.lines) out.push({ text: l.text, words: l.words.map((w) => ({ text: w.text, confidence: w.confidence })) });
  return out;
}

/** Checks the file, then reads it. Throws RxError with a code the page translates. */
export async function readPrescriptionPhoto(file: File, onStage?: (s: RxStage, pct?: number) => void): Promise<RxRead> {
  const t0 = performance.now();
  if (file.size === 0) throw new RxError("empty");
  if (file.size > RX_MAX_MB * 1024 * 1024) throw new RxError("too_big");
  onStage?.("reading");
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  if (isHeic(head)) throw new RxError("heic");
  const kind = sniff(head);
  if (kind !== "png" && kind !== "jpeg" && kind !== "webp") throw new RxError("unsupported");
  let src: Source;
  try {
    src = await decode(file);
  } catch (e) {
    throw new RxError("damaged", String(e));
  }
  try {
    if (src.width < 20 || src.height < 20) throw new RxError("no_text");
    const scale = scaleFor(src.width, src.height);
    const probeScale = PROBE_SIDE / Math.max(src.width, src.height);
    const sharpProbe = prepare(src, probeScale, 0);
    const sharp = Math.round(sharpness(sharpProbe.gray, sharpProbe.canvas.width, sharpProbe.canvas.height));

    let worker;
    try {
      worker = await loadOcr((s) => onStage?.(s));
    } catch (e) {
      throw new RxError("ocr_load", String(e));
    }
    const run = async (canvas: HTMLCanvasElement, stage: RxStage) => {
      try {
        return await recognizeRaw(worker, canvas, (s, pct) => onStage?.(s === "ocr" ? stage : s, pct));
      } catch (e) {
        throw new RxError("ocr_failed", String(e));
      }
    };

    const direction = lineDirection(sharpProbe.gray, sharpProbe.canvas.width, sharpProbe.canvas.height);
    const poor = (x: { good: number; mean: number }) => x.good < 6 || x.mean < 70;
    const probeIsFull = probeScale >= scale * 0.8;

    let rotation: RxRead["rotation"] = 0;
    let page: Page | null = null;
    let sc = { score: 0, good: 0, mean: 0 };
    // Upright, or not clearly sideways: read it as it is first.
    if (direction !== "vertical") {
      page = await run(prepare(src, scale, 0).canvas, "ocr");
      sc = textScore(words(page));
    }
    // A sideways photo, or a poor reading that may be upside down: quick tries at the other rotations.
    if (!page || poor(sc)) {
      const tries: RxRead["rotation"][] = direction === "vertical" ? [90, 270] : direction === "horizontal" ? [180] : [90, 270, 180];
      let best: { rot: RxRead["rotation"]; page: Page; s: ReturnType<typeof textScore> } | null = null;
      for (const rot of tries) {
        const p = await run(prepare(src, Math.min(scale, probeScale), rot).canvas, "rotating");
        const s = textScore(words(p));
        if (!best || s.score > best.s.score) best = { rot, page: p, s };
      }
      if (best && best.s.good >= 3 && (!page || best.s.score > sc.score * 1.3)) {
        rotation = best.rot;
        page = probeIsFull ? best.page : await run(prepare(src, scale, rotation).canvas, "ocr");
        sc = textScore(words(page));
      } else if (!page) {
        // it looked sideways but neither side read: read it as it is after all
        page = await run(prepare(src, scale, 0).canvas, "ocr");
        sc = textScore(words(page));
      }
    }
    return {
      lines: lines(page),
      text: page.text,
      confidence: sc.mean,
      goodWords: sc.good,
      rotation,
      sharpness: sharp,
      blurred: sharp >= 0 && sharp < BLUR_LIMIT,
      ms: Math.round(performance.now() - t0),
      size: { w: src.width, h: src.height },
    };
  } finally {
    src.close();
  }
}

/** Why no medicine came out of a reading, for the message the person sees. */
export function noMedicineReason(r: Pick<RxRead, "goodWords" | "confidence" | "blurred">): RxErrorCode {
  if (r.goodWords < 3) return r.blurred ? "blurry" : "no_text";
  if (r.confidence < 60) return "handwriting";
  return "no_medicines";
}
