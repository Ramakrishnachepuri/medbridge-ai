// Demo-only Web Worker that owns the in-browser PostgreSQL (PGlite). Starting PGlite (initdb) and
// applying the migrations and seeds is several seconds of synchronous WebAssembly; on the page's
// main thread that froze the tab (no spinner, no taps, no scrolling), most visibly on phones. Here
// it runs off the main thread, and the page only exchanges queries and rows with it (WorkerDb, boot.ts).
// M9 final (CI #161 a2): every step of the start is posted to the page as progress (bytes of each file
// as they arrive, each compiled module, the extensions, the bytes of the two extension bundles PGlite
// downloads, PGlite created, each migration and seed file),
// so the page's startup watchdog (bootWatchdog.ts) can tell a slow start from a stalled one.
import { type Extension, PGlite } from "@electric-sql/pglite";
import { withBundleProgress } from "./bundleProgress";
import { compileBoth } from "./compileModules";
import type { BootAssets, BootProgress, FromWorker, ToWorker } from "./db";
import { followPageClock, workerHandler } from "./workerProtocol";

type Progress = (m: BootProgress) => void;

/** At most one "files" progress message per this many milliseconds while bodies stream in. */
const BYTES_EVERY_MS = 250;

async function gunzip(url: string, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  // Some static servers (vite preview / sirv) send .gz files with Content-Encoding: gzip, so the
  // browser has already decompressed them. Only decompress when the gzip magic bytes are present.
  // The body is read chunk by chunk so a slow connection still reports steady progress.
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`could not load ${url.replace(/^.*\//, "")} (${res.status})`);
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    size += value.byteLength;
    onBytes(value.byteLength);
  }
  const buf = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    buf.set(p, at);
    at += p.byteLength;
  }
  if (buf[0] !== 0x1f || buf[1] !== 0x8b) return buf.buffer;
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

async function start(a: BootAssets, progress: Progress): Promise<PGlite> {
  let loaded = 0;
  let last = 0;
  const onBytes = (n: number) => {
    loaded += n;
    const now = performance.now();
    if (now - last >= BYTES_EVERY_MS) {
      last = now;
      progress({ step: "files", done: loaded });
    }
  };
  const files = [a.wasm, a.initdb, a.data];
  let filesDone = 0;
  const one = async (u: string) => {
    const b = await gunzip(u, onBytes);
    progress({ step: "files", done: ++filesDone, total: files.length });
    return b;
  };
  const [wasm, initdb, data] = await Promise.all(files.map(one));
  // Both modules compile synchronously in this worker: no compile promise for WebKit to lose (compileModules.ts).
  const [pgliteWasmModule, initdbWasmModule] = await compileBoth(wasm, initdb, (done) =>
    progress({ step: "compiled", done, total: 2 }),
  );
  let extDone = 0;
  const ext = (name: string, url: string): Extension => ({
    name,
    setup: async () => {
      progress({ step: "extensions", done: ++extDone, total: 2 });
      return { bundlePath: new URL(url) };
    },
  });
  // PGlite fetches both bundles itself inside create (pgcrypto is about 1.1 MB); their bytes are progress
  // too, so a slow connection is never silent there either (bundleProgress.ts). Two small bodies, a few
  // dozen chunks in all, so every chunk is posted (no throttle), then each finished bundle.
  let bundleBytes = 0;
  let bundlesDone = 0;
  const bundles = {
    bytes: (n: number) => progress({ step: "bundles", done: (bundleBytes += n) }),
    end: () => progress({ step: "bundles", done: ++bundlesDone, total: 2 }),
  };
  const db = await withBundleProgress(self, [a.pgcrypto, a.citext], bundles, () =>
    PGlite.create({
      pgliteWasmModule,
      initdbWasmModule,
      fsBundle: new Blob([data]),
      extensions: { pgcrypto: ext("pgcrypto", a.pgcrypto), citext: ext("citext", a.citext) },
    }),
  );
  progress({ step: "created" });
  return db;
}

const scope = self as unknown as { postMessage(m: FromWorker): void; onmessage: ((ev: MessageEvent<ToWorker>) => void) | null };
const handle = workerHandler((m) => scope.postMessage(m), start);
/** Longest step the "e2e-busy" test hook will hold the worker in. */
const E2E_BUSY_MAX_MS = 10_000;
scope.onmessage = (ev) => {
  // Test hook, demo worker only (e2e-saas/saas-m9-boot-watchdog.spec.ts): hold this worker in one synchronous
  // step of `ms`, starting right after the reply. The test used worker.evaluate for this, which crashes the page
  // in Firefox 162 when the worker is busy (playwright #44998); a message waits until the worker is free instead.
  if (ev.data.op === "e2e-busy") {
    const ms = Math.min(Math.max(0, Number(ev.data.ms) || 0), E2E_BUSY_MAX_MS);
    setTimeout(() => {
      const end = performance.now() + ms;
      while (performance.now() < end);
    }, 0);
    scope.postMessage({ op: "e2e-busy" });
    return;
  }
  if (ev.data.op === "boot" && typeof ev.data.clock === "number") followPageClock(ev.data.clock);
  void handle(ev.data);
};
