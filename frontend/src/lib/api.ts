import type { AssistantAnswer, Backend, Dashboard, DoctorResult, Health, Lang, LabValue, MedicinesResult, ReportAnalysis, Timeline } from "./types";

export const SUGGESTIONS = [
  "What does HbA1c measure?",
  "What is LDL cholesterol and why is it called bad?",
  "What does a TSH test check?",
  "What does eGFR tell me about my kidneys?",
  "How should I prepare for a cholesterol test?",
  "What is ferritin?",
];

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (typeof body.detail === "string") detail = body.detail;
      else if (Array.isArray(body.detail)) detail = body.detail.map((d: { msg: string }) => d.msg).join("; ");
    } catch {
      /* not JSON */
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

const post = <T,>(url: string, body: unknown) =>
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => json<T>(r));

/** Talks to the FastAPI backend. Files are sent for processing and are not stored by the server. */
export class ApiBackend implements Backend {
  mode = "api" as const;
  constructor(private base = "") {}
  health() {
    return fetch(`${this.base}/api/health`).then((r) => json<Health>(r));
  }
  ask(question: string, lang: Lang, report?: LabValue[] | null) {
    return post<AssistantAnswer>(`${this.base}/api/ask`, { question, lang, report_context: report ?? null });
  }
  suggestions() {
    return SUGGESTIONS;
  }
  analyzeFile(file: File, lang: Lang) {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("lang", lang);
    return fetch(`${this.base}/api/reports/analyze`, { method: "POST", body: fd }).then((r) => json<ReportAnalysis>(r));
  }
  samples() {
    return fetch(`${this.base}/api/samples`).then((r) => json<{ name: string; kb: number }[]>(r));
  }
  async sampleFile(name: string) {
    const r = await fetch(`${this.base}/api/samples/${name}`);
    if (!r.ok) throw new Error(`Could not load ${name}`);
    return new File([await r.blob()], name, { type: name.endsWith(".png") ? "image/png" : "application/pdf" });
  }
  medicines(names: string[], lang: Lang) {
    return post<MedicinesResult>(`${this.base}/api/medicines`, { names, lang });
  }
  family() {
    return fetch(`${this.base}/api/family`).then((r) => json<Dashboard>(r));
  }
  timeline(memberId: string) {
    return fetch(`${this.base}/api/family/${memberId}/timeline`).then((r) => json<Timeline>(r));
  }
  doctorQuestions(req: { values?: LabValue[]; medicines?: string[]; member_id?: string; lang: Lang }) {
    return post<DoctorResult>(`${this.base}/api/doctor-questions`, req);
  }
}
