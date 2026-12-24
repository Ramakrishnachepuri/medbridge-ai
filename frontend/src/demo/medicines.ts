// Browser version of backend/medbridge/medicines. It calls RxNav, openFDA and MedlinePlus Connect
// directly (all three allow cross-origin requests and need no key). If a call fails, it uses the
// cached JSON that scripts/fetch_medicines.py saved, and says so.
import type { InteractionPair, LabelMention, MedicineView, MedicinesResult, SourceItem } from "../lib/types";
import { DEMO_BASE, medicineTermsData } from "./data";
import { splitSentences } from "./text";

const RXNAV = "https://rxnav.nlm.nih.gov/REST";
const OPENFDA = "https://api.fda.gov/drug/label.json";
const CONNECT = "https://connect.medlineplus.gov/service";
const LABEL_FIELDS = ["indications_and_usage", "purpose", "boxed_warning", "warnings", "warnings_and_cautions", "contraindications", "adverse_reactions", "drug_interactions", "ask_doctor_or_pharmacist", "do_not_use", "stop_use", "active_ingredient"];

type Raw = {
  name: string;
  fetched_at: string;
  rxnav: { found: boolean; rxcui?: string; ingredients?: string[]; brands?: string[]; query_url: string; related_url?: string };
  openfda: {
    found: boolean;
    sections?: Record<string, string>;
    label_url?: string;
    dailymed_url?: string | null;
    set_id?: string;
    generic_name?: string;
    brand_name?: string;
    manufacturer?: string;
    product_type?: string;
    effective_time?: string;
    query_url?: string;
  };
  medlineplus: { links: { title: string; url: string }[] };
};

export const DOSE =
  /\b\d+(?:\.\d+)?\s*(?:mg|mcg|µg|μg|g|gram|grams|ml|mL|units?|iu|IU|tablets?|capsules?|puffs?|drops?)\b|\b(?:once|twice|three times|four times) (?:a |per )?(?:day|daily|week)\b|\bevery \d+ (?:to \d+ )?hours\b|\bdos(?:e|es|age|ing)\b(?![- ](?:related|dependent))/i;
const SKIP = /to report suspected|clinical trials are conducted|described below and elsewhere|elsewhere in the labeling|^see full prescribing/i;
const SECTION_NUM = /^\s*(?:\d+(?:\.\d+)*\s+)?[A-Z][A-Z &/,-]{3,}\s+/;
const HEADING_NUM = /(?:^|(?<=\s))\d+(?:\.\d+)+\s+/g;
const XREF = /\[\s*see [^\]]*\]|\(\s*\d+(?:\.\d+)*\s*(?:,\s*\d+(?:\.\d+)*\s*)*\)/g;

export function cleanLabelText(text: string): string {
  text = text.trim().replace(SECTION_NUM, "");
  text = text.replace(XREF, "").replace(HEADING_NUM, "");
  return text.replace(/\s+/g, " ").replaceAll(" .", ".").replaceAll(" ,", ",").trim();
}

export function safeSentences(text: string, limit = 3, prefer?: RegExp): [string[], number] {
  const sents: string[] = [];
  for (let s of splitSentences(cleanLabelText(text))) {
    const m = prefer ? /\b(?:the )?(?:most )?common adverse reactions\b/i.exec(s) : null;
    if (m && m.index > 0) {
      s = s.slice(m.index);
      s = s[0].toUpperCase() + s.slice(1);
    }
    if (s.length >= 25 && s.length <= 420 && !SKIP.test(s)) sents.push(s);
  }
  const hidden = sents.filter((s) => DOSE.test(s)).length;
  let ok = sents.filter((s) => !DOSE.test(s));
  if (prefer) {
    const preferred = ok.filter((s) => prefer.test(s));
    if (preferred.length) ok = preferred.slice(0, 2);
  }
  return [ok.slice(0, limit), hidden];
}

async function getJson(url: string, timeoutMs = 9000): Promise<Record<string, unknown>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (r.status === 404) return {};
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return (await r.json()) as Record<string, unknown>;
  } finally {
    clearTimeout(timer);
  }
}

const singleIngredient = (g: string, name: string) => g.toLowerCase().startsWith(name.toLowerCase()) && !/\band\b|,|\//.test(g.toLowerCase());

async function rxnavLookup(name: string): Promise<Raw["rxnav"]> {
  const rxUrl = `${RXNAV}/rxcui.json?name=${encodeURIComponent(name)}&search=2`;
  const id = (await getJson(rxUrl)) as { idGroup?: { rxnormId?: string[] } };
  const rxcui = id.idGroup?.rxnormId?.[0];
  const rxnav: Raw["rxnav"] = { found: Boolean(rxcui), query_url: rxUrl };
  if (rxcui) {
    const relUrl = `${RXNAV}/rxcui/${rxcui}/related.json?tty=IN+BN`;
    const rel = (await getJson(relUrl)) as { relatedGroup?: { conceptGroup?: { tty: string; conceptProperties?: { name: string }[] }[] } };
    const ing = new Set<string>(),
      brands = new Set<string>();
    for (const g of rel.relatedGroup?.conceptGroup ?? []) for (const cp of g.conceptProperties ?? []) (g.tty === "IN" ? ing : brands).add(cp.name);
    Object.assign(rxnav, { rxcui, ingredients: [...ing].sort(), brands: [...brands].sort().slice(0, 12), related_url: relUrl });
  }
  return rxnav;
}

async function fetchLive(name: string): Promise<Raw> {
  const q = encodeURIComponent(name);
  const fdaQuery = `${OPENFDA}?search=openfda.generic_name:%22${q}%22&limit=25&sort=effective_time:desc`;
  // RxNav and openFDA do not depend on each other, so ask both at once.
  const [rxnav, fda] = await Promise.all([rxnavLookup(name), getJson(fdaQuery) as Promise<{ results?: Record<string, unknown>[] }>]);
  const rxcui = rxnav.rxcui;
  let best: [number, Record<string, unknown>] | null = null;
  for (const r of fda.results ?? []) {
    const generics = ((r.openfda as Record<string, string[]>)?.generic_name ?? []) as string[];
    if (!generics.some((g) => singleIngredient(g, name))) continue;
    const has = ["indications_and_usage", "adverse_reactions", "drug_interactions", "ask_doctor_or_pharmacist", "warnings"].filter((k) => k in r).length;
    if (!best || has > best[0]) best = [has, r];
    if (has >= 3) break;
  }
  let openfda: Raw["openfda"] = { found: false, query_url: fdaQuery };
  if (best) {
    const r = best[1];
    const o = (r.openfda ?? {}) as Record<string, string[]>;
    const setId = r.set_id as string;
    openfda = {
      found: true,
      set_id: setId,
      effective_time: r.effective_time as string,
      generic_name: o.generic_name?.[0] ?? "",
      brand_name: o.brand_name?.[0] ?? "",
      manufacturer: o.manufacturer_name?.[0] ?? "",
      product_type: o.product_type?.[0] ?? "",
      sections: Object.fromEntries(LABEL_FIELDS.filter((k) => k in r).map((k) => [k, (Array.isArray(r[k]) ? (r[k] as string[]) : [String(r[k])]).join(" ").slice(0, 6000)])),
      label_url: `${OPENFDA}?search=set_id:%22${setId}%22`,
      dailymed_url: setId ? `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${setId}` : null,
    };
  }
  const links: { title: string; url: string }[] = [];
  if (rxcui) {
    // MedlinePlus Connect only adds reading links, so a failure here does not fail the lookup.
    const mp = (await getJson(
      `${CONNECT}?mainSearchCriteria.v.cs=2.16.840.1.113883.6.88&mainSearchCriteria.v.c=${rxcui}&knowledgeResponseType=application/json&informationRecipient.languageCode.c=en`,
    ).catch(() => ({}))) as { feed?: { entry?: { title?: { _value: string }; link?: { href: string }[] }[] } };
    for (const e of mp.feed?.entry ?? [])
      for (const l of e.link ?? []) {
        const u = new URL(l.href);
        for (const k of [...u.searchParams.keys()]) if (k.startsWith("utm_")) u.searchParams.delete(k);
        links.push({ title: e.title?._value ?? "", url: u.toString() });
      }
  }
  return { name, fetched_at: new Date().toISOString().slice(0, 19) + "Z", rxnav, openfda, medlineplus: { links: links.slice(0, 3) } };
}

const cache = new Map<string, { raw: Raw | null; origin: string }>();
/** The longest a live lookup may take before the saved copy is shown instead. */
export const LIVE_DEADLINE_MS = 15000;

function deadline<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer after ${ms / 1000} s`)), ms);
    p.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e) => (clearTimeout(timer), reject(e)),
    );
  });
}

export async function getMedicine(name: string): Promise<{ raw: Raw | null; origin: string }> {
  const key = name.toLowerCase().trim();
  if (cache.has(key)) return cache.get(key)!;
  try {
    // The public demo makes no request outside its own site: the saved copy only.
    if (__PUBLIC_DEMO__) throw new Error("public demo: saved copy only");
    const out = { raw: await deadline(fetchLive(key), LIVE_DEADLINE_MS), origin: "live" };
    cache.set(key, out); // only live results are kept, so a failed lookup can be retried
    return out;
  } catch (e) {
    if (!__PUBLIC_DEMO__) console.warn(`MedBridge demo: live lookup for ${key} failed, using the saved copy.`, e);
    const slug = key.replace(/[^a-z0-9-]+/g, "-");
    const r = await fetch(`${DEMO_BASE}/medicines/${slug}.json`).catch(() => null);
    // A host may answer a missing file with an HTML page, so a parse failure also means "missing".
    const raw = r && r.ok ? ((await r.json().catch(() => null)) as Raw | null) : null;
    return raw?.rxnav ? { raw, origin: "cache (live lookup failed)" } : { raw: null, origin: "missing" };
  }
}

const item = (text: string, url: string, source: string): SourceItem => ({ text, url, source });

export function view(name: string, raw: Raw | null, origin: string): MedicineView {
  if (!raw) return { name, found: false, origin, sections: {}, sources: [], hidden_dose_sentences: 0, message: "Could not reach the medicine databases and this medicine is not in the demo's saved copy." };
  const { rxnav: rx, openfda: fda, medlineplus: mp } = raw;
  const out: MedicineView = { name, found: rx.found || fda.found, origin, fetched_at: raw.fetched_at, sections: {}, sources: [], hidden_dose_sentences: 0 };
  if (rx.found) {
    out.rxcui = rx.rxcui;
    out.ingredients = (rx.ingredients ?? []).map((i) => item(i, rx.related_url!, "RxNorm (RxNav)"));
    out.brands = rx.brands;
    out.sources.push({ name: "RxNorm via RxNav", url: rx.related_url! });
  }
  if (fda.found && fda.sections) {
    const sec = fda.sections;
    let hidden = 0;
    const take = (keys: string[], limit: number, prefer?: RegExp) => {
      for (const k of keys)
        if (k in sec) {
          const [sents, h] = safeSentences(sec[k], limit, prefer);
          hidden += h;
          if (sents.length) return sents.map((s) => item(s, fda.label_url!, `FDA label: ${k.replaceAll("_", " ")}`));
        }
      return [];
    };
    out.sections.uses = take(["indications_and_usage", "purpose"], 3);
    out.sections.side_effects = take(["adverse_reactions", "stop_use"], 3, /most common|commonly/i);
    out.sections.warnings = take(["boxed_warning", "warnings_and_cautions", "warnings"], 3);
    out.hidden_dose_sentences = hidden;
    out.label = { generic_name: fda.generic_name ?? "", brand_name: fda.brand_name ?? "", manufacturer: fda.manufacturer ?? "", product_type: fda.product_type ?? "", effective_time: fda.effective_time ?? "", set_id: fda.set_id ?? "" };
    out.sources.push({ name: "openFDA drug label", url: fda.label_url! });
    if (fda.dailymed_url) out.sources.push({ name: "DailyMed (same label)", url: fda.dailymed_url });
  } else {
    out.label_missing = "No single-ingredient FDA drug label was found for this name. Dietary supplements such as vitamins usually do not have FDA drug labels.";
  }
  for (const l of mp.links ?? []) out.sources.push({ name: `MedlinePlus: ${l.title}`, url: l.url });
  return out;
}

const escapeRx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function labelMentions(a: Raw, bName: string): LabelMention[] {
  const fda = a.openfda;
  if (!fda.found || !fda.sections) return [];
  const keys = ["drug_interactions", "ask_doctor_or_pharmacist", "do_not_use", "warnings", "warnings_and_cautions"].filter((k) => k in fda.sections!);
  const needles = medicineTermsData[bName] ?? [bName];
  const found: LabelMention[] = [];
  const seen = new Set<string>();
  for (const k of keys)
    for (const s of splitSentences(cleanLabelText(fda.sections[k]))) {
      const low = s.toLowerCase();
      const hit = needles.find((n) => new RegExp(`\\b${escapeRx(n)}\\b`).test(low));
      if (!hit || seen.has(s)) continue;
      seen.add(s);
      const dose = DOSE.test(s);
      found.push({ text: dose ? null : s, dose_hidden: dose, matched: hit, section: k.replaceAll("_", " "), url: fda.label_url! });
    }
  return found.slice(0, 4);
}

export async function medicines(names: string[]): Promise<MedicinesResult> {
  const clean = [...new Set(names.map((n) => n.trim().toLowerCase()).filter(Boolean))];
  for (const n of clean) if (n.length > 60 || !/^[a-z0-9 -]+$/.test(n)) throw new Error(`Unexpected characters in medicine name: ${n}`);
  const loaded = await Promise.all(clean.map(async (n) => ({ n, ...(await getMedicine(n)) })));
  const interactions: InteractionPair[] = [];
  const ok = loaded.filter((x) => x.raw).sort((x, y) => x.n.localeCompare(y.n));
  for (let i = 0; i < ok.length; i++)
    for (let j = i + 1; j < ok.length; j++) {
      const ab = labelMentions(ok[i].raw!, ok[j].n);
      const ba = labelMentions(ok[j].raw!, ok[i].n);
      interactions.push({ a: ok[i].n, b: ok[j].n, a_label_mentions_b: ab, b_label_mentions_a: ba, mentioned: Boolean(ab.length || ba.length) });
    }
  return { medicines: loaded.map((x) => view(x.n, x.raw, x.origin)), interactions: clean.length > 1 ? interactions : [] };
}
