// MedBridge PRODUCTION rehearsal, LOCAL ONLY: real browsers open the production web build served with
// render.production.yaml's headers (scripts/prod/local_render_site.py) and must draw every workspace page with
// NO Content-Security-Policy or Permissions-Policy violation and no page error. Proves the added CSP header
// (frame-ancestors 'none'; object-src 'none'; base-uri 'self'), COOP and Permissions-Policy camera=(self) do
// not break the app. Synthetic, read-only (no sign-in).
//   node scripts/prod/headers-smoke.mjs https://127.0.0.1:8752 OUT.json
// ignoreHTTPSErrors is used for the throwaway local certificate only (127.0.0.1); never for a real site.
import fs from "node:fs";
import { createRequire } from "node:module";

// Playwright is resolved from the frontend's own node_modules (run with the frontend folder as the working directory).
const { chromium, firefox, devices } = createRequire(`${process.cwd()}/package.json`)("@playwright/test");

const [base, out] = process.argv.slice(2);
if (!/^https:\/\/127\.0\.0\.1:\d+$/.test(base || "")) throw new Error("local only: https://127.0.0.1:<port>");
const PAGES = ["/", "/patient.html", "/family.html", "/doctor.html", "/admin.html#clinic", "/admin.html#platform", "/patient/home"];
// SMOKE_BROWSERS=chromium (comma list of chromium, firefox, mobile) limits the runs on a busy machine; default all three.
const WANT = (process.env.SMOKE_BROWSERS || "chromium,firefox,mobile").split(",").map((x) => x.trim());
const RUNS = [
  ["chromium", chromium, {}],
  ["firefox", firefox, {}],
  ["mobile (Pixel 7)", chromium, devices["Pixel 7"]],
].filter(([name]) => WANT.includes(name.split(" ")[0]));
const result = { base, runs: [] };
let bad = 0;
for (const [name, type, dev] of RUNS) {
  const browser = await type.launch();
  for (const path of PAGES) {
    const ctx = await browser.newContext({ ...dev, ignoreHTTPSErrors: true }); // a fresh profile per page
    const page = await ctx.newPage();
    const problems = [];
    page.on("console", (m) => {
      const t = m.text();
      if (m.type() === "error" && /Content.Security.Policy|Refused to|Permissions.Policy|permissions policy/i.test(t)) problems.push(t.slice(0, 300));
    });
    page.on("pageerror", (e) => problems.push("pageerror: " + String(e).slice(0, 300)));
    await page.addInitScript(() => {
      window.__cspv = [];
      document.addEventListener("securitypolicyviolation", (e) => window.__cspv.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
    let resp = null;
    let v = [];
    let title = "";
    let text = "";
    try {
      resp = await page.goto(base + path, { waitUntil: "networkidle", timeout: 45000 });
      await page.waitForTimeout(1500);
      v = await page.evaluate(() => window.__cspv || []);
      title = await page.title();
      text = (await page.evaluate(() => document.body?.innerText || "")).trim();
    } catch (e) {
      problems.push("navigation: " + String(e).slice(0, 300));
    }
    const row = { browser: name, path, status: resp?.status(), title, drawn: text.length > 20, violations: v, problems };
    if (row.status !== 200 || !row.drawn || v.length || problems.length || !title.startsWith("MedBridge")) bad++;
    result.runs.push(row);
    console.log(`${row.status === 200 && row.drawn && !v.length && !problems.length ? "PASS" : "FAIL"} ${name} ${path} title="${title}" drawn=${row.drawn} violations=${v.length} problems=${problems.length}`);
    await ctx.close();
  }
  await browser.close();
}
result.failed = bad;
fs.writeFileSync(out, JSON.stringify(result, null, 2));
console.log(`== ${result.runs.length - bad} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
