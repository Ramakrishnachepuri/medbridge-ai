// Enrols the five invited review accounts once through the real one-time enrolment endpoint
// (POST /api/v2/review/enrol with the bootstrap token) and keeps their passwords and authenticator
// secrets in frontend/.review-e2e/creds.json (git-ignored, synthetic throwaway database only).
// M9 test isolation: then snapshots that database (scripts/review-e2e-db.py snapshot); the auto fixture in
// fixtures.ts restores it before every test, so each test starts from exactly this state.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { E2E_BOOTSTRAP_TOKEN, REVIEW_API_PORT } from "../playwright.review.config";
import { type Account, CREDS_FILE, SEEDED_AT_FILE, STATE_DIR } from "./creds";
import { reviewDb } from "./fixtures";

const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;/g, "'");

/** Every spec must take `test` from fixtures.ts (the per-test fresh database), never straight from Playwright. */
function everySpecIsIsolated() {
  const dir = import.meta.dirname;
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".spec.ts"))) {
    const src = readFileSync(join(dir, f), "utf8");
    if (!/import \{[^}]*\btest\b[^}]*\} from "\.\/fixtures"/.test(src) || /import \{[^}]*\btest\b[^}]*\} from "@playwright\/test"/.test(src))
      throw new Error(`${f}: import test from "./fixtures" (per-test fresh database), not from @playwright/test`);
  }
}

export default async function globalSetup() {
  everySpecIsIsolated();
  rmSync(STATE_DIR, { recursive: true, force: true });
  mkdirSync(STATE_DIR, { recursive: true });
  const r = await fetch(`http://127.0.0.1:${REVIEW_API_PORT}/api/v2/review/enrol`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token: E2E_BOOTSTRAP_TOKEN, reissue: "" }),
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
  if (Object.keys(out).length !== 5) throw new Error(`expected 5 freshly enrolled review accounts, got ${Object.keys(out).length} (use a fresh database or REVIEW_E2E_RESET=1)`);
  writeFileSync(CREDS_FILE, JSON.stringify(out));
  // Time-of-day RCA (m9/UI2-REPORT.md): the seeded visits are relative to the seed's own clock, not the test's.
  writeFileSync(SEEDED_AT_FILE, reviewDb("seeded-at"));
  reviewDb("snapshot");
}
