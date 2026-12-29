// P5.C: pure helpers for My credits and plan and the Platform Admin pricing screen (no React; credits.test.ts).
import type { Lang } from "../shell/i18n";
import type { CreditMove, PricingConfig } from "./api";
import { CR, type CrKey, ct } from "./text";

/** The service zone of the pilot: month ends and expiry dates are India time (as the ledger counts them). */
export const SERVICE_ZONE = "Asia/Kolkata";
const LOCALE: Record<Lang, string> = { en: "en-IN", te: "te-IN", hi: "hi-IN" };

/** A date in plain words ("12 January 2027"), in India time; the input as given when it is not a date. */
export function plainDate(iso: string | null | undefined, lang: Lang): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  return new Intl.DateTimeFormat(LOCALE[lang], { day: "numeric", month: "long", year: "numeric", timeZone: SERVICE_ZONE }).format(new Date(t));
}

export function creditsText(n: number, lang: Lang): string {
  return Math.abs(n) === 1 ? ct(lang, "credit1") : ct(lang, "credits", { n: Math.abs(n) });
}

/** The words for an action code ("report_analysis" is "Report explained"); unknown codes read "AI help". */
export function actionText(code: string | null | undefined, lang: Lang): string {
  const k = `a_${code ?? ""}` as CrKey;
  return code && k in CRK ? ct(lang, k) : ct(lang, "a_other");
}
// the keys of the text table
const CRK = CR as Record<string, unknown>;

/** One history row in words: what happened, and the change with its sign ("+50", "-2"). */
export function moveText(m: CreditMove, lang: Lang): { title: string; amount: string } {
  const k = `k_${m.kind}` as CrKey;
  const title = k in CRK ? ct(lang, k, { a: actionText(m.action, lang) }) : ct(lang, "a_other");
  const amount = m.credits > 0 ? `+${m.credits}` : String(m.credits);
  return { title, amount };
}

export function planText(code: string, lang: Lang): string {
  return code === "b2c_family_free" ? ct(lang, "planFamily") : ct(lang, "planFree");
}

/** "2 credits each time", "1 credit each time", or "No credits". */
export function costText(n: number, lang: Lang): string {
  return n <= 0 ? ct(lang, "costsNone") : n === 1 ? ct(lang, "costs1") : ct(lang, "costs", { n });
}

/** The actions that use credits (price above 0 and not on the never-blocked list), highest first, then by code. */
export function pricedActions(prices: Record<string, number>, never: readonly string[]): [string, number][] {
  return Object.entries(prices)
    .filter(([k, v]) => v > 0 && !never.includes(k))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** Rupees from paise, as a whole number when it is one ("0", "49", "49.50"). */
export function rupees(paise: number): string {
  const r = paise / 100;
  return Number.isInteger(r) ? String(r) : r.toFixed(2);
}

/** A whole number from 0 to max, or null (what the admin typed). */
export function wholeNumber(raw: string, max: number): number | null {
  const s = raw.trim();
  if (!/^\d{1,7}$/.test(s)) return null;
  const n = Number(s);
  return n <= max ? n : null;
}

export interface DraftEdit {
  registration_credits: string;
  monthly_allowance: string;
  low_credit_threshold: string;
  actions: Record<string, string>;
}

/** The editable fields of a price list (prices of plans and packs are not editable: 0 in the pilot). */
export function editOf(c: PricingConfig): DraftEdit {
  const actions: Record<string, string> = {};
  for (const [k, v] of Object.entries(c.actions)) if (!c.never_blocked.includes(k)) actions[k] = String(v);
  return { registration_credits: String(c.registration_credits), monthly_allowance: String(c.monthly_allowance), low_credit_threshold: String(c.low_credit_threshold), actions };
}

/** The new price list from the live one and the edit, or the fields that are not whole numbers in range. */
export function draftFrom(live: PricingConfig, e: DraftEdit): { config: PricingConfig; bad: string[] } {
  const bad: string[] = [];
  const num = (field: string, raw: string, max: number) => {
    const n = wholeNumber(raw, max);
    if (n === null) bad.push(field);
    return n ?? 0;
  };
  const actions: Record<string, number> = { ...live.actions };
  for (const [k, raw] of Object.entries(e.actions)) actions[k] = num(`action:${k}`, raw, 1000);
  for (const k of live.never_blocked) actions[k] = 0; // never-blocked actions always cost 0
  const config: PricingConfig = {
    ...live,
    registration_credits: num("registration_credits", e.registration_credits, 100000),
    monthly_allowance: num("monthly_allowance", e.monthly_allowance, 100000),
    low_credit_threshold: num("low_credit_threshold", e.low_credit_threshold, 100000),
    actions,
  };
  return { config, bad };
}
