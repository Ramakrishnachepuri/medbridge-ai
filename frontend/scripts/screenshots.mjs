// README screenshots of the v2 app, taken from the demo build with the fictional Rao family
// (synthetic data only). Telugu and Hindi render with the Noto fonts the app ships, so no system
// fonts are needed. Medicine websites are blocked so the shots never depend on the network.
//   npm run build:demo && npx vite preview --outDir dist-demo --base /medbridge-ai/ --port 4180
//   SHOT_URL=http://127.0.0.1:4180/medbridge-ai/ node scripts/screenshots.mjs
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const url = process.env.SHOT_URL ?? "http://127.0.0.1:4180/medbridge-ai/";
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../docs/screenshots");
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const made = [];

async function session(viewport, opts = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: opts.scale ?? 1, isMobile: !!opts.mobile, hasTouch: !!opts.mobile });
  const page = await ctx.newPage();
  await page.route(/rxnav\.nlm\.nih\.gov|api\.fda\.gov|connect\.medlineplus\.gov/, (r) => r.abort());
  await page.goto(url);
  await page.getByTestId("start-demo").click();
  await page.getByTestId("home-actions").waitFor();
  return { ctx, page };
}
async function shot(page, name, { full = false } = {}) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(out, `${name}.png`), fullPage: full });
  made.push(`${name}.png`);
}
async function go(page, route, lang) {
  if (lang) await page.getByTestId(`lang-${lang}`).click();
  await page.goto(`${url}#/${route}`);
  await page.locator("main h1").first().waitFor();
}
async function ask(page, q) {
  await page.getByTestId("ask-input").fill(q);
  await page.getByTestId("ask-send").click();
  await page.getByTestId("answer").last().waitFor({ timeout: 30000 });
}

// Desktop, English
{
  const { ctx, page } = await session({ width: 1280, height: 860 });
  await go(page, "welcome");
  await page.getByTestId("start-demo").waitFor();
  await shot(page, "desktop-welcome");
  await go(page, "");
  await shot(page, "desktop-home");
  await go(page, "reports/demo-sita-2026-11-22");
  await shot(page, "desktop-report");
  await go(page, "timeline");
  await page.getByTestId("trend").first().waitFor();
  await page.getByTestId("trend").first().scrollIntoViewIfNeeded();
  await shot(page, "desktop-timeline");
  await go(page, "medicines");
  const learn = page.getByTestId("med-learn").first();
  if (await learn.count()) {
    await learn.click();
    await page.getByTestId("med-info").first().waitFor();
    await page.getByTestId("med-origin").or(page.getByTestId("med-not-found")).first().waitFor({ timeout: 30000 });
  }
  await shot(page, "desktop-medicines");
  await go(page, "doctor");
  await shot(page, "desktop-doctor");
  await go(page, "ask");
  await ask(page, "What does HbA1c measure?");
  await page.getByTestId("answer").last().scrollIntoViewIfNeeded();
  await shot(page, "desktop-ask");
  await go(page, "family");
  await shot(page, "desktop-family");
  await go(page, "privacy");
  await shot(page, "desktop-privacy");
  await ctx.close();
}

// Desktop, Telugu
{
  const { ctx, page } = await session({ width: 1280, height: 860 });
  await go(page, "", "te");
  await shot(page, "desktop-home-te");
  await go(page, "timeline");
  await page.getByTestId("trend").first().waitFor();
  await page.getByTestId("trend").first().scrollIntoViewIfNeeded();
  await shot(page, "desktop-timeline-te");
  await go(page, "ask");
  await ask(page, "sugar ekkuva unte emi avutundi");
  await page.getByTestId("answer").last().scrollIntoViewIfNeeded();
  await shot(page, "desktop-ask-te");
  await ctx.close();
}

// Mobile (390 x 844), English and Telugu
for (const lang of ["en", "te"]) {
  const sfx = lang === "en" ? "" : "-te";
  const { ctx, page } = await session({ width: 390, height: 844 }, { mobile: true, scale: 2 });
  await go(page, "", lang);
  await shot(page, `mobile-home${sfx}`);
  await go(page, "reports/demo-sita-2026-11-22");
  await shot(page, `mobile-report${sfx}`);
  await go(page, "timeline");
  await page.getByTestId("trend").first().waitFor();
  await page.getByTestId("trend").first().scrollIntoViewIfNeeded();
  await shot(page, `mobile-timeline${sfx}`);
  if (lang === "en") {
    await go(page, "ask");
    await ask(page, "I have chest pain right now");
    await page.getByTestId("answer").last().scrollIntoViewIfNeeded();
    await shot(page, "mobile-emergency");
    await go(page, "doctor");
    await shot(page, "mobile-doctor");
  }
  await ctx.close();
}

await browser.close();
console.log(`wrote ${made.length} screenshots to ${out}:\n${made.join("\n")}`);
