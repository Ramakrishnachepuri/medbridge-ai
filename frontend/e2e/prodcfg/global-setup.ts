// WS4 prodcfg: enrol the five synthetic accounts once through the real one-time enrolment endpoint (as e2e-review does),
// keep their passwords and authenticator secrets in frontend/.review-e2e/creds.json (git-ignored, throwaway database),
// then snapshot the database so each test starts from the same state (e2e-review/fixtures.ts restores it).
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRODCFG_API_PORT, PRODCFG_BOOTSTRAP_TOKEN } from "../../playwright.prodcfg.config";
import { type Account, CREDS_FILE, STATE_DIR } from "../../e2e-review/creds";
import { reviewDb } from "../../e2e-review/fixtures";

const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;/g, "'");

/** No spec may mock the API or set a switch: the acceptance is the production values plus the run's activation. */
function noMocksNoSwitches() {
  const dir = import.meta.dirname;
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".spec.ts"))) {
    const src = readFileSync(join(dir, f), "utf8");
    if (/\bpage\.route\(|\bcontext\.route\(|routeFromHAR|SAAS_FLAG_|test\.skip|test\.fixme|\.only\(|setTimeout\(/.test(src)) throw new Error(`${f}: no mocked API, no switch, no skip, only or sleeps in prodcfg specs`);
    if (!/from "\.\.\/\.\.\/e2e-review\/fixtures"/.test(src)) throw new Error(`${f}: import test from e2e-review/fixtures (fresh database per test)`);
  }
}

export default async function globalSetup() {
  noMocksNoSwitches();
  rmSync(STATE_DIR, { recursive: true, force: true });
  mkdirSync(STATE_DIR, { recursive: true });
  const r = await fetch(`http://127.0.0.1:${PRODCFG_API_PORT}/api/v2/review/enrol`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token: PRODCFG_BOOTSTRAP_TOKEN, reissue: "" }),
  });
  const html = await r.text();
  if (r.status !== 200) throw new Error(`enrolment returned ${r.status}`);
  const out: Record<string, Account> = {};
  for (const card of html.split("<div class='card'>").slice(1)) {
    const m = card.match(/^<b>([^<]+)<\/b><br>([^<]+)<br>.*?Password[^<]*<\/span> <code>([^<]+)<\/code>.*?<code>([A-Z2-7]+)<\/code>/s);
    if (!m) continue;
    const email = decode(m[2]);
    out[email] = { label: decode(m[1]), email, password: decode(m[3]), secret: m[4] };
  }
  if (Object.keys(out).length !== 5) throw new Error(`expected 5 freshly enrolled accounts, got ${Object.keys(out).length}`);
  writeFileSync(CREDS_FILE, JSON.stringify(out));
  // the switches the server actually serves, written for the report (GET /auth/options, no sign-in)
  const o = await (await fetch(`http://127.0.0.1:${PRODCFG_API_PORT}/api/v2/auth/options`)).json();
  writeFileSync(join(STATE_DIR, "auth-options.json"), JSON.stringify(o, null, 2));
  reviewDb("snapshot");
}
