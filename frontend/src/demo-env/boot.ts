// Starts the demo database: PGlite in a Web Worker (pglite.worker.ts), fed the gzip-compressed runtime
// files (inlined as data: URLs in the single-file preview, so it works from file:// and in a sandboxed
// iframe with no network). The worker itself is inlined too (a classic blob: worker, allowed by
// the CSP worker-src blob:; see vite.config.ts for why classic).
import citextUrl from "./pglite-assets/citext.tar.gz?url";
import initdbUrl from "./pglite-assets/initdb.wasm.gz?url";
import dataUrl from "./pglite-assets/pglite.data.gz?url";
import wasmUrl from "./pglite-assets/pglite.wasm.gz?url";
import pgcryptoUrl from "./pglite-assets/pgcrypto.tar.gz?url";
import type { DemoDb } from "./db";
import PgliteWorker from "./pglite.worker.ts?worker&inline";
import { WorkerDb } from "./workerDb";

const abs = (u: string) => new URL(u, document.baseURI).href;

let booting: Promise<DemoDb> | null = null;
/** One demo database per page load: fresh synthetic data every time the page opens. */
export function bootDemoDb(): Promise<DemoDb> {
  booting ??= (async () => {
    const db = new WorkerDb(new PgliteWorker(), { wasm: abs(wasmUrl), initdb: abs(initdbUrl), data: abs(dataUrl), pgcrypto: abs(pgcryptoUrl), citext: abs(citextUrl) });
    await db.whenReady();
    return db;
  })();
  return booting;
}
