// M9 DEC-7 static check: the SaaS web client keeps auth tokens in memory only. No file under src/saas
// (the SaaS workspaces, the review sign-in and the HTTP client) may touch localStorage, sessionStorage,
// IndexedDB or document.cookie, and HttpClient keeps its tokens in a private field. The built bundles
// get the same rule from scripts/check-bundle.mjs (token names next to a storage API), and the review
// e2e (e2e-review/session.spec.ts) scans the real storage after sign-in and after a reload.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname);
const files: string[] = [];
const walk = (d: string) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f)) files.push(p);
  }
};
walk(ROOT);
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

describe("no auth token in browser storage (DEC-7)", () => {
  it("finds the SaaS sources", () => {
    expect(files.some((f) => f.endsWith("http.ts"))).toBe(true);
    expect(files.length).toBeGreaterThan(20);
  });

  // M9 final integration: two later owner-approved features each need one browser API, each in one file,
  // never for a token: saas-m9-parity's language and country choice (localStorage keys mb.lang and
  // mb.country, a language code and a country code only, shell/prefs.ts) and saas-m9-offline's removal of
  // the provably empty v1 "medbridge-personal" database (IndexedDB, offline/register.ts, owner rule
  // 15 Dec 12:30). M10-LEGACY adds a third, legacy/v1Device.ts: the read-only detection and backup of the
  // records the v1.1.1 app keeps in that same database (owner, 15 Dec 12:30). M17 UAT-07 (owner, 2026-12-25)
  // adds a fourth, shell/historyGuard.ts: one per-tab yes/no in sessionStorage ("a workspace page was opened in
  // this tab", key mb.ws.visited, value "1"), so Back from a workspace to a public page signs out. Every other SaaS
  // source still touches none of them, and those four are pinned below.
  const STORAGE = /\b(localStorage|sessionStorage|indexedDB|IDBFactory|document\.cookie)\b/;
  const PREFS = join(ROOT, "shell", "prefs.ts");
  const LEGACY_DB = join(ROOT, "offline", "register.ts");
  const V1_DEVICE = join(ROOT, "legacy", "v1Device.ts");
  const HISTORY = join(ROOT, "shell", "historyGuard.ts");

  it("no SaaS source uses localStorage, sessionStorage, IndexedDB or document.cookie (except the four pinned below)", () => {
    const bad = files.filter((f) => f !== PREFS && f !== LEGACY_DB && f !== V1_DEVICE && f !== HISTORY && STORAGE.test(code(readFileSync(f, "utf8"))));
    expect(bad).toEqual([]);
    expect(files).toContain(HISTORY);
    expect(files).toContain(PREFS);
    expect(files).toContain(LEGACY_DB);
    expect(files).toContain(V1_DEVICE);
  });

  it("legacy/v1Device.ts: IndexedDB only, medbridge-personal only, opened without a version, read only, never written or deleted", () => {
    const src = code(readFileSync(V1_DEVICE, "utf8"));
    expect(src).not.toMatch(/\b(localStorage|sessionStorage|document\.cookie|caches)\b/);
    expect(src).toMatch(/export const V1_DB = "medbridge-personal";/);
    // the only factory calls: list the databases, and open one by name with no version
    expect(src.match(/idb\.\w+\([^)]*\)/g)).toEqual(["idb.open(name)", "idb.databases()"]);
    expect(src.match(/openExisting\([^)]*\)/g)?.filter((c) => !/^openExisting\((idb|idb: IDBFactory, name: string = V1_DB)\)$/.test(c))).toEqual([]);
    expect(src).not.toMatch(/deleteDatabase|\.(put|add|delete|clear|createObjectStore|createIndex|deleteObjectStore)\(/);
    expect(src).not.toMatch(/"readwrite"|"versionchange"/);
    expect(src.match(/\.transaction\([^)]*\)/g)).toEqual(['.transaction(names, "readonly")', '.transaction(["profiles", "reports", "medicines"], "readonly")']);
    // detection counts; the backup reads the three stores a v1.1.1 backup file holds, nothing else
    expect(src.match(/objectStore\([^)]*\)\.\w+\(/g)).toEqual(["objectStore(n).count(", 'objectStore("profiles").getAll(', 'objectStore("reports").getAll(', 'objectStore("medicines").getAll(']);
    expect(src).not.toMatch(/open\([^)]*V1_DEMO_DB|openExisting\(\w+, V1_DEMO_DB|"medbridge-demo"\)/); // medbridge-demo is never opened
    expect(src).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon|token|csrf|bearer/i);
  });

  it("shell/historyGuard.ts (M17 UAT-07): sessionStorage only, one key mb.ws.visited with the value \"1\", never a token", () => {
    const src = code(readFileSync(HISTORY, "utf8"));
    expect(src).not.toMatch(/\b(localStorage|indexedDB|IDBFactory|document\.cookie|caches)\b/);
    expect(src.match(/\bsessionStorage\b/g)).toEqual(["sessionStorage"]);
    expect(src).toMatch(/return window\.sessionStorage;/);
    expect(src).toMatch(/const VISITED = "mb\.ws\.visited";/);
    expect(src.match(/\.(getItem|setItem|removeItem)\([^)]*\)/g)).toEqual(['.setItem(VISITED, "1")', ".getItem(VISITED)", ".removeItem(VISITED)"]);
    expect(src).not.toMatch(/token|csrf|refresh|bearer|password|access/i);
  });

  it("shell/prefs.ts: localStorage only, for the keys mb.lang, mb.country, mb.textsize and mb.home.pilotNoticeDismissed only, with checked values", () => {
    const src = code(readFileSync(PREFS, "utf8"));
    expect(src).not.toMatch(/\b(sessionStorage|indexedDB|IDBFactory|document\.cookie|caches)\b/);
    expect(src.match(/localStorage\.\w+\([^)]*\)/g)).toEqual([
      "localStorage.getItem(key)",
      "localStorage.removeItem(key)",
      "localStorage.removeItem(key)",
      "localStorage.setItem(key, v)",
    ]);
    expect(src).toMatch(/export const LANG_KEY = "mb\.lang";/);
    expect(src).toMatch(/export const COUNTRY_KEY = "mb\.country";/);
    expect(src).toMatch(/export const TEXT_KEY = "mb\.textsize";/); // P5.3: the large-text choice
    expect(src).toMatch(/export const PILOT_NOTICE_KEY = "mb\.home\.pilotNoticeDismissed";/); // WS2: the pilot notice was dismissed
    // read() and write() are only ever called with those three keys, and a value is stored only after its check
    expect(src.match(/\b(read|write)\((\w+)/g)?.filter((c) => !/^(read|write)\((key|LANG_KEY|COUNTRY_KEY|TEXT_KEY|PILOT_NOTICE_KEY)$/.test(c))).toEqual([]);
    // WS3 (D7): the text-size key holds only the fixed words "small" or "large" (or nothing), never a value from outside
    expect(src).toMatch(/write\(TEXT_KEY, size === "small" \? "small" : size === "large" \? "large" : null\);/);
    expect(src).toMatch(/const isStoredSize = \(v: string\) => v === "small" \|\| v === "large";/);
    expect(src).toMatch(/read\(TEXT_KEY, isStoredSize\)/);
    expect(src).toMatch(/if \(isLang\(l\)\) write\(LANG_KEY, l\);/);
    // WS2: the pilot notice key holds only the fixed value "1"
    expect(src).toMatch(/write\(PILOT_NOTICE_KEY, "1"\);/);
    expect(src).toMatch(/read\(PILOT_NOTICE_KEY, \(v\) => v === "1"\)/);
    expect(src.match(/\b(read|write)\(PILOT_NOTICE_KEY[^;]*/g)).toHaveLength(2);
    expect(src).toMatch(/write\(COUNTRY_KEY, c !== null && isCountryChoice\(c\) \? c : null\);/);
    expect(src).not.toMatch(/token|csrf|refresh|bearer|session/i);
  });

  it("offline/register.ts: IndexedDB only, for the v1 database medbridge-personal only, records never read", () => {
    const src = code(readFileSync(LEGACY_DB, "utf8"));
    expect(src).not.toMatch(/\b(localStorage|sessionStorage|document\.cookie)\b/);
    expect(src).toMatch(/export const V1_PERSONAL_DB = "medbridge-personal";/);
    expect(src.match(/idb\.\w+\([^)]*\)/g)).toEqual(["idb.databases()", "idb.open(V1_PERSONAL_DB)", "idb.deleteDatabase(V1_PERSONAL_DB)"]);
    expect(src).not.toMatch(/\.(get|getAll|getAllKeys|openCursor|openKeyCursor|put)\(/);
    expect(src.match(/objectStore\([^)]*\)\.\w+\(/g)).toEqual(["objectStore(n).count("]); // counted only
    expect(src).toMatch(/db\.transaction\(names, "readonly"\)/);
    expect(src).not.toMatch(/token|csrf|refresh_token|bearer/i);
  });

  it("HttpClient keeps tokens in a private in-memory field only", () => {
    const src = code(readFileSync(join(ROOT, "http.ts"), "utf8"));
    expect(src).toMatch(/private tokens: Tokens \| null = null;/);
    expect(src).not.toMatch(/\b(localStorage|sessionStorage|indexedDB|caches\.open|document\.cookie)\b/);
    expect(src).not.toMatch(/refresh_token/);
  });
});
