// Review e2e helpers: the enrolled accounts (written once by global-setup.ts), RFC 6238 codes, and a
// cross-process claim on TOTP steps so a code is never reused (the API refuses a replayed code).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const STATE_DIR = join(import.meta.dirname, "..", ".review-e2e");
export const CREDS_FILE = join(STATE_DIR, "creds.json");
const STEPS_FILE = join(STATE_DIR, "steps.json");
const LOCK = join(STATE_DIR, "steps.lock");

export interface Account {
  email: string;
  label: string;
  password: string;
  secret: string;
}

export function accounts(): Record<string, Account> {
  return JSON.parse(readFileSync(CREDS_FILE, "utf8")) as Record<string, Account>;
}

function b32(s: string): Buffer {
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of s.replace(/=+$/, "").toUpperCase()) bits += abc.indexOf(ch).toString(2).padStart(5, "0");
  const out: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}

export function codeAt(secret: string, step: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", b32(secret)).update(msg).digest();
  const o = h[h.length - 1] & 0x0f;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

export const stepNow = () => Math.floor(Date.now() / 1000 / 30);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function locked<T>(fn: () => T): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      mkdirSync(LOCK);
      break;
    } catch {
      if (i > 600) throw new Error("steps.lock held too long");
      await sleep(100);
    }
  }
  try {
    return fn();
  } finally {
    rmSync(LOCK, { recursive: true, force: true });
  }
}

/**
 * A fresh code for a successful sign-in, without waiting for the clock.
 *
 * What the API accepts (backend/medbridge/saas/totp.py match): the code of any step in its window
 * current-1 .. current+1, and only a step newer than the account's last used step (stored in the database,
 * mb_auth.totp_factors.last_used_step). So this takes the OLDEST step of that window that is newer than
 * every step already claimed for this account in this test's database copy, and that the API keeps
 * accepting for at least 8 more seconds (a step s is accepted until the end of step s+1). One person can
 * therefore sign in up to three times in a row (another device, this device, the confirm step) with no
 * wait; only a fourth success within the same 30 seconds waits for the next step.
 *
 * CI #468 (session.spec.ts:309, 90 s timeout): this used to wait for a step newer than any step used so far
 * in the whole run (also by earlier tests, whose database is gone, see forgetClaims) and to take only the
 * current step, so every sign-in waited up to 30 s; three sign-ins took 28 + 30 + 29 s of the 90 s.
 * The API is unchanged and still refuses every replayed code; no code is ever entered twice.
 */
export async function claimCode(a: Account): Promise<string> {
  for (;;) {
    const step = await locked(() => {
      const used = readClaims();
      const t = Date.now() / 1000;
      const cur = Math.floor(t / 30);
      for (const s of [cur - 1, cur, cur + 1]) {
        if (s <= (used[a.email] ?? -1)) continue;
        if ((s + 2) * 30 - t < 8) continue; // accepted for less than 8 more seconds
        if (t - (s - 1) * 30 < 1) continue; // accepted only since a moment ago (s = cur + 1 at a step change)
        used[a.email] = s;
        writeFileSync(STEPS_FILE, JSON.stringify(used));
        return s;
      }
      return null;
    });
    if (step !== null) return codeAt(a.secret, step);
    await sleep(1000);
  }
}

function readClaims(): Record<string, number> {
  try {
    return JSON.parse(readFileSync(STEPS_FILE, "utf8")) as Record<string, number>;
  } catch {
    return {};
  }
}

/**
 * The review database was just restored from the snapshot global-setup.ts took right after enrolment
 * (fixtures.ts, before every test). In that snapshot no authenticator step has been used yet (enrolment sets
 * last_used_step = 0, backend review.py), so every step claimed by earlier tests is unused again.
 */
export async function forgetClaims(): Promise<void> {
  await locked(() => rmSync(STEPS_FILE, { force: true }));
}

/** A 6-digit code that is valid for none of the steps the server accepts (window +-1). */
export function wrongCode(a: Account): string {
  const s = stepNow();
  const valid = new Set([s - 1, s, s + 1, s + 2].map((x) => codeAt(a.secret, x)));
  for (let n = 0; ; n++) {
    const c = String((123457 + n * 7919) % 1_000_000).padStart(6, "0");
    if (!valid.has(c)) return c;
  }
}
