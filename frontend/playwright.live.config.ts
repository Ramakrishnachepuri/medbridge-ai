import { defineConfig, devices } from "@playwright/test";

/**
 * Smoke test of the published site, run by hand after a release:
 *   LIVE_URL=https://ramakrishnachepuri.github.io/medbridge-ai/ npm run test:e2e:live
 * Add LIVE_CHAT=1 to also send one synthetic question to the live AI server (uses free quota).
 */
const LIVE_URL = process.env.LIVE_URL;
if (!LIVE_URL) throw new Error("Set LIVE_URL to the published site, for example https://ramakrishnachepuri.github.io/medbridge-ai/");
export default defineConfig({
  testDir: "./e2e-live",
  timeout: 150_000,
  retries: 0,
  workers: 2,
  reporter: [["list"]],
  use: { baseURL: LIVE_URL.endsWith("/") ? LIVE_URL : `${LIVE_URL}/`, trace: "retain-on-failure" },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
});
