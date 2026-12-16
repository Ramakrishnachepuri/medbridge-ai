// @vitest-environment node
// CI #166 attempt 2 follow-up: the bytes of the two extension bundles PGlite downloads inside
// PGlite.create count as progress, and nothing else about any request changes.
import { describe, expect, it } from "vitest";
import { countingResponse, withBundleProgress } from "./bundleProgress";

const body = (parts: number[]) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (const n of parts) c.enqueue(new Uint8Array(n).fill(7));
      c.close();
    },
  });

describe("bundle download progress", () => {
  it("counts every chunk and ends once; status, headers and bytes are the same", async () => {
    const seen: number[] = [];
    let ends = 0;
    const res = countingResponse(new Response(body([3, 5, 2]), { status: 200, statusText: "OK", headers: { "Content-Encoding": "gzip", "Content-Type": "application/gzip" } }), (n) => seen.push(n), () => ends++);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Encoding")).toBe("gzip");
    expect(res.headers.get("Content-Type")).toBe("application/gzip");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(bytes.length).toBe(10);
    expect(bytes.every((b) => b === 7)).toBe(true);
    expect(seen).toEqual([3, 5, 2]);
    expect(ends).toBe(1);
  });

  it("watches only the bundle URLs, passes the rest through untouched and puts fetch back", async () => {
    const calls: string[] = [];
    const other = new Response("x");
    const real = async (input: RequestInfo | URL) => {
      const u = String(input instanceof Request ? input.url : input);
      calls.push(u);
      return u.includes("tar") ? new Response(body([4, 4])) : other;
    };
    const scope = { fetch: real, location: { href: "http://127.0.0.1:4179/" } };
    const seen: number[] = [];
    let ends = 0;
    const out = await withBundleProgress(scope, ["http://127.0.0.1:4179/assets/pgcrypto.tar-a.gz", "/assets/citext.tar-b.gz"], { bytes: (n) => seen.push(n), end: () => ends++ }, async () => {
      const a = await scope.fetch("http://127.0.0.1:4179/assets/pgcrypto.tar-a.gz");
      const b = await scope.fetch(new URL("http://127.0.0.1:4179/assets/citext.tar-b.gz"));
      const c = await scope.fetch("http://127.0.0.1:4179/assets/pglite.wasm-c.gz");
      expect(c).toBe(other);
      await a.arrayBuffer();
      await b.arrayBuffer();
      return "done";
    });
    expect(out).toBe("done");
    expect(calls).toEqual(["http://127.0.0.1:4179/assets/pgcrypto.tar-a.gz", "http://127.0.0.1:4179/assets/citext.tar-b.gz", "http://127.0.0.1:4179/assets/pglite.wasm-c.gz"]);
    expect(seen).toEqual([4, 4, 4, 4]);
    expect(ends).toBe(2);
    expect(scope.fetch).toBe(real);
  });

  it("puts fetch back when the start fails", async () => {
    const real = async () => new Response("");
    const scope = { fetch: real };
    await expect(withBundleProgress(scope, ["http://h/a.gz"], { bytes: () => {} }, async () => Promise.reject(new Error("initdb failed")))).rejects.toThrow("initdb failed");
    expect(scope.fetch).toBe(real);
  });
});
