// MedBridge design tokens for the M2 clinical screens (one place; mirrors @theme brand-* in index.css).
export const BRAND = {
  name: "MedBridge",
  tagline: "Powered by RSPRS AI",
  primary: "#800020",
  hover: "#6d001b",
  pressed: "#5a0016",
  accent: "#99334d",
  border: "#e6ccd2",
  blush: "#f5ebed",
  page: "#faf5f6",
  danger: "#a3262a",
  dangerSoft: "#fbeaea",
} as const;

const base = "inline-flex min-h-11 items-center justify-center gap-2 rounded-[12px] px-4 text-[16px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50";
export const bPrimary = `${base} bg-brand-600 text-white hover:bg-brand-700 active:bg-brand-800`;
export const bSecondary = `${base} border-2 border-brand-600 bg-white text-brand-600 hover:bg-brand-100`;
export const bQuiet = `${base} border border-brand-200 bg-white text-ink hover:border-brand-600 hover:text-brand-600`;
export const bDanger = `${base} border-2 border-danger bg-white text-danger hover:bg-danger-soft`;
export const card = "rounded-[16px] border border-brand-200 bg-white p-4 shadow-[0_1px_3px_rgba(128,0,32,0.06)]";
export const chipAi = "inline-flex items-center rounded-full border border-brand-500 bg-brand-100 px-2 py-0.5 text-[13px] font-semibold text-brand-600";
export const input = "min-h-11 w-full rounded-[10px] border border-ink/35 bg-white px-3 text-[16px]";
