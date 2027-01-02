import { defineConfig, devices } from "@playwright/test";

/**
 * WS4 production-config e2e (owner acceptance 2026-12-31 16:13 CST): each requirement must work with the PRODUCTION
 * switch values once its switch is on. The real local SaaS API (scripts/prodcfg-local-api.sh) starts with every
 * SAAS_FLAG_* exactly as render.production.yaml pins it, plus only the documented activation switches of the run
 * (PRODCFG_ACTIVATE, checked against the script's allow-list). No page.route, no mocked API, no switch set inside a
 * spec. Each spec file names its activation in its file name (credits.*.spec.ts runs with SAAS_FLAG_CREDITS=on, and
 * the matching run below); a run picks its specs with PRODCFG_SET.
 *
 *   PRODCFG_SET=credits    PRODCFG_ACTIVATE="SAAS_FLAG_CREDITS=on"
 *   PRODCFG_SET=baseline   PRODCFG_ACTIVATE=""            (production exactly as pinned: what must NOT show)
 *   PRODCFG_SET=docs       records library (sealed blobs) and document reading: 1.4 pages not read, 8.5 read aloud
 *   PRODCFG_SET=deletion   PRODCFG_ACTIVATE="SAAS_FLAG_ADMIN_DELETION=on" (10.16 retention card)
 *   PRODCFG_SET=docintel   PRODCFG_ACTIVATE=""            (WS6: medical documents on the upload screen, production as pinned)
 *   PRODCFG_SET=testers    PRODCFG_ACTIVATE="SAAS_NAMED_TESTERS=on SAAS_BLOB_ADAPTER=postgres_sealed"
 *                          (named testers, 0071: the master switch and the sealed store the records library needs; the
 *                          tester row is written with psql in each test, since the admin add refuses writes in review
 *                          mode; SAAS_MEDICINE_LIVE=0 so medicine information reads the saved copies, no network).
 *                          Two runs, each with its own API process: --grep @today (the non-tester) and --grep-invert
 *                          @today (the testers), because the API keeps each account's tester answer for 15 seconds.
 *
 * Build first: VITE_API_BASE=http://127.0.0.1:8866 the review build into dist-prodcfg (README in e2e/prodcfg).
 * One worker, no retries: the per-test database restore and the authenticator steps are shared (e2e-review).
 */
export const PRODCFG_API_PORT = Number(process.env.E2E_PRODCFG_API_PORT ?? 8866);
export const PRODCFG_WEB_PORT = Number(process.env.E2E_PRODCFG_PORT ?? 4480);
export const PRODCFG_ORIGIN = `http://127.0.0.1:${PRODCFG_WEB_PORT}`;
// Throwaway token for the local, synthetic e2e database only (never a deployed value).
export const PRODCFG_BOOTSTRAP_TOKEN = "e2e-only-prodcfg-bootstrap-token-0123456789abcdef";
// WS6 docintel: the upload path needs no switch (production as pinned); the structured card works with every flag off.
const SETS: Record<string, string> = {
  credits: "SAAS_FLAG_CREDITS=on",
  baseline: "",
  docs: "SAAS_FLAG_RECORDS_LIBRARY=on SAAS_BLOB_ADAPTER=postgres_sealed SAAS_FLAG_DOCUMENT_ANALYSIS=on",
  deletion: "SAAS_FLAG_ADMIN_DELETION=on",
  docintel: "",
  testers: "SAAS_NAMED_TESTERS=on SAAS_BLOB_ADAPTER=postgres_sealed",
};
export const PRODCFG_SET = process.env.PRODCFG_SET ?? "credits";
if (!(PRODCFG_SET in SETS)) throw new Error(`PRODCFG_SET must be one of ${Object.keys(SETS).join(", ")}`);
const browsers = (process.env.PW_BROWSERS ?? "chromium,mobile").split(",");
const all = [
  { name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 900 } } },
  { name: "mobile", use: { ...devices["Pixel 7"] } },
];
Object.assign(globalThis, { __DEMO_ENV__: false, __REVIEW_ENV__: true });

export default defineConfig({
  testDir: "./e2e/prodcfg",
  testMatch: new RegExp(`(^|/)${PRODCFG_SET}\\..*\\.spec\\.ts$`),
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  outputDir: process.env.PW_OUTPUT_DIR || "test-results-prodcfg",
  reporter: [["list"]],
  globalSetup: "./e2e/prodcfg/global-setup.ts",
  use: { baseURL: `${PRODCFG_ORIGIN}/`, trace: "retain-on-failure", screenshot: "only-on-failure", serviceWorkers: "block", bypassCSP: true },
  projects: all.filter((p) => browsers.includes(p.name)),
  webServer: [
    {
      command: `bash ../scripts/prodcfg-local-api.sh ${PRODCFG_API_PORT}`,
      url: `http://127.0.0.1:${PRODCFG_API_PORT}/api/v2/health`,
      timeout: 180_000,
      reuseExistingServer: false,
      stdout: "pipe",
      env: {
        REVIEW_BOOTSTRAP_TOKEN: PRODCFG_BOOTSTRAP_TOKEN,
        SAAS_ALLOWED_ORIGINS: PRODCFG_ORIGIN,
        PRODCFG_ACTIVATE: SETS[PRODCFG_SET],
        ...(PRODCFG_SET === "testers" ? { SAAS_MEDICINE_LIVE: "0" } : {}),
      },
    },
    {
      command: `npx vite preview --outDir dist-prodcfg --base / --host 127.0.0.1 --port ${PRODCFG_WEB_PORT} --strictPort --bypass-lock`,
      url: `${PRODCFG_ORIGIN}/`,
      timeout: 60_000,
      reuseExistingServer: false,
    },
  ],
});
