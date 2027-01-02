// The part of PGlite the demo adapters use: one transaction at a time, parameterised queries inside it.
// A PGlite instance satisfies it directly (unit tests in Node); in the browser it is WorkerDb, which
// runs PGlite in a Web Worker so starting the database never freezes the page.
export interface DemoTx {
  query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: R[] }>;
}
export interface DemoDb {
  transaction<T>(fn: (tx: DemoTx) => Promise<T>): Promise<T>;
}

/** Messages between the page (WorkerDb) and pglite.worker.ts. */
export interface BootAssets {
  wasm: string;
  initdb: string;
  data: string;
  pgcrypto: string;
  citext: string;
}
export type ToWorker =
  | { op: "boot"; assets: BootAssets; clock?: number }
  | { op: "begin"; tx: number }
  | { op: "query"; tx: number; id: number; sql: string; params?: unknown[] }
  | { op: "end"; tx: number; commit: boolean }
  /** Test hook only (e2e-saas/saas-m9-boot-watchdog.spec.ts): hold the worker in one synchronous step of `ms`. */
  | { op: "e2e-busy"; ms: number };
/** M9 final (CI #161 a2): each step of the worker's start, posted as it happens. The page's startup
 * watchdog (bootWatchdog.ts) counts any of these as progress; it never reads their values. */
export type BootStep = "started" | "files" | "compiled" | "extensions" | "bundles" | "created" | "migrations" | "seed";
export type BootProgress = { step: BootStep; done?: number; total?: number };
export type FromWorker =
  | ({ op: "progress" } & BootProgress)
  | { op: "ready" }
  | { op: "failed"; message: string }
  | { op: "began"; tx: number }
  | { op: "result"; id: number; rows?: unknown[]; error?: string }
  | { op: "ended"; tx: number; error?: string }
  /** The worker has scheduled an "e2e-busy" step. Not progress: WorkerDb and the watchdog ignore it. */
  | { op: "e2e-busy" };
