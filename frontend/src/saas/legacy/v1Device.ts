// M10-LEGACY: records the first MedBridge app (v1.1.1) keeps on this device, in its own IndexedDB database
// "medbridge-personal" (src/app/data/db.ts, schema version 2). At M10 the SaaS runs on the same origin, so
// those records can be on the device of a person who signs in. Rules (owner, 2026-12-15 12:30):
//  * read only: the database is opened WITHOUT a version (no upgrade, no new schema, DB_VERSION stays 2), and
//    if it does not exist the open is aborted before anything is created; the SaaS never writes a record,
//    never changes the schema and never deletes it (only the person can, in v1.1.1, with its own delete);
//  * detection counts records per store and reads none of them;
//  * records are read only when the person presses "Download" or "Add to my account" on that screen;
//  * "medbridge-demo" (the v1.1.1 sample family) is never opened: only whether it is listed is reported;
//  * nothing is sent anywhere from here. The import goes through the same checked import as a backup file
//    (importParse.ts, then POST /patient/{id}/import, database function pt_import).
// The server can never open this database: it lives only in the browser of this device.

export const V1_DB = "medbridge-personal";
export const V1_DEMO_DB = "medbridge-demo";
/** The v1.1.1 schema (src/app/data/db.ts DB_VERSION 2 and its object stores). */
export const V1_VERSION = 2;
export const V1_STORES = ["meta", "medicines", "profiles", "reports", "threads"] as const;

export type V1Kind = "absent" | "empty" | "populated" | "other" | "unsupported";
export interface V1Detect {
  /** absent: not on this device. empty: the v1.1.1 schema with no record at all. populated: at least one
   * record. other: a newer version or an unknown store (left alone, nothing offered). unsupported: no IndexedDB. */
  kind: V1Kind;
  people: number;
  reports: number;
  medicines: number;
  /** meta and threads (settings and Ask conversations): kept on the device, not part of a backup file. */
  otherRecords: number;
  /** Whether "medbridge-demo" is listed (never opened). null where the browser cannot list databases. */
  demoListed: boolean | null;
}

/** The v1.1.1 backup file, exactly as its own Store.exportAll() writes it (app, format, exportedAt, profiles, reports, medicines). */
export interface V1Backup {
  app: "medbridge-ai";
  format: 1;
  exportedAt: string;
  profiles: unknown[];
  reports: unknown[];
  medicines: unknown[];
}

const req = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((ok, ko) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ko(r.error);
  });

const idbOf = (): IDBFactory | null => (typeof indexedDB === "undefined" ? null : indexedDB);

/**
 * Opens the existing v1.1.1 database read-only: no version is passed, so an existing database opens at its
 * own version and nothing is upgraded. Where it does not exist, the browser would create it (version 1, no
 * stores); the upgrade is aborted at once, so the open fails and nothing is created. Resolves null then.
 */
export function openExisting(idb: IDBFactory, name: string = V1_DB): Promise<IDBDatabase | null> {
  return new Promise((ok) => {
    let created = false;
    let r: IDBOpenDBRequest;
    try {
      r = idb.open(name);
    } catch {
      ok(null);
      return;
    }
    r.onupgradeneeded = () => {
      created = true;
      try {
        r.transaction?.abort();
      } catch {
        /* the abort below in onerror resolves null either way */
      }
    };
    r.onsuccess = () => {
      if (created) {
        r.result.close();
        ok(null);
        return;
      }
      ok(r.result);
    };
    r.onerror = (e) => {
      e.preventDefault?.();
      ok(null);
    };
    r.onblocked = () => undefined;
  });
}

const NONE = { people: 0, reports: 0, medicines: 0, otherRecords: 0 };

/** Classifies "medbridge-personal" on this device. Counts records only; never reads, writes or deletes. */
export async function detectV1Device(idb: IDBFactory | null = idbOf()): Promise<V1Detect> {
  if (!idb) return { kind: "unsupported", ...NONE, demoListed: null };
  let demoListed: boolean | null = null;
  if (typeof idb.databases === "function") {
    let list: IDBDatabaseInfo[];
    try {
      list = await idb.databases();
    } catch {
      return { kind: "unsupported", ...NONE, demoListed: null };
    }
    demoListed = list.some((d) => d.name === V1_DEMO_DB);
    const entry = list.find((d) => d.name === V1_DB);
    // a database that is not listed is never opened, so it is never created
    if (!entry) return { kind: "absent", ...NONE, demoListed };
    if (typeof entry.version === "number" && entry.version > V1_VERSION) return { kind: "other", ...NONE, demoListed };
  }
  const db = await openExisting(idb);
  if (!db) return { kind: "absent", ...NONE, demoListed };
  try {
    const names = Array.from(db.objectStoreNames);
    if (db.version > V1_VERSION || !names.every((n) => (V1_STORES as readonly string[]).includes(n))) return { kind: "other", ...NONE, demoListed };
    const counts: Record<string, number> = {};
    if (names.length) {
      const tx = db.transaction(names, "readonly");
      for (const n of names) counts[n] = await req(tx.objectStore(n).count());
    }
    const c = (n: string) => counts[n] ?? 0;
    const out = { people: c("profiles"), reports: c("reports"), medicines: c("medicines"), otherRecords: c("meta") + c("threads") };
    const total = out.people + out.reports + out.medicines + out.otherRecords;
    return { kind: total === 0 ? "empty" : "populated", ...out, demoListed };
  } catch {
    return { kind: "other", ...NONE, demoListed };
  } finally {
    db.close();
  }
}

/**
 * Reads the person's v1.1.1 records into the v1.1.1 backup format (the same file its own "Save a backup
 * file" writes, restorable there with "Load a backup file"). One read-only transaction; the records are
 * copied as they are. Throws when the database is not the v1.1.1 one.
 */
export async function readV1Backup(idb: IDBFactory | null = idbOf(), now: () => Date = () => new Date()): Promise<V1Backup> {
  if (!idb) throw new Error("v1_unavailable");
  const db = await openExisting(idb);
  if (!db) throw new Error("v1_absent");
  try {
    const names = Array.from(db.objectStoreNames);
    if (db.version > V1_VERSION || !["profiles", "reports", "medicines"].every((n) => names.includes(n))) throw new Error("v1_other");
    const tx = db.transaction(["profiles", "reports", "medicines"], "readonly");
    const [profiles, reports, medicines] = await Promise.all([req(tx.objectStore("profiles").getAll()), req(tx.objectStore("reports").getAll()), req(tx.objectStore("medicines").getAll())]);
    return { app: "medbridge-ai", format: 1, exportedAt: now().toISOString(), profiles, reports, medicines };
  } finally {
    db.close();
  }
}

/** The file name v1.1.1 gives its own backup (DataPage.tsx): medbridge-backup-YYYY-MM-DD.json. */
export const backupFileName = (d: Date = new Date()) => `medbridge-backup-${d.toISOString().slice(0, 10)}.json`;

/** Splits the ticked items into small requests, so an interrupted import keeps what was already added and a retry sends only the rest. */
export function batches<R, M>(reports: R[], medicines: M[], size = 5): { reports: R[]; medicines: M[] }[] {
  const items: ({ r: R } | { m: M })[] = [...reports.map((r) => ({ r })), ...medicines.map((m) => ({ m }))];
  const out: { reports: R[]; medicines: M[] }[] = [];
  for (let i = 0; i < items.length; i += size) {
    const part = items.slice(i, i + size);
    out.push({ reports: part.flatMap((x) => ("r" in x ? [x.r] : [])), medicines: part.flatMap((x) => ("m" in x ? [x.m] : [])) });
  }
  return out;
}
