// A Backend that runs in the browser with no server. What is live and what is recorded:
//   live:     PDF reading (pdf.js), parsing and flagging, data quality checks, plain-language
//             explanations, emergency and scope checks, medicine lookups (RxNav, openFDA,
//             MedlinePlus Connect), family timeline, doctor questions
//   recorded: assistant answers (made by the real backend and LLM, saved with the model name
//             and time), and OCR of the sample PNG images
import type { AssistantAnswer, Backend, LabValue, Lang, ReportAnalysis } from "../lib/types";
import { DEMO_BASE, familyData } from "./data";
import { dashboard, doctorQuestions, timeline } from "./family";
import { t } from "./i18n";
import { medicines } from "./medicines";
import { analyzeText, explain, matchTest, normName } from "./parse";
import { PdfError, pdfToText } from "./pdf";
import { check } from "./safety";

type Recorded = { recorded_at: string; provider: string; model: string; answers: Record<string, AssistantAnswer> };

export const normQ = (q: string) => q.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const key = (q: string, lang: Lang) => `${lang}|${normQ(q)}`;

let recorded: Promise<Recorded> | null = null;
const loadRecorded = () =>
  (recorded ??= fetch(`${DEMO_BASE}/assistant-recorded.json`).then((r) => {
    if (!r.ok) throw new Error("Recorded answers could not be loaded");
    return r.json() as Promise<Recorded>;
  }));

const MAX_MB = 8;

function base(question: string, lang: Lang): Omit<AssistantAnswer, "kind" | "answer"> {
  return {
    question,
    lang,
    sentences: [],
    citations: [],
    removed: [],
    emergency: null,
    safety_reason: null,
    disclaimer: t("disclaimer", lang),
    machine_translated: lang !== "en",
    provider: "browser demo",
    model: null,
    steps: [],
    recorded: null,
  };
}

/** Same wording as the backend's extract step. */
function reportFacts(question: string, report?: LabValue[] | null): string[] {
  if (!report?.length) return [];
  const words = question.match(/[A-Za-z0-9]+(?:-[A-Za-z0-9]+)?/g) ?? [];
  const tests: string[] = [];
  const used = new Set<number>();
  for (const n of [3, 2, 1])
    for (let i = 0; i + n <= words.length; i++) {
      const span = Array.from({ length: n }, (_, k) => i + k);
      const cand = words.slice(i, i + n).join(" ");
      if (span.some((x) => used.has(x)) || cand.length < 2 || ["is", "it", "in", "na", "k", "hb"].includes(cand.toLowerCase())) continue;
      const m = matchTest(cand);
      if (m && (n > 1 || m.aliases.includes(cand.toLowerCase()) || m.aliases.includes(normName(cand)))) {
        span.forEach((x) => used.add(x));
        if (!tests.includes(m.id)) tests.push(m.id);
      }
    }
  const facts: string[] = [];
  for (const v of report)
    if (v.test_id && tests.includes(v.test_id) && v.ref) {
      const verdict = { high: "above", low: "below", normal: "within" }[v.flag as "high" | "low" | "normal"];
      if (verdict) facts.push(`Your report shows ${v.name} ${v.value_text} ${v.unit}`.trimEnd() + `, which is ${verdict} the report's range (${v.ref.text}).`);
    }
  return facts;
}

export class DemoBackend implements Backend {
  mode = "demo" as const;

  async health() {
    return { status: "ok", provider: "browser demo", model: "recorded answers", knowledge_chunks: 0, live_medicine_apis: true };
  }

  suggestions() {
    return [
      "What does HbA1c measure?",
      "What is LDL cholesterol and why is it called bad?",
      "What does a TSH test check?",
      "What does eGFR tell me about my kidneys?",
      "How should I prepare for a cholesterol test?",
      "What is ferritin?",
    ];
  }

  async ask(question: string, lang: Lang, report?: LabValue[] | null): Promise<AssistantAnswer> {
    const t0 = performance.now();
    const res = check(question);
    const safetyStep = { node: "safety", detail: res.emergency ? `EMERGENCY (${res.emergency_reason})` : res.scope ? `out of scope: ${res.scope}` : "ok", ms: Math.round(performance.now() - t0) };
    if (res.emergency) {
      const text = `${t("emergency_title", lang)} ${t("emergency_body", lang)}`;
      return { ...base(question, lang), kind: "emergency", answer: text, emergency: text, safety_reason: res.emergency_reason, steps: [{ ...safetyStep, detail: safetyStep.detail + " (checked live in your browser)" }] };
    }
    if (res.scope) return { ...base(question, lang), kind: "refusal", answer: t(`scope_${res.scope}`, lang), safety_reason: res.scope, steps: [{ ...safetyStep, detail: safetyStep.detail + " (checked live in your browser)" }] };
    const rec = await loadRecorded();
    const hit = rec.answers[key(question, lang)];
    if (!hit) return { ...base(question, lang), kind: "outside_demo", answer: t("outside_demo", lang), steps: [{ ...safetyStep, detail: "ok (checked live in your browser)" }] };
    const facts = reportFacts(question, report);
    return {
      ...hit,
      answer: facts.length ? [...facts, hit.answer].join(" ") : hit.answer,
      recorded: { at: rec.recorded_at, provider: hit.provider, model: hit.model ?? "" },
      steps: [{ ...safetyStep, detail: "ok (checked live in your browser)" }, ...hit.steps.map((s) => ({ ...s, detail: `${s.detail} (recorded)` }))],
    };
  }

  async analyzeFile(file: File, lang: Lang): Promise<ReportAnalysis> {
    if (file.size === 0) throw new Error("The file is empty.");
    if (file.size > MAX_MB * 1024 * 1024) throw new Error(`The file is larger than ${MAX_MB} MB.`);
    const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    const isPdf = String.fromCharCode(...head.slice(0, 5)) === "%PDF-";
    const isPng = head[0] === 0x89 && head[1] === 0x50;
    const isJpeg = head[0] === 0xff && head[1] === 0xd8;
    if (isPdf) {
      const { text, pages } = await pdfToText(await file.arrayBuffer());
      if (text.replace(/\s/g, "").length < 40) throw new PdfError("This PDF has no text layer (it looks scanned). Reading scanned pages needs OCR, which runs in the full app, not in this browser demo.");
      return analyzeText(text, lang, "pdf-text", pages);
    }
    if (isPng || isJpeg) {
      // OCR is not run in the browser. Sample images use the backend's saved OCR output.
      const r = await fetch(`${DEMO_BASE}/ocr/${file.name.replace(/[^a-z0-9.-]/gi, "")}.json`).catch(() => null);
      if (r && r.ok) {
        const a = (await r.json()) as ReportAnalysis;
        return { ...a, lang, machine_translated: lang !== "en", explanations: a.values.map((v) => explain(v, lang)) };
      }
      throw new Error("Reading photos (OCR with Tesseract) runs in the full app. This browser demo can read PDF reports, or the sample images.");
    }
    throw new Error("Please upload a PDF, PNG or JPEG lab report.");
  }

  async samples() {
    const out: { name: string; kb: number }[] = [];
    for (const m of familyData.members) {
      const latest = [...m.reports].sort((a, b) => a.date.localeCompare(b.date)).pop()!;
      out.push({ name: `${m.id}-${latest.date}.pdf`, kb: 3 }, { name: `${m.id}-${latest.date}.png`, kb: 260 });
    }
    out.push({ name: "quality-issues-sample.pdf", kb: 3 });
    return out;
  }

  async sampleFile(name: string) {
    const r = await fetch(`${DEMO_BASE}/reports/${name}`);
    if (!r.ok) throw new Error(`Could not load ${name}`);
    return new File([await r.blob()], name, { type: name.endsWith(".png") ? "image/png" : "application/pdf" });
  }

  medicines(names: string[]) {
    return medicines(names);
  }
  family() {
    return dashboard();
  }
  timeline(memberId: string) {
    return timeline(memberId);
  }
  doctorQuestions(req: { values?: LabValue[]; medicines?: string[]; member_id?: string; lang: Lang }) {
    return doctorQuestions(req);
  }
}
