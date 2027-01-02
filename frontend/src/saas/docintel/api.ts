// wire-docs: the client of doc_intel.py (SAAS_FLAG_DOCUMENT_ANALYSIS and SAAS_FLAG_MEDICINE_READS, both off by default
// and pinned off in production; each route answers 404 while its flag is off, so the screen asks GET /auth/options
// first and shows nothing that is not served). The text of a document is read on the person's device (the OCR slot's
// default adapter) and sent in the body, never in the address.
import type { HttpClient } from "../http";
import type { MedicineReadView } from "../patient/medReadLogic";

export interface Measurement {
  name: string;
  test_id?: string | null;
  value: number | null;
  value_text: string | null;
  unit?: string | null;
  range_text?: string | null;
  status: string;
  source_page?: number | null;
  source_line?: string | null;
  unclear_reason?: string | null;
}
export interface Change { name: string; unit: string; now: string; before: string; before_date: string | null; change: "higher" | "lower" | "same"; source_page?: number | null; source_line?: string | null }
export interface Abbrev { surface: string; term: string; meaning: Partial<Record<"en" | "te" | "hi", string>> }
export interface DocType { type: string; label: string; confidence: number; written_report: boolean; profile?: string | null }
export interface Credit { charged: number; refunded: boolean }

export interface ReportReading {
  id: string;
  document_id: string;
  kind: "report";
  status: "succeeded" | "incomplete" | "failed";
  failure_code?: string | null;
  type?: DocType | null;
  measurements?: Measurement[];
  unclear?: string[];
  uncertain_lines?: string[];
  figures?: string[];
  chart_note?: string;
  abbreviations?: Abbrev[];
  comparison?: Change[];
  compared_with?: number;
  urgency?: string | null;
  answers?: Record<string, { text?: string; items?: string[]; tier?: string; determinable?: boolean }> | null;
  answers_note?: string | null;
  confirmed_at?: string | null;
  credits?: Credit;
  /** WS6: the structured reading (spirometry, ECG, scan, discharge, pathology, other) and its explanation layers */
  docintel?: import("./medical/types").MedDoc | null;
  docintel_explain?: import("./medical/explain").Explanation | null;
}
export interface MedicineReading {
  id: string;
  document_id: string;
  kind: "prescription" | "medicine";
  status: "succeeded" | "incomplete" | "failed";
  failure_code?: string | null;
  read: MedicineReadView | null;
  original: { document_id: string; content: string };
  routed?: string;
  confirmed_at?: string | null;
  credits?: Credit;
}
export type Reading = ReportReading | MedicineReading;
export interface ReadRow { id: string; kind: "report" | "prescription" | "medicine"; status: string; doc_type: string | null; created_at: string; confirmed_at: string | null; unclear_count: number; urgency: string | null }
export interface ReadBody { pages: string[]; uncertain: string[]; engine: string; language: string; handwritten?: boolean }
export interface ConfirmAnswer { index: number; ticked: boolean; name: string; strength: string; instructions: string; times: string[]; confirmed_fields: string[] }
export interface Served { analysis: boolean; medicines: boolean }

export interface DocIntelApi {
  served(): Promise<Served>;
  analyse(docId: string, body: ReadBody, key: string): Promise<Reading>;
  readMedicines(docId: string, body: ReadBody, key: string): Promise<MedicineReading>;
  report(id: string, lang: string): Promise<Reading>;
  medicines(id: string): Promise<MedicineReading>;
  confirmReport(id: string): Promise<unknown>;
  confirmMedicines(id: string, answers: ConfirmAnswer[]): Promise<{ count: number }>;
  reads(docId: string): Promise<ReadRow[]>;
}

const e = encodeURIComponent;

export class HttpDocIntel implements DocIntelApi {
  private on?: Promise<Served>;
  constructor(private h: HttpClient) {}
  served() {
    this.on ??= this.h.request<{ document_analysis?: boolean; medicine_reads?: boolean; records_library?: boolean }>("GET", "/auth/options").then(
      (o) => ({ analysis: o?.document_analysis === true, medicines: o?.medicine_reads === true && o?.records_library === true }),
      () => ({ analysis: false, medicines: false }),
    );
    return this.on;
  }
  analyse(docId: string, body: ReadBody, key: string) {
    return this.h.requestWith<Reading>("POST", `/documents/${e(docId)}/analyses`, body, { "Idempotency-Key": key });
  }
  readMedicines(docId: string, body: ReadBody, key: string) {
    return this.h.requestWith<MedicineReading>("POST", `/documents/${e(docId)}/medicine-reads`, body, { "Idempotency-Key": key });
  }
  report(id: string, lang: string) {
    return this.h.requestWith<Reading>("GET", `/analyses/${e(id)}?lang=${e(lang)}`);
  }
  medicines(id: string) {
    return this.h.requestWith<MedicineReading>("GET", `/medicine-reads/${e(id)}`);
  }
  confirmReport(id: string) {
    return this.h.requestWith("POST", `/analyses/${e(id)}/confirm`);
  }
  confirmMedicines(id: string, answers: ConfirmAnswer[]) {
    return this.h.requestWith<{ count: number }>("POST", `/medicine-reads/${e(id)}/confirm`, { answers });
  }
  async reads(docId: string) {
    return (await this.h.requestWith<{ items: ReadRow[] }>("GET", `/documents/${e(docId)}/reads`)).items;
  }
}
