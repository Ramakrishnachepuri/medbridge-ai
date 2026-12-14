// The demo database worker's side of the WorkerDb protocol (see db.ts): boot PGlite and apply the
// migrations, then run each transaction the page opens and the queries it sends inside it. Kept apart
// from pglite.worker.ts so a unit test can drive it with a real PGlite in Node.
import type { PGlite, Transaction } from "@electric-sql/pglite";
import type { BootAssets, FromWorker, ToWorker } from "./db";
import { migrate } from "./migrations";

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function workerHandler(post: (m: FromWorker) => void, start: (assets: BootAssets) => Promise<PGlite>) {
  let db: PGlite | null = null;
  // Open transactions and the signal that ends each one (commit or roll back).
  const open = new Map<number, { tx: Transaction; end: (commit: boolean) => void }>();
  return async (m: ToWorker): Promise<void> => {
    if (m.op === "boot") {
      try {
        db = await start(m.assets);
        await migrate(db);
        post({ op: "ready" });
      } catch (e) {
        post({ op: "failed", message: msg(e) });
      }
    } else if (m.op === "begin") {
      if (!db) return post({ op: "ended", tx: m.tx, error: "the demo database is not running" });
      // PGlite runs one transaction at a time; a second begin waits here until the first one ends.
      await db
        .transaction(async (tx) => {
          const commit = await new Promise<boolean>((end) => {
            open.set(m.tx, { tx, end });
            post({ op: "began", tx: m.tx });
          });
          open.delete(m.tx);
          if (!commit) throw new Error("rolled back");
        })
        .then(
          () => post({ op: "ended", tx: m.tx }),
          (e: unknown) => post({ op: "ended", tx: m.tx, error: msg(e) }),
        );
    } else if (m.op === "query") {
      const t = open.get(m.tx);
      if (!t) return post({ op: "result", id: m.id, error: "no open transaction" });
      try {
        post({ op: "result", id: m.id, rows: (await t.tx.query(m.sql, m.params)).rows });
      } catch (e) {
        post({ op: "result", id: m.id, error: msg(e) });
      }
    } else if (m.op === "end") {
      open.get(m.tx)?.end(m.commit);
    }
  };
}
