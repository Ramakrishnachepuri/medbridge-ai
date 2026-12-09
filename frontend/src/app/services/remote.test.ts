import { afterEach, describe, expect, it, vi } from "vitest";
import { RemoteError, remoteChat } from "./remote";

const reply = { answer: "A", sections: { general: "A", from_your_data: null }, citations: [], emergency: false, language: "en", mode: "llm" };
const respond = (status: number, body: unknown, headers: Record<string, string> = {}) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers }));
afterEach(() => vi.restoreAllMocks());

describe("remoteChat", () => {
  it("returns a valid reply and sends at most 6 history turns, without context unless given", async () => {
    const f = respond(200, reply);
    vi.stubGlobal("fetch", f);
    const out = await remoteChat({ question: "q", language: "te", history: Array.from({ length: 9 }, (_, i) => ({ role: "user" as const, content: String(i) })) }, { base: "http://x" });
    expect(out.mode).toBe("llm");
    const body = JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.history.length).toBe(6);
    expect(body.context).toBeUndefined();
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe("http://x/api/v1/chat");
  });
  it("429 gives rate_limited with retry_after", async () => {
    vi.stubGlobal("fetch", respond(429, { error: "rate_limited", retry_after: 42 }));
    await expect(remoteChat({ question: "q", language: "en", history: [] }, { base: "http://x" })).rejects.toMatchObject({ kind: "rate_limited", retryAfter: 42 });
  });
  it("503 carries the server's fallback answer when present", async () => {
    vi.stubGlobal("fetch", respond(503, { ...reply, mode: "fallback" }));
    const e = (await remoteChat({ question: "q", language: "en", history: [] }, { base: "http://x" }).catch((x) => x)) as RemoteError;
    expect(e.kind).toBe("unavailable");
    expect(e.fallback?.mode).toBe("fallback");
  });
  it("network failure and malformed replies are typed errors", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await expect(remoteChat({ question: "q", language: "en", history: [] }, { base: "http://x" })).rejects.toMatchObject({ kind: "network" });
    vi.stubGlobal("fetch", respond(200, { hello: 1 }));
    await expect(remoteChat({ question: "q", language: "en", history: [] }, { base: "http://x" })).rejects.toMatchObject({ kind: "bad_response" });
  });
  it("a blank answer is never accepted (200 or a 503 fallback)", async () => {
    for (const answer of ["", "   ", "\n"]) {
      vi.stubGlobal("fetch", respond(200, { ...reply, answer, sections: { general: answer, from_your_data: null } }));
      await expect(remoteChat({ question: "q", language: "te", history: [] }, { base: "http://x" })).rejects.toMatchObject({ kind: "bad_response" });
      vi.stubGlobal("fetch", respond(503, { ...reply, answer, mode: "fallback" }));
      const e = (await remoteChat({ question: "q", language: "hi", history: [] }, { base: "http://x" }).catch((x) => x)) as RemoteError;
      expect(e.kind).toBe("unavailable");
      expect(e.fallback).toBeNull();
    }
  });
  it("calls onWaking when the server is slow, and times out", async () => {
    vi.stubGlobal("fetch", vi.fn((_u: string, init: RequestInit) => new Promise((_, rej) => init.signal!.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError"))))));
    const onWaking = vi.fn();
    await expect(remoteChat({ question: "q", language: "en", history: [] }, { base: "http://x", onWaking, wakingAfterMs: 10, timeoutMs: 50 })).rejects.toMatchObject({ kind: "timeout" });
    expect(onWaking).toHaveBeenCalled();
  });
});
