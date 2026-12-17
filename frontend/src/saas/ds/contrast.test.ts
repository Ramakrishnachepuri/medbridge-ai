// M10 Phase 4 (a11y): every text and background pair the redesign's design tokens use (ds/tokens.ts) meets
// WCAG 2.1 AA for normal text (4.5:1), so every screen built from them (the five workspaces, sign-in and
// landing) starts from readable colours. The e2e check (e2e-saas/a11y.ts) measures what is drawn.
import { describe, expect, it } from "vitest";
import { BTN, COLOR, INPUT } from "./tokens";

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lum = (hex: string) => {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const WHITE = "#ffffff";

describe("design token contrast (WCAG 2.1 AA, 4.5:1 for normal text)", () => {
  const pairs: [string, string, string][] = [
    ["white text on the burgundy bar and primary button", WHITE, COLOR.burgundy],
    ["white text on the pressed burgundy", WHITE, COLOR.burgundyDark],
    ["burgundy text and links on white", COLOR.burgundy, WHITE],
    ["burgundy text on the selected tint", COLOR.burgundy, COLOR.tint],
    ["burgundy text on the soft page background", COLOR.burgundy, COLOR.soft],
    ["ink on white", COLOR.ink, WHITE],
    ["ink on the soft page background", COLOR.ink, COLOR.soft],
    ["muted text on white", COLOR.muted, WHITE],
    ["muted text on the soft page background", COLOR.muted, COLOR.soft],
    ["muted text on the selected tint", COLOR.muted, COLOR.tint],
    ["success text on its background", COLOR.ok, COLOR.okBg],
    ["warning text on its background", COLOR.warn, COLOR.warnBg],
  ];
  for (const [what, fg, bg] of pairs) {
    it(`${what}: at least 4.5:1`, () => {
      expect(ratio(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("the button and field classes use those token colours (no lighter text colour slipped in)", () => {
    expect(BTN.primary).toContain(`bg-[${COLOR.burgundy}]`);
    expect(BTN.primary).toContain("text-white");
    expect(BTN.secondary).toContain(`text-[${COLOR.burgundy}]`);
    expect(BTN.plain).toContain(`text-[${COLOR.ink}]`);
    expect(INPUT).toContain(`text-[${COLOR.ink}]`);
  });

  it("the field placeholder grey is readable on white (4.5:1; it was #8a8589, 3.62:1, before M10 Phase 4)", () => {
    const ph = /placeholder:text-\[(#[0-9a-f]{6})\]/i.exec(INPUT)?.[1];
    expect(ph).toBeTruthy();
    expect(ratio(ph!, WHITE)).toBeGreaterThanOrEqual(4.5);
  });
});
