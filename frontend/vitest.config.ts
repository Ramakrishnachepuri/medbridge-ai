import { defineConfig } from "vitest/config";

export default defineConfig({
  define: { __DEMO_ENV__: "false", __REVIEW_ENV__: "false" },
  test: { include: ["src/**/*.test.ts"], environment: "node", setupFiles: ["src/app/test-setup.ts"] },
});
