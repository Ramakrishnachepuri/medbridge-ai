// M10-LEGACY unit tests (M10 test plan items 1, 2, 3, 5, 6, 7 at the data layer): detection of an absent,
// empty or populated v1.1.1 "medbridge-personal"; records counted, never read, by detection; nothing ever
// created, written, upgraded or deleted; the backup file is exactly what v1.1.1's own exportAll writes and
// restores with v1.1.1's own importAll; after every SaaS step the released v1.1.1 data layer (tag v1.1.1,
// copied as a fixture in src/v111-fixture) opens the same data (rollback); a v1.1.1 connection held open does not
// block anything; "medbridge-demo" is never opened. Synthetic data only.
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import { parseBackup } from "../patient/importParse";
import { backupFileName, batches, detectV1Device, openExisting, readV1Backup, V1_DB, V1_DEMO_DB } from "./v1Device";
import { closeAll as v111CloseAll, store as v111Store } from "../../v111-fixture/db";
import type { Medicine, Profile, Report } from "../../v111-fixture/model";

let opens: MockInstance<IDBFactory["open"]>;
let lists: MockInstance<IDBFactory["databases"]>;
beforeEach(() => {
  Object.defineProperty(globalThis, "indexedDB", { value: new IDBFactory(), configurable: true, writable: true });
  opens = vi.spyOn(globalThis.indexedDB, "open");
  lists = vi.spyOn(globalThis.indexedDB, "databases");
  // the released v1.1.1 data layer keeps "Clear conversation" marks in localStorage
  const mem = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear(), key: (i: number) => [...mem.keys()][i] ?? null, get length() { return mem.size; } });
});
afterEach(async () => {
  await v111CloseAll();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const names = async () => (await indexedDB.databases()).map((d) => d.name).sort();
const NOW = "2026-12-18T15:00:00.000Z";

/** A device as the released v1.1.1 app leaves it, written by v1.1.1's own code (fixture ./v111). */
async function v111Device(ns: "personal" | "demo" = "personal") {
  const s = v111Store(ns);
  const p1: Profile = { id: "p-lg-1", name: "Legacina Devicekeep (synthetic)", age: null, dob: "1948-05-06", relationship: "self", language: "en", sex: "female", conditions: "", notes: "", createdAt: "2026-10-01T10:00:00.000Z", updatedAt: "2026-10-01T10:00:00.000Z" };
  const p2: Profile = { ...p1, id: "p-lg-2", name: "Devicio Legacyson (synthetic)", dob: null, age: 12, relationship: "son", sex: "male", createdAt: "2026-10-02T10:00:00.000Z" };
  await s.putProfile(p1);
  await s.putProfile(p2);
  const rep = (id: string, profileId: string, date: string): Report => ({ id, profileId, date, lab: "Synthetic Device Lab", patientName: "", source: "manual", fileName: "", createdAt: `${date}T09:00:00.000Z`, results: [{ id: `${id}-v`, profileId, reportId: id, testId: null, name: "Legacyglobin", value: 6.9, valueText: "6.9", comparator: null, unit: "%", refLow: 4, refHigh: 5.6, refText: null, unreadable: false, flag: "high" }] });
  await s.putReport(rep("r-lg-1", "p-lg-1", "2026-10-01"));
  await s.putReport(rep("r-lg-2", "p-lg-1", "2026-11-01"));
  await s.putReport(rep("r-lg-3", "p-lg-2", "2026-11-05"));
  const med: Medicine = { id: "m-lg-1", profileId: "p-lg-1", name: "Devicemycin (synthetic)", strength: "100 mg", schedule: { times: ["09:00", "21:00"], instructions: "after food", startDate: "2026-10-01", endDate: "" }, notes: "", source: "manual", createdAt: "2026-10-01T10:00:00.000Z" };
  await s.putMedicine(med);
  await s.setMeta("seenWelcome", true);
  await s.appendTurn("p-lg-1", { q: "what is hba1c", reply: "synthetic", notice: null, at: "2026-10-02T10:00:00.000Z" }, "2026-10-02T10:00:00.000Z");
  await v111CloseAll();
  opens.mockClear();
  lists.mockClear();
}

/** Version, stores (key path, indexes) and every record: the byte-for-byte check. */
async function dump(name = V1_DB): Promise<string> {
  const d = await new Promise<IDBDatabase>((ok) => {
    const r = indexedDB.open(name);
    r.onsuccess = () => ok(r.result);
  });
  const out: unknown[] = [d.version];
  for (const s of Array.from(d.objectStoreNames)) {
    const os = d.transaction(s, "readonly").objectStore(s);
    const rows = await new Promise((ok) => (os.getAll().onsuccess = (e) => ok((e.target as IDBRequest).result)));
    out.push([s, os.keyPath, Array.from(os.indexNames), rows]);
  }
  d.close();
  return JSON.stringify(out);
}

describe("detect (read only, counted, never read)", () => {
  it("absent: nothing opened, nothing created", async () => {
    expect(await detectV1Device()).toMatchObject({ kind: "absent", people: 0, demoListed: false });
    expect(opens).not.toHaveBeenCalled();
    expect(await names()).toEqual([]);
  });
  it("absent on a browser without indexedDB.databases(): the open is aborted, nothing is created", async () => {
    Object.defineProperty(indexedDB, "databases", { value: undefined, configurable: true });
    expect(await detectV1Device()).toMatchObject({ kind: "absent", demoListed: null });
    expect(opens).toHaveBeenCalledTimes(1);
    expect(opens.mock.calls[0]).toEqual([V1_DB]); // no version: never an upgrade
    Object.defineProperty(indexedDB, "databases", { value: IDBFactory.prototype.databases, configurable: true });
    expect(await names()).toEqual([]);
  });
  it("the empty legacy shell: empty", async () => {
    await v111Store("personal").listProfiles(); // v1.1.1 opening with no records
    await v111CloseAll();
    expect(await detectV1Device()).toMatchObject({ kind: "empty", people: 0, reports: 0, medicines: 0, otherRecords: 0 });
  });
  it("populated: counts per kind, and no record is read", async () => {
    await v111Device();
    const before = await dump();
    const reads = ["get", "getAll", "getAllKeys", "getKey", "openCursor", "openKeyCursor"].map((m) => vi.spyOn(IDBObjectStore.prototype, m as "get"));
    const idx = vi.spyOn(IDBObjectStore.prototype, "index");
    const d = await detectV1Device();
    expect(d).toEqual({ kind: "populated", people: 2, reports: 3, medicines: 1, otherRecords: 2, demoListed: false });
    for (const r of reads) expect(r).not.toHaveBeenCalled();
    expect(idx).not.toHaveBeenCalled();
    expect(opens.mock.calls.every((c) => c.length === 1 && c[0] === V1_DB)).toBe(true);
    vi.restoreAllMocks();
    expect(await dump()).toBe(before);
  });
  it("a newer version or an unknown store: other (left alone, nothing offered)", async () => {
    const r = indexedDB.open(V1_DB, 3);
    r.onupgradeneeded = () => void r.result.createObjectStore("profiles", { keyPath: "id" });
    await new Promise((ok) => (r.onsuccess = () => ok(r.result.close())));
    expect((await detectV1Device()).kind).toBe("other");
    indexedDB.deleteDatabase(V1_DB);
    const r2 = indexedDB.open(V1_DB, 2);
    r2.onupgradeneeded = () => void r2.result.createObjectStore("future", { keyPath: "id" });
    await new Promise((ok) => (r2.onsuccess = () => ok(r2.result.close())));
    expect((await detectV1Device()).kind).toBe("other");
  });
  it("medbridge-demo is reported as listed but never opened, and stays byte for byte", async () => {
    await v111Device("demo");
    const before = await dump(V1_DEMO_DB);
    opens.mockClear();
    expect(await detectV1Device()).toMatchObject({ kind: "absent", demoListed: true });
    await expect(readV1Backup()).rejects.toThrow("v1_absent");
    expect(opens.mock.calls.map((c) => c[0])).not.toContain(V1_DEMO_DB);
    expect(await names()).toEqual([V1_DEMO_DB]);
    expect(await dump(V1_DEMO_DB)).toBe(before);
  });
});

describe("export: the v1.1.1 backup file", () => {
  it("is exactly what v1.1.1's own exportAll writes, and leaves the device byte for byte", async () => {
    await v111Device();
    const before = await dump();
    const mine = await readV1Backup(indexedDB, () => new Date(NOW));
    const theirs = await v111Store("personal").exportAll();
    await v111CloseAll();
    expect(JSON.stringify(mine)).toBe(JSON.stringify({ ...theirs, exportedAt: NOW }));
    expect(Object.keys(mine)).toEqual(["app", "format", "exportedAt", "profiles", "reports", "medicines"]);
    expect(await dump()).toBe(before);
    expect(backupFileName(new Date(NOW))).toBe("medbridge-backup-2026-12-18.json");
  });
  it("round-trips into v1.1.1's own restore (Load a backup file) on another device", async () => {
    await v111Device();
    const file = JSON.stringify(await readV1Backup());
    const original = await v111Store("personal").exportAll();
    await v111CloseAll();
    // another device: a fresh browser with the released v1.1.1 app
    Object.defineProperty(globalThis, "indexedDB", { value: new IDBFactory(), configurable: true, writable: true });
    expect(await v111Store("personal").importAll(JSON.parse(file))).toEqual({ profiles: 2, reports: 3, medicines: 1 });
    const restored = await v111Store("personal").exportAll();
    expect({ ...restored, exportedAt: "" }).toEqual({ ...original, exportedAt: "" });
  });
  it("is read by the SaaS import check as a v1.1.1 backup with each item's device id", async () => {
    await v111Device();
    const p = parseBackup(JSON.stringify(await readV1Backup()));
    expect(p.format).toBe("v1_backup");
    expect(p.people.map((x) => [x.name, x.reports.length, x.medicines.length])).toEqual([["Legacina Devicekeep (synthetic)", 2, 1], ["Devicio Legacyson (synthetic)", 1, 0]]);
    expect(p.people[0].reports.map((r) => r.legacy_id)).toEqual(["v1:r-lg-1", "v1:r-lg-2"]);
    expect(p.people[0].medicines[0]).toMatchObject({ legacy_id: "v1:m-lg-1", name: "Devicemycin (synthetic)", strength: "100 mg", times: ["09:00", "21:00"] });
  });
  it("reading fails cleanly (and creates nothing) when there is no v1.1.1 database", async () => {
    await expect(readV1Backup()).rejects.toThrow("v1_absent");
    expect(await names()).toEqual([]);
  });
});

describe("rollback and concurrency", () => {
  it("after detect, export and parse, the released v1.1.1 app opens the same data (DB_VERSION 2, nothing written)", async () => {
    await v111Device();
    const before = await dump();
    const exportBefore = await v111Store("personal").exportAll();
    await v111CloseAll();
    await detectV1Device();
    parseBackup(JSON.stringify(await readV1Backup()));
    await detectV1Device();
    expect(await dump()).toBe(before);
    // roll back: the v1.1.1 code opens it at its own version, with its people, reports, medicines, settings and conversation
    const s = v111Store("personal");
    expect((await s.listProfiles()).map((p) => p.name)).toEqual(["Legacina Devicekeep (synthetic)", "Devicio Legacyson (synthetic)"]);
    expect(await s.getMeta("seenWelcome")).toBe(true);
    expect((await s.getThread("p-lg-1")).turns).toHaveLength(1);
    expect({ ...(await s.exportAll()), exportedAt: "" }).toEqual({ ...exportBefore, exportedAt: "" });
    await v111CloseAll();
    const d = await new Promise<IDBDatabase>((ok) => {
      const r = indexedDB.open(V1_DB);
      r.onsuccess = () => ok(r.result);
    });
    expect(d.version).toBe(2);
    d.close();
  });
  it("a v1.1.1 tab holding the database open: detect and export still finish, nothing waits, nothing changes", async () => {
    await v111Device();
    const before = await dump();
    const s = v111Store("personal");
    await s.listProfiles(); // the v1.1.1 tab keeps its connection open
    const t0 = Date.now();
    expect((await detectV1Device()).kind).toBe("populated");
    expect((await readV1Backup()).profiles).toHaveLength(2);
    expect(Date.now() - t0).toBeLessThan(5_000);
    await s.putMedicine({ id: "m-lg-2", profileId: "p-lg-2", name: "Later added (synthetic)", strength: "", schedule: null, notes: "", source: "manual", createdAt: "2026-12-01T10:00:00.000Z" }); // the v1.1.1 tab keeps working
    expect((await detectV1Device()).medicines).toBe(2);
    await v111CloseAll();
    expect(await dump()).not.toBe(before); // only the v1.1.1 tab's own write changed it
  });
  it("openExisting never passes a version", async () => {
    await v111Device();
    const d = await openExisting(indexedDB);
    expect(d?.version).toBe(2);
    d?.close();
    expect(opens.mock.calls.every((c) => c.length === 1)).toBe(true);
  });
});

describe("batches: an interrupted import keeps what was added and a retry sends only the rest", () => {
  it("splits reports then medicines into parts of five, keeping order and every item once", () => {
    const r = Array.from({ length: 7 }, (_, i) => `r${i}`);
    const m = Array.from({ length: 4 }, (_, i) => `m${i}`);
    const b = batches(r, m);
    expect(b.map((x) => x.reports.length + x.medicines.length)).toEqual([5, 5, 1]);
    expect(b.flatMap((x) => x.reports)).toEqual(r);
    expect(b.flatMap((x) => x.medicines)).toEqual(m);
    expect(batches([], [])).toEqual([]);
  });
});
