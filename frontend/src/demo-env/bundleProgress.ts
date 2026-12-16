// M9 final (CI #166 attempt 2 follow-up): PGlite downloads the two extension bundles (pgcrypto, about
// 1.1 MB, and citext) itself, from inside PGlite.create, after both extensions are set up. Until now no
// progress was posted while those bytes arrived, so on a slow connection that download was one silent
// stretch and the startup watchdog (bootWatchdog.ts) could call a working start stalled. While PGlite
// starts, the worker's fetch reports the bytes of exactly those two URLs as they arrive, the way the
// three database files already do. Nothing else changes: the same requests, at the same moment, with the
// same status, headers and body; any other URL goes to the real fetch untouched.

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const href = (input: RequestInfo | URL, base: string) => new URL(typeof input === "string" || input instanceof URL ? input : input.url, base).href;

/** The same response with a body that calls onBytes for every chunk as it streams through, and onEnd
 * once the whole body has been read. */
export function countingResponse(res: Response, onBytes: (n: number) => void, onEnd?: () => void): Response {
  if (!res.body) return res;
  const body = res.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, ctl) {
        onBytes(chunk.byteLength);
        ctl.enqueue(chunk);
      },
      flush() {
        onEnd?.();
      },
    }),
  );
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

/**
 * Runs `run` with `scope.fetch` replaced by one that counts the bytes of the given URLs (on.bytes, then
 * on.end when a body is complete) and
 * passes everything else to the original. The original fetch is put back when `run` ends, either way.
 */
export async function withBundleProgress<T>(
  scope: { fetch: Fetch; location?: { href: string } },
  urls: string[],
  on: { bytes: (n: number) => void; end?: () => void },
  run: () => Promise<T>,
): Promise<T> {
  const base = scope.location?.href ?? "http://localhost/";
  const watched = new Set(urls.map((u) => new URL(u, base).href));
  const real = scope.fetch;
  scope.fetch = (input, init) => {
    const p = real.call(scope, input, init);
    return watched.has(href(input, base)) ? p.then((res) => countingResponse(res, on.bytes, on.end)) : p;
  };
  try {
    return await run();
  } finally {
    scope.fetch = real;
  }
}
