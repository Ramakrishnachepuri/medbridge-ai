// Demo-only Web Worker that owns the in-browser PostgreSQL (PGlite). Starting PGlite (initdb) and
// applying the migrations and seeds is several seconds of synchronous WebAssembly; on the page's
// main thread that froze the tab (no spinner, no taps, no scrolling), most visibly on phones. Here
// it runs off the main thread, and the page only exchanges queries and rows with it (WorkerDb, boot.ts).
import { type Extension, PGlite } from "@electric-sql/pglite";
import type { BootAssets, FromWorker, ToWorker } from "./db";
import { followPageClock, workerHandler } from "./workerProtocol";

async function gunzip(url: string): Promise<ArrayBuffer> {
  // Some static servers (vite preview / sirv) send .gz files with Content-Encoding: gzip, so the
  // browser has already decompressed them. Only decompress when the gzip magic bytes are present.
  const buf = await (await fetch(url)).arrayBuffer();
  const b = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}
const ext = (name: string, url: string): Extension => ({ name, setup: async () => ({ bundlePath: new URL(url) }) });

async function start(a: BootAssets): Promise<PGlite> {
  const [wasm, initdb, data] = await Promise.all([gunzip(a.wasm), gunzip(a.initdb), gunzip(a.data)]);
  return PGlite.create({
    pgliteWasmModule: await WebAssembly.compile(wasm),
    initdbWasmModule: await WebAssembly.compile(initdb),
    fsBundle: new Blob([data]),
    extensions: { pgcrypto: ext("pgcrypto", a.pgcrypto), citext: ext("citext", a.citext) },
  });
}

const scope = self as unknown as { postMessage(m: FromWorker): void; onmessage: ((ev: MessageEvent<ToWorker>) => void) | null };
const handle = workerHandler((m) => scope.postMessage(m), start);
scope.onmessage = (ev) => {
  if (ev.data.op === "boot" && typeof ev.data.clock === "number") followPageClock(ev.data.clock);
  void handle(ev.data);
};
