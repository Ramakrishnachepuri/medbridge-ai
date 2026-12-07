import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests for the static browser demo (VITE_DEMO=1 build in dist-demo), the same code the
 * portfolio page runs. Medicine APIs are mocked in these tests, so they do not depend on the network.
 * Build first: npm run build:demo
 */
const PORT = Number(process.env.E2E_DEMO_PORT ?? 4174);
// The demo is built for https://ramakrishnachepuri.github.io/medbridge-ai/, so it is served under that path here too.
const BASE_PATH = process.env.DEMO_BASE_PATH ?? "/medbridge-ai/";

// The manual live check (LIVE_URL) can run behind an HTTP proxy that needs a login.
function proxyFromEnv() {
  const u = process.env.LIVE_URL ? process.env.HTTPS_PROXY || process.env.https_proxy : undefined;
  if (!u) return undefined;
  const x = new URL(u);
  return { server: `${x.protocol}//${x.host}`, username: decodeURIComponent(x.username), password: decodeURIComponent(x.password) };
}

export default defineConfig({
  testDir: "./e2e-demo",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${PORT}${BASE_PATH}`, trace: "retain-on-failure", proxy: proxyFromEnv() },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 900 } } },
    { name: "mobile-390", use: { ...devices["Desktop Chrome"], viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
  // Live checks (LIVE_URL) go to the published site, so no local server is started for them.
  webServer: process.env.LIVE_URL ? undefined : {
    command: `npx vite preview --outDir dist-demo --base ${BASE_PATH} --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}${BASE_PATH}`,
    timeout: 60_000,
    reuseExistingServer: !process.env.CI,
  },
});
