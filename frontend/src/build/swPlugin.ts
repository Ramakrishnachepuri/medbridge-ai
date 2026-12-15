// M9 WP-O: emits /sw.js, the SaaS app-shell service worker (src/saas/offline/swCore.ts), with the
// list of static files it precaches. The list is computed from the bundle: the SaaS workspace pages
// (and, in the review build, the common sign-in root and the two admin aliases), every JS and CSS
// file they load (static and lazy imports), the fonts their CSS names and the favicon. The heavy
// on-device engines (PDF reader, OCR, the demo database) are left out: what they do needs the
// internet in the SaaS workspaces anyway. The build fails if the list names anything under /api/.
import { createHash } from "node:crypto";
import type { Plugin } from "vite";
import { type SwManifest, swSource } from "../saas/offline/swCore.ts";

type Chunk = { type: "chunk"; fileName: string; imports: string[]; dynamicImports: string[]; moduleIds?: string[]; viteMetadata?: { importedCss: Set<string>; importedAssets: Set<string> } };
type Asset = { type: "asset"; fileName: string; source: string | Uint8Array };
export type BundleLike = Record<string, Chunk | Asset | { type: string; fileName: string }>;

/** Workspace pages every SaaS build has; the review build adds its sign-in root and admin aliases. */
export const SAAS_PAGES = ["patient", "family", "doctor", "admin"];
export const REVIEW_PAGES = ["index.html", "clinic-admin.html", "platform-admin.html"];
const HEAVY = /pdfjs-dist|tesseract|@electric-sql\/pglite|demo-env\//;

const text = (a: Asset) => (typeof a.source === "string" ? a.source : Buffer.from(a.source).toString("utf8"));

export function manifestFromBundle(bundle: BundleLike, base: string, review: boolean): SwManifest {
  const byName = new Map(Object.values(bundle).map((f) => [f.fileName, f]));
  const pages = [...SAAS_PAGES.map((p) => `${p}.html`), ...(review ? REVIEW_PAGES : [])].filter((p) => byName.get(p)?.type === "asset");
  if (!pages.includes("patient.html")) throw new Error("sw: patient.html is not in the bundle");
  const keep = new Set<string>();
  const extra = new Set<string>();
  const visit = (name: string) => {
    if (keep.has(name)) return;
    const f = byName.get(name);
    if (!f) return;
    if (f.type === "chunk") {
      const c = f as Chunk;
      if ((c.moduleIds ?? []).some((id) => HEAVY.test(id)) && !(c.moduleIds ?? []).some((id) => /src\/saas\//.test(id))) return;
      keep.add(name);
      c.imports.forEach(visit);
      c.dynamicImports.forEach(visit);
      c.viteMetadata?.importedCss.forEach(visit);
      c.viteMetadata?.importedAssets.forEach((a) => /\.(woff2|svg|png)$/.test(a) && visit(a));
    } else if (f.type === "asset") {
      keep.add(name);
      if (name.endsWith(".css")) for (const m of text(f as Asset).matchAll(/url\(\s*["']?([^"')]+\.woff2)["']?\s*\)/g)) visit(m[1].replace(/^\.?\/?/, "").replace(/^.*?assets\//, "assets/"));
    }
  };
  for (const p of pages) {
    const html = text(byName.get(p) as Asset);
    for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
      const ref = m[1];
      if (/^[a-z]+:|^\/\//i.test(ref) || ref.startsWith("#")) continue;
      const rel = ref.startsWith(base) ? ref.slice(base.length) : ref.replace(/^\.?\//, "");
      if (byName.has(rel)) visit(rel);
      else if (/^[\w.-]+\.(svg|ico|png)$/.test(rel)) extra.add(rel); // public/ files (favicon)
    }
  }
  const files = [...pages, ...[...keep].filter((f) => !pages.includes(f)).sort(), ...[...extra].sort()].map((f) => base + f);
  const bad = files.filter((f) => f.includes("/api/") || f.endsWith(".map") || f.endsWith(".mjs"));
  if (bad.length) throw new Error(`sw: refusing to precache ${bad.join(", ")}`);
  const routes: [string, string][] = [];
  for (const p of pages) {
    const name = p.replace(/\.html$/, "");
    routes.push([base + p, base + p]);
    if (SAAS_PAGES.includes(name)) routes.push([`${base}${name}/`, base + p], [`${base}${name}`, base + p]);
  }
  if (review && pages.includes("index.html")) routes.push([base, `${base}index.html`]);
  const h = createHash("sha256");
  for (const f of files) h.update(f + "\n");
  for (const p of pages) h.update(text(byName.get(p) as Asset));
  return { version: h.digest("hex").slice(0, 16), base, files, routes };
}

export function saasServiceWorker(review: boolean): Plugin {
  let base = "/";
  return {
    name: "medbridge-saas-sw",
    apply: "build",
    configResolved(c) {
      base = c.base;
    },
    generateBundle: {
      order: "post",
      handler(_o, bundle) {
        const m = manifestFromBundle(bundle as unknown as BundleLike, base, review);
        this.emitFile({ type: "asset", fileName: "sw.js", source: swSource(m) });
      },
    },
  };
}
