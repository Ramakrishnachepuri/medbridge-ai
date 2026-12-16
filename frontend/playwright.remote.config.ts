import { defineConfig, devices } from "@playwright/test";
import { firefoxPrefs } from "./e2e-firefox";

/**
 * The app built with a server configured (VITE_API_BASE=https://api.medbridge.test). That host does
 * not exist: every call is answered by page.route mocks that follow API contract v1, so the tests
 * cover consent, mode badges, 429/503 fallbacks and the cold-start wait without a real server.
 * Build first: npm run build:remote-test
 */
// The specs import src/app/i18n/strings.ts to build expected text. In the app, __DEMO_ENV__ is a
// build-time literal (vite.config.ts); here it must match the build under test (dist-remote is built
// without VITE_DEMO_ENV, so false). Config files are loaded in every worker.
Object.assign(globalThis, { __DEMO_ENV__: false, __REVIEW_ENV__: false });
const PORT = 4176;
export default defineConfig({
  testDir: "./e2e-remote",
  timeout: 60_000,
  workers: 2,
  // CI diagnostics: each Playwright step writes its own folder (PW_OUTPUT_DIR), so a later step in the same
  // job cannot empty the folder holding an earlier step's trace; a failed test also keeps a screenshot.
  outputDir: process.env.PW_OUTPUT_DIR || "test-results",
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${PORT}/`, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"], launchOptions: { firefoxUserPrefs: firefoxPrefs } } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
    { name: "iphone", use: { ...devices["iPhone 13"] } },
    { name: "tablet", use: { ...devices["iPad (gen 7)"] } },
  ].filter((p) => (process.env.PW_BROWSERS ?? "chromium").split(",").includes(p.name)),
  webServer: {
    command: `npx vite preview --outDir dist-remote --base / --host 127.0.0.1 --port ${PORT} --strictPort --bypass-lock`,
    url: `http://127.0.0.1:${PORT}/`,
    timeout: 60_000,
    reuseExistingServer: !process.env.CI,
  },
});
