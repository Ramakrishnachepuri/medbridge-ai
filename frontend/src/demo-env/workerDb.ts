// The page's side of the demo database: DemoDb over postMessage to the PGlite worker. Each transaction
// and each query in it is forwarded; rows come back by structured clone. Errors keep their message,
// which is all the demo adapters read (refusal mapping).
import type { BootAssets, DemoDb, DemoTx, FromWorker, ToWorker } from "./db";

/** The part of a Worker WorkerDb uses (a unit test passes an in-memory channel). */
export interface WorkerPort {
  postMessage(m: ToWorker): void;
  onmessage: ((ev: MessageEvent<FromWorker>) => void) | null;
  onerror: ((ev: ErrorEvent) => void) | null;
}

/** DemoDb over postMessage: each transaction and query is forwarded to the worker's PGlite. */
export class WorkerDb implements DemoDb {
  private nextTx = 1;
  private nextQuery = 1;
  private began = new Map<number, () => void>();
  private ended = new Map<number, (error?: string) => void>();
  private results = new Map<number, (r: { rows?: unknown[]; error?: string }) => void>();
  private ready: Promise<void>;

  constructor(private worker: WorkerPort, assets: BootAssets) {
    this.ready = new Promise((resolve, reject) => {
      worker.onerror = (e) => reject(new Error(e.message || "the demo database worker failed"));
      worker.onmessage = (ev: MessageEvent<FromWorker>) => {
        const m = ev.data;
        if (m.op === "ready") resolve();
        else if (m.op === "failed") reject(new Error(m.message));
        else if (m.op === "began") this.began.get(m.tx)?.();
        else if (m.op === "result") {
          this.results.get(m.id)?.(m);
          this.results.delete(m.id);
        } else if (m.op === "ended") {
          this.ended.get(m.tx)?.(m.error);
          this.ended.delete(m.tx);
        }
      };
    });
    // M9-TZ: the page's clock goes with it, so the database's now() and the seed follow the same clock
    // as the page (one clock source; a test that sets the page's clock sets the database's too).
    this.send({ op: "boot", assets, clock: Date.now() });
  }

  private send(m: ToWorker) {
    this.worker.postMessage(m);
  }

  /** Resolves once PGlite has started and every migration and seed has been applied. */
  whenReady(): Promise<void> {
    return this.ready;
  }

  async transaction<T>(fn: (tx: DemoTx) => Promise<T>): Promise<T> {
    await this.ready;
    const tx = this.nextTx++;
    const ended = new Promise<string | undefined>((resolve) => this.ended.set(tx, resolve));
    await new Promise<void>((resolve) => {
      this.began.set(tx, resolve);
      this.send({ op: "begin", tx });
    });
    this.began.delete(tx);
    const handle: DemoTx = {
      query: <R,>(sql: string, params?: unknown[]) =>
        new Promise<{ rows: R[] }>((resolve, reject) => {
          const id = this.nextQuery++;
          this.results.set(id, (r) => (r.error !== undefined ? reject(new Error(r.error)) : resolve({ rows: (r.rows ?? []) as R[] })));
          this.send({ op: "query", tx, id, sql, params });
        }),
    };
    let out: T;
    try {
      out = await fn(handle);
    } catch (e) {
      this.send({ op: "end", tx, commit: false });
      await ended;
      throw e;
    }
    this.send({ op: "end", tx, commit: true });
    const error = await ended;
    if (error !== undefined) throw new Error(error);
    return out;
  }
}
