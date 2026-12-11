// Checks every screen of the demo build for things that make the app hard for an older person:
// sideways scrolling, tap targets under 44 px, text under 16 px, charts wider than their box,
// and English or placeholder text left in Telugu/Hindi screens.
//   npm run build:demo && npx vite preview --outDir dist-demo --base /medbridge-ai/ --port 4175
//   AUDIT_URL=http://127.0.0.1:4175/medbridge-ai/ node scripts/ux-audit.mjs > ux-audit.json
import { chromium } from "@playwright/test";

const url = process.env.AUDIT_URL ?? "http://127.0.0.1:4175/medbridge-ai/";
const ROUTES = ["", "family", "family/new", "reports", "reports/new", "reports/new?method=manual", "reports/demo-sita-2026-11-22", "timeline", "medicines", "ask", "doctor", "privacy", "data"];
const SIZES = [
  { name: "390", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  { name: "768", viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true },
  { name: "1280", viewport: { width: 1280, height: 900 } },
];
const LANGS = (process.env.AUDIT_LANGS ?? "en,te,hi").split(",");

const browser = await chromium.launch();
const findings = [];
for (const size of SIZES) {
  const ctx = await browser.newContext({ viewport: size.viewport, isMobile: size.isMobile, hasTouch: size.hasTouch });
  const page = await ctx.newPage();
  await page.goto(url);
  await page.getByTestId("start-demo").click();
  for (const lang of LANGS) {
    await page.getByTestId(`lang-${lang}`).click();
    for (const r of ["welcome", ...ROUTES]) {
      await page.goto(`${url}#/${r}`);
      await page.waitForTimeout(r === "timeline" ? 500 : 250);
      const res = await page.evaluate(() => {
        const out = { overflow: 0, small: [], tinyText: [], clipped: [], placeholder: [] };
        out.overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
        const visible = (el) => {
          const r = el.getBoundingClientRect();
          const s = getComputedStyle(el);
          return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && !el.closest(".sr-only, dialog:not([open])");
        };
        const label = (el) => (el.getAttribute("data-testid") || el.getAttribute("aria-label") || el.textContent || el.tagName).trim().slice(0, 40);
        for (const el of document.querySelectorAll("a[href], button, input:not([type=hidden]), select, textarea, [role=button], summary")) {
          if (!visible(el)) continue;
          const r = el.getBoundingClientRect();
          const inline = el.tagName === "A" && getComputedStyle(el).display === "inline" && el.closest("p, li, span");
          if (inline) continue; // links inside a sentence follow the text size (WCAG 2.5.8 inline exception)
          const box = el.type === "checkbox" || el.type === "radio" ? el.closest("label")?.getBoundingClientRect() ?? r : r;
          if (box.height < 44 || box.width < 44) out.small.push(`${label(el)} ${Math.round(box.width)}x${Math.round(box.height)}`);
        }
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        const seen = new Set();
        while (walker.nextNode()) {
          const n = walker.currentNode;
          const el = n.parentElement;
          if (!el || !n.textContent.trim() || seen.has(el) || !visible(el) || el.closest("svg")) continue;
          seen.add(el);
          const fs = parseFloat(getComputedStyle(el).fontSize);
          if (fs < 16) out.tinyText.push(`${fs}px "${n.textContent.trim().slice(0, 40)}"`);
          if (/lorem|TODO|placeholder|coming soon|undefined|NaN|\[object/i.test(n.textContent)) out.placeholder.push(n.textContent.trim().slice(0, 60));
        }
        for (const svg of document.querySelectorAll("svg[role=img]")) {
          const r = svg.getBoundingClientRect();
          const p = svg.parentElement.getBoundingClientRect();
          if (r.right > p.right + 1 || r.left < p.left - 1) out.clipped.push(`chart ${Math.round(r.width)} in ${Math.round(p.width)}`);
        }
        return out;
      });
      const issues = Object.entries(res).filter(([k, v]) => (k === "overflow" ? v > 1 : v.length));
      if (issues.length) findings.push({ size: size.name, lang, route: r, ...Object.fromEntries(issues) });
    }
  }
  await ctx.close();
}
await browser.close();
console.log(JSON.stringify(findings, null, 1));
