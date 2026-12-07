import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// VITE_DEMO=1 builds the static browser demo (no backend); its data files are copied into
// public/demo-data by scripts/build-demo-data.mjs. The demo is published on GitHub Pages at
// https://ramakrishnachepuri.github.io/medbridge-ai/, so it is built under that path by default.
// DEMO_BASE_PATH overrides it (use "/" to serve the demo from the root).
const demo = process.env.VITE_DEMO === "1";
const base = demo ? (process.env.DEMO_BASE_PATH ?? "/medbridge-ai/") : "/";

export default defineConfig({
  base,
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    fs: { allow: [".."] },
    proxy: { "/api": { target: process.env.API_URL ?? "http://127.0.0.1:8000", changeOrigin: true } },
  },
  build: { target: "es2022", chunkSizeWarningLimit: 1500 },
});
