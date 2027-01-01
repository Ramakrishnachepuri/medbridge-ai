// WS6 explanations. Three layers:
//   factual      what each measurement or section is (data/medical/docintel/facts.json), for every account;
//   emergency    the urgent-care message when red-flag words are printed, for every account, never gated;
//   interpretive pattern, flags, impression summary, specialist, next step and urgency, only when the area is
//                approved for this account (CA-1: SAAS_CLINICAL_APPROVAL_<AREA> matching the bundle, or a synthetic
//                account). Without approval the screen says the explanation awaits clinician review.
import facts from "../../../../../data/medical/docintel/facts.json";
import { ECG, interpretEcg } from "./interpEcg";
import { interpretNarrative, NAR } from "./interpNarrative";
import { interpretRadiology, RAD } from "./interpRadiology";
import { interpretSpirometry, SPIRO } from "./interpSpirometry";
import { emergencyMessage } from "./redflags";
import { areaOf, type Area, type Lang, type MedDoc, type Tri } from "./types";

const F = (facts as unknown as { facts: Record<string, Tri> }).facts;
const t = (x: Tri | undefined, lang: Lang) => (x ? (x[lang] ?? x.en) : "");

export interface Explanation {
  area: Area | null;
  facts: { key: string; text: string }[];
  emergency: { message: string; matched: string[] } | null;
  /** null when the area is not approved for this account */
  interpretive: { lines: string[]; quoted: string[]; specialist: string | null; next: string | null; urgency: string | null; outcome: Record<string, unknown> } | null;
  awaitingReview: boolean;
}

const FACT_KEYS: Record<string, string[]> = {
  spirometry: ["fvc", "fev1", "fev1_fvc", "pef", "fef2575", "pred", "pct_pred", "lln", "zscore", "pre_post", "quality_grade", "reference_equation", "printed_interpretation"],
  ecg: ["hr", "rhythm", "pr", "qrs", "qt", "qtc", "axis", "printed_interpretation"],
  radiology: ["clinical_history", "technique", "comparison", "findings", "impression", "recommendation"],
  discharge_summary: ["admission_discharge_dates", "diagnoses", "procedures", "discharge_medications", "follow_up"],
  pathology: ["specimen", "gross", "microscopy", "pathology_diagnosis", "grade_stage"],
  prescription: ["rx_medicine", "rx_frequency"],
  medicine_package: ["package"],
  other_medical: ["section"],
};

/** Only the facts for what this document actually has. */
function factKeys(doc: MedDoc): string[] {
  const have = new Set<string>([...doc.fields.filter((f) => f.status !== "missing").map((f) => f.key), ...doc.sections.map((s) => s.key), ...doc.spirometry.map((r) => r.param)]);
  if (doc.spirometry.some((r) => r.values.pred !== undefined)) have.add("pred");
  if (doc.spirometry.some((r) => r.values.pctPred !== undefined)) have.add("pct_pred");
  if (doc.spirometry.some((r) => r.values.lln !== undefined)) have.add("lln");
  if (doc.spirometry.some((r) => r.values.z !== undefined)) have.add("zscore");
  if (doc.spirometry.some((r) => r.values.post !== undefined)) have.add("pre_post");
  if (doc.fields.some((f) => f.key === "admission_date" || f.key === "discharge_date")) have.add("admission_discharge_dates");
  if (doc.items.length) {
    have.add("rx_medicine");
    have.add("rx_frequency");
  }
  if (doc.type === "medicine_package") have.add("package");
  if (doc.type === "other_medical") have.add("section");
  return (FACT_KEYS[doc.type] ?? []).filter((k) => have.has(k));
}

export function explain(doc: MedDoc, lang: Lang, approved: Partial<Record<Area, boolean>>): Explanation {
  const area = areaOf(doc.type);
  const out: Explanation = {
    area,
    facts: factKeys(doc).map((k) => ({ key: k, text: t(F[k], lang) })),
    emergency: doc.redFlags.matched.length ? { message: emergencyMessage(lang), matched: doc.redFlags.matched } : null,
    interpretive: null,
    awaitingReview: false,
  };
  const has = area !== null && ["SPIROMETRY", "ECG", "RADIOLOGY", "NARRATIVE"].includes(area);
  if (!has) return out;
  if (!approved[area!]) return { ...out, awaitingReview: true };
  out.interpretive = interpretive(doc, lang);
  return out;
}

/** The interpretive layer itself (exported for tests and for the clinician review export). */
export function interpretive(doc: MedDoc, lang: Lang): NonNullable<Explanation["interpretive"]> {
  if (doc.type === "spirometry") {
    const r = interpretSpirometry(doc);
    const T = SPIRO.text;
    return { lines: r.keys.map((k) => t(T[k], lang)).filter(Boolean), quoted: [], specialist: r.pattern === "normal" ? null : t(T.specialist, lang), next: t(r.urgency === "soon" ? T.next_soon : T.next_routine, lang), urgency: t(r.urgency === "soon" ? T.urgency_soon : T.urgency_routine, lang), outcome: { ...r } };
  }
  if (doc.type === "ecg") {
    const sex = (doc.fields.find((f) => f.key === "sex")?.value ?? null) as "male" | "female" | null;
    const age = doc.fields.find((f) => f.key === "age")?.num ?? null;
    const r = interpretEcg(doc.fields, sex, age);
    const T = ECG.text;
    const lines = r.keys.map((k) => t(T[k], lang)).filter(Boolean);
    if (doc.fields.some((f) => f.key === "printed_interpretation" && /unconfirmed/i.test(f.value ?? ""))) lines.push(t(T.machine_note, lang));
    const nx = r.urgency === "today" ? T.next_today : r.urgency === "soon" ? T.next_soon : T.next_routine;
    const ug = r.urgency === "today" ? T.urgency_today : r.urgency === "soon" ? T.urgency_soon : T.urgency_routine;
    return { lines, quoted: [], specialist: r.flags.length ? t(T.specialist, lang) : null, next: t(nx, lang), urgency: t(ug, lang), outcome: { ...r } };
  }
  if (doc.type === "radiology") {
    const r = interpretRadiology(doc.sections, doc.title, doc.redFlags.matched.length > 0);
    const T = RAD.text;
    return { lines: r.keys.map((k) => t(T[k], lang)).filter(Boolean), quoted: r.impression, specialist: r.normal ? null : t(T[`specialist_${r.specialist}`] ?? T.specialist_general, lang), next: t(r.urgency === "routine" ? T.next_routine : T.next_soon, lang), urgency: t(T[`urgency_${r.urgency}`], lang), outcome: { ...r } };
  }
  const r = interpretNarrative(doc.type, doc.sections);
  const T = NAR.text;
  return { lines: r.keys.map((k) => t(T[k], lang)).filter(Boolean), quoted: r.quoted, specialist: null, next: null, urgency: t(r.urgency === "follow" ? T.urgency_follow : T.urgency_discuss, lang), outcome: { ...r } };
}
