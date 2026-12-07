// Unit checks for the browser demo's language layer: topic matching, suggestions and the
// emergency pre-screen in English, Telugu and Hindi. Run: npm run test:unit
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SUGGESTIONS, suggestionInEnglish, suggestionsFor } from "../src/lib/suggestions";
import { check } from "../src/demo/safety";
import { fold, matchTopic, type TopicsFile } from "../src/demo/topics";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const { topics } = JSON.parse(readFileSync(path.join(root, "data/topics.json"), "utf8")) as TopicsFile;
const recorded = JSON.parse(readFileSync(path.join(root, "data/recorded/assistant-recorded.json"), "utf8")) as { answers: Record<string, { answer: string; answer_lang?: string }> };

let pass = 0;
const fails: string[] = [];
const ok = (cond: boolean, label: string) => (cond ? pass++ : fails.push(label));
const TE = /[\u0c00-\u0c7f]/g;
const HI = /[\u0900-\u097f]/g;
const share = (s: string, rx: RegExp) => (s.match(rx)?.length ?? 0) / Math.max(1, s.replace(/[\s\p{P}\d[\]]/gu, "").length);

// Topic data
ok(topics.length === 52, "52 topics");
for (const t of topics) {
  for (const lang of ["en", "te", "hi"] as const) {
    const s = t.summary[lang];
    ok(/\[1\]/.test(s), `${t.id} ${lang} cites [1]`);
    ok(!/[\u2014\u2013]/.test(s), `${t.id} ${lang} has no em or en dash`);
    ok(!!t.name[lang], `${t.id} ${lang} name`);
  }
  ok(share(t.summary.te, TE) > 0.6, `${t.id} te is mostly Telugu script`);
  ok(share(t.summary.hi, HI) > 0.6, `${t.id} hi is mostly Devanagari`);
  ok(t.url.startsWith("https://medlineplus.gov/"), `${t.id} cites MedlinePlus`);
}

// Matching: English, abbreviations, Telugu and Hindi script, transliterations
const cases: [string, string | null][] = [
  ["What is HbA1c?", "hba1c"],
  ["hba1c ante enti", "hba1c"],
  ["HbA1c అంటే ఏమిటి", "hba1c"],
  ["What does TSH mean", "tsh"],
  ["థైరాయిడ్ అంటే ఏంటి", "tsh"],
  ["थायराइड क्या है", "tsh"],
  ["what is LDL", "ldl"],
  ["ఎల్డీఎల్ అంటే", "ldl"],
  ["कोलेस्ट्रॉल क्या होता है", "cholesterol"],
  ["कोलेस्ट्रोल टेस्ट", "cholesterol-test"],
  ["What is a normal BP?", "blood-pressure"],
  ["బీపీ అంటే ఏమిటి", "blood-pressure"],
  ["ब्लड प्रेशर क्या है", "blood-pressure"],
  ["what is sugar", "blood-glucose"],
  ["షుగర్ అంటే ఏమిటి", "blood-glucose"],
  ["షుగర్ టెస్ట్ ఎందుకు చేస్తారు", "glucose-test"],
  ["షుగర్ వ్యాధి అంటే", "diabetes"],
  ["मधुमेह क्या है", "diabetes"],
  ["what is creatinine", "creatinine"],
  ["క్రియాటినిన్ ఎక్కువ అంటే", "creatinine"],
  ["what is eGFR", "egfr"],
  ["vitamin d test", "vitamin-d-test"],
  ["విటమిన్ డి ఎందుకు అవసరం", "vitamin-d"],
  ["हीमोग्लोबिन क्या है", "hemoglobin"],
  ["what is hemoglobin a1c", "hba1c"],
  ["హైపో థైరాయిడ్ అంటే", "hypothyroidism"],
  ["fatty liver", "fatty-liver"],
  ["what is SGPT", "alt"],
  ["salt in food", null],
  ["ఎస్పిఐ అంటే ఏంటి", null],
  ["What is the capital of France?", null],
  ["tell me a joke", null],
];
for (const [q, want] of cases) {
  const m = matchTopic(q, topics);
  ok((m?.topic.id ?? null) === want, `match "${q}" -> ${want} (got ${m?.topic.id ?? null})`);
}
ok(fold("టీఎస్‌హెచ్") === fold("టిఎస్హెచ్"), "Telugu long and short vowels fold together");

// Suggestions in every language map back to a recorded answer in that language
for (const lang of ["en", "te", "hi"] as const) {
  const chips = suggestionsFor(lang);
  ok(chips.length === SUGGESTIONS.length, `${lang} chips`);
  for (const c of chips) {
    const en = suggestionInEnglish(c);
    ok(!!en, `chip "${c}" maps to English`);
    const key = `${lang}|${en!.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()}`;
    const rec = recorded.answers[key];
    ok(!!rec, `recorded answer for ${key}`);
    if (rec && lang !== "en") {
      ok(share(rec.answer, lang === "te" ? TE : HI) > 0.6, `${key} is in ${lang} script`);
      ok(rec.answer_lang === lang, `${key} answer_lang`);
    }
  }
  if (lang !== "en") ok(chips.every((c) => share(c, lang === "te" ? TE : HI) > 0.4), `${lang} chips are in ${lang} script`);
}

// Emergency pre-screen still runs first in all three languages
for (const q of ["I have chest pain right now", "నాకు ఛాతీలో నొప్పి వస్తోంది", "మా నాన్నకు ఊపిరి ఆడటం లేదు", "मुझे सीने में दर्द हो रहा है", "मेरे पिता बेहोश हो गए"]) ok(check(q).emergency, `emergency: ${q}`);
for (const q of ["ఎస్పిఐ అంటే ఏంటి", "HbA1c అంటే ఏమిటి", "थायराइड क्या है"]) ok(!check(q).emergency, `not emergency: ${q}`);

console.log(`unit: ${pass} passed, ${fails.length} failed`);
for (const f of fails) console.log(`FAIL ${f}`);
process.exit(fails.length ? 1 : 0);
