// M7 own accessibility and copy checks (no axe, no network): run inside the page on what is on screen.
import type { Page } from "@playwright/test";

export interface A11yProblem {
  kind: "no-name" | "contrast" | "image";
  what: string;
}

/** Visible text of the workspace, without the small technical names shown to the MedBridge team only. */
export function screenText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const tech = Array.from(document.querySelectorAll<HTMLElement>("[data-tech]"));
    const before = tech.map((e) => e.style.display);
    tech.forEach((e) => (e.style.display = "none"));
    const text = document.body.innerText || "";
    tech.forEach((e, i) => (e.style.display = before[i]));
    return text;
  });
}

/** Controls without an accessible name, text below WCAG AA contrast, and any image on screen. */
export function a11yProblems(page: Page): Promise<A11yProblem[]> {
  return page.evaluate(() => {
    const out: { kind: "no-name" | "contrast" | "image"; what: string }[] = [];
    const visible = (e: Element) => {
      // checkVisibility also hides what sits in a closed <details> (the add-report and invite forms)
      if (typeof e.checkVisibility === "function" && !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
      const r = (e as HTMLElement).getBoundingClientRect();
      const s = getComputedStyle(e);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0;
    };
    const label = (e: Element) => (e.getAttribute("data-testid") ?? e.tagName.toLowerCase()) + (e.id ? `#${e.id}` : "");
    const nameOf = (e: HTMLElement): string => {
      const al = e.getAttribute("aria-label");
      if (al?.trim()) return al;
      const lb = e.getAttribute("aria-labelledby");
      if (lb) return lb.split(/\s+/).map((id) => document.getElementById(id)?.innerText ?? "").join(" ");
      if (e instanceof HTMLInputElement || e instanceof HTMLSelectElement || e instanceof HTMLTextAreaElement) {
        if (e.labels && e.labels.length) return Array.from(e.labels).map((l) => l.innerText).join(" ");
        if (e.closest("label")) return (e.closest("label") as HTMLElement).innerText;
        return e.getAttribute("title") ?? e.getAttribute("placeholder") ?? "";
      }
      return (e.innerText || e.getAttribute("title") || "").trim();
    };
    for (const e of Array.from(document.querySelectorAll<HTMLElement>("button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab]"))) {
      if (!visible(e)) continue;
      if (!nameOf(e).trim()) out.push({ kind: "no-name", what: label(e) });
    }
    for (const img of Array.from(document.querySelectorAll("img, picture, video"))) if (visible(img)) out.push({ kind: "image", what: label(img) });
    // contrast of every visible text node's element against its first opaque background
    const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
    const lum = ([r, g, b]: number[]) => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const bgOf = (e: Element | null): number[] => {
      for (let x = e; x; x = x.parentElement) {
        const c = rgb(getComputedStyle(x).backgroundColor);
        if (c.length >= 3 && (c.length < 4 || c[3] >= 0.95)) return c.slice(0, 3);
      }
      return [255, 255, 255];
    };
    const seen = new Set<Element>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || seen.has(el) || !n.textContent?.trim() || !visible(el)) continue;
      seen.add(el);
      if (el.closest("[disabled], [aria-disabled=true], option, select")) continue; // disabled controls are exempt (WCAG 1.4.3)
      const s = getComputedStyle(el);
      const fg = rgb(s.color);
      if (fg.length >= 4 && fg[3] < 0.95) continue;
      const bg = bgOf(el);
      const [a, b] = [lum(fg.slice(0, 3)), lum(bg)].sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05);
      const px = parseFloat(s.fontSize);
      const large = px >= 24 || (px >= 18.66 && Number(s.fontWeight) >= 700);
      if (ratio < (large ? 3 : 4.5)) out.push({ kind: "contrast", what: `${label(el.closest("[data-testid]") ?? el)}: "${n.textContent.trim().slice(0, 40)}" ${ratio.toFixed(2)}:1` });
    }
    return out;
  });
}

/** The focused element after one Tab press shows a visible focus ring (outline or box-shadow). */
export function focusRing(page: Page): Promise<{ what: string; ring: boolean }> {
  return page.evaluate(() => {
    const e = document.activeElement as HTMLElement | null;
    if (!e || e === document.body) return { what: "body", ring: false };
    const s = getComputedStyle(e);
    const ring = (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) || (s.boxShadow !== "none" && s.boxShadow !== "");
    return { what: e.getAttribute("data-testid") ?? e.tagName, ring };
  });
}
