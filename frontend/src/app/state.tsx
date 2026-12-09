// App-wide state: language, mode (personal or demo), the people in that mode and who is selected.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Lang } from "../lib/types";
import { store, type Store } from "./data/db";
import { ensureDemo } from "./data/demo";
import type { Namespace, Profile } from "./data/model";
import { tr, type Key } from "./i18n/strings";
import { initialLang, saveActive, saveLang, saveMode, savedActive, savedMode } from "./lib/prefs";

type Ctx = {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (k: Key, vars?: Record<string, string | number>) => string;
  mode: Namespace | null;
  setMode: (m: Namespace | null) => Promise<void>;
  db: Store;
  profiles: Profile[];
  active: Profile | null;
  setActive: (id: string | null) => void;
  reload: () => Promise<void>;
  ready: boolean;
  storageError: boolean;
  /** Bumped after any save or delete, so pages re-read their data. */
  version: number;
  bump: () => void;
  /** True while a save or delete is being written. The layout blocks taps until it finishes. */
  saving: boolean;
  /** Runs a write; repeated taps while one is running are ignored (returns undefined). */
  guard: <T>(fn: () => Promise<T>) => Promise<T | undefined>;
};

const AppCtx = createContext<Ctx | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);
  const [mode, setModeState] = useState<Namespace | null>(savedMode);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [version, setVersion] = useState(0);
  const [saving, setSaving] = useState(false);
  const busyRef = useRef(false);
  const guard = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (busyRef.current) return undefined;
    busyRef.current = true;
    setSaving(true);
    try {
      return await fn();
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  }, []);
  const ns: Namespace = mode ?? "personal";
  const db = store(ns);

  const reload = useCallback(async () => {
    try {
      if (ns === "demo") await ensureDemo();
      const list = await store(ns).listProfiles();
      setProfiles(list);
      const saved = savedActive(ns);
      setActiveId((cur) => {
        const want = cur && list.some((p) => p.id === cur) ? cur : saved && list.some((p) => p.id === saved) ? saved : list[0]?.id ?? null;
        saveActive(ns, want);
        return want;
      });
      setStorageError(false);
    } catch {
      setStorageError(true);
      setProfiles([]);
    } finally {
      setReady(true);
    }
  }, [ns]);

  useEffect(() => {
    setReady(false);
    setActiveId(null);
    void reload();
  }, [reload]);

  useEffect(() => {
    document.documentElement.lang = lang === "en" ? "en-IN" : lang;
  }, [lang]);

  const value = useMemo<Ctx>(
    () => ({
      lang,
      setLang: (l) => {
        setLangState(l);
        saveLang(l);
      },
      t: (k, vars) => tr(k, lang, vars),
      mode,
      setMode: async (m) => {
        saveMode(m);
        setModeState(m);
      },
      db,
      profiles,
      active: profiles.find((p) => p.id === activeId) ?? null,
      setActive: (id) => {
        setActiveId(id);
        saveActive(ns, id);
      },
      reload,
      ready,
      storageError,
      version,
      bump: () => setVersion((v) => v + 1),
      saving,
      guard,
    }),
    [lang, mode, db, profiles, activeId, ns, reload, ready, storageError, version, saving, guard],
  );
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}

export function useApp(): Ctx {
  const c = useContext(AppCtx);
  if (!c) throw new Error("useApp outside AppProvider");
  return c;
}

/** Loads async data and reloads when deps or the app's data version change.
 *
 * Data is only ever returned for the deps it was loaded with. When the deps change (for example the
 * selected person), `data` is undefined from the very first render with the new deps until the new
 * load finishes, so a page can never show or send one person's reports, medicines or trends under
 * another person's name. A version bump (a save on the same page) keeps the old data while reloading. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): { data: T | undefined; error: unknown; loading: boolean } {
  const { version } = useApp();
  const [state, setState] = useState<{ data: T | undefined; error: unknown; loading: boolean; deps: unknown[] | null }>({ data: undefined, error: null, loading: true, deps: null });
  useEffect(() => {
    let live = true;
    const forDeps = deps;
    setState((s) => (sameDeps(s.deps, forDeps) ? { ...s, loading: true } : { data: undefined, error: null, loading: true, deps: forDeps }));
    fn().then(
      (data) => live && setState({ data, error: null, loading: false, deps: forDeps }),
      (error) => live && setState({ data: undefined, error, loading: false, deps: forDeps }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version]);
  if (!sameDeps(state.deps, deps)) return { data: undefined, error: null, loading: true };
  return { data: state.data, error: state.error, loading: state.loading };
}

function sameDeps(a: unknown[] | null, b: unknown[]): boolean {
  return !!a && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
}
