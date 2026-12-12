// IndexedDB storage, one database per namespace: "medbridge-personal" for the user's own data and
// "medbridge-demo" for the sample family. Nothing here talks to a network.
import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import { isIdbAccessError, safeLocal, switchToMemoryIndexedDB, usingMemoryIndexedDB } from "../lib/safeStorage";
import type { Medicine, Namespace, Profile, Report } from "./model";

interface MedBridgeDB extends DBSchema {
  profiles: { key: string; value: Profile };
  reports: { key: string; value: Report; indexes: { byProfile: string } };
  medicines: { key: string; value: Medicine; indexes: { byProfile: string } };
  meta: { key: string; value: { key: string; value: unknown } };
  threads: { key: string; value: ChatThread };
}

/** One assistant conversation per person. Only this thread's turns are ever sent as history. */
export type ChatTurnRecord = { q: string; reply: unknown; notice: string | null; at: string };
/** clearedAt marks "Clear conversation": an answer to a question asked before it is never added back. */
export type ChatThread = { profileId: string; turns: ChatTurnRecord[]; updatedAt: string; clearedAt?: string };

export const DB_VERSION = 2;

/**
 * Schema migrations, one step per version. A browser that has an older version runs every step
 * after it, in order. Add a step here (and bump DB_VERSION) instead of changing an earlier one.
 */
const MIGRATIONS: ((db: IDBPDatabase<MedBridgeDB>) => void)[] = [
  // v0 -> v1: first schema
  (db) => {
    db.createObjectStore("profiles", { keyPath: "id" });
    const r = db.createObjectStore("reports", { keyPath: "id" });
    r.createIndex("byProfile", "profileId");
    const m = db.createObjectStore("medicines", { keyPath: "id" });
    m.createIndex("byProfile", "profileId");
    db.createObjectStore("meta", { keyPath: "key" });
  },
  // v1 -> v2: per-person assistant conversations
  (db) => {
    db.createObjectStore("threads", { keyPath: "profileId" });
  },
];

export const dbName = (ns: Namespace) => `medbridge-${ns}`;
const conns = new Map<Namespace, Promise<IDBPDatabase<MedBridgeDB>>>();

function openReal(ns: Namespace) {
  return openDB<MedBridgeDB>(dbName(ns), DB_VERSION, {
    upgrade(d, oldVersion) {
      for (let v = oldVersion; v < DB_VERSION; v++) MIGRATIONS[v](d);
    },
    blocking() {
      // Another tab wants a newer version: close so it can upgrade.
      conns.delete(ns);
    },
  });
}

/** Opens the namespace database. Where IndexedDB is blocked (a sandboxed review frame), the same
 * schema runs in memory for this visit instead (see lib/safeStorage). */
export function db(ns: Namespace): Promise<IDBPDatabase<MedBridgeDB>> {
  let c = conns.get(ns);
  if (!c) {
    c = (async () => {
      if (!usingMemoryIndexedDB()) {
        try {
          return await openReal(ns);
        } catch (e) {
          if (!isIdbAccessError(e)) throw e;
          await switchToMemoryIndexedDB();
        }
      }
      return openReal(ns);
    })();
    c.catch(() => conns.delete(ns));
    conns.set(ns, c);
  }
  return c;
}

// "Clear conversation" is also written synchronously to localStorage the moment it is pressed, so a
// refresh straight after the tap (which can abort the IndexedDB write) still treats it as cleared.
const clearKey = (ns: Namespace, pid: string) => `mb.cleared.${ns}.${pid}`;
function clearMark(ns: Namespace, pid: string): string {
  return safeLocal.getItem(clearKey(ns, pid)) ?? "";
}
function setClearMark(ns: Namespace, pid: string, at: string | null) {
  if (at) safeLocal.setItem(clearKey(ns, pid), at);
  else safeLocal.removeItem(clearKey(ns, pid));
}
function dropClearMarks(ns: Namespace) {
  for (const k of safeLocal.keys()) if (k.startsWith(`mb.cleared.${ns}.`)) safeLocal.removeItem(k);
}
/** Applies the latest clear (IndexedDB marker or the synchronous one) to a stored thread. */
function applyClear(t: ChatThread, mark: string): ChatThread {
  const cleared = [t.clearedAt ?? "", mark].sort().at(-1) ?? "";
  return cleared ? { ...t, clearedAt: cleared, turns: t.turns.filter((x) => x.at > cleared) } : t;
}

export class Store {
  constructor(readonly ns: Namespace) {}

  async listProfiles(): Promise<Profile[]> {
    const all = await (await db(this.ns)).getAll("profiles");
    return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  async getProfile(id: string) {
    return (await db(this.ns)).get("profiles", id);
  }
  async putProfile(p: Profile) {
    await (await db(this.ns)).put("profiles", p);
    return p;
  }
  /** Deletes a profile and everything that belongs to it, in one transaction. */
  async deleteProfile(id: string) {
    const d = await db(this.ns);
    const tx = d.transaction(["profiles", "reports", "medicines", "threads"], "readwrite");
    await tx.objectStore("profiles").delete(id);
    await tx.objectStore("threads").delete(id);
    setClearMark(this.ns, id, null);
    for (const store of ["reports", "medicines"] as const) {
      const keys = await tx.objectStore(store).index("byProfile").getAllKeys(id);
      for (const k of keys) await tx.objectStore(store).delete(k);
    }
    await tx.done;
  }

  async listReports(profileId: string): Promise<Report[]> {
    const all = await (await db(this.ns)).getAllFromIndex("reports", "byProfile", profileId);
    return all.sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  }
  async getReport(id: string) {
    return (await db(this.ns)).get("reports", id);
  }
  async putReport(r: Report) {
    if (!(await this.getProfile(r.profileId))) throw new Error("profile_missing");
    await (await db(this.ns)).put("reports", r);
    return r;
  }
  async deleteReport(id: string) {
    await (await db(this.ns)).delete("reports", id);
  }

  async listMedicines(profileId: string): Promise<Medicine[]> {
    const all = await (await db(this.ns)).getAllFromIndex("medicines", "byProfile", profileId);
    return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  async putMedicine(m: Medicine) {
    if (!(await this.getProfile(m.profileId))) throw new Error("profile_missing");
    await (await db(this.ns)).put("medicines", m);
    return m;
  }
  async deleteMedicine(id: string) {
    await (await db(this.ns)).delete("medicines", id);
  }

  async getThread(profileId: string): Promise<ChatThread> {
    const t = (await (await db(this.ns)).get("threads", profileId)) ?? { profileId, turns: [], updatedAt: "" };
    return applyClear(t, clearMark(this.ns, profileId));
  }
  async putThread(t: ChatThread) {
    if (!(await this.getProfile(t.profileId))) throw new Error("profile_missing");
    await (await db(this.ns)).put("threads", { ...t, turns: t.turns.slice(-50) });
  }
  /** Empties the person's conversation. Resolves only when it is written, and leaves a marker so a
   * reply still on its way for an earlier question cannot bring the old conversation back. */
  clearThread(profileId: string): Promise<void> {
    // synchronous part first: from this moment the conversation counts as cleared
    const now = new Date().toISOString();
    setClearMark(this.ns, profileId, now);
    return this.writeClear(profileId, now);
  }
  private async writeClear(profileId: string, now: string) {
    const d = await db(this.ns);
    const tx = d.transaction(["profiles", "threads"], "readwrite");
    if (await tx.objectStore("profiles").get(profileId)) await tx.objectStore("threads").put({ profileId, turns: [], updatedAt: now, clearedAt: now });
    else await tx.objectStore("threads").delete(profileId);
    await tx.done;
  }
  /** Adds one question and answer in a single transaction. Skipped (returns false) when the person
   * no longer exists or the conversation was cleared after the question was asked. */
  async appendTurn(profileId: string, turn: ChatTurnRecord, askedAt: string): Promise<boolean> {
    const d = await db(this.ns);
    const tx = d.transaction(["profiles", "threads"], "readwrite");
    if (!(await tx.objectStore("profiles").get(profileId))) {
      await tx.done;
      return false;
    }
    const cur = applyClear((await tx.objectStore("threads").get(profileId)) ?? { profileId, turns: [], updatedAt: "" }, clearMark(this.ns, profileId));
    if (cur.clearedAt && cur.clearedAt >= askedAt) {
      await tx.done;
      return false;
    }
    await tx.objectStore("threads").put({ ...cur, turns: [...cur.turns, turn].slice(-50), updatedAt: new Date().toISOString() });
    await tx.done;
    return true;
  }

  async getMeta<T>(key: string): Promise<T | undefined> {
    return (await (await db(this.ns)).get("meta", key))?.value as T | undefined;
  }
  async setMeta(key: string, value: unknown) {
    await (await db(this.ns)).put("meta", { key, value });
  }

  /** Removes every profile, report and medicine in this namespace. */
  async clearAll() {
    const d = await db(this.ns);
    const tx = d.transaction(["profiles", "reports", "medicines", "meta", "threads"], "readwrite");
    dropClearMarks(this.ns);
    await Promise.all([tx.objectStore("profiles").clear(), tx.objectStore("reports").clear(), tx.objectStore("medicines").clear(), tx.objectStore("meta").clear(), tx.objectStore("threads").clear()]);
    await tx.done;
  }

  /** Everything in this namespace as plain JSON, for the user's own backup file. */
  async exportAll() {
    const d = await db(this.ns);
    return { app: "medbridge-ai", format: 1, exportedAt: new Date().toISOString(), profiles: await d.getAll("profiles"), reports: await d.getAll("reports"), medicines: await d.getAll("medicines") };
  }

  /** Imports a backup made by exportAll. Validates the shape first and adds records (same id replaces). */
  async importAll(data: unknown): Promise<{ profiles: number; reports: number; medicines: number }> {
    const x = data as { app?: string; format?: number; profiles?: Profile[]; reports?: Report[]; medicines?: Medicine[] };
    if (!x || x.app !== "medbridge-ai" || x.format !== 1 || !Array.isArray(x.profiles) || !Array.isArray(x.reports) || !Array.isArray(x.medicines)) throw new Error("import_invalid");
    const ids = new Set(x.profiles.map((p) => p.id));
    for (const p of x.profiles) if (typeof p.id !== "string" || typeof p.name !== "string") throw new Error("import_invalid");
    for (const r of [...x.reports, ...x.medicines]) if (!ids.has(r.profileId)) throw new Error("import_invalid");
    const d = await db(this.ns);
    const tx = d.transaction(["profiles", "reports", "medicines"], "readwrite");
    for (const p of x.profiles) await tx.objectStore("profiles").put(p);
    for (const r of x.reports) await tx.objectStore("reports").put(r);
    for (const m of x.medicines) await tx.objectStore("medicines").put(m);
    await tx.done;
    return { profiles: x.profiles.length, reports: x.reports.length, medicines: x.medicines.length };
  }
}

const stores = new Map<Namespace, Store>();
export const store = (ns: Namespace) => {
  if (!stores.has(ns)) stores.set(ns, new Store(ns));
  return stores.get(ns)!;
};

/** Closes connections (used by tests and when deleting databases). */
export async function closeAll() {
  for (const c of conns.values()) (await c.catch(() => null))?.close();
  conns.clear();
}
