// Message a Doctor (migration 0062, backend medbridge/saas/messaging.py): the web app's client for the messaging
// routes and the reschedule route. Built only when the server says messaging is on (workspace "features"), so no
// request is made to a server without it.
import type { Appointment, Slot } from "../patient/types";

export type Side = "patient" | "family" | "doctor";
export type Label = "patient" | "family" | "doctor_reply";

export interface MsgDoctor {
  id: string;
  display_name: string;
  specialties: string[];
  languages: string[];
  organisation: string;
  reply_days: number | null;
  label: string;
  cities: string[];
}
export interface MsgPerson {
  patient_id: string;
  name: string;
  age: number | null;
  sex: string | null;
  language: string;
}
export interface MsgThread {
  id: string;
  patient_id: string;
  doctor_id: string;
  doctor_name: string;
  specialties: string[];
  organisation: string;
  reply_days: number | null;
  accepts_messages: boolean;
  status: "open" | "closed" | "blocked";
  blocked_by: "patient" | "doctor" | null;
  reported: boolean;
  last_message_at: string | null;
  unread: number;
  price_cents: number;
  started_as: "patient" | "family";
  created_at: string;
  side: Side;
  existing?: boolean;
  person?: MsgPerson;
}
export interface MsgMessage {
  id: string;
  sender_role: "patient" | "family" | "doctor";
  label: Label;
  mine: boolean;
  text: string;
  document_ids: string[] | null;
  created_at: string;
  read_at: string | null;
}
export interface MsgDocument {
  id: string;
  title: string;
  mime: string;
  doc_date: string | null;
  folder_key: string | null;
  available: boolean;
}
export interface MsgThreadFull extends MsgThread {
  messages: MsgMessage[];
  documents: MsgDocument[];
  visits?: Appointment[];
  can_book?: boolean;
  can_share?: boolean;
}
export interface MsgSettings {
  doctor_id: string;
  accepts_messages: boolean;
  reply_days: number | null;
  verified: boolean;
}
export interface SendIn {
  text: string;
  document_ids?: string[];
  share_days?: number;
  consent?: boolean;
  emergency_ack?: boolean;
  language: string;
}
export interface LibraryFile {
  id: string;
  title: string;
  folder_key: string | null;
  doc_date: string | null;
  mime: string;
  scan_status: string;
}

/** The part of the HTTP client this module uses (HttpClient.request and HttpClient.send). */
export interface Transport {
  request<T>(method: string, path: string, body?: unknown, tenantId?: string): Promise<T>;
  send<T>(method: string, path: string, body: unknown, tenantId: string, headers: Record<string, string>): Promise<T>;
}

const e = encodeURIComponent;

export function newKey(): string {
  const c = globalThis.crypto as Crypto | undefined;
  return c?.randomUUID ? c.randomUUID() : `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

export class MessagingApi {
  constructor(private t: Transport, private tenant: string) {}
  doctors(specialty = "", language = "") {
    const q = new URLSearchParams();
    if (specialty) q.set("specialty", specialty);
    if (language) q.set("language", language);
    const s = q.toString();
    return this.t.request<{ items: MsgDoctor[]; free: boolean; price_cents: number }>("GET", `/messaging/doctors${s ? `?${s}` : ""}`, undefined, this.tenant);
  }
  open(patientId: string, doctorId: string) {
    return this.t.request<MsgThread>("POST", "/threads", { patient_id: patientId, doctor_id: doctorId }, this.tenant);
  }
  threads(patientId: string) {
    return this.t.request<{ items: MsgThread[]; unread: number }>("GET", `/threads?patient_id=${e(patientId)}`, undefined, this.tenant);
  }
  inbox() {
    return this.t.request<{ items: MsgThread[]; unread: number; settings: MsgSettings }>("GET", "/threads", undefined, this.tenant);
  }
  thread(id: string) {
    return this.t.request<MsgThreadFull>("GET", `/threads/${e(id)}`, undefined, this.tenant);
  }
  send(id: string, body: SendIn, key: string) {
    return this.t.send<MsgMessage & { email_queued: boolean; replayed?: boolean }>("POST", `/threads/${e(id)}/messages`, body, this.tenant, { "Idempotency-Key": key });
  }
  read(id: string) {
    return this.t.request<{ ok: boolean; read: number }>("POST", `/threads/${e(id)}/read`, undefined, this.tenant);
  }
  report(id: string, reason: string, block: boolean) {
    return this.t.request<MsgThread>("POST", `/threads/${e(id)}/report`, { reason, block }, this.tenant);
  }
  settings(p: { accepts_messages?: boolean; reply_days?: number; clear_reply_days?: boolean }) {
    return this.t.request<MsgSettings>("PATCH", "/doctor/messaging-settings", p, this.tenant);
  }
  /** The person's library files (P5.L), for sharing in a conversation. A server without the library answers 404. */
  async library(patientId: string): Promise<LibraryFile[]> {
    return (await this.t.request<{ items: LibraryFile[] }>("GET", `/patient/${e(patientId)}/documents`, undefined, this.tenant)).items;
  }
  async slots(doctorId: string): Promise<Slot[]> {
    return (await this.t.request<{ items: Slot[] }>("GET", `/directory/doctors/${e(doctorId)}/slots?days=30`, undefined, this.tenant)).items;
  }
  reschedule(apptId: string, slotId: string, language: string, key: string) {
    return this.t.send<Appointment & { rescheduled_from: string }>("POST", `/patient/appointments/${e(apptId)}/reschedule`, { slot_id: slotId, consent: true, language }, this.tenant, { "Idempotency-Key": key });
  }
}

/** A messaging client for this client and tenant, or undefined when the client cannot make HTTP calls (demo). */
export function messagingFor(client: unknown, tenant: string): MessagingApi | undefined {
  const t = client as Partial<Transport> | null;
  return t && typeof t.request === "function" && typeof t.send === "function" ? new MessagingApi(t as Transport, tenant) : undefined;
}

/** The server error shape (HttpClient throws an Error carrying status, code and the server's JSON). */
export function errInfo(err: unknown): { status: number; code: string; message: string; data: Record<string, unknown> } {
  const x = err as { status?: number; code?: string; error?: string; message?: string; data?: Record<string, unknown>; body?: Record<string, unknown> } | null;
  const data = (x?.data ?? x?.body ?? {}) as Record<string, unknown>;
  return { status: Number(x?.status ?? 0), code: String(x?.code ?? x?.error ?? data.error ?? ""), message: String(x?.message ?? data.message ?? ""), data };
}
