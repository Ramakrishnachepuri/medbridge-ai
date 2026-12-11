// Safe access to browser storage. Some hosts (a sandboxed iframe without allow-same-origin, strict
// privacy modes) block localStorage, sessionStorage and IndexedDB: touching them throws. Every
// storage call in the app goes through here. When a store is blocked it falls back to memory for
// this visit only, and the app shows a "Review mode" banner so nobody expects the data to stay.

export interface SafeStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
  keys(): string[];
}

type Kind = "localStorage" | "sessionStorage" | "indexedDB";
const blocked = new Set<Kind>();
const listeners = new Set<() => void>();

function markBlocked(kind: Kind) {
  if (blocked.has(kind)) return;
  blocked.add(kind);
  listeners.forEach((l) => l());
}

/** True when any storage had to fall back to memory (data lasts only until the tab is closed). */
export const isMemoryMode = () => blocked.size > 0;
export const blockedStores = (): Kind[] => [...blocked];
export function subscribeStorageMode(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

function probe(kind: "localStorage" | "sessionStorage"): Storage | null {
  try {
    const s = (globalThis as Record<string, unknown>)[kind] as Storage | undefined;
    if (!s) return null;
    const k = "__mb_probe__";
    s.setItem(k, "1");
    s.removeItem(k);
    return s;
  } catch {
    return null;
  }
}

function makeStore(kind: "localStorage" | "sessionStorage"): SafeStore {
  const mem = new Map<string, string>();
  let real: Storage | null | undefined;
  const get = () => {
    if (real === undefined) {
      real = probe(kind);
      if (!real) markBlocked(kind);
    }
    return real;
  };
  return {
    getItem(k) {
      if (mem.has(k)) return mem.get(k)!;
      const s = get();
      if (!s) return null;
      try {
        return s.getItem(k);
      } catch {
        return null;
      }
    },
    setItem(k, v) {
      const s = get();
      if (s) {
        try {
          s.setItem(k, v);
          mem.delete(k);
          return;
        } catch {
          /* full or blocked now: keep it in memory for this visit */
        }
      }
      mem.set(k, String(v));
    },
    removeItem(k) {
      mem.delete(k);
      const s = get();
      if (!s) return;
      try {
        s.removeItem(k);
      } catch {
        /* ignore */
      }
    },
    keys() {
      const out = new Set(mem.keys());
      const s = get();
      if (s) {
        try {
          for (let i = 0; i < s.length; i++) {
            const k = s.key(i);
            if (k !== null) out.add(k);
          }
        } catch {
          /* ignore */
        }
      }
      return [...out];
    },
  };
}

export const safeLocal = makeStore("localStorage");
export const safeSession = makeStore("sessionStorage");

// Probe once at start so the banner is right on the first render.
safeLocal.keys();
safeSession.keys();

/** Errors that mean "IndexedDB is not allowed here", not a real data problem. */
export function isIdbAccessError(e: unknown): boolean {
  if (typeof indexedDB === "undefined") return true;
  const name = (e as { name?: string } | null)?.name ?? "";
  return ["SecurityError", "InvalidStateError", "UnknownError", "NotSupportedError", "NotAllowedError"].includes(name);
}

let memoryIdb: Promise<void> | null = null;
/** Swaps in an in-memory IndexedDB (fake-indexeddb, same API) for this visit. */
export function switchToMemoryIndexedDB(): Promise<void> {
  if (!memoryIdb)
    memoryIdb = import("fake-indexeddb").then((f) => {
      const g = globalThis as Record<string, unknown>;
      const set = (name: string, value: unknown) => Object.defineProperty(g, name, { value, configurable: true, writable: true, enumerable: false });
      set("indexedDB", f.indexedDB);
      set("IDBCursor", f.IDBCursor);
      set("IDBCursorWithValue", f.IDBCursorWithValue);
      set("IDBDatabase", f.IDBDatabase);
      set("IDBFactory", f.IDBFactory);
      set("IDBIndex", f.IDBIndex);
      set("IDBKeyRange", f.IDBKeyRange);
      set("IDBObjectStore", f.IDBObjectStore);
      set("IDBOpenDBRequest", f.IDBOpenDBRequest);
      set("IDBRequest", f.IDBRequest);
      set("IDBTransaction", f.IDBTransaction);
      set("IDBVersionChangeEvent", f.IDBVersionChangeEvent);
      markBlocked("indexedDB");
    });
  return memoryIdb;
}
export const usingMemoryIndexedDB = () => blocked.has("indexedDB");

/** True when the app runs inside a frame (for example a private review page). */
export function isFramed(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}
