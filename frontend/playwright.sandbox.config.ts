import { defineConfig, devices } from "@playwright/test";
import { firefoxPrefs } from "./e2e-firefox";

/** The single-file preview inside a sandboxed iframe (allow-scripts only). Build first: npm run build:preview */
const PORT = Number(process.env.E2E_SANDBOX_PORT ?? 4177);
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
  testDir: "./e2e-sandbox",
  timeout: 60_000,
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  // CI diagnostics: each Playwright step writes its own folder (PW_OUTPUT_DIR), so a later step in the same
  // job cannot empty the folder holding an earlier step's trace; a failed test also keeps a screenshot.
  outputDir: process.env.PW_OUTPUT_DIR || "test-results",
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${PORT}/`, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: all.filter((p) => browsers.includes(p.name)),
  webServer: {
    command: `node e2e-sandbox/server.mjs ${PORT}`,
    url: `http://127.0.0.1:${PORT}/`,
    timeout: 60_000,
    reuseExistingServer: !process.env.CI,
  },
});
