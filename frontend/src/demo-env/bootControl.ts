// M9 final (CI #161 attempt 2): the one place that owns the demo database worker for the page. Kept apart
// from boot.ts (which imports the worker and its files) so a unit test can drive it with fake workers.
//
// Rules (owner decision 2026-12-15):
// * At most one worker, one WorkerDb and one database start exist at any moment. start() hands every
//   caller (React StrictMode's second effect, a workspace switch that mounts DemoWorkspace again) the
//   same promise.
// * When the watchdog fires, the start rejects with DemoStalledError and its worker is terminated and
//   released (listeners, timers) at once. Nothing restarts by itself.
// * restart() starts a new worker only when the current start has stalled or failed; a double click, or a
//   second component pressing "Start again", gets the start that is already running.
// * Nothing on disk is touched: the demo database lives in the worker's memory only. No IndexedDB, OPFS,
//   PGlite store or localStorage key (mb.lang, mb.country) is read, cleared or written here.
import type { BootAssets, DemoDb } from "./db";
import { startStallWatchdog, type StallWatchdog, type WatchdogTimers, type WatchdogVisibility } from "./bootWatchdog";
import { WorkerDb, type WorkerPort } from "./workerDb";

export class DemoStalledError extends Error {
  readonly stalled = true;
  constructor() {
    super("the demo database stopped making progress while starting");
    this.name = "DemoStalledError";
  }
}
export const isStalled = (e: unknown): e is DemoStalledError => e instanceof DemoStalledError;

type Run = { db: WorkerDb; promise: Promise<DemoDb>; watchdog: StallWatchdog; state: "starting" | "ready" | "failed" };

/** Where the start is, as one short word for the page ("files:2/3", "extensions:1/2", "stalled",
 * "ready"): DemoWorkspace puts it on its data-demo-boot attribute, which nothing reads but the e2e
 * specs (they wait for a step before moving the page's clock). Never shown as text. */
export type BootPhase = string;

export interface DemoBoot {
  start(): Promise<DemoDb>;
  restart(): Promise<DemoDb>;
  phase(): BootPhase;
  subscribe(fn: () => void): () => void;
  /** For tests: how many workers were ever created, and whether one is alive now. */
  readonly stats: { created: number; alive: number };
}

export function createDemoBoot(
  makeWorker: () => WorkerPort,
  assets: () => BootAssets,
  opts: { ms?: number; timers?: WatchdogTimers; visibility?: WatchdogVisibility } = {},
): DemoBoot {
  let run: Run | null = null;
  const stats = { created: 0, alive: 0 };
  let phase: BootPhase = "idle";
  const listeners = new Set<() => void>();
  const setPhase = (p: BootPhase) => {
    if (p === phase) return;
    phase = p;
    listeners.forEach((f) => f());
  };

  function launch(): Run {
    const worker = makeWorker();
    stats.created++;
    stats.alive++;
    let terminated = false;
    const port: WorkerPort = {
      get onmessage() {
        return worker.onmessage;
      },
      set onmessage(f) {
        worker.onmessage = f;
      },
      get onerror() {
        return worker.onerror;
      },
      set onerror(f) {
        worker.onerror = f;
      },
      postMessage: (m) => worker.postMessage(m),
      terminate: () => {
        if (terminated) return;
        terminated = true;
        stats.alive--;
        worker.terminate();
      },
    };
    let db: WorkerDb | null = null;
    const watchdog = startStallWatchdog(() => db?.close(new DemoStalledError()), opts);
    setPhase("starting");
    db = new WorkerDb(port, assets(), (p) => {
      watchdog.progress();
      if (run === r) setPhase(p.total ? `${p.step}:${p.done}/${p.total}` : p.step);
    });
    const r: Run = { db, watchdog, state: "starting", promise: null as unknown as Promise<DemoDb> };
    r.promise = db.whenReady().then(
      () => {
        watchdog.stop();
        r.state = "ready";
        if (run === r) setPhase("ready");
        return r.db as DemoDb;
      },
      (e: unknown) => {
        watchdog.stop();
        r.state = "failed";
        if (run === r) setPhase(isStalled(e) ? "stalled" : "failed");
        throw e;
      },
    );
    // the caller handles the rejection; this keeps an unobserved one from reaching the console twice
    r.promise.catch(() => {});
    return r;
  }

  return {
    stats,
    phase: () => phase,
    subscribe(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    start() {
      run ??= launch();
      return run.promise;
    },
    restart() {
      if (run && run.state !== "failed") return run.promise;
      if (run) {
        run.watchdog.stop();
        run.db.close(new DemoStalledError()); // already closed after a stall: a no-op then
      }
      run = launch();
      return run.promise;
    },
  };
}
