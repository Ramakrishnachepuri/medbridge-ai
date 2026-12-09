// Pixel helpers for reading a prescription photo in the browser. Pure functions on pixel arrays so
// they can be unit tested; the canvas glue is in rxOcr.ts. Nothing here leaves the device.

/** Longest side the photo is read at. A 12 MP phone photo is scaled down to this before OCR. */
export const MAX_SIDE = 2000;
/** Small screenshots are scaled up to at least this, so letters are tall enough for the reader. */
export const MIN_SIDE = 1200;
/** Longest side used for the quick tries at other rotations. */
export const PROBE_SIDE = 1000;
/** Photos larger than this are refused before decoding (phone photos are usually 2 to 8 MB). */
export const RX_MAX_MB = 25;

/** Scale for drawing a w x h image: down to MAX_SIDE, up (at most 2.5x) to MIN_SIDE. */
export function scaleFor(w: number, h: number, max = MAX_SIDE, min = MIN_SIDE): number {
  const long = Math.max(w, h);
  if (long > max) return max / long;
  if (long < min) return Math.min(2.5, min / long);
  return 1;
}

/** RGBA to one grey byte per pixel (Rec. 601 luma). */
export function toGray(rgba: Uint8ClampedArray): Uint8ClampedArray {
  const g = new Uint8ClampedArray(rgba.length / 4);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = (rgba[i] * 299 + rgba[i + 1] * 587 + rgba[i + 2] * 114) / 1000;
  return g;
}

/**
 * Stretches the grey levels so the 2nd percentile becomes black and the 98th white. Faint, grey or
 * low contrast photos get dark letters on a light page. Very flat images (a blank page) are left alone.
 */
export function stretchContrast(g: Uint8ClampedArray): Uint8ClampedArray {
  const hist = new Uint32Array(256);
  for (const v of g) hist[v]++;
  const at = (p: number) => {
    const target = g.length * p;
    let acc = 0;
    for (let v = 0; v < 256; v++) if ((acc += hist[v]) >= target) return v;
    return 255;
  };
  const lo = at(0.02);
  const hi = at(0.98);
  if (hi - lo < 8) return g;
  const out = new Uint8ClampedArray(g.length);
  const k = 255 / (hi - lo);
  for (let i = 0; i < g.length; i++) out[i] = (g[i] - lo) * k;
  return out;
}

/** Grey back to RGBA for a canvas. */
export function grayToRgba(g: Uint8ClampedArray, out: Uint8ClampedArray): Uint8ClampedArray {
  for (let i = 0, j = 0; i < g.length; i++, j += 4) {
    out[j] = out[j + 1] = out[j + 2] = g[i];
    out[j + 3] = 255;
  }
  return out;
}

/**
 * Sharpness: the median variance of the Laplacian over 32 x 32 tiles that hold ink (dark and light
 * pixels side by side). Low values mean the letters are smeared. Blank areas are left out, so a
 * mostly empty photo is not called blurred. Returns -1 when fewer than three tiles hold any ink.
 */
export function sharpness(g: Uint8ClampedArray, w: number, h: number, tile = 32): number {
  const vars: number[] = [];
  for (let ty = 1; ty + tile < h; ty += tile)
    for (let tx = 1; tx + tile < w; tx += tile) {
      let lo = 255, hi = 0, n = 0, sum = 0, sum2 = 0;
      for (let y = ty; y < ty + tile; y++)
        for (let x = tx; x < tx + tile; x++) {
          const i = y * w + x;
          const v = g[i];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
          const l = g[i - w] + g[i + w] + g[i - 1] + g[i + 1] - 4 * v;
          n++;
          sum += l;
          sum2 += l * l;
        }
      if (hi - lo < 80) continue;
      const mean = sum / n;
      vars.push(sum2 / n - mean * mean);
    }
  if (vars.length < 3) return -1;
  vars.sort((a, b) => a - b);
  return vars[Math.floor(vars.length / 2)];
}

/** Below this sharpness (measured at PROBE_SIDE), a photo with no readable text is called blurred. */
export const BLUR_LIMIT = 200;

export type ScoredWord = { text: string; confidence: number };
/** How much real text a reading found: confident words of three or more letters, weighted by confidence. */
export function textScore(words: ScoredWord[]): { score: number; good: number; mean: number } {
  const real = words.filter((w) => /[a-z]{3,}/i.test(w.text));
  const good = real.filter((w) => w.confidence >= 60);
  const mean = real.length ? real.reduce((a, w) => a + w.confidence, 0) / real.length : 0;
  return { score: good.reduce((a, w) => a + w.confidence, 0), good: good.length, mean: Math.round(mean) };
}

/** HEIC/HEIF photos (iPhone camera format) start with an ftyp box naming a HEIF brand. */
export function isHeic(head: Uint8Array): boolean {
  if (head.length < 12) return false;
  const box = String.fromCharCode(...head.slice(4, 8));
  const brand = String.fromCharCode(...head.slice(8, 12));
  return box === "ftyp" && /^(heic|heix|heim|heis|hevc|hevx|mif1|msf1)$/.test(brand);
}

/**
 * Which way the lines of text run, from how unevenly ink is spread over rows and over columns.
 * Printed lines leave empty rows between them, so rows vary much more than columns when the text is
 * horizontal, and the other way round when the photo is sideways. "unknown" when it is not clear.
 */
export function lineDirection(g: Uint8ClampedArray, w: number, h: number): "horizontal" | "vertical" | "unknown" {
  const rows = new Float64Array(h);
  const cols = new Float64Array(w);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (g[y * w + x] < 128) {
        rows[y]++;
        cols[x]++;
      }
  const cv2 = (p: Float64Array) => {
    let m = 0;
    for (const v of p) m += v;
    m /= p.length || 1;
    if (!m) return 0;
    let s = 0;
    for (const v of p) s += (v - m) * (v - m);
    return s / p.length / (m * m);
  };
  const r = cv2(rows), c = cv2(cols);
  if (!r && !c) return "unknown";
  if (r > 1.5 * c) return "horizontal";
  if (c > 1.5 * r) return "vertical";
  return "unknown";
}
