import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// VITE_DEMO=1 builds the static browser demo (no backend); its data files are copied into
// public/demo-data by scripts/build-demo-data.mjs.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    fs: { allow: [".."] },
    proxy: { "/api": { target: process.env.API_URL ?? "http://127.0.0.1:8000", changeOrigin: true } },
  },
  build: { target: "es2022", chunkSizeWarningLimit: 1500 },
});
