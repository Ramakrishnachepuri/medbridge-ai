// Build guard (architecture.md 3, acceptance B1/B5): the production patient bundle must not
// contain simulated role switching, the demo banner or the in-browser demo database; the demo
// build must contain the banner and must not name a live provider adapter. The review build
// (build:review) follows every production rule and must carry the REVIEW banner and the review
// password + authenticator sign-in; other production builds must not.
// usage: node scripts/check-bundle.mjs <distDir> production|demo|review [root-landing]
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const [dir, kind] = process.argv.slice(2);
if (!dir || !["production", "demo", "review"].includes(kind)) {
  console.error("usage: check-bundle.mjs <distDir> production|demo|review");
  process.exit(2);
}
const files = [];
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(js|html|css)$/.test(f)) files.push(p);
  }
};
walk(dir);
const text = files.map((f) => [f, readFileSync(f, "utf8")]);
const FORBIDDEN_IN_PRODUCTION = [
  ["role-switcher", "role switcher test id"],
  ["Role dashboards", "role dashboards text"],
  ["menu-role-", "role switch menu items"],
  ["acct-role-", "account role switch"],
  ["menu-workspaces", "demo workspace switcher"],
  ["demo-env-banner", "DEMO environment banner"],
  ["demo-persona", "simulated sign-in"],
  ["Switch role to see each side", "simulated role dashboards page"],
  ["pglite.wasm", "in-browser demo database"],
  ["dr-reauth-demo-code", "confirm-it-is-you code shown on screen (in-browser demo only)"],
];
const REVIEW_ONLY = [
  ["review-banner", "REVIEW environment banner"],
  ["review-signin", "review password + authenticator sign-in"],
  ["review-common-signin", "review common sign-in page"],
];
// M9 DEC-7: auth tokens stay in memory. No built file may put a token name next to a browser storage API
// (the v1.1.1 app's own IndexedDB and localStorage hold health data and settings, never a token).
const TOKEN_NAMES = /access_token|csrf_token|refresh_token|mb_refresh|X-MB-CSRF/;
const STORAGE_APIS = /localStorage|sessionStorage|indexedDB|document\.cookie/g;
function tokenNearStorage(t) {
  const hits = [];
  for (const m of t.matchAll(STORAGE_APIS)) {
    const around = t.slice(Math.max(0, m.index - 400), m.index + 400);
    if (TOKEN_NAMES.test(around)) hits.push(`${m[0]} within 400 characters of ${around.match(TOKEN_NAMES)[0]}`);
  }
  return hits;
}
const LIVE_ADAPTERS = ["razorpay_live", "whatsapp_live", "esign_live"];
let bad = [];
if (kind === "production" || kind === "review") {
  for (const [needle, what] of FORBIDDEN_IN_PRODUCTION) for (const [f, t] of text) if (t.includes(needle)) bad.push(`${what} ("${needle}") in ${f}`);
  for (const [f, t] of text) for (const h of tokenNearStorage(t)) bad.push(`auth token name next to browser storage (${h}) in ${f}`);
  if (!text.some(([, t]) => t.includes("/auth/session") && t.includes("X-MB-CSRF"))) bad.push("no in-memory session client (POST /auth/session + X-MB-CSRF) in the build");
  if (kind === "production") for (const [needle, what] of REVIEW_ONLY) for (const [f, t] of text) if (t.includes(needle)) bad.push(`${what} ("${needle}") in production build ${f}`);
  if (kind === "review") {
    for (const [needle, what] of REVIEW_ONLY) if (!text.some(([, t]) => t.includes(needle))) bad.push(`review build has no ${what}`);
    // The review site root is the common sign-in page (noindex), not the patient app shell.
    const index = text.find(([f]) => f === join(dir, "index.html"))?.[1] ?? "";
    if (!index.includes('name="robots" content="noindex')) bad.push("review index.html is not noindex");
    if (/<title>MedBridge( AI)?<\/title>/.test(index) || index.includes("/src/main.tsx")) bad.push("review index.html is still the patient app shell");
    // M10 UAT 2026-12-17 (E5): the brand is "MedBridge" alone; no built html page title or meta says "MedBridge AI"
    for (const [f, t] of text) if (f.endsWith(".html") && /<title>[^<]*MedBridge AI|<meta[^>]*MedBridge AI/.test(t)) bad.push(`"MedBridge AI" in the title or meta of ${f}`);
    for (const f of ["clinic-admin.html", "platform-admin.html"]) {
      const t = text.find(([p]) => p === join(dir, f))?.[1] ?? "";
      if (!t.includes('url=/admin.html#') || !t.includes("noindex")) bad.push(`review build has no ${f} forwarding to admin.html`);
    }
  }
} else {
  if (!text.some(([, t]) => t.includes("demo-env-banner"))) bad.push("demo build has no DEMO banner");
  for (const a of LIVE_ADAPTERS) for (const [f, t] of text) if (new RegExp(`VITE_[A-Z_]*PROVIDER[^\\n]{0,40}${a}`).test(t) || t.includes(`"${a}"`)) bad.push(`live adapter ${a} referenced in demo build ${f}`);
}
// Owner decision D1 (replaced 2026-12-20). Every production build keeps the v1.1.1 app at the unlisted page
// /records/ (noindex). The deployed production build (build:demo, third argument "root-landing") must have the
// MedBridge landing page at the site root (noindex), never the v1.1.1 app, and no link to /records/ on it.
if (kind === "production") {
  const page = (f) => text.find(([p]) => p === join(dir, f))?.[1] ?? "";
  const records = page(join("records", "index.html"));
  if (!records) bad.push("no records/index.html (the v1.1.1 app at /records/)");
  else {
    if (!records.includes('name="robots" content="noindex')) bad.push("records/index.html is not noindex");
    if (!/<title>MedBridge<\/title>/.test(records)) bad.push("records/index.html is not the v1.1.1 app page");
  }
  if (process.argv[4] === "root-landing") {
    const index = page("index.html");
    if (!index.includes('name="robots" content="noindex')) bad.push("root index.html (landing) is not noindex");
    if (!index.includes("<title>MedBridge: Your health, connected for life</title>")) bad.push("root index.html is not the MedBridge landing page");
    if (index.includes("records/")) bad.push("root index.html links to the v1.1.1 page");
  }
}
// M9 WP-O: the SaaS app-shell service worker. Production and review builds that have the patient
// workspace ship /sw.js; its precache list names only static files (never /api/, a source map or a
// worker module) and the worker never touches web storage or stores a run-time response. Demo builds
// (single-file preview, demo environment) ship no service worker.
const sw = text.find(([f]) => f === join(dir, "sw.js"))?.[1];
const hasPatient = text.some(([f]) => f === join(dir, "patient.html"));
if (kind === "production" || kind === "review") {
  if (hasPatient && !sw) bad.push("no sw.js (SaaS app-shell service worker) in a production build");
  if (sw) {
    const m = sw.match(/\(self, (\{.*\})\);/s);
    let files = [];
    try {
      files = JSON.parse(m ? m[1] : "null").files;
    } catch {
      bad.push("sw.js has no readable precache list");
    }
    if (!Array.isArray(files) || !files.includes("/patient.html")) bad.push("sw.js does not precache /patient.html");
    else for (const f of files) if (f.includes("/api/") || f.endsWith(".map") || f.endsWith(".mjs")) bad.push(`sw.js precaches ${f}`);
    for (const needle of ["localStorage", "sessionStorage", "indexedDB", ".put(", "access_token"]) if (sw.includes(needle)) bad.push(`sw.js contains ${needle}`);
    if (kind === "review" && !files.includes("/index.html")) bad.push("review sw.js does not precache the common sign-in page");
  }
} else if (sw) bad.push("demo build ships a service worker (sw.js)");
// UAT P1 (2026-12-30): first-load script per workspace page. Every workspace page used to load every
// workspace's screens (2.69 MB raw in one 1.90 MB shared chunk). First load = the page's module scripts and
// everything they import statically; the screens of each workspace are separate chunks (src/saas/lazyPart.tsx).
// The cap keeps the shell and the MedlinePlus corpus (Ask answers offline from it) with room to grow, and no
// page may load another workspace's screens statically.
const FIRST_LOAD_CAP = 2_000_000;
const SCREEN_CHUNKS = { patient: ["PatientApp", "PatientWorkspace"], family: ["FamilyWorkspace"], doctor: ["DoctorWorkspace", "DoctorMessages"], admin: ["AdminWorkspace", "ClinicInsights"] };
if ((kind === "production" || kind === "review") && hasPatient) {
  const STATIC_IMPORT = /(?:\bimport\s*(?:[\w$*{}\s,]+?\s*from\s*)?|\bexport\s*(?:[\w$*{}\s,]+?\s*)from\s*)["'](\.{1,2}\/[^"']+?\.js)["']/g;
  const firstLoad = (html) => {
    const seen = new Set();
    const visit = (p) => {
      if (seen.has(p)) return;
      seen.add(p);
      const t = text.find(([f]) => f === p)?.[1];
      if (t === undefined) return bad.push(`first-load script ${p} is missing`);
      for (const m of t.matchAll(STATIC_IMPORT)) visit(join(dirname(p), m[1]));
    };
    for (const m of html.matchAll(/<script[^>]*type="module"[^>]*src="([^"]+)"|<link[^>]*rel="modulepreload"[^>]*href="([^"]+)"/g)) visit(join(dir, (m[1] ?? m[2]).replace(/^\//, "")));
    return [...seen];
  };
  for (const ws of Object.keys(SCREEN_CHUNKS)) {
    const html = text.find(([f]) => f === join(dir, `${ws}.html`))?.[1];
    if (html === undefined) continue;
    const scripts = firstLoad(html);
    const bytes = scripts.reduce((n, f) => n + statSync(f).size, 0);
    if (bytes > FIRST_LOAD_CAP) bad.push(`${ws}.html first-load script is ${bytes} bytes, over the ${FIRST_LOAD_CAP} cap (UAT P1: each workspace's screens load as their own chunks)`);
    for (const [other, names] of Object.entries(SCREEN_CHUNKS)) {
      if (other === ws) continue;
      for (const f of scripts) if (names.some((n) => basename(f).startsWith(`${n}-`))) bad.push(`${ws}.html loads the ${other} screens (${basename(f)}) on first load`);
    }
  }
}
if (bad.length) {
  console.error(`check-bundle (${kind}) FAILED:\n  ${bad.join("\n  ")}`);
  process.exit(1);
}
console.log(`check-bundle (${kind}): OK, ${files.length} files checked in ${dir}`);
