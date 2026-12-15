// M9 (booking "Failed to fetch" RCA): a request that never reaches the API (offline, DNS, TLS, or a CORS
// refusal, which browsers report only as a TypeError) shows plain words in the page language through
// every workspace's HTTP client, never the browser's raw "Failed to fetch".
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpClient } from "./http";
import { NETWORK_MESSAGES } from "./networkError";
import { ApiError } from "./types";

const RAW = ["Failed to fetch", "NetworkError when attempting to fetch resource.", "Load failed"];
function offline(raw: string, lang = "en") {
  const fn = vi.fn(async () => {
    throw new TypeError(raw);
  });
  vi.stubGlobal("fetch", fn);
  vi.stubGlobal("navigator", { userAgent: "vitest" });
  vi.stubGlobal("document", { documentElement: { lang } });
  return fn;
}
afterEach(() => vi.unstubAllGlobals());

async function caught(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    return e as ApiError;
  }
  throw new Error("expected a rejection");
}

describe("network failures become plain words (EN/TE/HI)", () => {
  for (const raw of RAW) {
    it(`patient booking, rebooking and cancelling: "${raw}" is never shown`, async () => {
      const f = offline(raw);
      const c = new HttpClient("https://api.example.test");
      for (const p of [
        c.patient.book("p1", { slot_id: "s1", mode: "video", reason: "check-up" } as never, "key-12345678"),
        c.patient.rebook("a1", { slot_id: "s2", mode: "video", reason: "check-up" } as never, "key-87654321"),
        c.patient.cancel("a1"),
      ]) {
        const e = await caught(p);
        expect(e).toBeInstanceOf(ApiError);
        expect(e.status).toBe(0);
        expect(e.code).toBe("network");
        expect(e.message).toBe(NETWORK_MESSAGES.en);
        expect(e.message).not.toContain(raw);
      }
      // the booking request itself still carries its Idempotency-Key (the header CORS must allow)
      const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
      expect((init.headers as Record<string, string>)["Idempotency-Key"]).toBe("key-12345678");
    });
  }

  it("doctor, admin, sign-in and the CSV export use the same words", async () => {
    offline("Failed to fetch");
    const c = new HttpClient("https://api.example.test");
    for (const p of [c.startOtp("a@example.test"), c.me(), c.clinical.patients("t1"), c.admin.refund("t1", "pay1", 100, "duplicate", "key-12345678"), c.admin.auditCsv("t1", {} as never)]) {
      const e = await caught(p as Promise<unknown>);
      expect([e.code, e.message]).toEqual(["network", NETWORK_MESSAGES.en]);
    }
  });

  it.each([
    ["te", NETWORK_MESSAGES.te],
    ["hi", NETWORK_MESSAGES.hi],
    ["en", NETWORK_MESSAGES.en],
    ["fr", NETWORK_MESSAGES.en],
  ])("page language %s", async (lang, want) => {
    offline("Failed to fetch", lang);
    const e = await caught(new HttpClient("https://api.example.test").me());
    expect(e.message).toBe(want);
  });

  it("the messages are plain words: no em dash, no technical terms", () => {
    for (const m of Object.values(NETWORK_MESSAGES)) {
      expect(m).toContain("MedBridge");
      expect(m).not.toMatch(/\u2014|fetch|CORS|network error|tenant|TypeError/i);
    }
  });

  it("no SaaS module calls fetch directly (all go through safeFetch)", () => {
    const files: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) && n !== "networkError.ts") files.push(p);
      }
    };
    walk(join(__dirname));
    const raw = files.filter((p) => /(^|[^A-Za-z.])fetch\(/.test(readFileSync(p, "utf8")));
    expect(raw).toEqual([]);
  });
});
