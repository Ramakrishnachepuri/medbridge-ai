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
  | { op: "end"; tx: number; commit: boolean };
export type FromWorker =
  | { op: "ready" }
  | { op: "failed"; message: string }
  | { op: "began"; tx: number }
  | { op: "result"; id: number; rows?: unknown[]; error?: string }
  | { op: "ended"; tx: number; error?: string };
