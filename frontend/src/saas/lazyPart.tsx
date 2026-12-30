// UAT P1 (2026-12-30): each workspace page loaded every workspace's screens (about 2.6 MB of script on
// patient, family, doctor and admin pages alike). The screens of each workspace are now separate chunks:
// group() loads a module once, part() draws one of its components. entry.tsx starts the page's own groups
// before the first paint (preloadWorkspace in WorkspaceView.tsx), so by the time sign-in and /me finish the
// module is normally there and the component draws at once, exactly as before. A screen of another workspace
// (Switch workspace) loads on first use and shows the shell's "Loading your workspace" line meanwhile. The
// service worker precaches lazy chunks too (src/build/swPlugin.ts), so the shell still opens offline.
import { type ComponentType, createElement, useEffect, useReducer } from "react";
import { ts } from "./shell/i18n";
import { storedLang } from "./shell/prefs";
import { Spinner } from "./ui/kit";

export interface Group<M> {
  load(): Promise<M>;
  get(): M | null;
}

/** One lazily loaded module; load() is shared, and a failed load (for example offline) can be retried. */
export function group<M>(loader: () => Promise<M>): Group<M> {
  let mod: M | null = null;
  let pending: Promise<M> | null = null;
  return {
    load: () =>
      (pending ??= loader().then(
        (m) => (mod = m),
        (e: unknown) => {
          pending = null;
          throw e;
        },
      )),
    get: () => mod,
  };
}

/** A component of a group's module, drawn as soon as the module is loaded (synchronously once it is). */
export function part<M, K extends keyof M>(g: Group<M>, name: K): M[K] {
  function Part(props: object) {
    const [, bump] = useReducer((n: number) => n + 1, 0);
    const mod = g.get();
    useEffect(() => {
      if (mod) return;
      let live = true;
      g.load().then(
        () => live && bump(),
        () => undefined,
      );
      return () => {
        live = false;
      };
    }, [mod]);
    return mod ? createElement(mod[name] as ComponentType<object>, props) : createElement(Spinner, { label: ts(storedLang() ?? "en", "loading") });
  }
  Part.displayName = `Part(${String(name)})`;
  return Part as M[K];
}
