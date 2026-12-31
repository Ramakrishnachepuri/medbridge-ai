// UAT QA D3: the height of the sticky top stack (review banner + offline banner) as the CSS variable --mb-top,
// read by the sticky desktop menu so it starts below the stack.
export const TOP_VAR = "--mb-top";

export function publishTop(h: number) {
  document.documentElement.style.setProperty(TOP_VAR, `${Math.max(0, Math.round(h))}px`);
}
