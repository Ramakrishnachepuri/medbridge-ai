import { createHash } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";
import { firefoxPrefs } from "./e2e-firefox";

/**
 * M3 review site: the review build (dist-review, VITE_REVIEW_ENV=1) against a real local SaaS API
 * in review mode (scripts/review-local-api.sh: PostgreSQL 16, migrations, synthetic seed, review
 * bootstrap, uvicorn). Build first: VITE_API_BASE=http://127.0.0.1:8766 npm run build:review
 * Needs SAAS_DATABASE_URL (a throwaway, freshly created PostgreSQL 16 database).
 *
 * One worker: the six browser projects share five invited accounts and one IP, and the server
 * enforces one use per authenticator code and per-account and per-IP rate limits. The specs claim
 * TOTP steps through a lock file (e2e-review/creds.ts) so no code is ever reused.
 * npm run test:e2e:review runs review.spec.ts (per-page sign-in), then signin.spec.ts (the common
 * sign-in page at the site root) with REVIEW_E2E_RESET=1, so each file starts on a fresh database
 * and has its own sign-in rate-limit budget (one IP, 30 tries per 15 minutes).
 * A third invocation (farah.spec.ts, REVIEW_E2E_FARAH=1) opens the single-use Dr Farah enrolment
 * (REVIEW_ENROL_FARAH, review_farah.py) with a throwaway code and checks doctor-only role separation.
 *
 * M9 test isolation: global-setup.ts snapshots the enrolled database and the auto fixture in
 * e2e-review/fixtures.ts restores it before EVERY test (scripts/review-e2e-db.py; needs
 * REVIEW_E2E_ADMIN_URL, a CREATE/DROP DATABASE login on the same throwaway server). Every spec takes
 * `test` from ./fixtures, so no test sees another test's bookings, sessions or rate-limit buckets.
 */
export const REVIEW_WEB_PORT = Number(process.env.E2E_REVIEW_PORT ?? 4180);
export const REVIEW_API_PORT = Number(process.env.E2E_REVIEW_API_PORT ?? 8766);
// M9 DEC-7: REVIEW_E2E_CROSS_SITE=1 opens the web site as http://localhost:<port> while the API stays on
// http://127.0.0.1:<port>: two different SITES (not only origins), like medbridge-review-web.onrender.com
// and medbridge-review-api.onrender.com (onrender.com is on the Public Suffix List). The API then runs
// with SAAS_COOKIE_SAMESITE=none exactly as render.review.yaml sets it (session.spec.ts only).
export const REVIEW_CROSS_SITE = process.env.REVIEW_E2E_CROSS_SITE === "1";
export const REVIEW_WEB_ORIGIN = `http://${REVIEW_CROSS_SITE ? "localhost" : "127.0.0.1"}:${REVIEW_WEB_PORT}`;
// Throwaway token for the local, synthetic e2e database only (never a deployed value).
export const E2E_BOOTSTRAP_TOKEN = process.env.REVIEW_BOOTSTRAP_TOKEN ?? "e2e-only-review-bootstrap-token-0123456789abcdef";
// Throwaway Dr Farah enrolment code for the local, synthetic e2e database only (never a deployed value).
export const E2E_FARAH_CODE = "e2e-only-farah-enrol-code-0123456789abcdefghij";
// The value the owner would set in Render: expiry (30 minutes) and the SHA-256 of the code, never the code.
const farahValue = () => `mbfe1.${Math.floor(Date.now() / 1000) + 30 * 60}.${createHash("sha256").update(E2E_FARAH_CODE).digest("hex")}`;
Object.assign(globalThis, { __DEMO_ENV__: false, __REVIEW_ENV__: true });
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
  testDir: "./e2e-review",
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  globalSetup: "./e2e-review/global-setup.ts",
  use: { baseURL: `${REVIEW_WEB_ORIGIN}/`, trace: "retain-on-failure" },
  projects: all.filter((p) => browsers.includes(p.name)),
  webServer: [
    {
      command: `bash ../scripts/review-local-api.sh ${REVIEW_API_PORT}`,
      url: `http://127.0.0.1:${REVIEW_API_PORT}/api/v2/health`,
      timeout: 180_000,
      reuseExistingServer: false,
      stdout: "pipe",
      env: {
        REVIEW_BOOTSTRAP_TOKEN: E2E_BOOTSTRAP_TOKEN,
        SAAS_ALLOWED_ORIGINS: REVIEW_WEB_ORIGIN,
        ...(REVIEW_CROSS_SITE ? { SAAS_COOKIE_SAMESITE: "none" } : {}),
        ...(process.env.REVIEW_E2E_FARAH === "1" ? { REVIEW_ENROL_FARAH: farahValue() } : {}),
      },
    },
    {
      command: `npx vite preview --outDir dist-review --base / --host 127.0.0.1 --port ${REVIEW_WEB_PORT} --strictPort --bypass-lock`,
      url: `http://127.0.0.1:${REVIEW_WEB_PORT}/`,
      timeout: 60_000,
      reuseExistingServer: false,
    },
  ],
});
