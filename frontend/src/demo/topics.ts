// Topic answers for the browser demo. Each of the 52 cached MedlinePlus pages has a short summary
// in English, Telugu and Hindi (data/topics.json), written only from that page and citing it.
// A question is matched to a page with an alias table (English words and abbreviations, Telugu and
// Hindi script, and common transliterations). No match means an honest "outside this demo" reply.
// Nothing here generates new text: it only picks a prewritten, cited summary.
import type { Lang } from "../lib/types";

export type Topic = {
  id: string;
  url: string;
  title: string;
  kind: "lab-test" | "health-topic";
  section: string;
  urgent_topic: boolean;
  name: Record<Lang, string>;
  aliases: Record<Lang, string[]>;
  summary: Record<Lang, string>;
};
export type TopicsFile = { note: string; written: string; reviewed_by_medical_translator: boolean; topics: Topic[] };
export type TopicMatch = { topic: Topic; alias: string; score: number };

// Telugu and Devanagari spellings vary a lot in everyday typing (long or short vowels, nukta,
// chandrabindu, zero-width joiners). Folding both sides makes those variants match.
const FOLD: [RegExp, string][] = [
  [/[\u200c\u200d]/g, ""],
  // Telugu: long vowel signs and letters to short ones
  [/\u0c40/g, "\u0c3f"],
  [/\u0c42/g, "\u0c41"],
  [/\u0c47/g, "\u0c46"],
  [/\u0c4b/g, "\u0c4a"],
  [/\u0c08/g, "\u0c07"],
  [/\u0c0a/g, "\u0c09"],
  [/\u0c0f/g, "\u0c0e"],
  [/\u0c13/g, "\u0c12"],
  // Devanagari: nukta, chandrabindu, long vowels
  [/\u093c/g, ""],
  [/\u0901/g, "\u0902"],
  [/\u0940/g, "\u093f"],
  [/\u0942/g, "\u0941"],
  [/\u0908/g, "\u0907"],
  [/\u090a/g, "\u0909"],
  [/\u0949/g, "\u094b"],
  [/\u0911/g, "\u0913"],
];

export function fold(text: string): string {
  let s = text.normalize("NFC").toLowerCase();
  for (const [rx, to] of FOLD) s = s.replace(rx, to);
  return s.replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim();
}

const LATIN = /^[a-z0-9 ]+$/;
const TEST_WORDS = /\b(test|tests|level|levels|report|result|results|range)\b|పరీక్ష|టెస్ట్|టెస్టు|రిపోర్ట్|जांच|जाँच|टेस्ट|रिपोर्ट/;

/** Finds the best topic for a question, or null when nothing matches with confidence. */
export function matchTopic(question: string, topics: Topic[]): TopicMatch | null {
  const q = fold(question);
  if (!q) return null;
  const padded = ` ${q} `;
  const compact = q.replace(/ /g, "");
  const wantsTest = TEST_WORDS.test(q);
  let best: TopicMatch | null = null;
  for (const topic of topics) {
    for (const list of Object.values(topic.aliases))
      for (const raw of list) {
        const a = fold(raw);
        if (a.length < 2) continue;
        let hit: boolean;
        if (LATIN.test(a)) hit = padded.includes(` ${a} `);
        // Telugu and Hindi join words and suffixes freely, so match inside words too
        else hit = q.includes(a) || (a.length >= 4 && compact.includes(a.replace(/ /g, "")));
        if (!hit) continue;
        let score = a.replace(/ /g, "").length;
        if (wantsTest && topic.kind === "lab-test") score += 0.5;
        if (!best || score > best.score) best = { topic, alias: raw, score };
      }
  }
  return best && best.score >= 2 ? best : null;
}

let cached: Promise<TopicsFile> | null = null;
export function loadTopics(base: string): Promise<TopicsFile> {
  return (cached ??= fetch(`${base}/topics.json`).then((r) => {
    if (!r.ok) {
      cached = null;
      throw new Error("Topic summaries could not be loaded");
    }
    return r.json() as Promise<TopicsFile>;
  }));
}

/** A few topic names to suggest when a question is outside the demo. */
export const EXAMPLE_TOPICS = ["hba1c", "glucose-test", "cholesterol", "tsh", "egfr", "hemoglobin", "blood-pressure", "vitamin-d", "creatinine", "anemia"];
