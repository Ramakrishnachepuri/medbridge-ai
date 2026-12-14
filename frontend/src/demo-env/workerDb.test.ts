// @vitest-environment node
// The demo database runs PGlite in a Web Worker so starting it never freezes the page. This drives the
// page side (WorkerDb) and the worker side (workerHandler) over an in-memory channel with a real PGlite,
// the real migrations and seed: commit, roll back, error messages and the demo client on top.
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { FromWorker, ToWorker } from "./db";
import { PERSONAS, PgliteClient } from "./pglite";
import { WorkerDb, type WorkerPort } from "./workerDb";
import { workerHandler } from "./workerProtocol";

const assets = { wasm: "w", initdb: "i", data: "d", pgcrypto: "p", citext: "c" };

function channel(start: () => Promise<PGlite>): WorkerPort {
  const port: WorkerPort = { onmessage: null, onerror: null, postMessage: (m: ToWorker) => setTimeout(() => void handle(structuredClone(m))) };
  const handle = workerHandler((m: FromWorker) => setTimeout(() => port.onmessage?.({ data: structuredClone(m) } as MessageEvent<FromWorker>)), start);
  return port;
}

let db: WorkerDb;
beforeAll(async () => {
  db = new WorkerDb(channel(() => PGlite.create({ extensions: { pgcrypto, citext } })), assets);
  await db.whenReady();
}, 90_000);

describe("WorkerDb: the demo database in a worker", () => {
  it("commits a transaction and rolls back one that throws, keeping the thrown error", async () => {
    await db.transaction(async (tx) => {
      await tx.query("CREATE TEMP TABLE IF NOT EXISTS wdb_probe (n int) ON COMMIT PRESERVE ROWS");
    });
    await db.transaction(async (tx) => {
      await tx.query("INSERT INTO wdb_probe VALUES ($1)", [1]);
    });
    const boom = new Error("adapter refused");
    await expect(
      db.transaction(async (tx) => {
        await tx.query("INSERT INTO wdb_probe VALUES (2)");
        throw boom;
      }),
    ).rejects.toBe(boom);
    const rows = await db.transaction(async (tx) => (await tx.query<{ n: number }>("SELECT n FROM wdb_probe ORDER BY n")).rows);
    expect(rows).toEqual([{ n: 1 }]);
  });

  it("passes the database error message through (the adapters map refusals from it)", async () => {
    await expect(db.transaction((tx) => tx.query("SELECT * FROM no_such_table"))).rejects.toThrow(/no_such_table/);
  });

  it("runs concurrent transactions one after another", async () => {
    const seen = await Promise.all([1, 2, 3].map((i) => db.transaction(async (tx) => (await tx.query<{ i: number }>("SELECT $1::int AS i", [i])).rows[0].i)));
    expect(seen).toEqual([1, 2, 3]);
  });

  it("the demo client works on it unchanged (RLS context per transaction)", async () => {
    const asha = PERSONAS.patient[0];
    const me = await new PgliteClient(db, asha.user_id).me();
    expect(me.user_id).toBe(asha.user_id);
  });

  it("reports a failed start instead of hanging", async () => {
    const bad = new WorkerDb(
      channel(() => Promise.reject(new Error("wasm missing"))),
      assets,
    );
    await expect(bad.whenReady()).rejects.toThrow("wasm missing");
  });
});
