import { beforeEach, describe, expect, it } from "vitest";
import { closeAll, store } from "./db";
import { demoRecords, ensureDemo } from "./demo";
import type { Profile, Report } from "./model";

const P = (id: string, name: string): Profile => ({ id, name, age: 40, dob: null, relationship: "self", language: "en", sex: null, conditions: "", notes: "", createdAt: `2026-01-01T00:00:0${id.length % 10}Z`, updatedAt: "" });
const R = (id: string, profileId: string, date: string): Report => ({ id, profileId, date, lab: "", patientName: "", source: "manual", fileName: "", createdAt: date, results: [] });

beforeEach(async () => {
  await store("personal").clearAll();
  await store("demo").clearAll();
});

describe("Store", () => {
  it("keeps reports per profile and sorts by date", async () => {
    const s = store("personal");
    await s.putProfile(P("a", "Asha"));
    await s.putProfile(P("b", "Bala"));
    await s.putReport(R("r2", "a", "2026-05-01"));
    await s.putReport(R("r1", "a", "2025-01-01"));
    await s.putReport(R("r3", "b", "2026-01-01"));
    expect((await s.listReports("a")).map((r) => r.id)).toEqual(["r1", "r2"]);
    expect((await s.listReports("b")).map((r) => r.id)).toEqual(["r3"]);
  });
  it("refuses a report for a profile that does not exist", async () => {
    await expect(store("personal").putReport(R("x", "nobody", "2026-01-01"))).rejects.toThrow("profile_missing");
  });
  it("deleting a profile deletes its reports and medicines only", async () => {
    const s = store("personal");
    await s.putProfile(P("a", "Asha"));
    await s.putProfile(P("b", "Bala"));
    await s.putReport(R("r1", "a", "2026-01-01"));
    await s.putReport(R("r2", "b", "2026-01-01"));
    await s.putMedicine({ id: "m1", profileId: "a", name: "Metformin", strength: "", schedule: null, notes: "", source: "manual", createdAt: "" });
    await s.deleteProfile("a");
    expect(await s.getProfile("a")).toBeUndefined();
    expect(await s.listReports("a")).toEqual([]);
    expect(await s.listMedicines("a")).toEqual([]);
    expect((await s.listReports("b")).length).toBe(1);
  });
  it("demo and personal namespaces never mix", async () => {
    await ensureDemo();
    await store("personal").putProfile(P("a", "Asha"));
    expect((await store("personal").listProfiles()).map((p) => p.name)).toEqual(["Asha"]);
    expect((await store("demo").listProfiles()).length).toBe(3);
    await store("personal").clearAll();
    expect((await store("demo").listProfiles()).length).toBe(3);
  });
  it("export then import restores the same data and rejects bad files", async () => {
    const s = store("personal");
    await s.putProfile(P("a", "Asha"));
    await s.putReport(R("r1", "a", "2026-01-01"));
    const dump = await s.exportAll();
    await s.clearAll();
    expect(await s.importAll(JSON.parse(JSON.stringify(dump)))).toEqual({ profiles: 1, reports: 1, medicines: 0 });
    expect((await s.listReports("a")).length).toBe(1);
    await expect(s.importAll({ hello: 1 })).rejects.toThrow("import_invalid");
    await expect(s.importAll({ ...dump, reports: [R("r9", "ghost", "2026-01-01")] })).rejects.toThrow("import_invalid");
  });
  it("demo reset puts the family back after changes", async () => {
    await ensureDemo();
    await store("demo").deleteProfile("demo-sita");
    expect((await store("demo").listProfiles()).length).toBe(2);
    await ensureDemo(true);
    expect((await store("demo").listProfiles()).length).toBe(3);
  });
  it("demo records flag values against each report's own range", () => {
    const { reports } = demoRecords();
    const sita = reports.find((r) => r.id === "demo-sita-2025-12-12")!;
    const hb = sita.results.find((r) => r.testId === "hemoglobin")!;
    expect(hb.value).toBe(11.4);
    expect(hb.refText).toBe("12.0 - 15.5");
    expect(hb.flag).toBe("low");
  });
  it("closes connections cleanly", async () => {
    await closeAll();
    expect((await store("personal").listProfiles()).length).toBe(0);
  });
});

describe("threads and migration", () => {
  it("keeps one conversation per person and deletes it with the person", async () => {
    const s = store("personal");
    await s.putProfile(P("a", "Asha"));
    await s.putProfile(P("b", "Bala"));
    await s.putThread({ profileId: "a", turns: [{ q: "hi a", reply: null, notice: null, at: "" }], updatedAt: "" });
    expect((await s.getThread("a")).turns[0].q).toBe("hi a");
    expect((await s.getThread("b")).turns).toEqual([]);
    await s.deleteProfile("a");
    expect((await s.getThread("a")).turns).toEqual([]);
  });
  it("upgrades a version 1 database without losing data", async () => {
    await closeAll();
    const name = "medbridge-personal";
    await new Promise<void>((res, rej) => { const r = indexedDB.deleteDatabase(name); r.onsuccess = () => res(); r.onerror = () => rej(r.error); });
    // create a v1 database by hand, with one profile in it
    await new Promise<void>((res, rej) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore("profiles", { keyPath: "id" }).put(P("old", "Old Profile"));
        d.createObjectStore("reports", { keyPath: "id" }).createIndex("byProfile", "profileId");
        d.createObjectStore("medicines", { keyPath: "id" }).createIndex("byProfile", "profileId");
        d.createObjectStore("meta", { keyPath: "key" });
      };
      r.onsuccess = () => { r.result.close(); res(); };
      r.onerror = () => rej(r.error);
    });
    const s = store("personal");
    expect((await s.listProfiles()).map((p) => p.name)).toEqual(["Old Profile"]);
    await s.putThread({ profileId: "old", turns: [], updatedAt: "x" });
    expect((await s.getThread("old")).updatedAt).toBe("x");
  });
});
