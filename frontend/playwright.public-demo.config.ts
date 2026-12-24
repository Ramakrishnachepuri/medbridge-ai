import { defineConfig, devices } from "@playwright/test";
import { firefoxPrefs } from "./e2e-firefox";

/** M14 public demo (owner 2026-12-23). The public demo build (npm run build:public-demo, dist-public-demo) is
 * served on its own origin; the production build (npm run build:demo with
 * VITE_PUBLIC_DEMO_URL=http://127.0.0.1:4191/, dist-demo) serves the landing page with its "Try the demo" button.
 * Every browser project: desktop Chromium, Pixel 7, Firefox, desktop Safari (WebKit) and iPhone 13 (WebKit). */
export const PUBLIC_DEMO_PORT = Number(process.env.E2E_PUBLIC_DEMO_PORT ?? 4191);
export const LANDING_PORT = Number(process.env.E2E_PUBLIC_DEMO_LANDING_PORT ?? 4192);
const browsers = (process.env.PW_BROWSERS ?? "chromium").split(",");
const all = [
  { name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 900 } } },
  { name: "mobile", use: { ...devices["Pixel 7"] } },
  { name: "firefox", use: { ...devices["Desktop Firefox"], launchOptions: { firefoxUserPrefs: firefoxPrefs } } },
  { name: "webkit", use: { ...devices["Desktop Safari"] } },
  { name: "iphone", use: { ...devices["iPhone 13"] } },
];

export default defineConfig({
  testDir: "./e2e-public-demo",
  timeout: 240_000,
  fullyParallel: true,
  workers: process.env.CI ? 2 : 1,
  outputDir: process.env.PW_OUTPUT_DIR || "test-results",
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${PUBLIC_DEMO_PORT}/`, trace: "retain-on-failure", screenshot: "only-on-failure", serviceWorkers: "block" },
  projects: all.filter((p) => browsers.includes(p.name)),
  webServer: [
    {
      command: `npx vite preview --outDir dist-public-demo --host 127.0.0.1 --port ${PUBLIC_DEMO_PORT} --strictPort`,
      url: `http://127.0.0.1:${PUBLIC_DEMO_PORT}/`,
      timeout: 60_000,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `npx vite preview --outDir dist-demo --base / --host 127.0.0.1 --port ${LANDING_PORT} --strictPort --bypass-lock`,
      url: `http://127.0.0.1:${LANDING_PORT}/`,
      timeout: 60_000,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
