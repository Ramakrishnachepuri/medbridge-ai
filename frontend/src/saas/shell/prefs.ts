// M9 parity (#3, #26): small choices this device remembers, and nothing else (P5.3 adds the third, large text).
// * The workspace language: the key holds only "en", "te" or "hi". Anything else stored there is ignored
//   and removed, so the key can never carry a token, a name or a health detail.
// * The country the person confirmed for emergency numbers (v1.1.1 lib/country.ts: the time zone only
//   suggests, nothing is used until the person confirms). The key holds only a country code from
//   data/emergency.json, or "other" (confirmed: none of these, so no number is shown).
// Both are read through useSyncExternalStore, so every screen that shows them changes together.
import { useSyncExternalStore } from "react";
import table from "../../../../data/emergency.json";
import type { Lang } from "./i18n";

export const LANG_KEY = "mb.lang";
export const COUNTRY_KEY = "mb.country";
/** P5.3 (8.2): the large-text choice of this device; the key holds only "large" (absent means normal text). */
export const TEXT_KEY = "mb.textsize";
/** WS2 (owner decision D3, 2026-12-31): the home page's pilot notice was dismissed on this device; the key holds only "1". */
export const PILOT_NOTICE_KEY = "mb.home.pilotNoticeDismissed";
export const LANGS: readonly Lang[] = ["en", "te", "hi"];
export const COUNTRIES: readonly string[] = Object.keys(table.countries);
export type CountryChoice = string; // a code in COUNTRIES, or "other"

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => {
  listeners.add(f);
  const onStorage = (e: StorageEvent) => (e.key === LANG_KEY || e.key === COUNTRY_KEY || e.key === TEXT_KEY) && f();
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(f);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
};

function read(key: string, ok: (v: string) => boolean): string | null {
  try {
    const v = window.localStorage.getItem(key);
    if (v === null) return null;
    if (ok(v)) return v;
    window.localStorage.removeItem(key); // never keep anything else under these keys
    return null;
  } catch {
    return null;
  }
}
function write(key: string, v: string | null) {
  try {
    if (v === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, v);
  } catch {
    /* storage refused (private mode): the choice lasts for this page only */
  }
  emit();
}

export const isLang = (v: unknown): v is Lang => typeof v === "string" && (LANGS as readonly string[]).includes(v);
export const isCountryChoice = (v: unknown): v is CountryChoice => typeof v === "string" && (v === "other" || COUNTRIES.includes(v));

/** The language this device chose, or null when none was chosen yet. */
export const storedLang = (): Lang | null => read(LANG_KEY, isLang) as Lang | null;
export function rememberLang(l: Lang) {
  if (isLang(l)) write(LANG_KEY, l);
}

/** WS3 (N5.1, owner decision D7, 2026-12-31): the text size of this device, three steps A-, A, A+. Only the fixed
 * words "small" and "large" are ever kept ("default" is the key absent). A stored "large" from the P5.3 switch
 * keeps working as Large. */
export type TextSize = "small" | "default" | "large";
export const TEXT_SIZES: readonly TextSize[] = ["small", "default", "large"];
const isStoredSize = (v: string) => v === "small" || v === "large";
export const storedTextSize = (): TextSize => (read(TEXT_KEY, isStoredSize) as TextSize | null) ?? "default";
export function rememberTextSize(size: TextSize) {
  write(TEXT_KEY, size === "small" ? "small" : size === "large" ? "large" : null);
}
export function useTextSize(): TextSize {
  return useSyncExternalStore(subscribe, storedTextSize, () => "default" as TextSize);
}

/** WS2: whether this device dismissed the home page's pilot notice. Only the fixed value "1" is ever kept. */
export const storedPilotNoticeDismissed = (): boolean => read(PILOT_NOTICE_KEY, (v) => v === "1") === "1";
export function rememberPilotNoticeDismissed() {
  write(PILOT_NOTICE_KEY, "1");
}

/** The country this device confirmed ("other" = confirmed none of the list), or null when not confirmed. */
export const storedCountry = (): CountryChoice | null => read(COUNTRY_KEY, isCountryChoice);
export function rememberCountry(c: CountryChoice | null) {
  write(COUNTRY_KEY, c !== null && isCountryChoice(c) ? c : null);
}
export function useCountryChoice(): CountryChoice | null {
  return useSyncExternalStore(subscribe, storedCountry, () => null);
}

/**
 * The confirmed country for emergency numbers: the person's own choice on this device wins; without one,
 * the profile rule of the server (emergency.country_for: "in India" at sign-up means India). "other"
 * means confirmed, but not a country in the table: no number, only "local emergency services".
 */
export function confirmedCountry(choice: CountryChoice | null, profileCountry: string | null): string | null {
  if (choice === "other") return null;
  if (choice && COUNTRIES.includes(choice)) return choice;
  return profileCountry && COUNTRIES.includes(profileCountry) ? profileCountry : null;
}

/** The time zone only suggests a country (v1.1.1 detectCountry); it is never used until confirmed. */
const ZONES: Record<string, string> = { "Asia/Kolkata": "IN", "Asia/Calcutta": "IN", "Europe/London": "GB", "Asia/Dubai": "AE", "Asia/Singapore": "SG" };
export function suggestCountry(zone: string = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ""): string | null {
  if (ZONES[zone]) return ZONES[zone];
  if (/^America\/(Toronto|Vancouver|Edmonton|Winnipeg|Halifax|St_Johns|Regina)$/.test(zone)) return "CA";
  if (/^America\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Anchorage|Detroit|Boise)$|^Pacific\/Honolulu$/.test(zone)) return "US";
  if (/^Australia\//.test(zone)) return "AU";
  return null;
}
