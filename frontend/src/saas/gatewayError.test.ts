// M10 docfix, second hypothesis: the review API is a free instance that sleeps after 15 idle minutes and takes
// about a minute to wake; a request it drops makes the host answer 502 with its own page. Those answers are
// not MedBridge JSON, so the doctor's record showed the generic "Something went wrong. Please try again."
// Now a host page (502/503/504 or HTML), a server error without a message, and a read with no answer in time
// each show plain words in the page language (EN/TE/HI).
import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpClient } from "./http";
import { READ_TIMEOUT_MS, SERVER_PROBLEM_MESSAGES, SLOW_MESSAGES, UNAVAILABLE_MESSAGES } from "./networkError";
import { ApiError } from "./types";

const GENERIC = "Something went wrong. Please try again.";

function answer(make: () => Response, lang = "en") {
  const fn = vi.fn(async () => make());
  vi.stubGlobal("fetch", fn);
  vi.stubGlobal("navigator", { userAgent: "vitest" });
  vi.stubGlobal("document", { documentElement: { lang } });
  return fn;
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function caught(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    return e as ApiError;
  }
  throw new Error("expected a rejection");
}

const html = (status: number) => () => new Response("<!doctype html><html><body>Bad Gateway</body></html>", { status, headers: { "content-type": "text/html; charset=utf-8" } });

describe("host answers that are not MedBridge JSON say what happened (doctor record, prescriptions, patients)", () => {
  for (const status of [502, 503, 504]) {
    it(`HTTP ${status} with the host's HTML page: "starting up or busy", never the generic text`, async () => {
      answer(html(status));
      const c = new HttpClient("https://api.example.test");
      for (const p of [c.clinical.record("t1", "p1"), c.clinical.patients("t1"), c.clinical.dashboard("t1")]) {
        const e = await caught(p);
        expect(e).toBeInstanceOf(ApiError);
        expect(e.status).toBe(status);
        expect(e.code).toBe("unavailable");
        expect(e.message).toBe(UNAVAILABLE_MESSAGES.en);
        expect(e.message).not.toBe(GENERIC);
      }
    });
  }

  it("an empty 502 and a JSON 503 without a message read the same", async () => {
    answer(() => new Response("", { status: 502 }));
    expect((await caught(new HttpClient("https://x.test").clinical.record("t1", "p1"))).message).toBe(UNAVAILABLE_MESSAGES.en);
    answer(() => Response.json({ error: "x" }, { status: 503 }));
    expect((await caught(new HttpClient("https://x.test").clinical.record("t1", "p1"))).message).toBe(UNAVAILABLE_MESSAGES.en);
  });

  it("a 200 HTML page (the host's wake-up page) is not taken as an empty record", async () => {
    answer(html(200));
    const e = await caught(new HttpClient("https://x.test").clinical.record("t1", "p1"));
    expect(e.code).toBe("unavailable");
    expect(e.message).toBe(UNAVAILABLE_MESSAGES.en);
  });

  it("a plain-text 500 (an unhandled server error) says MedBridge could not finish, in Telugu and Hindi too", async () => {
    for (const lang of ["en", "te", "hi"] as const) {
      answer(() => new Response("Internal Server Error", { status: 500, headers: { "content-type": "text/plain" } }), lang);
      const e = await caught(new HttpClient("https://x.test").clinical.record("t1", "p1"));
      expect(e.code).toBe("server_error");
      expect(e.message).toBe(SERVER_PROBLEM_MESSAGES[lang]);
    }
  });

  it("MedBridge's own error message is kept (a withdrawn share still reads as before)", async () => {
    answer(() => Response.json({ error: "not_found", message: "This patient has not shared these records with you." }, { status: 404 }));
    const e = await caught(new HttpClient("https://x.test").clinical.record("t1", "p1"));
    expect([e.status, e.code, e.message]).toEqual([404, "not_found", "This patient has not shared these records with you."]);
  });

  it("the CSV export reads a 502 page the same way", async () => {
    answer(html(502));
    const e = await caught(new HttpClient("https://x.test").admin.auditCsv("t1", {} as never));
    expect(e.message).toBe(UNAVAILABLE_MESSAGES.en);
  });

  it("Telugu and Hindi pages get their own words for a 502", async () => {
    for (const lang of ["te", "hi"] as const) {
      answer(html(502), lang);
      expect((await caught(new HttpClient("https://x.test").clinical.record("t1", "p1"))).message).toBe(UNAVAILABLE_MESSAGES[lang]);
    }
  });
});

describe("a read that gets no answer in time", () => {
  it(`stops after ${READ_TIMEOUT_MS / 1000} s and says MedBridge is taking too long (it may be starting up)`, async () => {
    vi.useFakeTimers();
    const fn = vi.fn(
      (_u: string, init: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError")));
        }),
    );
    vi.stubGlobal("fetch", fn);
    vi.stubGlobal("navigator", { userAgent: "vitest" });
    vi.stubGlobal("document", { documentElement: { lang: "en" } });
    const p = caught(new HttpClient("https://x.test").clinical.record("t1", "p1"));
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS - 1);
    expect(fn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    const e = await p;
    expect([e.status, e.code, e.message]).toEqual([0, "timeout", SLOW_MESSAGES.en]);
  });

  it("writes (sign, book, upload) are never cut short: no timer on POST", async () => {
    const fn = answer(() => Response.json({ id: "n1", status: "signed", body: {} }));
    await new HttpClient("https://x.test").clinical.approveNote("t1", "n1");
    const init = (fn.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.method).toBe("POST");
    expect(init.signal).toBeUndefined();
  });

  it("the messages are plain words: MedBridge, no em dash, no technical terms, not the generic text", () => {
    for (const set of [UNAVAILABLE_MESSAGES, SERVER_PROBLEM_MESSAGES, SLOW_MESSAGES]) {
      for (const m of Object.values(set)) {
        expect(m).toContain("MedBridge");
        expect(m).not.toMatch(/\u2014|50[234]|gateway|proxy|server|timeout|HTTP|Render/i);
        expect(m).not.toBe(GENERIC);
      }
    }
  });
});
