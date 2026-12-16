import { defineConfig, devices } from "@playwright/test";
import { firefoxPrefs } from "./e2e-firefox";

/** v2 end-to-end tests against the demo environment build (dist-demoenv: the v2 prototype with its simulated role dashboards, DEMO banner and PGlite workspaces). Build first: npm run build:demo-env. The production patient build (dist-demo) is covered by e2e-saas. */
// The specs import src/app/i18n/strings.ts to build expected text. In the app, __DEMO_ENV__ is a
// build-time literal (vite.config.ts); here it must match the build under test (dist-demoenv), so
// expected strings use the SaaS demo brand. Config files are loaded in every worker.
Object.assign(globalThis, { __DEMO_ENV__: true, __REVIEW_ENV__: false });
const PORT = Number(process.env.E2E_PORT ?? 4175);
const BASE_PATH = "/";
const browsers = (process.env.PW_BROWSERS ?? "chromium").split(",");
const all = [
  { name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 900 } } },
  { name: "mobile", use: { ...devices["Pixel 7"] } },
  { name: "firefox", use: { ...devices["Desktop Firefox"], launchOptions: { firefoxUserPrefs: firefoxPrefs } } },
  { name: "webkit", use: { ...devices["Desktop Safari"] } },
  { name: "iphone", use: { ...devices["iPhone 13"] } },
  { name: "tablet", use: { ...devices["iPad (gen 7)"] } },
];

export default defineConfig({
  testDir: "./e2e-v2",
  timeout: 60_000,
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  // CI diagnostics: each Playwright step writes its own folder (PW_OUTPUT_DIR), so a later step in the same
  // job cannot empty the folder holding an earlier step's trace; a failed test also keeps a screenshot.
  outputDir: process.env.PW_OUTPUT_DIR || "test-results",
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${PORT}${BASE_PATH}`, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: all.filter((p) => browsers.includes(p.name)),
  webServer: {
    command: `npx vite preview --outDir dist-demoenv --base ${BASE_PATH} --host 127.0.0.1 --port ${PORT} --strictPort --bypass-lock`,
    url: `http://127.0.0.1:${PORT}${BASE_PATH}`,
    timeout: 60_000,
    reuseExistingServer: !process.env.CI,
  },
});
