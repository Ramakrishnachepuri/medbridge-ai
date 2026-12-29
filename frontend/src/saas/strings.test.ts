// @vitest-environment jsdom
// M9 WP-O: the SaaS pages get the kit's language and strings from their own provider (strings.tsx), not
// from the v1.1.1 AppProvider, whose mount loads the v1 people list and so created the IndexedDB database
// "medbridge-personal" on every SaaS page (CI 49603474819). Here: the kit renders in EN / TE / HI with the
// same markup as the v1 kit, rendering any SaaS page opens no IndexedDB database at all (spy on
// indexedDB.open), no SaaS file uses the v1 provider, and sign-out / workspace switch delete a stale
// empty "medbridge-personal" left by an older build but never one that holds v1 records.
import { IDBFactory } from "fake-indexeddb";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import { tr } from "../app/i18n/strings";
import { AppProvider } from "../app/state";
import { Field as V1Field } from "../app/ui/kit";
import type { Lang } from "../lib/types";
import CommonSignIn from "./CommonSignIn";
import { OfflineAskPanel } from "./offline/OfflineAskPanel";
import { OfflineBanner } from "./offline/OfflineBanner";
import { clearOfflineData, dropStaleV1Database, V1_PERSONAL_DB } from "./offline/register";
import { SaasStringsProvider } from "./strings";
import { Field } from "./ui/kit";
import WorkspaceApp from "./WorkspaceApp";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let el: HTMLDivElement;
let opens: MockInstance<IDBFactory["open"]>;
let lists: MockInstance<IDBFactory["databases"]>;
beforeEach(() => {
  // a fresh, empty IndexedDB for every test, with every open recorded
  Object.defineProperty(globalThis, "indexedDB", { value: new IDBFactory(), configurable: true, writable: true });
  opens = vi.spyOn(globalThis.indexedDB, "open");
  lists = vi.spyOn(globalThis.indexedDB, "databases");
  localStorage.clear();
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root.unmount());
  el.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.lang = "en";
});

// the test's own listing (not counted as the page's: the spy is checked before it runs)
const names = async () => {
  const n = lists.mock.calls.length;
  const r = (await indexedDB.databases()).map((d) => d.name);
  lists.mock.calls.splice(n);
  return r;
};
const noAccess = () => {
  expect(opens).not.toHaveBeenCalled();
  expect(lists).not.toHaveBeenCalled();
};
const settle = () => act(async () => new Promise((r) => setTimeout(r, 50)));
const input = (id: string, d: string | undefined) => createElement("input", { id, "aria-describedby": d });
const field = (optional: boolean) => createElement(Field, { label: "Email", optional, help: "help", error: "err", children: input });
const saas = (props: { lang?: Lang; key?: string }, ...children: React.ReactNode[]) => createElement(SaasStringsProvider, { ...props, children });

describe("SaasStringsProvider and the SaaS kit", () => {
  it.each<[Lang, string]>([
    ["en", "en-IN"],
    ["te", "te"],
    ["hi", "hi"],
  ])("renders the kit's Field in %s with the kit's own strings and <html lang> %s", async (lang, html) => {
    await act(async () => root.render(saas({ lang }, field(true))));
    expect(el.querySelector("label")!.textContent).toBe(`Email (${tr("optional", lang)})`);
    expect(tr("optional", lang)).toBe({ en: "optional", te: "ఐచ్ఛికం", hi: "ज़रूरी नहीं" }[lang]);
    expect(el.querySelector("input")!.getAttribute("aria-describedby")).toMatch(/-help .*-err$/);
    expect(document.documentElement.lang).toBe(html);
    await settle();
    noAccess();
    expect(await names()).toEqual([]);
  });

  it("takes the language as the v1 provider did (mb.lang, read only), and never writes storage", async () => {
    localStorage.setItem("mb.lang", "te");
    const before = JSON.stringify(Object.entries(localStorage));
    await act(async () => root.render(saas({}, field(true))));
    expect(el.textContent).toContain(tr("optional", "te"));
    expect(JSON.stringify(Object.entries(localStorage))).toBe(before);
  });

  it("the kit outside the provider fails loudly (no silent fallback to the v1 state)", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => act(() => root.render(field(false)))).toThrow(/SaasStringsProvider/);
  });
});

describe("no IndexedDB on any SaaS page", () => {
  it("the workspace pages (patient, family, doctor, admin) before sign-in open no database", async () => {
    // P2 (wake on workspace pages): a request that gets no answer at all is now tried again for about a minute while
    // the page says MedBridge is waking up. This test is about the sign-in drawn before any session, so the API
    // answers, as a server without the new sign-in does (404), and the same dev sign-in shows as before.
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "not_found", message: "x" }), { status: 404, headers: { "Content-Type": "application/json" } })));
    for (const ws of ["patient", "family", "doctor", "admin"] as const) {
      await act(async () => root.render(saas({ key: ws }, createElement(OfflineBanner), createElement(WorkspaceApp, { ws }))));
      await settle();
      expect(el.querySelector('[data-testid="signin"]'), ws).not.toBeNull();
    }
    noAccess();
    expect(await names()).toEqual([]);
  });

  it("the review site's common sign-in page opens no database", async () => {
    vi.stubGlobal("__REVIEW_ENV__", true); // the review build's root page (vitest defines it "false" on globalThis)
    await act(async () => root.render(saas({}, createElement(OfflineBanner), createElement(CommonSignIn), createElement(OfflineAskPanel))));
    await settle();
    expect(el.querySelector('[data-testid="review-email"]')).not.toBeNull();
    noAccess();
    expect(await names()).toEqual([]);
  });

  it("no SaaS source uses the v1 AppProvider, useApp or the v1 kit's Field (only via ui/kit.ts re-exports)", () => {
    const files: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n)) files.push(p);
      }
    };
    walk(join(__dirname));
    expect(files.length).toBeGreaterThan(50);
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/from "[./]*app\/state"/);
      expect(src, f).not.toMatch(/\buseApp\(|\buseAsync\(|app\/data\/db"/);
      if (!f.endsWith(join("ui", "kit.ts"))) expect(src, f).not.toMatch(/from "[./]*app\/ui\/kit"/);
    }
  });

  it("control: the v1 AppProvider does open medbridge-personal (the defect this fixes), and the SaaS Field has the v1 Field's markup", async () => {
    const norm = (h: string) => h.replace(/«r[0-9a-z]+»|:r[0-9a-z]+:|_r_[0-9a-z]+_/g, "ID");
    await act(async () => root.render(saas({ lang: "en" }, field(true))));
    const mine = norm(el.innerHTML);
    await act(async () => root.render(createElement(AppProvider, null, createElement(V1Field, { label: "Email", optional: true, help: "help", error: "err", children: input }))));
    await settle();
    expect(norm(el.innerHTML)).toBe(mine);
    expect(opens.mock.calls.map((c) => c[0])).toContain(V1_PERSONAL_DB);
  });
});

/** A v1.1.1-shaped "medbridge-personal" (db.ts v2 stores and indexes), optionally with synthetic records. */
const STORES: [string, string][] = [["profiles", "id"], ["reports", "id"], ["medicines", "id"], ["meta", "key"], ["threads", "profileId"]];
async function makeV1(records: Record<string, unknown[]>, opts: { version?: number; extraStore?: string } = {}) {
  const req = indexedDB.open(V1_PERSONAL_DB, opts.version ?? 2);
  req.onupgradeneeded = () => {
    const d = req.result;
    for (const [s, k] of STORES) {
      const os = d.createObjectStore(s, { keyPath: k });
      if (s === "reports" || s === "medicines") os.createIndex("byProfile", "profileId");
    }
    if (opts.extraStore) d.createObjectStore(opts.extraStore, { keyPath: "id" });
  };
  const d = await new Promise<IDBDatabase>((ok) => (req.onsuccess = () => ok(req.result)));
  for (const [s, rows] of Object.entries(records))
    for (const r of rows) await new Promise((ok) => (d.transaction(s, "readwrite").objectStore(s).put(r).onsuccess = ok));
  d.close();
  opens.mockClear();
  lists.mockClear();
}
/** Everything in the database: version, stores with key paths and indexes, every record. */
async function dumpV1(): Promise<string> {
  const d = await new Promise<IDBDatabase>((ok) => {
    const r = indexedDB.open(V1_PERSONAL_DB);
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
const PERSON = { id: "p-v1-1", name: "Synthetic Legacyperson", dob: "1950-01-01" };
const REPORT = { id: "r-v1-1", profileId: "p-v1-1", lab: "Synthetic Legacy Lab", values: [{ name: "HbA1c", value: 7.1 }] };

describe("sign-out and workspace switch remove only a provably empty legacy medbridge-personal", () => {
  it("no such database: nothing is opened or created", async () => {
    expect(await dropStaleV1Database()).toBe("absent");
    expect(opens).not.toHaveBeenCalled();
    expect(await names()).toEqual([]);
  });
  it("the empty v1 shell an older SaaS build left is removed at sign-out", async () => {
    await makeV1({});
    expect(await names()).toEqual([V1_PERSONAL_DB]);
    await clearOfflineData();
    expect(await names()).toEqual([]);
  });
  it.each<[string, Record<string, unknown[]>]>([
    ["a person", { profiles: [PERSON] }],
    ["a report and a medicine", { reports: [REPORT], medicines: [{ id: "m-v1-1", profileId: "p-v1-1", name: "Synthetic Legacymycin" }] }],
    ["only a meta row", { meta: [{ key: "lastBackup", value: "2026-11-01" }] }],
    ["only a conversation", { threads: [{ profileId: "p-v1-1", turns: [], updatedAt: "2026-11-01" }] }],
  ])("a v1.1.1 database holding %s is kept byte for byte", async (_, rows) => {
    await makeV1(rows);
    const before = await dumpV1();
    opens.mockClear();
    expect(await dropStaleV1Database()).toBe("kept");
    await clearOfflineData();
    expect(await names()).toEqual([V1_PERSONAL_DB]);
    expect(await dumpV1()).toBe(before);
  });
  it("a database with a store outside the v1.1.1 schema, or a newer version, is kept even when empty", async () => {
    await makeV1({}, { extraStore: "future" });
    expect(await dropStaleV1Database()).toBe("kept");
    expect(await names()).toEqual([V1_PERSONAL_DB]);
    indexedDB.deleteDatabase(V1_PERSONAL_DB);
    await makeV1({}, { version: 3 });
    expect(await dropStaleV1Database()).toBe("kept");
    expect(await names()).toEqual([V1_PERSONAL_DB]);
  });
  it("records are only counted, never read", async () => {
    await makeV1({ profiles: [PERSON], reports: [REPORT] });
    const reads = ["get", "getAll", "getAllKeys", "getKey", "openCursor", "openKeyCursor"].map((m) => vi.spyOn(IDBObjectStore.prototype, m as "get"));
    const idx = vi.spyOn(IDBObjectStore.prototype, "index");
    expect(await dropStaleV1Database()).toBe("kept");
    for (const r of reads) expect(r).not.toHaveBeenCalled();
    expect(idx).not.toHaveBeenCalled();
  });
  it("a browser without indexedDB.databases() is left alone (no open, nothing created)", async () => {
    Object.defineProperty(indexedDB, "databases", { value: undefined, configurable: true });
    expect(await dropStaleV1Database()).toBe("unsupported");
    expect(opens).not.toHaveBeenCalled();
  });
});
