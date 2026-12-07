import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["src/**/*.test.ts"], environment: "node", setupFiles: ["src/app/test-setup.ts"] },
});
