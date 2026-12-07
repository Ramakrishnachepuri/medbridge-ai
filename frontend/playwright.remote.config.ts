import { defineConfig, devices } from "@playwright/test";

/**
 * The app built with a server configured (VITE_API_BASE=https://api.medbridge.test). That host does
 * not exist: every call is answered by page.route mocks that follow API contract v1, so the tests
 * cover consent, mode badges, 429/503 fallbacks and the cold-start wait without a real server.
 * Build first: npm run build:remote-test
 */
const PORT = 4176;
export default defineConfig({
  testDir: "./e2e-remote",
  timeout: 60_000,
  workers: 2,
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${PORT}/medbridge-ai/`, trace: "retain-on-failure" },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
    { name: "iphone", use: { ...devices["iPhone 13"] } },
    { name: "tablet", use: { ...devices["iPad (gen 7)"] } },
  ].filter((p) => (process.env.PW_BROWSERS ?? "chromium").split(",").includes(p.name)),
  webServer: {
    command: `npx vite preview --outDir dist-remote --base /medbridge-ai/ --host 127.0.0.1 --port ${PORT} --strictPort --bypass-lock`,
    url: `http://127.0.0.1:${PORT}/medbridge-ai/`,
    timeout: 60_000,
    reuseExistingServer: !process.env.CI,
  },
});
