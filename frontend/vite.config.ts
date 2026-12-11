import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { cspMetaTag } from "./src/build/csp.ts";

// VITE_DEMO=1 builds the static browser demo (no backend); its data files are copied into
// public/demo-data by scripts/build-demo-data.mjs. The demo is published on GitHub Pages at
// https://medbridge.rsprsai.com/ (custom domain, site root), so it is built for "/" by default.
// DEMO_BASE_PATH overrides it (for example "/medbridge-ai/" to serve the demo from a sub-path).
const demo = process.env.VITE_DEMO === "1";
const base = demo ? (process.env.DEMO_BASE_PATH ?? "/") : "/";

// Production builds carry a Content Security Policy as a <meta> tag (see src/build/csp.ts). The dev
// server is left without one because Vite's hot reload injects inline scripts.
function contentSecurityPolicy(): Plugin {
  return {
    name: "medbridge-csp",
    apply: "build",
    transformIndexHtml: {
      order: "pre",
      handler: (html) => html.replace(/<meta charset="UTF-8" \/>/, (m) => `${m}\n    ${cspMetaTag(process.env.VITE_API_BASE)}`),
    },
  };
}

export default defineConfig({
  base,
  plugins: [react(), tailwindcss(), contentSecurityPolicy()],
  server: {
    port: 5173,
    fs: { allow: [".."] },
    proxy: { "/api": { target: process.env.API_URL ?? "http://127.0.0.1:8000", changeOrigin: true } },
  },
  build: { target: "es2022", chunkSizeWarningLimit: 1500 },
});
