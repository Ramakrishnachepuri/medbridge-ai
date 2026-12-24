// M14 public demo: Reset demo. The demo database lives in the worker's memory only (a page load always starts
// from the original seed), so a reset clears everything this site keeps in the browser (localStorage,
// sessionStorage, IndexedDB, Cache Storage) and reloads the page, which starts a fresh database. The language
// the person chose is kept so the page comes back in their language.
import type { Lang } from "../../saas/shell/i18n";
import { LANG_KEY } from "../../saas/shell/prefs";

export const RESET_FLAG = "mb.demo.reset";

export async function resetDemoStorage(keepLang: Lang | null): Promise<void> {
  try {
    window.localStorage.clear();
    if (keepLang) window.localStorage.setItem(LANG_KEY, keepLang);
  } catch {
    /* storage refused: nothing kept there */
  }
  try {
    window.sessionStorage.clear();
    window.sessionStorage.setItem(RESET_FLAG, "1");
  } catch {
    /* as above */
  }
  try {
    const dbs = typeof indexedDB !== "undefined" && "databases" in indexedDB ? await indexedDB.databases() : [];
    await Promise.all(
      dbs.map(
        (d) =>
          new Promise<void>((resolve) => {
            if (!d.name) return resolve();
            const r = indexedDB.deleteDatabase(d.name);
            r.onsuccess = r.onerror = r.onblocked = () => resolve();
          }),
      ),
    );
  } catch {
    /* no IndexedDB */
  }
  try {
    if (typeof caches !== "undefined") for (const k of await caches.keys()) await caches.delete(k);
  } catch {
    /* no Cache Storage */
  }
}

/** "MedBridge: Doctor workspace" -> "MedBridge Demo: Doctor workspace"; "MedBridge" -> "MedBridge Demo". */
export function demoTitle(title: string): string {
  if (title.startsWith("MedBridge Demo")) return title;
  if (title.startsWith("MedBridge")) return `MedBridge Demo${title.slice("MedBridge".length)}`;
  return title ? `MedBridge Demo: ${title}` : "MedBridge Demo";
}
