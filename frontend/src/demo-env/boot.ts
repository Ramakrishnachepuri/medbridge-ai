// Starts PGlite in the browser from the gzip-compressed runtime files (inlined as data: URLs in
// the single-file preview, so it works from file:// and in a sandboxed iframe with no network).
import { PGlite, type Extension } from "@electric-sql/pglite";
import citextUrl from "./pglite-assets/citext.tar.gz?url";
import initdbUrl from "./pglite-assets/initdb.wasm.gz?url";
import dataUrl from "./pglite-assets/pglite.data.gz?url";
import wasmUrl from "./pglite-assets/pglite.wasm.gz?url";
import pgcryptoUrl from "./pglite-assets/pgcrypto.tar.gz?url";
import { migrate } from "./pglite";

async function gunzip(url: string): Promise<ArrayBuffer> {
  // Some static servers (vite preview / sirv) send .gz files with Content-Encoding: gzip, so the
  // browser has already decompressed them. Only decompress when the gzip magic bytes are present.
  const buf = await (await fetch(url)).arrayBuffer();
  const b = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}
const ext = (name: string, url: string): Extension => ({ name, setup: async () => ({ bundlePath: new URL(url, document.baseURI) }) });

let booting: Promise<PGlite> | null = null;
/** One demo database per page load: fresh synthetic data every time the page opens. */
export function bootDemoDb(): Promise<PGlite> {
  booting ??= (async () => {
    const [wasm, initdb, data] = await Promise.all([gunzip(wasmUrl), gunzip(initdbUrl), gunzip(dataUrl)]);
    const db = await PGlite.create({
      pgliteWasmModule: await WebAssembly.compile(wasm),
      initdbWasmModule: await WebAssembly.compile(initdb),
      fsBundle: new Blob([data]),
      extensions: { pgcrypto: ext("pgcrypto", pgcryptoUrl), citext: ext("citext", citextUrl) },
    });
    await migrate(db);
    return db;
  })();
  return booting;
}
