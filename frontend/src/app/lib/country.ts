// Country hint for emergency numbers (v1.1.1). Worked out on the device only, with no network call
// and no geo-IP service: first the browser's time zone (Intl), then the region in the browser
// language (navigator.languages, e.g. "en-IN"). The person can also pick a country on the Ask page;
// that choice is kept in localStorage on this device only.
import emergencyTable from "../../../../data/emergency.json";

export type Country = keyof typeof emergencyTable.countries;
export const COUNTRIES = Object.keys(emergencyTable.countries) as Country[];
export type CountrySource = "chosen" | "timezone" | "language" | "none";

// IANA time zones for the supported countries. US/Canada zones are listed explicitly because
// "America/*" covers the whole continent (America/Sao_Paulo is not the US).
const TZ: Record<string, Country> = {
  "Asia/Kolkata": "IN", "Asia/Calcutta": "IN",
  "Asia/Dubai": "AE", "Asia/Singapore": "SG", "Singapore": "SG",
  "Europe/London": "GB", "Europe/Belfast": "GB", "GB": "GB", "GB-Eire": "GB",
};
const US_TZ = [
  "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Phoenix", "America/Anchorage", "America/Juneau", "America/Sitka",
  "America/Yakutat", "America/Nome", "America/Metlakatla", "America/Adak", "America/Boise", "America/Detroit", "America/Menominee",
  "America/Indiana/Indianapolis", "America/Indiana/Knox", "America/Indiana/Marengo", "America/Indiana/Petersburg", "America/Indiana/Tell_City",
  "America/Indiana/Vevay", "America/Indiana/Vincennes", "America/Indiana/Winamac", "America/Kentucky/Louisville", "America/Kentucky/Monticello",
  "America/North_Dakota/Beulah", "America/North_Dakota/Center", "America/North_Dakota/New_Salem", "America/Indianapolis", "America/Louisville",
  "Pacific/Honolulu", "US/Eastern", "US/Central", "US/Mountain", "US/Pacific", "US/Alaska", "US/Hawaii", "US/Arizona",
];
const CA_TZ = [
  "America/Toronto", "America/Vancouver", "America/Edmonton", "America/Winnipeg", "America/Halifax", "America/St_Johns", "America/Regina",
  "America/Moncton", "America/Glace_Bay", "America/Goose_Bay", "America/Whitehorse", "America/Dawson", "America/Dawson_Creek", "America/Fort_Nelson",
  "America/Creston", "America/Cambridge_Bay", "America/Inuvik", "America/Iqaluit", "America/Rankin_Inlet", "America/Resolute", "America/Swift_Current",
  "America/Montreal", "America/Nipigon", "America/Thunder_Bay", "America/Rainy_River", "America/Pangnirtung", "America/Yellowknife",
  "Canada/Atlantic", "Canada/Central", "Canada/Eastern", "Canada/Mountain", "Canada/Newfoundland", "Canada/Pacific", "Canada/Saskatchewan", "Canada/Yukon",
];
for (const z of US_TZ) TZ[z] = "US";
for (const z of CA_TZ) TZ[z] = "CA";

export function isCountry(x: unknown): x is Country {
  return typeof x === "string" && (COUNTRIES as string[]).includes(x);
}

/** Country from an IANA time zone, or null (UTC, unknown, or a zone outside the table). */
export function countryFromTimeZone(tz: string | null | undefined): Country | null {
  if (!tz) return null;
  if (TZ[tz]) return TZ[tz];
  if (tz.startsWith("Australia/")) return "AU";
  return null;
}

/** Country from the region of a BCP 47 language tag ("en-IN", "hi-IN", "en-GB"), or null. */
export function countryFromLanguage(tag: string | null | undefined): Country | null {
  if (!tag) return null;
  const m = /^[a-z]{2,3}(?:-[A-Za-z]{4})?-([A-Za-z]{2})(?:-|$)/i.exec(tag.trim());
  const region = m?.[1].toUpperCase();
  return isCountry(region) ? region : null;
}

export function detectCountry(env: { timeZone?: string | null; languages?: readonly string[] | null } = browserEnv()): { country: Country | null; source: CountrySource } {
  const byTz = countryFromTimeZone(env.timeZone);
  if (byTz) return { country: byTz, source: "timezone" };
  for (const l of env.languages ?? []) {
    const c = countryFromLanguage(l);
    if (c) return { country: c, source: "language" };
  }
  return { country: null, source: "none" };
}

function browserEnv(): { timeZone: string | null; languages: readonly string[] } {
  let timeZone: string | null = null;
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
  } catch {
    timeZone = null;
  }
  const nav = typeof navigator !== "undefined" ? navigator : null;
  return { timeZone, languages: nav ? (nav.languages?.length ? nav.languages : [nav.language]) : [] };
}

const KEY = "mb.country";
/** What the person chose: a supported country, "other" (none of the listed ones), or null (not chosen yet). */
export type CountryChoice = Country | "other" | null;

export function savedCountryChoice(): CountryChoice {
  try {
    const v = localStorage.getItem(KEY);
    return v === "other" || isCountry(v) ? v : null;
  } catch {
    return null;
  }
}

const listeners = new Set<() => void>();
let current: CountryChoice | undefined;
export function getCountryChoice(): CountryChoice {
  if (current === undefined) current = savedCountryChoice();
  return current;
}
/** Kept in localStorage on this device only (never sent anywhere except as the per-question hint). */
export function setCountryChoice(v: CountryChoice) {
  current = v;
  try {
    if (v === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, v);
  } catch {
    /* storage blocked: the choice lasts for this page only */
  }
  for (const l of listeners) l();
}
export function subscribeCountry(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/**
 * The country used for emergency numbers: only one the person chose or confirmed. The browser time
 * zone/language is only a suggestion (shown as "Is this your country?"); until it is confirmed, and
 * for "other", no number is shown, only advice to contact local emergency services.
 */
export function confirmedCountry(choice: CountryChoice): Country | null {
  return choice && choice !== "other" ? choice : null;
}
