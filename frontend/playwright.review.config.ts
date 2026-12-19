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
// M9-TZ: the one moment the API's synthetic seed takes every relative time from (migrate.py MB_SEED_NOW,
// mb.seed_now). Set once here, in the runner; the API (webServer env) and the workers inherit it, so a spec
// works out the seeded visit's day from the same moment (e2e-saas/clock.ts seededVisitDay).
export const SEED_NOW = (process.env.MB_SEED_NOW ??= new Date().toISOString());
export const REVIEW_API_PORT = Number(process.env.E2E_REVIEW_API_PORT ?? 8766);
// M9 DEC-7: REVIEW_E2E_CROSS_SITE=1 opens the web site as http://localhost:<port> while the API stays on
// http://127.0.0.1:<port>: two different SITES (not only origins), like medbridge-review-web.onrender.com
// and medbridge-review-api.onrender.com (onrender.com is on the Public Suffix List). The API then runs
// with SAAS_COOKIE_SAMESITE=none exactly as render.review.yaml sets it (session.spec.ts only).
export const REVIEW_CROSS_SITE = process.env.REVIEW_E2E_CROSS_SITE === "1";
// M9 S15 (Safari): REVIEW_E2E_SAME_ORIGIN=1 emulates the Render static-site rewrite of /api/* to the API
// (render.review.yaml): one https origin, https://127.0.0.1:<web port>, serves the pages AND /api/*
// (scripts/review-tls-proxy.mjs in front of vite preview and the API), so the refresh cookie is
// first-party and SameSite=Strict. Build with VITE_API_BASE=/ (same origin). REVIEW_E2E_TLS=1 with
// REVIEW_E2E_CROSS_SITE=1 runs the two-site layout over https (web https://localhost:<web port>, API
// https://127.0.0.1:<api tls port>; build with VITE_API_BASE=https://127.0.0.1:<api tls port>): WebKit
// keeps Secure cookies on https only, so this is the layout that shows its third-party cookie blocking.
export const REVIEW_SAME_ORIGIN = process.env.REVIEW_E2E_SAME_ORIGIN === "1";
if (REVIEW_SAME_ORIGIN && REVIEW_CROSS_SITE) throw new Error("REVIEW_E2E_SAME_ORIGIN and REVIEW_E2E_CROSS_SITE exclude each other");
export const REVIEW_TLS = REVIEW_SAME_ORIGIN || process.env.REVIEW_E2E_TLS === "1";
const INNER_WEB_PORT = REVIEW_TLS ? Number(process.env.E2E_REVIEW_INNER_PORT ?? REVIEW_WEB_PORT + 10) : REVIEW_WEB_PORT; // vite preview
export const REVIEW_API_TLS_PORT = Number(process.env.E2E_REVIEW_API_TLS_PORT ?? REVIEW_API_PORT + 10);
export const REVIEW_WEB_ORIGIN = `${REVIEW_TLS ? "https" : "http"}://${REVIEW_CROSS_SITE ? "localhost" : "127.0.0.1"}:${REVIEW_WEB_PORT}`;
/** The API base as the browser sees it: the web origin itself (same origin), the TLS API, or the plain API. */
export const REVIEW_BROWSER_API = REVIEW_SAME_ORIGIN ? REVIEW_WEB_ORIGIN : REVIEW_TLS ? `https://127.0.0.1:${REVIEW_API_TLS_PORT}` : `http://127.0.0.1:${REVIEW_API_PORT}`;
const REVIEW_DIST = process.env.E2E_REVIEW_DIST ?? "dist-review";
// `ready`: a path that answers 200 once the proxy and what it fronts are up (the API has no page at "/")
const proxy = (listenPort: number, routes: string[], ready: string) => ({
  command: `node ../scripts/review-tls-proxy.mjs --listen 127.0.0.1:${listenPort} ${routes.map((r) => `--route ${r}`).join(" ")}`,
  url: `https://127.0.0.1:${listenPort}${ready}`,
  ignoreHTTPSErrors: true,
  timeout: 60_000,
  reuseExistingServer: false,
});
const tlsProxies = !REVIEW_TLS
  ? []
  : REVIEW_SAME_ORIGIN
    ? [proxy(REVIEW_WEB_PORT, [`/api/=http://127.0.0.1:${REVIEW_API_PORT}`, `/=http://127.0.0.1:${INNER_WEB_PORT}`], "/api/v2/health")]
    : [proxy(REVIEW_WEB_PORT, [`/=http://127.0.0.1:${INNER_WEB_PORT}`], "/"), proxy(REVIEW_API_TLS_PORT, [`/=http://127.0.0.1:${REVIEW_API_PORT}`], "/api/v2/health")];
// Throwaway token for the local, synthetic e2e database only (never a deployed value).
export const E2E_BOOTSTRAP_TOKEN = process.env.REVIEW_BOOTSTRAP_TOKEN ?? "e2e-only-review-bootstrap-token-0123456789abcdef";
// Throwaway Dr Farah enrolment code for the local, synthetic e2e database only (never a deployed value).
export const E2E_FARAH_CODE = "e2e-only-farah-enrol-code-0123456789abcdefghij";
// The value the owner would set in Render: expiry (30 minutes) and the SHA-256 of the code, never the code.
const farahValue = () => `mbfe1.${Math.floor(Date.now() / 1000) + 30 * 60}.${createHash("sha256").update(E2E_FARAH_CODE).digest("hex")}`;
// M10 track RX (rx-notify.spec.ts): REVIEW_E2E_RX=1 turns on the public prescription check and the in-app notice
// at signing; REVIEW_E2E_RX_EMAIL=1 also the prescription email (SAAS_EMAIL_SENDER=resend against the local fake
// Resend, scripts/fake-resend.mjs, never a real host) and the Svix-signed delivery webhook with a throwaway
// secret. The email links need an https web origin, so the email run uses REVIEW_E2E_SAME_ORIGIN=1.
export const RX_EMAIL = process.env.REVIEW_E2E_RX_EMAIL === "1";
export const RX_E2E = RX_EMAIL || process.env.REVIEW_E2E_RX === "1";
if (RX_EMAIL && !REVIEW_SAME_ORIGIN) throw new Error("REVIEW_E2E_RX_EMAIL needs REVIEW_E2E_SAME_ORIGIN=1 (https links in the email)");
export const FAKE_RESEND_PORT = Number(process.env.E2E_FAKE_RESEND_PORT ?? REVIEW_API_PORT + 1);
// Throwaway webhook secret for the local, synthetic e2e only (never a deployed value).
export const E2E_WEBHOOK_SECRET = "whsec_" + Buffer.from("e2e-only-webhook-key-0123456789ab").toString("base64");
const rxEnv: Record<string, string> = !RX_E2E
  ? {}
  : {
      SAAS_FLAG_RX_PUBLIC_VERIFY: "on",
      SAAS_FLAG_RX_PATIENT_NOTIFY: "on",
      ...(RX_EMAIL
        ? {
            SAAS_FLAG_EMAIL_NOTIFICATIONS: "on",
            SAAS_EMAIL_SENDER: "resend",
            RESEND_API_KEY: "re_e2e_local_fake_only",
            SAAS_EMAIL_FROM: "MedBridge <no-reply@mail.example.test>",
            SAAS_APP_BASE_URL: REVIEW_WEB_ORIGIN,
            SAAS_RESEND_API_URL: `http://127.0.0.1:${FAKE_RESEND_PORT}`,
            SAAS_FLAG_RESEND_WEBHOOKS: "on",
            RESEND_WEBHOOK_SECRET: E2E_WEBHOOK_SECRET,
          }
        : {}),
    };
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
  // CI diagnostics: each Playwright step writes its own folder (PW_OUTPUT_DIR), so a later step in the same
  // job cannot empty the folder holding an earlier step's trace; a failed test also keeps a screenshot.
  outputDir: process.env.PW_OUTPUT_DIR || "test-results",
  reporter: [["list"]],
  globalSetup: "./e2e-review/global-setup.ts",
  // M9 WP-O: the review build ships the app-shell service worker and these specs talk to the real API
  // (no page.route mocks), so they run WITH the worker active, as a reviewer's browser does; review.spec.ts
  // checks that it is. (The mocked SaaS suite, playwright.saas.config.ts, blocks it; see OFFLINE-DESIGN.md.)
  use: { baseURL: `${REVIEW_WEB_ORIGIN}/`, trace: "retain-on-failure", screenshot: "only-on-failure", serviceWorkers: "allow", ...(REVIEW_TLS ? { ignoreHTTPSErrors: true } : {}) },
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
        MB_SEED_NOW: SEED_NOW,
        SAAS_ALLOWED_ORIGINS: REVIEW_WEB_ORIGIN,
        ...(REVIEW_CROSS_SITE ? { SAAS_COOKIE_SAMESITE: "none" } : {}),
        // the value render.review.yaml sets (one site); pinned by backend/tests_render/test_render_review_samesite.py
        ...(REVIEW_SAME_ORIGIN ? { SAAS_COOKIE_SAMESITE: "strict" } : {}),
        ...(process.env.REVIEW_E2E_FARAH === "1" ? { REVIEW_ENROL_FARAH: farahValue() } : {}),
        ...rxEnv,
      },
    },
    ...(RX_EMAIL ? [{ command: `node ../scripts/fake-resend.mjs --port ${FAKE_RESEND_PORT}`, url: `http://127.0.0.1:${FAKE_RESEND_PORT}/health`, timeout: 30_000, reuseExistingServer: false }] : []),
    {
      command: `npx vite preview --outDir ${REVIEW_DIST} --base / --host 127.0.0.1 --port ${INNER_WEB_PORT} --strictPort --bypass-lock`,
      url: `http://127.0.0.1:${INNER_WEB_PORT}/`,
      timeout: 60_000,
      reuseExistingServer: false,
    },
    ...tlsProxies,
  ],
});
