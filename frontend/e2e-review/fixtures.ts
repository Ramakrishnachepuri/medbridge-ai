// M9 test isolation: every review e2e test starts on its own copy of the same pristine database.
// The auto fixture below restores the review database from the snapshot global-setup.ts took right after
// enrolment (scripts/review-e2e-db.py restore: DROP DATABASE ... WITH (FORCE), CREATE DATABASE ... TEMPLATE
// <db>_pristine) BEFORE each test. So nothing one test does reaches the next: no booking, cancellation,
// session, used authenticator step or sign-in rate-limit bucket (they all live in the database). A test
// that fails half-way leaves its state behind only until the next test starts. The sign-in limit itself
// (5 per 5 minutes per account, 30 per 15 minutes per IP) is never changed.
// Every spec in e2e-review imports `test` from here (global-setup.ts refuses a spec that does not).
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test as base } from "@playwright/test";
import { forgetClaims } from "./creds";

const SCRIPT = join(import.meta.dirname, "..", "..", "scripts", "review-e2e-db.py");

export function reviewDb(cmd: "snapshot" | "restore"): void {
  const r = spawnSync(process.env.PYTHON ?? "python", [SCRIPT, cmd], { encoding: "utf8", env: process.env });
  if (r.status !== 0) throw new Error(`review-e2e-db.py ${cmd} failed (${r.status}): ${r.stderr || r.error}`);
}

/** M9 DEC-7 (session.spec.ts): move one account's live sessions past the idle window or the absolute
 * limit, revoke them, or move their last code entry past the 5-minute fresh identity window (stale), in
 * this test's own database copy (scripts/review-e2e-db.py sessions). */
export function reviewSessions(email: string, what: "idle" | "absolute" | "revoke" | "stale"): void {
  const r = spawnSync(process.env.PYTHON ?? "python", [SCRIPT, "sessions", email, what], { encoding: "utf8", env: process.env });
  if (r.status !== 0) throw new Error(`review-e2e-db.py sessions ${what} failed (${r.status}): ${r.stderr || r.error}`);
}

export const test = base.extend<{ freshReviewDb: void }>({
  freshReviewDb: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, run) => {
      reviewDb("restore");
      await forgetClaims(); // the restored database has used none of the authenticator steps earlier tests used
      await run();
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
