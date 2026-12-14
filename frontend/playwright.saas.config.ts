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
const all = [
  { name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 900 }, launchOptions: fakeMicChromium } },
  { name: "mobile", use: { ...devices["Pixel 7"], launchOptions: fakeMicChromium } },
  { name: "firefox", use: { ...devices["Desktop Firefox"], launchOptions: fakeMicFirefox } },
  { name: "webkit", use: { ...devices["Desktop Safari"] } },
  { name: "iphone", use: { ...devices["iPhone 13"] } },
  { name: "tablet", use: { ...devices["iPad (gen 7)"] } },
];

export default defineConfig({
  testDir: "./e2e-saas",
  timeout: 60_000,
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${PORT}${BASE_PATH}`, trace: "retain-on-failure" },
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
