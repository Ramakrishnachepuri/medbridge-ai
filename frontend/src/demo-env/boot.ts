// Starts the demo database: PGlite in a Web Worker (pglite.worker.ts), fed the gzip-compressed runtime
// files (inlined as data: URLs in the single-file preview, so it works from file:// and in a sandboxed
// iframe with no network). The worker itself is inlined too (a classic blob: worker, allowed by
// the CSP worker-src blob:; see vite.config.ts for why classic).
//
// M9 final (CI #161 attempt 2): a startup watchdog (bootWatchdog.ts). When the worker makes no progress
// for BOOT_STALL_MS the start ends with DemoStalledError, the stalled worker is terminated, and the page
// offers "Start again". Only that click starts a new worker (no automatic retry). At any moment there
// is at most one worker and one database start for the page.
import citextUrl from "./pglite-assets/citext.tar.gz?url";
import initdbUrl from "./pglite-assets/initdb.wasm.gz?url";
import dataUrl from "./pglite-assets/pglite.data.gz?url";
import wasmUrl from "./pglite-assets/pglite.wasm.gz?url";
import pgcryptoUrl from "./pglite-assets/pgcrypto.tar.gz?url";
import type { DemoDb } from "./db";
import PgliteWorker from "./pglite.worker.ts?worker&inline";
import { createDemoBoot } from "./bootControl";

const abs = (u: string) => new URL(u, document.baseURI).href;

const boot = createDemoBoot(() => new PgliteWorker(), () => ({ wasm: abs(wasmUrl), initdb: abs(initdbUrl), data: abs(dataUrl), pgcrypto: abs(pgcryptoUrl), citext: abs(citextUrl) }));

/** One demo database per page load: fresh synthetic data every time the page opens. */
export function bootDemoDb(): Promise<DemoDb> {
  return boot.start();
}
/** After a stalled start only (the person pressed "Start again"); otherwise the current start. */
export function restartDemoDb(): Promise<DemoDb> {
  return boot.restart();
}
/** The start's current step (see BootPhase in bootControl.ts), for useSyncExternalStore. */
export const bootPhase = () => boot.phase();
export const subscribeBootPhase = (fn: () => void) => boot.subscribe(fn);
export { DemoStalledError } from "./bootControl";
