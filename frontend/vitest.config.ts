import { defineConfig } from "vitest/config";

export default defineConfig({
  define: { __DEMO_ENV__: "false", __REVIEW_ENV__: "false", __SAAS_SW__: "false", __ROOT_LANDING__: "false", __PUBLIC_DEMO__: "false" },
  test: { include: ["src/**/*.test.ts"], environment: "node", setupFiles: ["src/app/test-setup.ts"] },
});
