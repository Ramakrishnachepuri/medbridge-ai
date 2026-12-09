import { describe, expect, it } from "vitest";
import { isHeic, lineDirection, scaleFor, sharpness, stretchContrast, textScore, toGray } from "./rxImage";

function page(w: number, h: number, blur: number): Uint8ClampedArray {
  // white page with dark vertical strokes; "blur" softens the edges over that many pixels
  const g = new Uint8ClampedArray(w * h).fill(255);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const d = Math.abs((x % 12) - 3);
      g[y * w + x] = blur ? Math.min(255, 255 * Math.min(1, d / (blur + 1))) : d < 2 ? 0 : 255;
    }
  return g;
}

describe("photo preparation", () => {
  it("scales phone photos down and small screenshots up", () => {
    expect(scaleFor(4000, 3000)).toBe(0.5);
    expect(scaleFor(3000, 4000)).toBe(0.5);
    expect(scaleFor(1600, 900)).toBe(1);
    expect(scaleFor(600, 400)).toBe(2);
    expect(scaleFor(100, 50)).toBe(2.5);
  });
  it("greys and stretches a low contrast image to full range", () => {
    const rgba = new Uint8ClampedArray([180, 180, 180, 255, 200, 200, 200, 255, 220, 220, 220, 255, 220, 220, 220, 255]);
    const g = toGray(rgba);
    expect([...g]).toEqual([180, 200, 220, 220]);
    const s = stretchContrast(g);
    expect(s[0]).toBe(0);
    expect(s[3]).toBe(255);
    expect([...stretchContrast(new Uint8ClampedArray(10).fill(128))]).toEqual(Array(10).fill(128));
  });
  it("tells sharp from blurred, and blank from blurred", () => {
    const sharp = sharpness(page(200, 200, 0), 200, 200);
    const soft = sharpness(page(200, 200, 6), 200, 200);
    expect(sharp).toBeGreaterThan(soft * 5);
    expect(sharpness(new Uint8ClampedArray(200 * 200).fill(255), 200, 200)).toBe(-1);
  });
  it("scores real words by confidence", () => {
    expect(textScore([{ text: "Metformin", confidence: 90 }, { text: "~~", confidence: 99 }, { text: "abc", confidence: 40 }])).toEqual({ score: 90, good: 1, mean: 65 });
  });
  it("recognises HEIC photos", () => {
    const head = new Uint8Array([0, 0, 0, 24, ...[..."ftypheic"].map((c) => c.charCodeAt(0))]);
    expect(isHeic(head)).toBe(true);
    expect(isHeic(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(false);
  });
});

describe("line direction", () => {
  // three dark "text lines" across a white page, then the same page turned sideways
  const w = 120, h = 90;
  const flat = new Uint8ClampedArray(w * h).fill(255);
  for (const top of [10, 40, 70]) for (let y = top; y < top + 8; y++) for (let x = 5; x < 115; x++) if (x % 7) flat[y * w + x] = 0;
  const side = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) side[x * h + (h - 1 - y)] = flat[y * w + x];
  it("finds horizontal lines, sideways lines, and gives up on a blank page", () => {
    expect(lineDirection(flat, w, h)).toBe("horizontal");
    expect(lineDirection(side, h, w)).toBe("vertical");
    expect(lineDirection(new Uint8ClampedArray(w * h).fill(255), w, h)).toBe("unknown");
  });
});
