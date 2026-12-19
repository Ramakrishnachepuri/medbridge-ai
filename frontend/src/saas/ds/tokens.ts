// M10 Phase 2a: the redesign's design tokens (m10/redesign/src/mockups.css, owner approval 2026-12-16).
// One burgundy (#800020) and white; everything else is a neutral or a status colour. Components read
// the class strings below, so the five workspaces share one look. The Tailwind theme already carries the
// brand scale (index.css: brand-600 = #800020); these names map the mockup variables onto it.

export const COLOR = Object.freeze({
  burgundy: "#800020", // --b, brand-600
  burgundyDark: "#62001a", // --b2 (pressed, hover)
  tint: "#f8edf0", // --bt (selected nav item, tile icon background)
  ink: "#1f1f22",
  muted: "#5f6166",
  line: "#e4dfe1",
  ok: "#1d6b3a",
  okBg: "#e8f4ec",
  warn: "#8a5300",
  warnBg: "#fff4e0",
  soft: "#faf7f8", // auth page background on tablet and desktop
} as const);

/** Minimum touch target (px) for every control: 44 or more (owner acceptance: simple for elderly). */
export const TOUCH = 44;

/** Breakpoints of the mockups: phone below 760 px, tablet 760 to 1199 px, desktop 1200 px and up. */
export const BREAK = Object.freeze({ tablet: 760, desktop: 1200 } as const);

/** Phone bottom bar height (px) and the most items it ever shows (O8: five in every workspace). */
export const BOTTOM_BAR_H = 66;
export const BOTTOM_BAR_MAX = 5;

const focus = "outline-none focus-visible:ring-2 focus-visible:ring-[#800020] focus-visible:ring-offset-2";
const base = `inline-flex max-w-full items-center justify-center gap-2 rounded-[12px] py-1.5 text-center font-semibold leading-snug disabled:cursor-not-allowed disabled:opacity-60 ${focus}`;

/** Button looks of the mockups (.btn, .btn.sec, .btn.ghost, .btn.plain), plus danger for deletes. */
export const BTN = Object.freeze({
  primary: `${base} min-h-12 border-[1.5px] border-[#800020] bg-[#800020] px-5 text-[16px] text-white hover:bg-[#62001a]`,
  secondary: `${base} min-h-12 border-[1.5px] border-[#800020] bg-white px-5 text-[16px] text-[#800020] hover:bg-[#f8edf0]`,
  ghost: `${base} min-h-12 border-[1.5px] border-transparent bg-transparent px-2 text-[16px] text-[#800020] hover:bg-[#f8edf0]`,
  plain: `${base} min-h-12 border border-[#cfc8ca] bg-white px-5 text-[16px] text-[#1f1f22] hover:border-[#800020]`,
  danger: `${base} min-h-12 border-[1.5px] border-[#a3262a] bg-[#a3262a] px-5 text-[16px] text-white hover:bg-[#861f22]`,
} as const);
export type BtnKind = keyof typeof BTN;
/** The small size (.btn.bs): still 44 px tall for touch. */
export const BTN_SMALL = "min-h-11 px-3.5 text-[14px] rounded-[10px]";

export const CARD = "rounded-[14px] border border-[#e4dfe1] bg-white";
export const ROW = `flex w-full min-w-0 items-center gap-3 rounded-[12px] border border-[#e4dfe1] bg-white px-3.5 py-[13px] text-left text-[#1f1f22] ${focus}`;
export const INPUT = "min-h-12 w-full rounded-[12px] border border-[#cdc6c9] bg-white px-3.5 py-2.5 text-[16px] text-[#1f1f22] placeholder:text-[#706b70] focus:border-[#800020] focus:outline-none focus:ring-1 focus:ring-[#800020]";
export const INPUT_ERR = "border-[#800020] ring-1 ring-[#800020]";
export const LABEL = "mb-1.5 block text-[14px] font-semibold text-[#38363a]";
export const HINT = "mt-1.5 text-[14px] text-[#5f6166]";
export const LINK = `font-semibold text-[#800020] underline-offset-2 hover:underline ${focus} rounded-[4px]`;
export const FOCUS = focus;
