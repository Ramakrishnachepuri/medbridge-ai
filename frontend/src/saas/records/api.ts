// P5.L My Health Records library: the client of records.py (flag SAAS_FLAG_RECORDS_LIBRARY; every route answers 404
// while it is off, so the screens show the library only when GET /patient/{pid}/storage answers). Titles, hospital
// and doctor names and search words travel in headers or bodies, never in the address, so no access log holds them.
import { type DocIntelApi, HttpDocIntel } from "../docintel/api";
import type { HttpClient } from "../http";
import { b64url } from "./logic";

export type FolderKey =
  | "medical_reports"
  | "handwritten_prescriptions"
  | "printed_prescriptions"
  | "medicine_photos"
  | "discharge_summaries"
  | "consultation_notes"
  | "referral_letters"
  | "other";

export interface RecFolder {
  id: string;
  kind: "system" | "custom";
  system_key: FolderKey | null;
  name: string;
  sort: number;
  /** null for a family member who may only add (no view_reports) */
  count: number | null;
}

export interface RecDoc {
  id: string;
  patient_id: string;
  folder_id: string | null;
  folder_key: FolderKey | null;
  kind: string;
  source_kind: string;
  mime: "application/pdf" | "image/jpeg" | "image/png";
  bytes: number;
  page_count: number | null;
  doc_date: string | null;
  uploaded_at: string;
  updated_at: string | null;
  deleted_at: string | null;
  purge_after?: string | null;
  scan_status: "clean" | "quarantine";
  scan_reason: string | null;
  title: string;
  hospital: string;
  doctor: string;
  uploaded_by_me?: boolean;
  legal_hold?: boolean;
  retention_until?: string | null;
  held?: boolean;
  previous?: { id: string; doc_date: string | null; uploaded_at: string }[] | null;
}

export interface RecStorage {
  used: number;
  limit: number;
  file_limit: number;
  percent: number;
  files: number;
  in_bin: number;
  held: number;
}

export interface RecTimelineItem {
  type: "document" | "report" | "prescription";
  id: string;
  date: string;
  folder_key?: FolderKey | null;
  title?: string;
  lab_name?: string | null;
  status?: string;
  scan_status?: string;
}

export interface RecShare {
  grant_id: string;
  doctor_name: string;
  clinic: string;
  files: number;
  document_ids: string[];
  valid_until: string;
  status: string;
}

export interface UploadMeta {
  title?: string;
  folder?: FolderKey | "";
  folder_id?: string;
  doc_date?: string;
  hospital?: string;
  doctor?: string;
  source_kind?: string;
  module?: string;
  keep_duplicate?: boolean;
  via?: "web" | "android" | "ios" | "tablet" | "api";
}

export interface DocPatch {
  title?: string;
  folder_id?: string;
  doc_date?: string;
  clear_date?: boolean;
  hospital?: string;
  doctor?: string;
  source_kind?: string;
}

export interface ListQuery {
  folder?: string;
  sort?: "date_desc" | "date_asc" | "uploaded_desc" | "title";
  bin?: boolean;
  q?: string;
  from?: string;
  to?: string;
}

export interface RecordsApi {
  storage(pid: string): Promise<RecStorage>;
  folders(pid: string): Promise<RecFolder[]>;
  addFolder(pid: string, name: string, key: string): Promise<{ id: string }>;
  renameFolder(pid: string, fid: string, name: string): Promise<unknown>;
  removeFolder(pid: string, fid: string): Promise<{ ok: boolean; moved: number }>;
  list(pid: string, q?: ListQuery): Promise<{ items: RecDoc[]; total: number }>;
  timeline(pid: string): Promise<RecTimelineItem[]>;
  shares(pid: string): Promise<RecShare[]>;
  get(docId: string): Promise<RecDoc>;
  content(docId: string, download?: boolean): Promise<Blob>;
  upload(pid: string, bytes: ArrayBuffer, mime: string, meta: UploadMeta, key: string): Promise<RecDoc>;
  update(docId: string, patch: DocPatch): Promise<RecDoc>;
  toBin(docId: string): Promise<unknown>;
  purge(docId: string): Promise<unknown>;
  restore(docId: string): Promise<RecDoc>;
  share(pid: string, documentIds: string[], doctorId: string, days: number, language: string, key: string): Promise<{ grant_id: string; valid_until: string; files: number }>;
  revokeShare(grantId: string): Promise<void>;
  /** wire-docs: reading a stored record (served only with SAAS_FLAG_DOCUMENT_ANALYSIS or SAAS_FLAG_MEDICINE_READS) */
  intel?: DocIntelApi;
}

const e = encodeURIComponent;

export class HttpRecords implements RecordsApi {
  private on?: Promise<boolean>;
  readonly intel: DocIntelApi;
  constructor(private h: HttpClient) {
    this.intel = new HttpDocIntel(h);
  }
  /** GET /auth/options says whether the library is served at all (records_library), asked once per client, so a
   *  server with the flag off is never asked for /storage: its 404 would show as a console error in the browser. */
  private served(): Promise<boolean> {
    this.on ??= this.h.request<{ records_library?: boolean }>("GET", "/auth/options").then(
      (o) => o?.records_library === true,
      () => false,
    );
    return this.on;
  }
  async storage(pid: string) {
    if (!(await this.served())) throw Object.assign(new Error("not served"), { status: 404, code: "not_found" });
    return this.h.requestWith<RecStorage>("GET", `/patient/${e(pid)}/storage`);
  }
  async folders(pid: string) {
    return (await this.h.requestWith<{ items: RecFolder[] }>("GET", `/patient/${e(pid)}/folders`)).items;
  }
  addFolder(pid: string, name: string, key: string) {
    return this.h.requestWith<{ id: string }>("POST", `/patient/${e(pid)}/folders`, { name }, { "Idempotency-Key": key });
  }
  renameFolder(pid: string, fid: string, name: string) {
    return this.h.requestWith("PATCH", `/patient/${e(pid)}/folders/${e(fid)}`, { name });
  }
  removeFolder(pid: string, fid: string) {
    return this.h.requestWith<{ ok: boolean; moved: number }>("DELETE", `/patient/${e(pid)}/folders/${e(fid)}`);
  }
  list(pid: string, q: ListQuery = {}) {
    const ps = new URLSearchParams();
    if (q.folder) ps.set("folder", q.folder);
    if (q.sort) ps.set("sort", q.sort);
    if (q.bin) ps.set("bin", "1");
    if (q.from) ps.set("from", q.from);
    if (q.to) ps.set("to", q.to);
    const qs = ps.toString();
    // the search words go in a header (base64url), never in the address
    const headers: Record<string, string> = q.q && q.q.trim() ? { "X-MB-Query": b64url(q.q.trim()) } : {};
    return this.h.requestWith<{ items: RecDoc[]; total: number }>("GET", `/patient/${e(pid)}/documents${qs ? `?${qs}` : ""}`, undefined, headers);
  }
  async timeline(pid: string) {
    return (await this.h.requestWith<{ items: RecTimelineItem[] }>("GET", `/patient/${e(pid)}/documents?view=timeline`)).items;
  }
  async shares(pid: string) {
    return (await this.h.requestWith<{ items: RecShare[] }>("GET", `/patient/${e(pid)}/documents?view=shares`)).items;
  }
  get(docId: string) {
    return this.h.requestWith<RecDoc>("GET", `/documents/${e(docId)}`);
  }
  content(docId: string, download = false) {
    return this.h.file(`/documents/${e(docId)}/content${download ? "?download=1" : ""}`);
  }
  upload(pid: string, bytes: ArrayBuffer, mime: string, meta: UploadMeta, key: string) {
    const blob = new Blob([bytes], { type: mime });
    return this.h.upload<RecDoc>(`/patient/${e(pid)}/documents`, blob, mime, false, bytes, { "X-MB-Meta": b64url(JSON.stringify(meta)), "Idempotency-Key": key });
  }
  update(docId: string, patch: DocPatch) {
    return this.h.requestWith<RecDoc>("PATCH", `/documents/${e(docId)}`, patch);
  }
  toBin(docId: string) {
    return this.h.requestWith("DELETE", `/documents/${e(docId)}`);
  }
  purge(docId: string) {
    return this.h.requestWith("DELETE", `/documents/${e(docId)}?permanent=1`);
  }
  restore(docId: string) {
    return this.h.requestWith<RecDoc>("POST", `/documents/${e(docId)}/restore`);
  }
  share(pid: string, documentIds: string[], doctorId: string, days: number, language: string, key: string) {
    return this.h.requestWith<{ grant_id: string; valid_until: string; files: number }>(
      "POST",
      "/documents/share",
      { patient_id: pid, document_ids: documentIds, doctor_id: doctorId, days, consent: true, language },
      { "Idempotency-Key": key },
    );
  }
  async revokeShare(grantId: string) {
    await this.h.requestWith("POST", `/patient/grants/${e(grantId)}/revoke`);
  }
}
