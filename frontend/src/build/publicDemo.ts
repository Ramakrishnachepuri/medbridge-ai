// M14 public demo (owner 2026-12-23, build:public-demo, VITE_PUBLIC_DEMO=1): a static site that family and
// friends open from the landing page's "Try the demo" button. One page (index.html) mounts the demo chooser
// and the five workspaces on PGlite in the browser (src/demo-env/public). It has its own origin, a relative
// base ("./") so it can be hosted anywhere, a "MedBridge Demo" title, noindex, and a Content Security Policy
// that lets it connect to its own origin only: no API, no medicine service, no other host.
// Pure string helpers so vitest can check them without a build.
export const PUBLIC_DEMO_ENTRY = "/src/demo-env/public/entry.tsx";
export const PUBLIC_DEMO_TITLE = "MedBridge Demo";

/** The public demo's page policy. 'wasm-unsafe-eval' compiles PGlite and the OCR engine; worker-src blob:
 * starts the demo database worker (inlined, see vite.config.ts); connect-src 'self' only. */
export function publicDemoCsp(): string {
  const d: [string, string[]][] = [
    ["default-src", ["'self'"]],
    ["script-src", ["'self'", "'wasm-unsafe-eval'"]],
    ["worker-src", ["'self'", "blob:"]],
    ["style-src", ["'self'"]],
    ["font-src", ["'self'"]],
    ["img-src", ["'self'", "data:", "blob:"]],
    ["connect-src", ["'self'"]],
    ["frame-src", ["'self'", "blob:"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    ["form-action", ["'none'"]],
  ];
  return d.map(([k, v]) => `${k} ${v.join(" ")}`).join("; ");
}

export function publicDemoIndexHtml(html: string): string {
  const out = html
    .replace('src="/src/main.tsx"', `src="${PUBLIC_DEMO_ENTRY}"`)
    .replace(/<title>[^<]*<\/title>/, `<title>${PUBLIC_DEMO_TITLE}</title>`)
    .replace(
      /<meta name="description"[^>]*\/>/,
      `<meta name="robots" content="noindex, nofollow, noarchive" />\n    <meta name="description" content="MedBridge Demo with made-up sample data. Not a healthcare service." />\n    <meta http-equiv="Content-Security-Policy" content="${publicDemoCsp()}" />\n    <meta name="referrer" content="no-referrer" />`,
    );
  if (!out.includes(PUBLIC_DEMO_ENTRY) || out.includes("/src/main.tsx") || !out.includes('name="robots" content="noindex') || !out.includes(`<title>${PUBLIC_DEMO_TITLE}</title>`)) throw new Error("public demo index.html: entry, title or noindex not applied");
  return out;
}
