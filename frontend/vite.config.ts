import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";
import { embedDemoData } from "./scripts/embed-demo-data.ts";
import { cspMetaTag } from "./src/build/csp.ts";
import { ADMIN_ALIASES, adminAliasHtml, reviewIndexHtml } from "./src/build/reviewHtml.ts";
import { publicDemoIndexHtml } from "./src/build/publicDemo.ts";
import { rootLandingIndexHtml } from "./src/build/rootLanding.ts";
import { saasServiceWorker } from "./src/build/swPlugin.ts";

// VITE_DEMO=1 builds the static browser demo (no backend); its data files are copied into
// public/demo-data by scripts/build-demo-data.mjs. The demo is published on GitHub Pages at
// https://medbridge.rsprsai.com/ (custom domain, site root), so it is built for "/" by default.
// DEMO_BASE_PATH overrides it (for example "/medbridge-ai/" to serve the demo from a sub-path).
const demo = process.env.VITE_DEMO === "1";
const base = demo ? (process.env.DEMO_BASE_PATH ?? "/") : "/";
// VITE_SINGLEFILE=1 (npm run build:preview) makes the offline preview: one self-contained index.html
// that opens from file:// (demo mode, hash routing, demo data embedded, no CSP meta because the
// script is inline). It is a review artifact only and is never deployed.
const single = process.env.VITE_SINGLEFILE === "1";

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

// Review build only (VITE_REVIEW_ENV=1): the site root (index.html) becomes the common sign-in page
// (src/saas/signin-entry.tsx) instead of the patient app shell, with noindex. Two static pages,
// clinic-admin.html and platform-admin.html, forward to admin.html#clinic and admin.html#platform
// (fixed targets, no script). Every other build is untouched.
const review = process.env.VITE_REVIEW_ENV === "1";
// M9 WP-O: the SaaS app-shell service worker (/sw.js, src/build/swPlugin.ts) ships in the production
// builds only: not the single-file preview and not the demo environment build (its own in-browser database).
const saasSw = !single && process.env.VITE_DEMO_ENV !== "1";
function reviewSignInRoot(): Plugin {
  return {
    name: "medbridge-review-signin-root",
    apply: "build",
    transformIndexHtml: {
      order: "pre",
      handler: (html, ctx) => (/^\/?index\.html$/.test(ctx.path) ? reviewIndexHtml(html) : html), // the site root only (not gcal/callback/index.html)
    },
    generateBundle() {
      for (const a of ADMIN_ALIASES) this.emitFile({ type: "asset", fileName: a.file, source: adminAliasHtml(a.target, a.title) });
    },
  };
}

// Production build only (build:demo sets VITE_ROOT_LANDING=1; owner decision D1 as replaced on 2026-12-20): the
// site root (index.html) becomes the MedBridge landing page (src/saas/landing/landing-entry.tsx, noindex) and
// the v1.1.1 app is served at the unlisted page /records/ (records/index.html, an input of every multi-page
// build). The review build keeps its sign-in root; the demo environment and the single-file preview are untouched.
const rootLanding = process.env.VITE_ROOT_LANDING === "1" && !review && !single && process.env.VITE_DEMO_ENV !== "1";
function rootLandingPage(): Plugin {
  return {
    name: "medbridge-root-landing",
    apply: "build",
    transformIndexHtml: {
      order: "pre",
      handler: (html, ctx) => (/^\/?index\.html$/.test(ctx.path) ? rootLandingIndexHtml(html) : html), // the site root only
    },
  };
}

// M14 public demo (build:public-demo, VITE_PUBLIC_DEMO=1 with VITE_DEMO_ENV=1): one page, index.html, mounts the
// demo chooser and the five workspaces on PGlite (src/demo-env/public); title "MedBridge Demo", noindex and its
// own CSP with connect-src 'self' only (src/build/publicDemo.ts). Relative base so it can live at any origin.
const publicDemo = process.env.VITE_PUBLIC_DEMO === "1" && process.env.VITE_DEMO_ENV === "1" && !single && !review;
function publicDemoPage(): Plugin {
  return {
    name: "medbridge-public-demo",
    apply: "build",
    transformIndexHtml: { order: "pre", handler: (html) => publicDemoIndexHtml(html) },
  };
}

// The demo database passes PGlite its WebAssembly and file bundle itself (gzip-compressed, see
// src/demo-env/boot.ts), so PGlite's own `new URL("./pglite.wasm", import.meta.url)` fallbacks are
// never fetched. Neutralise them so the bundler does not copy (or, in the single-file preview,
// inline) 16 MB of uncompressed duplicates.
function pgliteNoDefaultAssets(): Plugin {
  const rx = /new URL\(\s*["'](?:\.\/)?(?:pglite\.wasm|pglite\.data|initdb\.wasm)["']\s*,\s*import\.meta\.url\s*\)/g;
  return {
    name: "medbridge-pglite-no-default-assets",
    apply: "build",
    enforce: "pre",
    transform(code, id) {
      if (!id.includes("@electric-sql/pglite") || !code.includes("import.meta.url")) return null;
      return { code: code.replace(rx, 'new URL("about:blank")'), map: null };
    },
  };
}

export default defineConfig({
  // __REVIEW_ENV__ (build:review): the invite-only review site; review banner + password/TOTP sign-in.
  define: { __DEMO_ENV__: JSON.stringify(process.env.VITE_DEMO_ENV === "1"), __REVIEW_ENV__: JSON.stringify(process.env.VITE_REVIEW_ENV === "1"), __SAAS_SW__: JSON.stringify(saasSw), __ROOT_LANDING__: JSON.stringify(rootLanding), __PUBLIC_DEMO__: JSON.stringify(publicDemo) },
  base: single || publicDemo ? "./" : base,
  publicDir: single ? false : "public",
  plugins: single ? [pgliteNoDefaultAssets(), react(), tailwindcss(), embedDemoData(), viteSingleFile()] : publicDemo ? [pgliteNoDefaultAssets(), react(), tailwindcss(), publicDemoPage()] : [pgliteNoDefaultAssets(), react(), tailwindcss(), contentSecurityPolicy(), ...(review ? [reviewSignInRoot()] : []), ...(rootLanding ? [rootLandingPage()] : []), ...(saasSw ? [saasServiceWorker(review)] : [])],
  server: {
    port: 5173,
    fs: { allow: [".."] },
    proxy: { "/api": { target: process.env.API_URL ?? "http://127.0.0.1:8000", changeOrigin: true } },
  },
  // The four SaaS workspace entry points (M1) are separate pages next to the patient app; records/index.html is
  // the v1.1.1 app again at /records/ (the production root is the landing page, rootLandingPage above). The
  // single-file preview has one page; its demo reaches the workspaces through #/w/<workspace>.
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 1500,
    rollupOptions: single ? {} : publicDemo ? { input: { main: "index.html" } } : { input: { main: "index.html", records: "records/index.html", patient: "patient.html", family: "family.html", doctor: "doctor.html", admin: "admin.html", welcome: "welcome.html", signin: "signin.html", gcalCallback: "gcal/callback/index.html" } },
  },
  // The demo database worker (src/demo-env/pglite.worker.ts) is inlined as a blob: worker so it also runs
  // in the single-file preview: one chunk (a blob: worker cannot fetch siblings), classic format because
  // Chrome refuses a blob: *module* worker from file:// (opaque origin) while a classic one starts.
  worker: { format: "iife", plugins: () => [pgliteNoDefaultAssets()], rollupOptions: { output: { codeSplitting: false } } },
  optimizeDeps: { exclude: ["@electric-sql/pglite"] },
});
