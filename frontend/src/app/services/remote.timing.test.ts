import { afterEach, describe, expect, it, vi } from "vitest";
import { remoteChat, serverTotalMs } from "./remote";

const reply = { answer: "A", sections: { general: "A", from_your_data: null }, citations: [], emergency: false, language: "en", mode: "llm" };
const respond = (status: number, body: unknown, headers: Record<string, string> = {}) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers }));
afterEach(() => vi.restoreAllMocks());

describe("remoteChat timing (fix-latency-style)", () => {
  it("reports time to first byte, total and the server's own total", async () => {
    vi.stubGlobal("fetch", respond(200, reply, { "Server-Timing": "rate_limit;dur=1.0, llm;dur=900.4, total;dur=1234.6" }));
    let seen: { ttfbMs: number; totalMs: number; serverMs: number | null } | null = null;
    await remoteChat({ question: "q", language: "en", history: [] }, { base: "http://x", onTiming: (t) => (seen = t) });
    expect(seen).not.toBeNull();
    expect(seen!.serverMs).toBe(1235);
    expect(seen!.totalMs).toBeGreaterThanOrEqual(seen!.ttfbMs);
    expect(serverTotalMs(null)).toBeNull();
    expect(serverTotalMs('a1_answer;dur=5;desc="x", total;dur=7')).toBe(7);
  });
});
