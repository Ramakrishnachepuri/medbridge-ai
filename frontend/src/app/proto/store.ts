// State of the v2 prototype's simulated commercial workflow (appointments, test payments,
// prescriptions, the mock inbox, simulated messages, the audit log). It is all SYNTHETIC and lives
// only in this browser's localStorage, kept apart for personal and demo mode. Nothing here is
// sent anywhere. Real records (people, reports, medicines) stay in IndexedDB as before.
import { useSyncExternalStore } from "react";
import { safeLocal } from "../lib/safeStorage";
import { addDays, DOCTORS, doctorById, istToday, TEST_AMOUNT_INR, type Mode } from "./doctors";
import { connectSinks, providers, type OutgoingEmail, type OutgoingMessage, type SentReceipt } from "./providers";

export type VerifyState = "pending" | "verified" | "rejected";
export type Role = "patient" | "doctor" | "family" | "admin";
/** Simulated roles (no sign-in in the prototype). Chosen from the account menu or a dashboard. */
export const ROLES: { id: Role; label: string }[] = [
  { id: "patient", label: "Patient" },
  { id: "doctor", label: "Doctor" },
  { id: "family", label: "Family" },
  { id: "admin", label: "Admin" },
];
export type ApptStatus = "pending_payment" | "confirmed" | "in_consult" | "completed" | "rx_sent" | "cancelled";
export type Appt = { id: string; doctorId: string; profileId: string | null; patientName: string; date: string; time: string; mode: Mode; fee: number; status: ApptStatus; paymentId: string | null; meetUrl: string | null; followUpOf: string | null; reason: string; notes: string; rxId: string | null; createdAt: string };
export type Payment = { id: string; orderId: string; apptId: string; amount: number; method: string; status: "captured" | "failed"; provider: string; at: string };
export type RxMed = { name: string; strength: string; times: string[]; days: number; instructions: string };
export type Rx = { id: string; apptId: string; doctorId: string; profileId: string | null; patientName: string; meds: RxMed[]; advice: string; diagnosis: string; followUpDays: number; signedBy: string; signatureImage: string | null; signedAt: string; hash: string; token: string; otp: string; unlocked: boolean; remindersCreated: number };
export type Mail = OutgoingEmail & SentReceipt & { read: boolean };
export type Msg = OutgoingMessage & SentReceipt;
export type Notif = { id: string; text: string; at: string; read: boolean; link: string | null };
export type Audit = { id: string; at: string; actor: string; action: string; detail: string };
export type ProtoState = {
  appts: Appt[];
  payments: Payment[];
  rxs: Rx[];
  mails: Mail[];
  msgs: Msg[];
  notifs: Notif[];
  audit: Audit[];
  verification: Record<string, VerifyState>;
  role: Role;
  doctorAs: string;
  viewerTz: string;
  currency: "INR" | "USD";
  /** Family members marked as living in India (NRI view), with their city. */
  parentsInIndia: Record<string, string>;
};

const blank = (): ProtoState => ({
  appts: [],
  payments: [],
  rxs: [],
  mails: [],
  msgs: [],
  notifs: [],
  audit: [],
  // Every profile starts "pending" (a private draft, pending verification). The Admin dashboard can
  // mark one verified or hide it; both are simulated workflow steps, not real checks.
  verification: Object.fromEntries(DOCTORS.map((d) => [d.id, "pending"])),
  role: "patient",
  doctorAs: DOCTORS[0].id,
  viewerTz: "America/Chicago",
  currency: "INR",
  parentsInIndia: {},
});

let ns = "personal";
const key = () => `mb.proto.v2.${ns}`;
let cache: ProtoState | null = null;
const listeners = new Set<() => void>();

function load(): ProtoState {
  if (cache) return cache;
  try {
    const raw = safeLocal.getItem(key());
    cache = raw ? onlyListedDoctors({ ...blank(), ...(JSON.parse(raw) as Partial<ProtoState>) }) : blank();
  } catch {
    cache = blank();
  }
  return cache;
}
/** Drops simulated records saved by an earlier build for doctors no longer in the directory. */
function onlyListedDoctors(s: ProtoState): ProtoState {
  const known = (id: string) => !!doctorById(id);
  const appts = s.appts.filter((a) => known(a.doctorId));
  const ids = new Set(appts.map((a) => a.id));
  return {
    ...s,
    appts,
    payments: s.payments.filter((p) => ids.has(p.apptId)),
    rxs: s.rxs.filter((r) => known(r.doctorId) && ids.has(r.apptId)),
    // any other saved value (for example "owner" from an earlier build) reads "pending" again
    verification: Object.fromEntries(DOCTORS.map((d) => [d.id, s.verification?.[d.id] === "verified" || s.verification?.[d.id] === "rejected" ? s.verification[d.id] : "pending"])),
    doctorAs: known(s.doctorAs) ? s.doctorAs : DOCTORS[0].id,
  };
}
function save(next: ProtoState) {
  cache = next;
  safeLocal.setItem(key(), JSON.stringify(next)); // memory only when storage is blocked
  listeners.forEach((l) => l());
}
/** Called while App renders (personal or demo mode). Silent: the whole tree re-renders anyway. */
export function setProtoNamespace(n: string) {
  if (n === ns) return;
  ns = n;
  cache = null;
}
export function getProto(): ProtoState {
  return load();
}
export function update(fn: (s: ProtoState) => ProtoState) {
  save(fn(load()));
}
export function resetProto() {
  save(blank());
}
export function useProto(): ProtoState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    load,
    load,
  );
}

export const uid = (p: string) => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const now = () => new Date().toISOString();

export function audit(actor: string, action: string, detail: string) {
  update((s) => ({ ...s, audit: [{ id: uid("au"), at: now(), actor, action, detail }, ...s.audit].slice(0, 300) }));
}
export function notify(text: string, link: string | null = null) {
  update((s) => ({ ...s, notifs: [{ id: uid("n"), text, at: now(), read: false, link }, ...s.notifs].slice(0, 100) }));
}

// The mock email and messaging providers deliver into this store (the in-app inbox / message log).
connectSinks(
  (m) => update((s) => ({ ...s, mails: [{ ...m, read: false }, ...s.mails] })),
  (m) => update((s) => ({ ...s, msgs: [m, ...s.msgs] })),
);

export const emailFor = (name: string) => `${name.toLowerCase().replace(/[^a-z]+/g, ".").replace(/^\.|\.$/g, "") || "patient"}@example.test`;
export const isVerified = (s: ProtoState, id: string) => s.verification[id] === "verified";
/** Profiles are listed unless the Admin dashboard hid them (rejected). */
export const isListed = (s: ProtoState, id: string) => s.verification[id] !== "rejected";
/** What the Admin dashboard shows for each state. */
export const VERIFY_LABEL: Record<VerifyState, string> = { pending: "Pending verification", verified: "Verified (simulated)", rejected: "Hidden (simulated)" };
export const apptById = (s: ProtoState, id: string) => s.appts.find((a) => a.id === id);
export const isTaken = (s: ProtoState, doctorId: string, date: string, time: string) => s.appts.some((a) => a.doctorId === doctorId && a.date === date && a.time === time && a.status !== "cancelled");

export function book(input: { doctorId: string; profileId: string | null; patientName: string; date: string; time: string; mode: Mode; reason: string; followUpOf?: string | null }): Appt {
  const d = doctorById(input.doctorId)!;
  const follow = !!input.followUpOf;
  const a: Appt = { id: uid("ap"), doctorId: d.id, profileId: input.profileId, patientName: input.patientName, date: input.date, time: input.time, mode: input.mode, fee: follow ? 0 : TEST_AMOUNT_INR, status: follow ? "confirmed" : "pending_payment", paymentId: null, meetUrl: null, followUpOf: input.followUpOf ?? null, reason: input.reason, notes: "", rxId: null, createdAt: now() };
  update((s) => ({ ...s, appts: [a, ...s.appts] }));
  audit("patient", follow ? "follow-up booked" : "appointment held", `${a.id} with ${d.name} on ${a.date} ${a.time} IST (${a.mode})`);
  if (follow) void confirmAppt(a.id);
  return a;
}

async function confirmAppt(id: string) {
  const a = apptById(getProto(), id);
  if (!a) return;
  const d = doctorById(a.doctorId)!;
  let meetUrl: string | null = null;
  if (a.mode === "video") meetUrl = (await providers.video().createRoom(a.id)).url;
  update((s) => ({ ...s, appts: s.appts.map((x) => (x.id === id ? { ...x, status: "confirmed", meetUrl } : x)) }));
  notify(`Appointment confirmed with ${d.name} on ${a.date} at ${a.time} IST.`, `/consult/visit/${id}`);
  await providers.email().send({ to: emailFor(a.patientName), subject: `Appointment confirmed: ${d.name}, ${a.date} ${a.time} IST`, body: `Your ${a.mode === "video" ? "video" : "in-person"} consultation with ${d.name} (prototype) is confirmed for ${a.date} at ${a.time} IST (sample slot).${meetUrl ? ` Video link (placeholder): ${meetUrl}` : ""}\n\nThis is a simulated email from the MedBridge AI prototype. Nothing was sent.`, link: `/consult/visit/${id}` });
}

export async function pay(apptId: string, method: string, outcome: "success" | "failure"): Promise<{ ok: boolean; reason?: string }> {
  const a = apptById(getProto(), apptId);
  if (!a) return { ok: false, reason: "Appointment not found" };
  const p = providers.payment();
  const order = await p.createOrder(a.fee, `Consultation ${a.id}`);
  const r = await p.capture(order, method, outcome);
  const rec: Payment = { id: r.ok ? r.paymentId : uid("pay_test_failed"), orderId: order.orderId, apptId, amount: a.fee, method, status: r.ok ? "captured" : "failed", provider: p.name, at: now() };
  update((s) => ({ ...s, payments: [rec, ...s.payments], appts: s.appts.map((x) => (x.id === apptId && r.ok ? { ...x, paymentId: rec.id } : x)) }));
  audit("patient", r.ok ? "test payment captured" : "test payment failed", `${rec.id} test amount ₹${a.fee} via ${method} (mock provider, test mode)`);
  if (!r.ok) return { ok: false, reason: r.reason };
  await confirmAppt(apptId);
  return { ok: true };
}

export function setApptStatus(id: string, status: ApptStatus, actor: string, extra: Partial<Appt> = {}) {
  update((s) => ({ ...s, appts: s.appts.map((x) => (x.id === id ? { ...x, ...extra, status } : x)) }));
  audit(actor, `appointment ${status.replace("_", " ")}`, id);
}

async function sha256(text: string): Promise<string> {
  try {
    if (globalThis.crypto?.subtle) {
      const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
      return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
    }
  } catch {
    /* fall through */
  }
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return `fnv1a-${h.toString(16)}`;
}

export async function signAndSend(input: { apptId: string; meds: RxMed[]; advice: string; diagnosis: string; followUpDays: number; signedBy: string; signatureImage: string | null; familyTo: string | null }): Promise<Rx> {
  const a = apptById(getProto(), input.apptId)!;
  const d = doctorById(a.doctorId)!;
  const signedAt = now();
  const body = JSON.stringify({ appt: a.id, doctor: d.id, patient: a.patientName, meds: input.meds, advice: input.advice, diagnosis: input.diagnosis, signedAt });
  const rx: Rx = { id: uid("rx"), apptId: a.id, doctorId: d.id, profileId: a.profileId, patientName: a.patientName, meds: input.meds, advice: input.advice, diagnosis: input.diagnosis, followUpDays: input.followUpDays, signedBy: input.signedBy, signatureImage: input.signatureImage, signedAt, hash: await sha256(body), token: Math.random().toString(36).slice(2, 12), otp: String(100000 + Math.floor(Math.random() * 900000)), unlocked: false, remindersCreated: 0 };
  update((s) => ({ ...s, rxs: [rx, ...s.rxs], appts: s.appts.map((x) => (x.id === a.id ? { ...x, status: "rx_sent", rxId: rx.id } : x)) }));
  audit(`doctor:${d.id}`, "e-prescription signed", `${rx.id} for ${a.patientName}, sha256 ${rx.hash.slice(0, 12)}…`);
  await providers.email().send({ to: emailFor(a.patientName), subject: `Your prescription from ${d.name} is ready`, body: `${d.name} (prototype) has signed your prescription after your consultation on ${a.date}.\n\nOpen it with the secure link below. You will be asked for a one-time code sent to your phone.\n\nThis is a simulated email from the MedBridge AI prototype. Nothing was sent.`, link: `/rx/${rx.id}?t=${rx.token}` });
  await providers.messaging().send({ channel: "sms", to: "+91 90000 00000 (synthetic)", text: `MedBridge: your one-time code is ${rx.otp}. Do not share it. (simulated SMS)` });
  if (input.familyTo) await providers.messaging().send({ channel: "whatsapp", to: input.familyTo, text: `Update for ${a.patientName}: consultation with ${d.name} done, prescription signed (${input.meds.length} medicine${input.meds.length === 1 ? "" : "s"}). Follow-up in ${input.followUpDays} days. (simulated WhatsApp)` });
  notify(`New prescription from ${d.name}. Check your inbox.`, "/inbox");
  audit("system", "prescription email sent (simulated)", `${rx.id} to ${emailFor(a.patientName)}`);
  return rx;
}

export function markRx(id: string, patch: Partial<Rx>) {
  update((s) => ({ ...s, rxs: s.rxs.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
}

/** Dates the follow-up calendar offers: around the doctor's follow-up advice. */
export function followUpTarget(rx: Rx): string {
  return addDays(istToday(), Math.max(1, rx.followUpDays));
}
