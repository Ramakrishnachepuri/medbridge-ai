import { defineConfig, devices } from "@playwright/test";
import { firefoxPrefs } from "./e2e-firefox";

/** SaaS M1: the production patient build (dist-demo) has no role switching, and the four workspace entry points sign in against a mocked /api/v2. Build first: npm run build:demo */
const PORT = Number(process.env.E2E_PORT ?? 4178);
/** M2: the doctor, patient and family clinical flows run on the demo environment build (PGlite, real migrations + RLS). Build: npm run build:demo-env */
export const DEMO_ENV_PORT = Number(process.env.E2E_DEMOENV_PORT ?? 4179);
const BASE_PATH = "/";
const browsers = (process.env.PW_BROWSERS ?? "chromium").split(",");
// A fake microphone (no real device on CI) so the scribe's record -> stop flow runs end to end where the
// browser has MediaRecorder; nothing else in the suite uses media.
const fakeMicChromium = { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] };
const fakeMicFirefox = { firefoxUserPrefs: { ...firefoxPrefs, "media.navigator.streams.fake": true, "media.navigator.permission.disabled": true } };
/** Runs only in the firefox-formfill project (and is ignored by every other project). */
const FORMFILL_SPEC = /saas-m8-firefox-formfill\.spec\.ts/;
/** M9-TZ: fixed clocks and browser zones (the spec sets its own timezoneId per test); desktop Chromium and
 * a phone, in their own projects so every other project's run is unchanged. */
const TZ_SPEC = /saas-m9-tz\.spec\.ts/;
/** M9 UI-2: the layout spec sets its own screen sizes (1440, 820, 390), so it runs in the chromium project only. */
const UI2_SPEC = /saas-m9-ui2-layout\.spec\.ts/;
/** M9 WP-O offline (service worker + context.setOffline): Chromium desktop and Pixel 7 only, as the owner asked. */
const OFFLINE_SPEC = /saas-m9-offline\.spec\.ts/;
/** wire-ux 11.14: axe on every menu and group page of the five workspaces in EN/TE/HI, on desktop Chromium and Pixel 7
 * as the owner asked (the other projects keep the M10 Phase 4 and P5.T accessibility checks). */
const WIREUX_AXE_SPEC = /saas-wire-ux-axe\.spec\.ts/;
/** M9 final: the one ignore list. Firefox, WebKit, iPhone and iPad run none of the formfill, layout, tz and
 * offline specs; Pixel 7 runs the offline spec; desktop Chromium runs the layout and offline specs. */
const NOT_HERE = [FORMFILL_SPEC, UI2_SPEC, TZ_SPEC, OFFLINE_SPEC, WIREUX_AXE_SPEC];
/** Specs that also run on the two Chromium tablet projects (M9, QA-M9-04). */
const TABLET_SPECS = /saas-m2-clinical\.spec\.ts|saas-m9-tablet-layout\.spec\.ts/;
/** M10 Phase 1 (results in view, e2e-saas/inView.ts): desktop Chromium runs the flows at 390x844, 820x1180 and
 * 1440x900 (tag @m10-sizes); every other project runs them once on its own screen (tag @m10-native). */
const M10_SIZES = /@m10-sizes/;
const M10_NATIVE = /@m10-native/;
const all = [
  { name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 900 }, launchOptions: fakeMicChromium }, testIgnore: [FORMFILL_SPEC, TZ_SPEC], grepInvert: M10_NATIVE },
  { name: "mobile", use: { ...devices["Pixel 7"], launchOptions: fakeMicChromium }, testIgnore: [FORMFILL_SPEC, UI2_SPEC, TZ_SPEC], grepInvert: M10_SIZES },
  { name: "firefox", use: { ...devices["Desktop Firefox"], launchOptions: fakeMicFirefox }, testIgnore: NOT_HERE, grepInvert: M10_SIZES },
  // M8 (tracker 17): Firefox as a real person has it, form history ON (Firefox's default), for the sign-in
  // spec only. Every other project keeps form history off (e2e-firefox.ts, B7) and does not run this spec.
  { name: "firefox-formfill", use: { ...devices["Desktop Firefox"], launchOptions: { firefoxUserPrefs: { "browser.formfill.enable": true } } }, testMatch: FORMFILL_SPEC },
  { name: "webkit", use: { ...devices["Desktop Safari"] }, testIgnore: NOT_HERE, grepInvert: M10_SIZES },
  { name: "iphone", use: { ...devices["iPhone 13"] }, testIgnore: NOT_HERE, grepInvert: M10_SIZES },
  { name: "tablet", use: { ...devices["iPad (gen 7)"] }, testIgnore: NOT_HERE, grepInvert: M10_SIZES },
  // M9 (QA-M9-04): iPad size and touch in Chromium (what Chrome on an iPad-size screen lays out, and close
  // to an Android tablet), plus an Android tablet profile. The doctor's consultation specs only, in CI part 1.
  { name: "tablet-chromium", use: { ...devices["iPad (gen 7)"], defaultBrowserType: "chromium" as const, launchOptions: fakeMicChromium }, testMatch: TABLET_SPECS },
  { name: "tz", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 900 } }, testMatch: TZ_SPEC },
  { name: "tz-mobile", use: { ...devices["Pixel 7"] }, testMatch: TZ_SPEC },
  { name: "android-tablet", use: { ...devices["Galaxy Tab S4"], launchOptions: fakeMicChromium }, testMatch: TABLET_SPECS },
];

export default defineConfig({
  testDir: "./e2e-saas",
  timeout: 60_000,
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  // CI diagnostics: each Playwright step writes its own folder (PW_OUTPUT_DIR), so a later step in the same
  // job cannot empty the folder holding an earlier step's trace; a failed test also keeps a screenshot.
  outputDir: process.env.PW_OUTPUT_DIR || "test-results",
  reporter: [["list"]],
  // M9 WP-O: the production build now ships an app-shell service worker. The specs mock /api/v2 with
  // page.route, which Playwright cannot see once a service worker controls the page (WebKit), so the
  // suite runs as it always has, without one; saas-m9-offline.spec.ts turns it back on and tests it.
  use: { baseURL: `http://127.0.0.1:${PORT}${BASE_PATH}`, trace: "retain-on-failure", screenshot: "only-on-failure", serviceWorkers: "block" },
  projects: all.filter((p) => browsers.includes(p.name)),
  webServer: [
    {
      command: `npx vite preview --outDir dist-demo --base ${BASE_PATH} --host 127.0.0.1 --port ${PORT} --strictPort --bypass-lock`,
      url: `http://127.0.0.1:${PORT}${BASE_PATH}`,
      timeout: 60_000,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `npx vite preview --outDir dist-demoenv --base ${BASE_PATH} --host 127.0.0.1 --port ${DEMO_ENV_PORT} --strictPort --bypass-lock`,
      url: `http://127.0.0.1:${DEMO_ENV_PORT}${BASE_PATH}`,
      timeout: 60_000,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
