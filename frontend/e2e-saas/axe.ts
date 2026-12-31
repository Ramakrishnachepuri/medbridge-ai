// axe-core inside the page (wire-ux 11.14). The same run P5.T used for Which Doctor and Voice
// (saas-p5t-a11y-language.spec.ts): WCAG 2.0 and 2.1 A and AA rules, violations only. The build's CSP meta tag
// refuses an injected script, so a spec that uses this sets test.use({ bypassCSP: true }).
import { createRequire } from "node:module";
import type { Page } from "@playwright/test";

const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");

export interface AxeViolation {
  id: string;
  impact: string | null;
  targets: string[];
}

/** Every WCAG 2.0/2.1 A and AA violation axe finds on the whole document (on and off screen). */
export async function axeViolations(page: Page): Promise<AxeViolation[]> {
  if (!(await page.evaluate(() => "axe" in window))) await page.addScriptTag({ path: AXE });
  return page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run: (c: Document, o: object) => Promise<{ violations: { id: string; impact: string | null; nodes: { target: unknown[] }[] }[] }> } }).axe;
    const r = await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] }, resultTypes: ["violations"] });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, targets: v.nodes.slice(0, 3).map((n) => JSON.stringify(n.target)) }));
  });
}

/** The serious and critical ones, one line each (P5.T's check). */
export async function axeSerious(page: Page): Promise<string[]> {
  return (await axeViolations(page)).filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.impact} ${v.id}: ${v.targets.join(" ")}`);
}
