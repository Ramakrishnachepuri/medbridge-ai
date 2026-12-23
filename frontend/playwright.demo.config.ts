import { defineConfig } from "@playwright/test";

/**
 * M12 follow-up (2026-12-22): the local end-to-end demo. NOT part of CI (it needs a local PostgreSQL 16 and
 * starts the API with every self-service switch on); run by hand with scripts/demo/capture.sh, which builds
 * the web site exactly as production does (VITE_API_BASE=/, root landing), starts the local stack
 * (scripts/demo/local-demo-api.sh: SAAS_ENV=dev, synthetic @example.test people only) behind one https
 * origin, and writes numbered screenshots (DEMO_OUT) and the PDF. Every step asserts what it shows.
 * Never point it at production: the spec refuses any origin other than https://127.0.0.1.
 */
export const DEMO_ORIGIN = process.env.DEMO_WEB_ORIGIN ?? "https://127.0.0.1:4790";
if (!/^https:\/\/127\.0\.0\.1:\d+$/.test(DEMO_ORIGIN)) throw new Error("the demo runs against the local stack only (https://127.0.0.1:<port>)");

export default defineConfig({
  testDir: "./e2e-demo",
  timeout: 240_000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  outputDir: process.env.PW_OUTPUT_DIR || "test-results-demo",
  use: { baseURL: `${DEMO_ORIGIN}/`, ignoreHTTPSErrors: true, serviceWorkers: "block", viewport: { width: 1440, height: 900 }, trace: "retain-on-failure" },
  projects: [{ name: "demo-chromium", use: { browserName: "chromium" } }],
});
