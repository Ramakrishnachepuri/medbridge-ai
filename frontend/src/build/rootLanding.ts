// Owner decision D1 (replaced 2026-12-20): in the production build (build:demo, VITE_ROOT_LANDING=1) the site
// root (index.html) is the MedBridge landing page (src/saas/landing/landing-entry.tsx), noindex, and the
// v1.1.1 app moves to the unlisted page /records/ (records/index.html, same origin, so the device database
// medbridge-personal stays readable). Pure string helpers so vitest can check them.
export const LEGACY_PATH = "/records/";
export const LEGACY_HTML = "records/index.html";
export const LANDING_ENTRY = "/src/saas/landing/landing-entry.tsx";

export function rootLandingIndexHtml(html: string): string {
  const out = html
    .replace('src="/src/main.tsx"', `src="${LANDING_ENTRY}"`)
    .replace(/<title>[^<]*<\/title>/, "<title>MedBridge: Your health, connected for life</title>")
    .replace(/<meta name="description"[^>]*\/>/, '<meta name="robots" content="noindex" />\n    <meta name="description" content="MedBridge brings patients, families, doctors and clinics together." />');
  if (!out.includes(LANDING_ENTRY) || out.includes("/src/main.tsx") || !out.includes('name="robots" content="noindex')) throw new Error("root index.html: landing entry or noindex not applied");
  return out;
}
