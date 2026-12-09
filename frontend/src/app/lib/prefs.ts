// Small preferences kept in localStorage (no health data here): language, mode, selected person.
import type { Lang } from "../../lib/types";
import type { Namespace } from "../data/model";

const K = { lang: "mb.lang", mode: "mb.mode", active: (ns: Namespace) => `mb.active.${ns}` };

function get(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function set(k: string, v: string | null) {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* storage blocked: keep working in memory */
  }
}

export function initialLang(): Lang {
  const saved = get(K.lang);
  if (saved === "en" || saved === "te" || saved === "hi") return saved;
  const nav = (typeof navigator !== "undefined" ? navigator.language : "en").toLowerCase();
  return nav.startsWith("te") ? "te" : nav.startsWith("hi") ? "hi" : "en";
}
export const saveLang = (l: Lang) => set(K.lang, l);
export const savedMode = (): Namespace | null => {
  const m = get(K.mode);
  return m === "personal" || m === "demo" ? m : null;
};
export const saveMode = (m: Namespace | null) => set(K.mode, m);
export const savedActive = (ns: Namespace) => get(K.active(ns));
export const saveActive = (ns: Namespace, id: string | null) => set(K.active(ns), id);
