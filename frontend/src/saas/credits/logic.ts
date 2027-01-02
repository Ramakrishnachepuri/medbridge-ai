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

// ---------------- WS4: what is left, this month's use, promo codes, family limits ----------------

/** The month (YYYY-MM) of a moment in India time, as the ledger counts months. */
export function serviceMonth(iso: string | number | Date): string {
  const p = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", timeZone: SERVICE_ZONE }).formatToParts(new Date(iso));
  return `${p.find((x) => x.type === "year")?.value}-${p.find((x) => x.type === "month")?.value}`;
}

/** How many report explanations the balance pays for at today's price (null when they cost nothing). */
export function analysesLeft(balance: number, prices: Record<string, number>): number | null {
  const c = prices.report_analysis ?? 0;
  return c > 0 ? Math.floor(Math.max(0, balance) / c) : null;
}

export interface MonthUse {
  used: number;
  added: number;
  byAction: { action: string; times: number; credits: number }[];
}

/** This month's credits used (charges not given back) and added (welcome, monthly, promo, support), by action. */
export function monthUse(moves: readonly CreditMove[], now: Date = new Date()): MonthUse {
  const m = serviceMonth(now);
  const by = new Map<string, { times: number; credits: number }>();
  let used = 0;
  let added = 0;
  for (const x of moves.filter((y) => serviceMonth(y.created_at) === m)) {
    if (x.kind === "usage" && !x.refunded && x.credits < 0) {
      used += -x.credits;
      const a = x.action ?? "other";
      const r = by.get(a) ?? { times: 0, credits: 0 };
      by.set(a, { times: r.times + 1, credits: r.credits - x.credits });
    } else if (x.credits > 0 && x.kind !== "refund") added += x.credits;
  }
  const byAction = [...by.entries()].map(([action, r]) => ({ action, ...r })).sort((a, b) => b.credits - a.credits || a.action.localeCompare(b.action));
  return { used, added, byAction };
}

/** A promo code as the person typed it, tidied (upper case, no spaces), or null when it cannot be one. */
export function promoCode(raw: string): string | null {
  const c = raw.replace(/\s+/g, "").toUpperCase();
  return /^[A-Z0-9][A-Z0-9-]{3,31}$/.test(c) ? c : null;
}

/** A monthly family limit: empty is no limit (null), else a whole number 0 to 100000; undefined when invalid. */
export function limitValue(raw: string): number | null | undefined {
  const s = raw.trim();
  if (s === "") return null;
  return /^\d{1,6}$/.test(s) && Number(s) <= 100000 ? Number(s) : undefined;
}

/** The relationship words of a family link (parent, child, spouse; anything else "Family member"). */
export function relText(rel: string | null | undefined, lang: Lang): string {
  const k = `rel_${(rel ?? "").toLowerCase()}` as CrKey;
  return rel && k in CRK ? ct(lang, k) : ct(lang, "rel_other");
}

/** The plan's name in the person's language (the two pilot plans), else the name the server gives. */
export function planName(code: string, name: string, lang: Lang): string {
  return code === "b2c_family_free" || code === "b2c_free" ? planText(code, lang) : name;
}

/** True only when the server says real payments are on (never in the pilot). */
export function paymentsLive(p: unknown): boolean {
  return typeof p === "object" && p !== null && (p as { real_payments?: unknown }).real_payments === true;
}

/** A feature's words for the admin plan list ("AI credits: on", "Family sharing (people): on, up to 6"). */
export function featureText(key: string, f: { enabled: boolean; limit: number | null }, lang: Lang): string {
  const k = `f_${key}` as CrKey;
  const name = k in CRK ? ct(lang, k) : key;
  const state = !f.enabled ? ct(lang, "plnOff") : f.limit === null ? ct(lang, "plnOn") : ct(lang, "plnLimit", { n: f.limit });
  return ct(lang, "plnFeature", { f: name, s: state });
}

/** A signed whole number of credits for an admin change, -10000 to 10000 and not 0, or null. */
export function adjustAmount(raw: string): number | null {
  const s = raw.trim().replace(/^\+/, "");
  if (!/^-?\d{1,5}$/.test(s)) return null;
  const n = Number(s);
  return n !== 0 && Math.abs(n) <= 10000 ? n : null;
}
