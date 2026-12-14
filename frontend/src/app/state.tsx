// App-wide state: language, mode (personal or demo), the people in that mode and who is selected.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
  // The selection as last set, readable synchronously (state reads lag until the next render).
  const activeRef = useRef<string | null>(null);
  const choose = useCallback((id: string | null) => {
    activeRef.current = id;
    setActiveId(id);
  }, []);
  // The mode whose people have finished loading. `ready` is true only for the current mode, so the
  // first render after a mode switch (before the effect below starts the reload) is not ready with
  // the previous mode's people; App shows the spinner instead of a page it would swap out a moment later.
  const [readyFor, setReadyFor] = useState<Namespace | null>(null);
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
  const ready = readyFor === ns;
  // The mode as of the latest render: a load for a mode the person has already left is dropped, so it
  // can neither put that mode's people on screen nor mark the current mode ready.
  const nsRef = useRef(ns);
  useLayoutEffect(() => {
    nsRef.current = ns;
  }, [ns]);

  const reload = useCallback(async () => {
    const stale = () => nsRef.current !== ns;
    try {
      if (ns === "demo") await ensureDemo();
      const list = await store(ns).listProfiles();
      if (stale()) return;
      setProfiles(list);
      const saved = savedActive(ns);
      // Decide and remember the selected person here, from the selection as it is right now, never
      // inside a state updater: React runs updaters later, during the next render, so a write made
      // there lands after a setActive() that comes straight after this reload (saving a new person
      // does reload(), then setActive(newPerson)). The remembered person was then the one before the
      // new one, and the next fresh load (a refresh, reopening the app, Safari loading the same
      // address again) showed the wrong person (CI 48354142814, iPhone: "Showing for: Ramesh Babu").
      const cur = activeRef.current;
      const want = cur && list.some((p) => p.id === cur) ? cur : saved && list.some((p) => p.id === saved) ? saved : list[0]?.id ?? null;
      choose(want);
      saveActive(ns, want);
      setStorageError(false);
    } catch {
      if (stale()) return;
      setStorageError(true);
      setProfiles([]);
    } finally {
      if (!stale()) setReadyFor(ns);
    }
  }, [ns, choose]);

  useEffect(() => {
    setReadyFor(null);
    choose(null);
    void reload();
  }, [reload, choose]);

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
        choose(id);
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
    [lang, mode, db, profiles, activeId, ns, reload, ready, storageError, version, saving, guard, choose],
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
