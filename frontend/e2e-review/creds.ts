// Review e2e helpers: the enrolled accounts (written once by global-setup.ts), RFC 6238 codes, and a
// cross-process claim on TOTP steps so a code is never reused (the API refuses a replayed code).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const STATE_DIR = join(import.meta.dirname, "..", ".review-e2e");
export const CREDS_FILE = join(STATE_DIR, "creds.json");
/** When the API's synthetic seed ran (ISO 8601 UTC), written once by global-setup.ts (scripts/review-e2e-db.py seeded-at). */
export const SEEDED_AT_FILE = join(STATE_DIR, "seeded-at.txt");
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

/** When the synthetic seed ran: the clock the seeded visit times come from (src/demo-env/seedClock.ts). */
export function seededAt(): Date {
  const t = new Date(readFileSync(SEEDED_AT_FILE, "utf8").trim());
  if (Number.isNaN(t.getTime())) throw new Error(`${SEEDED_AT_FILE}: not a time`);
  return t;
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
 * A fresh code for a successful sign-in: waits for a TOTP step newer than any step already used for
 * this account, records it, and returns its code. At least 8 seconds of the step remain.
 */
export async function claimCode(a: Account): Promise<string> {
  for (;;) {
    const step = await locked(() => {
      const used = (() => {
        try {
          return JSON.parse(readFileSync(STEPS_FILE, "utf8")) as Record<string, number>;
        } catch {
          return {} as Record<string, number>;
        }
      })();
      const now = stepNow();
      const left = 30 - ((Date.now() / 1000) % 30);
      if (now <= (used[a.email] ?? -1) || left < 8) return null;
      used[a.email] = now;
      writeFileSync(STEPS_FILE, JSON.stringify(used));
      return now;
    });
    if (step !== null) return codeAt(a.secret, step);
    await sleep(1000);
  }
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
