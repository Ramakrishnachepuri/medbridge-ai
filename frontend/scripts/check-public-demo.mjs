// M14 public demo build guard (build:public-demo, after check-bundle.mjs demo). The public demo is a static site
// at its own origin that must never reach production: no production address (site, API or Render host), no
// credential or key pattern, a page policy that connects to its own origin only, the "MedBridge Demo" title,
// noindex, the demo banner, one page only (no v1.1.1 app, no workspace page that would sign in to a server),
// relative asset paths (hostable at any origin) and no service worker.
// usage: node scripts/check-public-demo.mjs <distDir>
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const dir = process.argv[2];
if (!dir || !existsSync(dir)) {
  console.error("usage: check-public-demo.mjs <distDir>");
  process.exit(2);
}
const files = [];
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(p);
  }
};
walk(dir);
const textual = files.filter((f) => /\.(js|mjs|html|css|json|txt|svg|webmanifest)$/.test(f));
const text = textual.map((f) => [relative(dir, f), readFileSync(f, "utf8")]);
const bad = [];

// Production addresses and credentials. The demo build must not hold any of them.
export const PRODUCTION_NEEDLES = [
  ["rsprsai.com", "production site address"],
  ["onrender.com", "Render host (production or review API or site)"],
  ["medbridge-saas-api", "production API service name"],
  ["medbridge-review-api", "review API service name"],
  ["medbridge-api-", "v1.1.1 API host"],
  ["api.medbridge", "API host"],
  ["resend.com", "email provider"],
];
// The FHIR profile namespace of the record export (pgliteExport.ts and the importer) is an identifier written
// into the exported JSON, never fetched (and the page policy allows no request to it). It is the only allowed
// mention of the site's name.
const ALLOWED = ["https://medbridge.rsprsai.com/fhir/StructureDefinition"];
const SECRET_PATTERNS = [
  [/\bre_[A-Za-z0-9]{16,}/, "Resend API key"],
  [/\bsk-[A-Za-z0-9]{20,}/, "secret key"],
  [/\bAIza[0-9A-Za-z_-]{30,}/, "Google API key"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "private key"],
  [/GOCSPX-[A-Za-z0-9_-]{10,}/, "Google OAuth client secret"],
  [/[0-9]{6,}-[a-z0-9]{20,}\.apps\.googleusercontent\.com/, "Google OAuth client id"],
  [/postgres(?:ql)?:\/\/[^"'\s]*:[^"'\s]*@/, "database URL with a password"],
];
for (const [f, raw] of text) {
  const t = ALLOWED.reduce((x, a) => x.replaceAll(a, ""), raw);
  for (const [needle, what] of PRODUCTION_NEEDLES) if (t.includes(needle)) bad.push(`${what} ("${needle}") in ${f}`);
  for (const [re, what] of SECRET_PATTERNS) if (re.test(t)) bad.push(`${what} pattern in ${f}`);
}

const index = text.find(([f]) => f === "index.html")?.[1] ?? "";
if (!index) bad.push("no index.html");
if (!index.includes("<title>MedBridge Demo</title>")) bad.push('index.html title is not "MedBridge Demo"');
if (!index.includes('<meta name="robots" content="noindex, nofollow, noarchive" />')) bad.push("index.html is not noindex");
const csp = index.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] ?? "";
if (!csp) bad.push("index.html has no Content Security Policy");
else {
  const connect = csp.split(";").map((s) => s.trim()).find((s) => s.startsWith("connect-src"));
  if (connect !== "connect-src 'self'") bad.push(`CSP connect-src must be 'self' only, got "${connect}"`);
  if (!/worker-src 'self' blob:/.test(csp)) bad.push("CSP does not allow the blob: demo database worker");
  if (!/'wasm-unsafe-eval'/.test(csp)) bad.push("CSP does not allow WebAssembly (PGlite)");
}
if (/(src|href)="\/(?!\/)/.test(index)) bad.push("index.html has an absolute (/...) asset path; the public demo needs a relative base");
if (!text.some(([, t]) => t.includes("demo-env-banner") && t.includes("Not a healthcare service"))) bad.push("no public demo banner in the build");
for (const page of ["records/index.html", "patient.html", "family.html", "doctor.html", "admin.html", "signin.html", "welcome.html", "sw.js"]) if (existsSync(join(dir, page))) bad.push(`${page} must not be in the public demo build`);
if (text.some(([, t]) => t.includes("X-MB-CSRF"))) bad.push("the server session client (X-MB-CSRF) is in the public demo build");

if (bad.length) {
  console.error(`check-public-demo FAILED:\n  ${bad.join("\n  ")}`);
  process.exit(1);
}
console.log(`check-public-demo: OK, ${files.length} files in ${dir} (${textual.length} text files scanned)`);
