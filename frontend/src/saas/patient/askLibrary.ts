// Ask MedBridge for patients in the demo environment: a port of backend/medbridge/saas/ask_library.py
// (keyword retrieval; the API can also use FAISS). Topic first (English, Telugu, Hindi and romanised
// names from data/topics.json and data/symptom_topics.json), a strict relevance check for anything
// else, cleaned passages and no repeated sentences. Same answers as Python (parity fixture, vitest).
import corpusRaw from "../../../../data/corpus/medlineplus.jsonl?raw";
import symptomsRaw from "../../../../data/corpus/medlineplus-symptoms.jsonl?raw";
import topicsJson from "../../../../data/topics.json";
import symptomTopicsJson from "../../../../data/symptom_topics.json";
import pregnancyJson from "../../../../data/pregnancy_guidance.json";
import { pregnancyLine, topicNote, usSourceNote } from "./emergency";
import type { Lang } from "./types";

export const AI_LABEL = "AI draft";
export const DISCLAIMER = "AI draft from the reference library. Not a substitute for clinical judgement.";
const KEYWORD_MIN_SCORE = 2.5;
const MAX_SENTENCES = 4;
export const ENGLISH_NOTE: Record<Lang, string> = {
  en: "",
  te: "ఈ సమాచారం MedlinePlus నుండి ఆంగ్లంలోనే చూపిస్తున్నాం.",
  hi: "यह जानकारी MedlinePlus से अंग्रेज़ी में ही दिखाई गई है।",
};

const STOP = new Set(
  ("a an and are as at be been but by can could do does for from had has have how i if in into is it its me my of on or our should so than that the their " +
    "them then there these they this to was we were what when which who why will with would you your about after before more most much many any some other " +
    "such also may might very patient doctor").split(" "),
);
const GENERIC_WORDS =
  "cause causes caused reason reasons symptom symptoms sign signs treat treatment treatments treated cure manage relief relieve ease reduce lower " +
  "prevent avoid mean means meaning normal high low level levels value values range result results test tests tested testing check checked " +
  "get got go happen happens need needed know tell explain define definition common type types kind kinds good bad serious worry help long " +
  "often take taking feel feeling start started stop work works body people person someone child children baby kid kids son daughter mother father " +
  "old age adult adults man woman men women day days week weeks time times give make way ways thing things";
const INDIC = /[\u0900-\u097f]|[\u0c00-\u0c7f]/;
const ZW = /[\u200c\u200d]/g;
const SENT = /(?<=[.!?])\s+/;
// Named conditions that are not the topic their last word names ("dengue fever" is not the Fever page);
// same list as ask_library.OTHER_CONDITIONS (M9 Ask verification): the answer is "not covered".
const OTHER_CONDITIONS = new Set(
  [
    ..."dengue dengu typhoid malaria malarial chikungunya yellow scarlet hay rheumatic glandular valley lassa ebola zika whooping kennel".split(" "),
    ..."డెంగ్యూ డెంగీ డెంగ్యు టైఫాయిడ్ మలేరియా చికున్‌గున్యా చికున్గున్యా डेंगू डेंगी टाइफाइड मलेरिया चिकनगुनिया पीला काली".split(" "),
  ].map((w) => w.replace(ZW, "")),
);
const namesOtherCondition = (prev: string | undefined) => !!prev && OTHER_CONDITIONS.has(prev.replace(ZW, ""));
const CREDIT = /^(?:NIH|CDC|FDA|NLM|AHRQ|HHS)\s*:|^Learn more about laboratory tests/;

export function tok(t: string): string[] {
  const out: string[] = [];
  for (let w of t.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    if (STOP.has(w) || w.length < 2) continue;
    for (const suf of ["ing", "es", "s"]) {
      if (w.endsWith(suf) && w.length - suf.length >= 3) {
        w = w.slice(0, -suf.length);
        break;
      }
    }
    out.push(w);
  }
  return out;
}
const GENERIC = new Set(tok(GENERIC_WORDS));
const ws = (s: string) => s.split(/\s+/).filter(Boolean).join(" ");

// ---------------------------------------------------------------- cleaning and sentences
const normLine = (s: string) => ws(s).replace(/\s+([,.;:!?)])/g, "$1");

export function cleanLines(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split("\n")) {
    const ln = normLine(raw);
    if (!ln || CREDIT.test(ln)) continue;
    const key = ln.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ln);
  }
  return out;
}
const isUpper = (c: string) => c !== c.toLowerCase() && c === c.toUpperCase();
const isLower = (c: string) => c !== c.toUpperCase() && c === c.toLowerCase();
function item(s: string): string {
  s = s.replace(/[ .;,]+$/, "");
  return s.length > 1 && isUpper(s[0]) && isLower(s[1]) ? s[0].toLowerCase() + s.slice(1) : s;
}

export function sentences(text: string): string[] {
  const lines = cleanLines(text);
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const sents = lines[i].split(SENT).map((s) => s.trim()).filter(Boolean);
    i += 1;
    if (sents.length && sents[sents.length - 1].endsWith(":")) {
      const items: string[] = [];
      while (i < lines.length && !/[.!?]$/.test(lines[i]) && !lines[i].endsWith(":") && items.length < 8) {
        items.push(item(lines[i]));
        i += 1;
      }
      if (items.length) sents[sents.length - 1] = `${sents[sents.length - 1]} ${items.join(", ")}.`;
      else sents.pop();
    }
    for (const s of sents) if (s.length >= 20 && !s.endsWith(":")) out.push(s);
  }
  return dedupe(out);
}

export function nearDuplicate(a: string, b: string): boolean {
  const ta = new Set(tok(a));
  const tb = new Set(tok(b));
  if (!ta.size || !tb.size) return a.trim().toLowerCase() === b.trim().toLowerCase();
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter += 1;
  const union = ta.size + tb.size - inter;
  const small = Math.min(ta.size, tb.size);
  return inter / union >= 0.8 || (small >= 4 && inter / small >= 0.9);
}

export function dedupe(sents: string[], keep: string[] = []): string[] {
  const kept = [...keep];
  const out: string[] = [];
  for (const s of sents) {
    if (kept.some((k) => nearDuplicate(s, k))) continue;
    kept.push(s);
    out.push(s);
  }
  return out;
}

// ---------------------------------------------------------------- library
interface Passage {
  url: string;
  title: string;
  section: string;
  text: string;
  toks: string[];
  head: Set<string>;
}
interface Topic {
  id: string;
  url: string;
  title: string;
  kind: string;
  section: string;
  aliases?: Partial<Record<Lang, string[]>>;
  summary?: Partial<Record<Lang, string>>;
  urgent_topic?: boolean;
  _en: string[];
  _in: string[];
  _hit?: string;
}

let PASSAGES: Passage[] | null = null;
function passages(): Passage[] {
  if (!PASSAGES) {
    PASSAGES = [];
    for (const raw of [corpusRaw, symptomsRaw])
      for (const line of raw.split("\n")) {
        if (!line.trim()) continue;
        const r = JSON.parse(line) as { url: string; title: string; section: string; text: string };
        if (/^(other names|references)/.test(r.section.toLowerCase())) continue;
        const text = cleanLines(r.text).join("\n");
        PASSAGES.push({ url: r.url, title: r.title, section: r.section, text, toks: tok(`${r.title} ${r.section} ${text}`), head: new Set(tok(`${r.title} ${r.section}`)) });
      }
  }
  return PASSAGES;
}

const normEn = (t: string) => ` ${(t.toLowerCase().match(/[a-z0-9]+/g) ?? []).join(" ")} `;
const normIndic = (t: string) => ws(t.replace(ZW, ""));
const byLen = (a: string, b: string) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0);

let TOPICS: Topic[] | null = null;
function topics(): Topic[] {
  if (!TOPICS) {
    TOPICS = [];
    for (const file of [topicsJson, symptomTopicsJson] as { topics: Omit<Topic, "_en" | "_in">[] }[])
      for (const t of file.topics) {
        const al = t.aliases ?? {};
        const en = [...new Set([t.title, ...(al.en ?? [])].map((a) => normEn(a).trim()).filter(Boolean))].sort(byLen);
        const ind = [...new Set((["te", "hi"] as const).flatMap((l) => al[l] ?? []).map(normIndic).filter((a) => a.length >= 2))].sort(byLen);
        TOPICS.push({ ...t, _en: en, _in: ind });
      }
  }
  return TOPICS;
}

type Found = [number, number, "en" | "in", number, number, Topic];
export function matchTopics(question: string): Topic[] {
  const qe = normEn(question);
  const qi = normIndic(question);
  const found: Found[] = [];
  topics().forEach((t, n) => {
    let best: Found | null = null;
    for (const a of t._en) {
      const pos = qe.indexOf(` ${a} `);
      if (pos >= 0) {
        best = [-a.length, pos, "en", pos + a.length + 1, n, { ...t, _hit: a }];
        break;
      }
    }
    for (const a of t._in) {
      let start = 0;
      for (;;) {
        const pos = qi.indexOf(a, start);
        if (pos < 0) break;
        if (pos === 0 || !INDIC.test(qi[pos - 1])) {
          const cand: Found = [-a.length, pos, "in", pos + a.length, n, { ...t, _hit: t._en.length ? t._en[t._en.length - 1] : "" }];
          if (best === null || cand[0] < best[0] || (cand[0] === best[0] && cand[1] < best[1])) best = cand;
          break;
        }
        start = pos + 1;
      }
    }
    if (best) {
      const before = (best[2] === "en" ? qe : qi).slice(0, best[1]).split(/\s+/).filter(Boolean);
      if (!namesOtherCondition(before[before.length - 1])) found.push(best);
    }
  });
  found.sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[4] - y[4]);
  const picked: Found[] = [];
  for (const f of found) {
    if (picked.some((p) => p[5].url === f[5].url)) continue;
    if (picked.length && f[5].kind !== picked[0][5].kind) continue;
    if (picked.some((p) => f[2] === p[2] && f[1] < p[3] && p[1] < f[3])) continue;
    picked.push(f);
    if (picked.length === 2) break;
  }
  let out = picked.map((p) => p[5]);
  // "LDL కొలెస్ట్రాల్", "LDL cholesterol": LDL's own name says cholesterol, so the general page goes
  if (out.length === 2) out = out.filter((t) => !out.some((o) => o !== t && namesInside(o, t)));
  return out;
}

/** One of the specific topic's English names contains the general topic's title as words. */
function namesInside(specific: Topic, general: Topic): boolean {
  const g = normEn(general.title);
  return specific._en.some((a) => ` ${a} `.includes(g) && a !== g.trim());
}

// ---------------------------------------------------------------- what the question asks
const INTENTS: [string, RegExp, RegExp, RegExp][] = [
  ["use", /\bused for\b|\bwhy\b.{0,30}\b(?:test|tests|tested|need|needed|done|checked|ordered)\b/, /used for|why do i need/i, /\bused\b|\btests?\b|\bcheck|\bscreen|\bmonitor/i],
  ["causes", /\b(?:cause|causes|caused|causing|why|reason|reasons|due to|trigger|triggers)\b/, /cause/i, /\bcaus|\bdue to\b|\brelated to\b|\bbecause\b|\binfections?\b|\bmore likely\b/i],
  ["symptoms", /\b(?:symptom|symptoms|sign|signs)\b/, /symptom|sign/i, /\bsymptoms?\b|\bsigns?\b/i],
  [
    "treatment",
    /\b(?:treat|treated|treating|treatment|treatments|cure|manage|management|relief|relieve|ease|get rid of|remedy|remedies|feel better)\b/,
    /treat|manag/i,
    /\btreat|\bease\b|\bhelp\b|\brelax|\bdrink\b|\bliquids?\b|\bwater\b|\blifestyle\b|\bfeel (?:much )?better\b|\bpain relievers?\b|\bshould not\b/i,
  ],
  ["diagnosis", /\b(?:diagnos\w*|find out if)\b/, /diagnos/i, /\bdiagnos|\bfind out\b|\bchecks?\b/i],
  ["prevent", /\b(?:prevent|prevented|prevention|avoid)\b/, /prevent/i, /\bprevent|\bavoid|\blower your risk\b/i],
  ["risk", /\bwho\b|\b(?:risk|risks|more likely)\b/, /who is more likely|risk/i, /\brisks?\b|\bmore likely\b/i],
  ["prepare", /\b(?:prepare|preparation|fasting|fast before|before the test)\b/, /prepare/i, /\bprepar|\bfast(?:ing)?\b/i],
  ["results", /\b(?:mean|means|meaning|result|results|high|low|normal|range|value|values|level)\b/, /results mean/i, /\bnormal\b|\bhigh(?:er)?\b|\blow(?:er)?\b|\bresults?\b/i],
  [
    "urgent",
    /\b(?:when|worry|worried|serious|dangerous|emergency|right away|hospital|child|children|baby|babies|infant|kid|kids|son|daughter)\b/,
    /when|call|worry/i,
    /\bright away\b|\bimmediate|\bserious\b|\bmedical (?:help|care|attention)\b|\bhealth care provider\b|\bchild(?:ren)?\b|\bvery high\b|\bshould not\b/i,
  ],
];
const DEFINE = /\b(?:what is|what are|what s|whats|meaning of|define|explain|tell me about|about)\b/i;

export function intentsOf(question: string, kind: string): string[] {
  const q = (question.toLowerCase().match(/[a-z0-9']+/g) ?? []).join(" ").replace(/'/g, " ");
  const got = INTENTS.filter(([name, cue]) => cue.test(q) && !(name === "results" && kind !== "lab-test")).map(([name]) => name);
  if (got.includes("causes") && (got.includes("use") || kind === "lab-test")) {
    got.splice(got.indexOf("causes"), 1);
    if (!got.includes("use")) got.unshift("use");
  }
  let out = got.slice(0, 2);
  if (!out.length || (out.length === 1 && out[0] === "urgent") || (DEFINE.test(q) && out.length < 2)) out = ["define", ...out];
  return out.slice(0, 2);
}

function pick(sents: string[], question: string, cue: RegExp | null, n: number): string[] {
  if (!cue) return sents.slice(0, n);
  const qs = new Set(tok(question).filter((t) => !GENERIC.has(t)));
  const hits: [number, number][] = [];
  sents.forEach((s, i) => {
    if (!cue.test(s)) return;
    const st = new Set(tok(s));
    let o = 0;
    for (const t of qs) if (st.has(t)) o += 1;
    hits.push([-(o + 2), i]);
  });
  hits.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return hits
    .slice(0, n)
    .map(([, i]) => i)
    .sort((a, b) => a - b)
    .map((i) => sents[i]);
}

let HEADS: Set<string>[] | null = null;
const sectionHeads = () => (HEADS ??= passages().map((p) => new Set(tok(p.section))));

function topicSections(topic: Topic, question: string): [Passage, string[]][] {
  const secs = passages().filter((p) => p.url === topic.url);
  if (!secs.length) return [];
  const main = secs.find((p) => p.section === topic.section) ?? secs[0];
  const hit = new Set(tok(topic._hit ?? "").filter((t) => !GENERIC.has(t)));
  const heads = sectionHeads();
  const weight = new Map<string, number>();
  for (const t of hit) weight.set(t, Math.log(heads.length / (1 + heads.filter((h) => h.has(t)).length)));
  let own: Passage | null = null;
  let ownScore = 0;
  secs.forEach((p) => {
    if (!/^what (?:is|are)\b/i.test(p.section)) return;
    const st = new Set(tok(p.section));
    let sc = 0;
    for (const t of hit) if (st.has(t)) sc += weight.get(t) ?? 0;
    if (sc > 0 && sc > ownScore) {
      own = p;
      ownScore = sc;
    }
  });
  const define: Passage = own ?? main;
  const names = intentsOf(question, topic.kind ?? "");
  const out: [Passage, string[]][] = [];
  for (const name of names) {
    if (name === "define") {
      out.push([define, pick(sentences(define.text), question, null, names.includes("urgent") ? 1 : names.length > 1 ? 2 : 3)]);
      const worry = secs.find((p) => p !== define && /\bworry\b/i.test(p.section));
      if (worry) out.push([worry, pick(sentences(worry.text), question, null, 1)]);
      continue;
    }
    const [, , heading, sentCue] = INTENTS.find((x) => x[0] === name)!;
    const sec = secs.find((p) => heading.test(p.section));
    if (sec) out.push([sec, pick(sentences(sec.text), question, null, 3)]);
    else {
      const got = pick(sentences(main.text), question, sentCue, 3);
      out.push([main, got.length ? got : pick(sentences(main.text), question, null, 2)]);
    }
  }
  return out;
}

// ---------------------------------------------------------------- search when no topic is named
export function subjectWords(question: string): string[] {
  return [...new Set(tok(question))].filter((t) => !GENERIC.has(t));
}
const count = (a: string[], t: string) => a.reduce((n, x) => n + (x === t ? 1 : 0), 0);
function relevant(p: Passage, subject: string[]): boolean {
  if (!subject.length || !subject.every((t) => p.toks.includes(t))) return false;
  return subject.some((t) => p.head.has(t)) || subject.every((t) => count(p.toks, t) >= 2);
}

function keywordCandidates(question: string, k = 10): Passage[] {
  const docs = passages();
  const q = [...new Set(tok(question))];
  if (!q.length) return [];
  const n = docs.length;
  const avg = docs.reduce((s, d) => s + d.toks.length, 0) / n;
  const df: Record<string, number> = {};
  for (const t of q) df[t] = docs.filter((d) => d.toks.includes(t)).length;
  const scored: [number, Passage][] = [];
  for (const d of docs) {
    let s = 0;
    for (const t of q) {
      const f = count(d.toks, t);
      if (f) {
        const idf = Math.log(1 + (n - df[t] + 0.5) / (df[t] + 0.5));
        s += (idf * f * 2.2) / (f + 1.2 * (0.25 + (0.75 * d.toks.length) / avg));
      }
    }
    if (s >= KEYWORD_MIN_SCORE) scored.push([Math.round(s * 1e6) / 1e6, d]);
  }
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  scored.sort((a, b) => b[0] - a[0] || cmp(a[1].url, b[1].url) || cmp(a[1].section, b[1].section));
  return scored.slice(0, k).map(([, d]) => d);
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function searchSections(question: string): [Passage, string[]][] {
  const subject = subjectWords(question);
  if (!subject.length) return [];
  const out: [Passage, string[]][] = [];
  for (const p of keywordCandidates(question)) {
    if (!relevant(p, subject) || out.some(([q]) => q.url === p.url)) continue;
    const cue = new RegExp(subject.map((t) => `\\b${esc(t)}`).join("|"), "i");
    const sents = sentences(p.text);
    const got = pick(sents, question, cue, 2);
    out.push([p, got.length ? got : sents.slice(0, 2)]);
    if (out.length === 2) break;
  }
  return out;
}

// ---------------------------------------------------------------- answer
type Part = [string, string, string, string[]];
function assemble(parts: Part[]): [string, { n: number; title: string; section: string; url: string }[]] {
  // One line and one citation per source page (two sections of one page share them, names joined).
  const groups = new Map<string, { url: string; title: string; sections: string[]; sents: string[] }>();
  const said: string[] = [];
  for (const [url, title, section, sents] of parts) {
    const room = MAX_SENTENCES - said.length;
    const fresh = dedupe(sents, said).slice(0, Math.max(room, 0));
    if (!fresh.length) continue;
    said.push(...fresh);
    const g = groups.get(url) ?? { url, title, sections: [], sents: [] };
    if (!g.sections.includes(section)) g.sections.push(section);
    g.sents.push(...fresh);
    groups.set(url, g);
  }
  const lines: string[] = [];
  const cites: { n: number; title: string; section: string; url: string }[] = [];
  [...groups.values()].forEach((g, i) => {
    lines.push(`${g.sents.join(" ")} [${i + 1}]`);
    cites.push({ n: i + 1, title: g.title, section: g.sections.join("; "), url: g.url });
  });
  return [lines.join("\n"), cites];
}

const summarySentences = (text: string) => text.split(/\s*\[\d+\]\s*/).map((s) => s.trim()).filter(Boolean);

export interface PatientAskResult {
  covered: boolean;
  answer: string;
  citations: { n: number; title: string; section: string; url: string }[];
  label: string;
  disclaimer: string;
  retrieval: "keyword";
  route: "topic" | "search" | "fixed" | "none";
  topics: string[];
}

type Guidance = { sources: { title: string; url: string }[]; pregnancy_pattern: string; fever_pattern: string; fever: Record<Lang, string>; general: Record<Lang, string> };
const G = pregnancyJson as unknown as Guidance;
const PREG = new RegExp(G.pregnancy_pattern, "i");
const FEVER = new RegExp(G.fever_pattern, "i");

function fixed(kind: "fever" | "general", lang: Lang, country: string | null, base: { label: string; disclaimer: string; retrieval: "keyword" }): PatientAskResult {
  const answer = `${G[kind][lang] || G[kind].en} ${pregnancyLine(country, lang)}`;
  const citations = kind === "fever" ? G.sources.map((s, i) => ({ n: i + 1, title: s.title, section: "", url: s.url })) : [];
  return { ...base, covered: true, answer, citations, route: "fixed", topics: [] };
}

export function askPatient(question: string, language: string, country: string | null = null): PatientAskResult {
  const lang: Lang = language === "te" || language === "hi" ? language : "en";
  const base = { label: AI_LABEL, disclaimer: DISCLAIMER, retrieval: "keyword" as const };
  const preg = PREG.test(question);
  if (preg && FEVER.test(question)) return fixed("fever", lang, country, base);
  const found = matchTopics(question);
  let parts: Part[] = [];
  let route: "topic" | "search" = "topic";
  let note = "";
  if (found.length) {
    for (const t of found) {
      const summ = lang !== "en" ? t.summary?.[lang] : undefined;
      if (summ) parts.push([t.url, t.title, t.section ?? "Summary", summarySentences(summ)]);
      else {
        note = ENGLISH_NOTE[lang];
        for (const [p, sents] of topicSections(t, question)) parts.push([p.url, p.title, p.section, sents]);
      }
    }
  } else if (!INDIC.test(question)) {
    route = "search";
    parts = searchSections(question).map(([p, sents]) => [p.url, p.title, p.section, sents]);
    note = ENGLISH_NOTE[lang];
  }
  const [answer, cites] = assemble(parts);
  if (!cites.length) {
    if (preg) return fixed("general", lang, country, base);
    return { ...base, covered: false, answer: "", citations: [], route: "none", topics: [] };
  }
  const lines = note ? [note] : [];
  if (found.some((t) => t.urgent_topic)) lines.unshift(topicNote(country, lang));
  lines.push(answer);
  const us = usSourceNote(answer, country, lang);
  if (us) lines.push(us);
  return { ...base, covered: true, answer: lines.join("\n"), citations: cites, route, topics: found.map((t) => t.id) };
}

// ---------------------------------------------------------------- follow-up questions (M9 parity #25)
// Same rule as ask_library.followup_question: a question that points back ("what are its symptoms?",
// "దాని లక్షణాలు ఏమిటి?", "इसके लक्षण क्या हैं?") and names no topic of its own is answered with the newest
// earlier question of the conversation that names one.
const FOLLOW_EN = /\b(?:it|its|this|that|these|those|they|them|their)\b|^\s*(?:and|also|what about|how about)\b/i;
const FOLLOW_INDIC = new Set("ఇది అది దీని దాని దీన్ని దాన్ని దీనికి దానికి ఇవి అవి వాటి వీటి यह ये वह वो इस इसका इसकी इसके इसे इसमें उस उसका उसकी उसके उसे उसमें".split(" "));
const INDIC_WORD = /(?:[\u0900-\u097f]|[\u0c00-\u0c7f]|\u200c|\u200d)+/g;

export function isFollowup(question: string): boolean {
  if (FOLLOW_EN.test(question)) return true;
  return (question.match(INDIC_WORD) ?? []).some((w) => FOLLOW_INDIC.has(w.replace(ZW, "")));
}

// UAT E4 (2026-12-18), same rule as ask_library.names_own_topic: a question that names a new topic of its own
// (another condition anywhere, or "what is X" where X is not a pointing word or a word about the earlier topic)
// is never a follow-up, so "What is dengue fever and how is it treated?" after "What is fever?" is not covered.
const OWN_SUBJECT_EN = /^\s*(?:what\s+is|what\s+are|what\s*'?s|tell\s+me\s+about|explain|define|meaning\s+of)\s+(?:(?:a|an|the)\s+)?([a-z][a-z'-]*)/i;
const POINTING_OR_ASPECT = new Set(
  ("it its this that these those they them their there treatment treatments cure symptoms symptom signs sign cause causes " +
    "reason reasons risk risks test tests result results normal level levels range meaning difference best right usual " +
    "way ways side effect effects dose doses medicine medicines diet food foods prevention outlook").split(" "),
);

export function namesOwnTopic(question: string): boolean {
  if ((question.toLowerCase().match(/[a-z]+/g) ?? []).some((w) => OTHER_CONDITIONS.has(w))) return true;
  if ((question.match(INDIC_WORD) ?? []).some((w) => OTHER_CONDITIONS.has(w.replace(ZW, "")))) return true;
  const m = OWN_SUBJECT_EN.exec(question);
  return !!m && !POINTING_OR_ASPECT.has(m[1].toLowerCase());
}

export function followupQuestion(question: string, history: string[]): string | null {
  if (!history.length || matchTopics(question).length || namesOwnTopic(question) || !isFollowup(question)) return null;
  for (const prev of history.slice(-6).reverse()) if (matchTopics(prev).length) return `${prev} ${question}`;
  return null;
}
