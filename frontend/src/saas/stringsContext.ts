// M9 WP-O: the SaaS strings context (provider: strings.tsx). Language and the kit's t() only.
import { createContext, useContext } from "react";
import type { Key } from "../app/i18n/strings";
import type { Lang } from "../lib/types";

export type SaasStrings = { lang: Lang; setLang: (l: Lang) => void; t: (k: Key, vars?: Record<string, string | number>) => string };

export const Ctx = createContext<SaasStrings | null>(null);

export function useSaasStrings(): SaasStrings {
  const c = useContext(Ctx);
  if (!c) throw new Error("useSaasStrings outside SaasStringsProvider");
  return c;
}
