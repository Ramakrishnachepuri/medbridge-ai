import { afterEach, describe, expect, it, vi } from "vitest";

// Storage that throws on every touch, like a sandboxed iframe without allow-same-origin.
const throwing = () => {
  const e = Object.assign(new Error("The document is sandboxed and lacks the 'allow-same-origin' flag."), { name: "SecurityError" });
  return new Proxy({}, { get: () => { throw e; } });
};
function memStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("safe storage adapter", () => {
  it("uses real storage when it works and stays out of review mode", async () => {
    vi.stubGlobal("localStorage", memStorage());
    vi.stubGlobal("sessionStorage", memStorage());
    const s = await import("./safeStorage");
    s.safeLocal.setItem("a", "1");
    expect(localStorage.getItem("a")).toBe("1");
    expect(s.safeLocal.getItem("a")).toBe("1");
    expect(s.safeLocal.keys()).toContain("a");
    s.safeLocal.removeItem("a");
    expect(s.safeLocal.getItem("a")).toBeNull();
    expect(s.isMemoryMode()).toBe(false);
  });

  it("falls back to memory when storage throws, and reports review mode", async () => {
    vi.stubGlobal("localStorage", throwing());
    vi.stubGlobal("sessionStorage", throwing());
    const s = await import("./safeStorage");
    expect(s.isMemoryMode()).toBe(true);
    expect(s.blockedStores()).toEqual(expect.arrayContaining(["localStorage", "sessionStorage"]));
    s.safeLocal.setItem("mb.lang", "te");
    s.safeSession.setItem("q", "thyroid");
    expect(s.safeLocal.getItem("mb.lang")).toBe("te");
    expect(s.safeSession.getItem("q")).toBe("thyroid");
    expect(s.safeLocal.keys()).toEqual(["mb.lang"]);
    s.safeLocal.removeItem("mb.lang");
    expect(s.safeLocal.getItem("mb.lang")).toBeNull();
  });

  it("keeps a value in memory when a write fails (storage full)", async () => {
    const st = memStorage();
    vi.stubGlobal("localStorage", { ...st, get length() { return st.length; }, key: st.key, getItem: st.getItem, removeItem: st.removeItem, setItem: (k: string, v: string) => { if (k === "big") throw Object.assign(new Error("full"), { name: "QuotaExceededError" }); st.setItem(k, v); } });
    vi.stubGlobal("sessionStorage", memStorage());
    const s = await import("./safeStorage");
    s.safeLocal.setItem("big", "x");
    expect(s.safeLocal.getItem("big")).toBe("x");
  });

  it("swaps in an in-memory IndexedDB when it is blocked", async () => {
    vi.stubGlobal("localStorage", memStorage());
    vi.stubGlobal("sessionStorage", memStorage());
    vi.stubGlobal("indexedDB", { open: () => { throw Object.assign(new Error("denied"), { name: "SecurityError" }); } });
    const s = await import("./safeStorage");
    expect(s.isIdbAccessError(Object.assign(new Error("x"), { name: "SecurityError" }))).toBe(true);
    expect(s.isIdbAccessError(Object.assign(new Error("x"), { name: "VersionError" }))).toBe(false);
    await s.switchToMemoryIndexedDB();
    expect(s.usingMemoryIndexedDB()).toBe(true);
    expect(s.isMemoryMode()).toBe(true);
    const req = indexedDB.open("probe", 1);
    await new Promise((r, j) => ((req.onsuccess = r), (req.onerror = j)));
    req.result.close();
  });
});
