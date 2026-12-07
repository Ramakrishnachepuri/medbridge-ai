// Types mirror backend/medbridge/models.py and the JSON the API returns.

export type Lang = "en" | "te" | "hi";
export type Flag = "low" | "normal" | "high" | "unknown";

export type RefRange = { low: number | null; high: number | null; low_inclusive: boolean; high_inclusive: boolean; text: string };

export type LabValue = {
  raw_name: string;
  test_id: string | null;
  name: string;
  value: number;
  value_text: string;
  comparator: "<" | ">" | null;
  unit: string;
  ref: RefRange | null;
  printed_flag: string | null;
  flag: Flag;
  line: string;
  page: number;
};

export type QualityIssue = { level: "warning" | "error"; code: string; message: string; test: string | null };
export type Explanation = { test: string; flag: Flag; text: string; about: string | null; source_url: string | null };

export type ReportAnalysis = {
  meta: { patient: string | null; report_date: string | null; lab: string | null; synthetic: boolean };
  values: LabValue[];
  issues: QualityIssue[];
  explanations: Explanation[];
  method: "pdf-text" | "ocr" | "text";
  lang: Lang;
  machine_translated: boolean;
  summary: Record<Flag, number>;
  ocr_confidence: number | null;
};

export type Citation = { n: number; url: string; title: string; section: string | null; excerpt: string };
export type Sentence = { text: string; citations: number[]; supported: boolean; support_score: number | null };
export type AgentStep = { node: string; detail: string; ms: number };

export type AssistantAnswer = {
  question: string;
  lang: Lang;
  kind: "answer" | "emergency" | "refusal" | "not_found" | "outside_demo";
  answer: string;
  sentences: Sentence[];
  citations: Citation[];
  removed: Sentence[];
  emergency: string | null;
  safety_reason: string | null;
  disclaimer: string;
  machine_translated: boolean;
  provider: string;
  model: string | null;
  steps: AgentStep[];
  /** Demo only: where this answer came from. */
  recorded?: { at: string; provider: string; model: string } | null;
  /** The language the answer text is in (it can differ from `lang` when a translation failed). */
  answer_lang?: Lang;
  /** Demo only: a recorded answer or a prewritten topic summary. */
  origin?: "recorded" | "topic";
  /** Demo only: the topic page and the word in the question that matched it. */
  topic?: { id: string; alias: string };
};

export type SourceItem = { text: string; source: string; url: string };
export type MedicineView = {
  name: string;
  found: boolean;
  origin: string;
  fetched_at?: string;
  rxcui?: string;
  ingredients?: SourceItem[];
  brands?: string[];
  sections: Partial<Record<"uses" | "side_effects" | "warnings", SourceItem[]>>;
  sources: { name: string; url: string }[];
  hidden_dose_sentences: number;
  label?: { generic_name: string; brand_name: string; manufacturer: string; product_type: string; effective_time: string; set_id: string };
  label_missing?: string;
  message?: string;
};
export type LabelMention = { text: string | null; dose_hidden: boolean; matched: string; section: string; url: string };
export type InteractionPair = { a: string; b: string; a_label_mentions_b: LabelMention[]; b_label_mentions_a: LabelMention[]; mentioned: boolean };
export type MedicinesResult = { medicines: MedicineView[]; interactions: InteractionPair[] };

export type Medicine = { name: string; label: string; note: string };
export type Member = {
  id: string;
  name: string;
  relation: string;
  age: number;
  sex: string;
  medicines: Medicine[];
  reports: { date: string; file: string }[];
  latest_date: string;
  latest_counts: Record<Flag, number>;
  attention: { test: string; value: string; unit: string; range: string | null; flag: Flag }[];
};
export type Dashboard = { note: string; lab: string; members: Member[] };

export type SeriesPoint = { date: string; value: number; unit: string; low: number | null; high: number | null; range: string | null; flag: Flag };
export type Series = {
  test_id: string | null;
  name: string;
  unit: string;
  points: SeriesPoint[];
  units_consistent: boolean;
  ranges_consistent: boolean;
  change?: number;
  change_pct?: number | null;
  latest_flag: Flag;
};
export type Timeline = { member: string; series: Series[] };

export type DoctorQuestion = { topic: string; why: string; question: string };
export type DoctorResult = { lang: Lang; machine_translated: boolean; questions: DoctorQuestion[]; disclaimer: string };

export type I18n = { note: string; languages: Record<Lang, string>; speech_lang: Record<Lang, string>; strings: Record<string, Record<Lang, string>> };
export type Health = { status: string; provider: string; model: string; knowledge_chunks: number; live_medicine_apis: boolean };

export interface Backend {
  mode: "api" | "demo";
  health(): Promise<Health>;
  ask(question: string, lang: Lang, report?: LabValue[] | null): Promise<AssistantAnswer>;
  suggestions(lang: Lang): string[];
  analyzeFile(file: File, lang: Lang): Promise<ReportAnalysis>;
  samples(): Promise<{ name: string; kb: number }[]>;
  sampleFile(name: string): Promise<File>;
  medicines(names: string[], lang: Lang): Promise<MedicinesResult>;
  family(): Promise<Dashboard>;
  timeline(memberId: string): Promise<Timeline>;
  doctorQuestions(req: { values?: LabValue[]; medicines?: string[]; member_id?: string; lang: Lang }): Promise<DoctorResult>;
}
