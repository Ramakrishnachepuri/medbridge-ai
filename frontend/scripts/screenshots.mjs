// Takes the README screenshots from the static browser demo (synthetic data, recorded answers).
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
const desktop = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 });
const shot = async (p, name) => {
  await p.waitForTimeout(500); // let tab colour transitions finish
  await p.screenshot({ path: path.join(out, `${name}.png`), fullPage: false });
};

async function ask(p, q) {
  await p.getByTestId("question-input").fill(q);
  await p.getByTestId("question-input").press("Enter");
  await p.getByTestId("turn").first().getByTestId("answer").or(p.getByTestId("emergency")).first().waitFor({ timeout: 30000 });
}

await desktop.goto(url);
await ask(desktop, "What does HbA1c measure?");
await desktop.getByText("How this answer was made").first().click();
await desktop.getByTestId("turn").first().scrollIntoViewIfNeeded();
await shot(desktop, "assistant");

await desktop.goto(url);
await desktop.getByTestId("lang-te").click();
await desktop.getByTestId("question-input").fill("నాకు ఛాతీ నొప్పిగా ఉంది");
await desktop.getByTestId("question-input").press("Enter");
await desktop.getByTestId("emergency").waitFor({ timeout: 30000 });
await desktop.getByTestId("emergency").scrollIntoViewIfNeeded();
await shot(desktop, "emergency-telugu");

await desktop.goto(url);
await desktop.getByTestId("tab-report").click();
await desktop.getByTestId("sample-venkat-2026-11-18.pdf").click();
await desktop.getByTestId("report-result").waitFor({ timeout: 60000 });
await desktop.getByTestId("report-result").scrollIntoViewIfNeeded();
await shot(desktop, "report-analyzer");

await desktop.getByTestId("tab-medicines").click();
await desktop.getByTestId("lookup").click();
await desktop.getByTestId("medicine-card").first().waitFor({ timeout: 60000 });
await desktop.getByTestId("medicine-card").first().scrollIntoViewIfNeeded();
await shot(desktop, "medicines");

await desktop.getByTestId("tab-timeline").click();
await desktop.getByTestId("trend-chart").waitFor({ timeout: 30000 });
await desktop.getByTestId("trend-chart").scrollIntoViewIfNeeded();
await shot(desktop, "timeline");

await desktop.getByTestId("tab-family").click();
await desktop.getByTestId("member-card").first().waitFor({ timeout: 30000 });
await shot(desktop, "family");

await desktop.getByTestId("tab-doctor").click();
await desktop.getByTestId("doctor-questions").waitFor({ timeout: 30000 }).catch(() => {});
await shot(desktop, "doctor-questions");

const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await mobile.goto(url);
await mobile.getByTestId("tab-report").click();
await mobile.getByTestId("sample-sita-2026-11-22.pdf").click();
await mobile.getByTestId("report-result").waitFor({ timeout: 60000 });
await mobile.getByTestId("report-result").scrollIntoViewIfNeeded();
await shot(mobile, "mobile-report");

await browser.close();
console.log(`screenshots written to ${out}`);
