// Content Security Policy for the static site. GitHub Pages cannot send response headers, so the
// policy is a <meta http-equiv> tag that vite.config.ts writes into index.html at build time.
// It names exactly what the app loads:
//   - scripts, styles and fonts: only from this site (fonts are self-hosted, no CDN);
//   - 'wasm-unsafe-eval': the OCR engine (tesseract.js) compiles its self-hosted WebAssembly core;
//     it allows WebAssembly compilation only, not eval() or new Function();
//   - workers: pdf.js and tesseract run in workers from this site; tesseract starts its worker from
//     a blob: URL that only imports this site's worker.min.js;
//   - connections: this site (demo data, OCR core and language data), the MedBridge API chosen at
//     build time (VITE_API_BASE), and the three public medicine services the browser calls directly;
//   - images: this site, data: and blob: (photos the person picks are previewed from blob: URLs).
// frame-ancestors, report-uri and sandbox are ignored in a <meta> policy, so they are not listed.

/** Medicine services the browser calls directly (src/demo/medicines.ts). */
export const MEDICINE_HOSTS = ["https://rxnav.nlm.nih.gov", "https://api.fda.gov", "https://connect.medlineplus.gov"];

/** The origin of the API base URL, or null when the app is built without a server or calls its own
 * origin ("/": the review site with the Render rewrite of /api/* to the API, M9 S15; 'self' covers it). */
export function apiOrigin(apiBase: string | undefined): string | null {
  const v = (apiBase ?? "").trim();
  if (!v || v === "/") return null;
  const u = new URL(v);
  if (u.protocol !== "https:" && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) throw new Error(`VITE_API_BASE must use https: ${v}`);
  return u.origin;
}

/** Open pilot: Cloudflare Turnstile (optional, free) when the build has VITE_TURNSTILE_SITE_KEY; otherwise the CSP is
 * exactly as before. Its script and its check frame come from this one origin. */
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

/** WS3 (N3.1, PLAN D5): the API host the country suggestion is read from directly (VITE_DETECT_ORIGIN), when the
 * site calls its own origin for everything else; only that origin is added to connect-src. */
export function detectCspOrigin(detect: string | undefined): string | null {
  const v = (detect ?? "").trim();
  if (!v) return null;
  const u = new URL(v);
  if (u.protocol !== "https:" && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) throw new Error(`VITE_DETECT_ORIGIN must use https: ${v}`);
  return u.origin;
}

export function buildCsp(apiBase: string | undefined, turnstile = false, detect?: string): string {
  const api = apiOrigin(apiBase);
  const det = detectCspOrigin(detect);
  const extra = det && det !== api ? [det] : [];
  const cf = turnstile ? [TURNSTILE_ORIGIN] : [];
  const directives: [string, string[]][] = [
    ["default-src", ["'self'"]],
    ["script-src", ["'self'", "'wasm-unsafe-eval'", ...cf]],
    ["worker-src", ["'self'", "blob:"]],
    ["style-src", ["'self'"]],
    ["font-src", ["'self'"]],
    ["img-src", ["'self'", "data:", "blob:"]],
    ["connect-src", ["'self'", ...(api ? [api] : []), ...extra, ...MEDICINE_HOSTS]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    ["form-action", ["'self'"]],
    ...(turnstile ? ([["frame-src", ["'self'", TURNSTILE_ORIGIN]]] as [string, string[]][]) : []),
  ];
  return directives.map(([k, v]) => `${k} ${v.join(" ")}`).join("; ");
}

export function cspMetaTag(apiBase: string | undefined, turnstile = false, detect?: string): string {
  return `<meta http-equiv="Content-Security-Policy" content="${buildCsp(apiBase, turnstile, detect)}" />`;
}
