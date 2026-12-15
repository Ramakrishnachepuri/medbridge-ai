// M9 WP-O: the language and strings context of the SaaS pages (patient.html, family.html, doctor.html,
// admin.html and the review site's common sign-in). It replaces the v1.1.1 AppProvider (src/app/state.tsx)
// on these pages: that provider also loads the v1 people list on mount (store("personal").listProfiles()),
// which created the empty v1 IndexedDB database "medbridge-personal" on every SaaS page since SaaS M1.
// This one keeps only what the SaaS pages used it for (the kit's t() and the language) and never
// touches IndexedDB, localStorage writes, the v1 mode or the v1 people.
import { useEffect, useMemo, useState } from "react";
import { tr } from "../app/i18n/strings";
import { initialLang } from "../app/lib/prefs";
import type { Lang } from "../lib/types";
import { Ctx, type SaasStrings } from "./stringsContext";


/** Language as the v1 provider chose it (mb.lang if set, else the browser's language; read only). */
export function SaasStringsProvider({ children, lang: fixed }: { children: React.ReactNode; lang?: Lang }) {
  const [lang, setLang] = useState<Lang>(() => fixed ?? initialLang());
  // Same <html lang> as the v1 provider set on these pages (the workspaces and the sign-in page then
  // keep it in step with their own picker).
  useEffect(() => {
    document.documentElement.lang = lang === "en" ? "en-IN" : lang;
  }, [lang]);
  const value = useMemo<SaasStrings>(() => ({ lang, setLang, t: (k, vars) => tr(k, lang, vars) }), [lang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
