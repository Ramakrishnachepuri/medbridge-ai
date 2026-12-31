// HttpClinical: the M2 clinical screens against the FastAPI API (/api/v2). Step-up re-verifies the
// authenticator code, which refreshes the session's MFA time on the server.
import type { HttpClient } from "../http";
import { httpStepUpEmail } from "../shell/stepUpEmail";
import { normalizeClinical, normalizeNote, normalizePatient, normalizeRecord } from "./shape";
import type { AskResult, Check, ClinicalApi, Dashboard, DoctorPatient, JoinInfo, Med, MyHours, Note, PatientClinical, PatientRecord, Rx, RxNotifyStatus, RxVerification, SharedGrant, Soap, TimelineItem, Transcript, VoiceSummaryItem } from "./types";

const e = encodeURIComponent;
export class HttpClinical implements ClinicalApi {
  readonly offline = false;
  constructor(private h: HttpClient) {}
  stepUpHint() {
    return null;
  }
  async stepUp(code: string) {
    await this.h.mfaVerify(code);
  }
  get stepUpEmail() {
    return httpStepUpEmail(this.h);
  }
  async recordingNotice(lang: string) {
    const r = await this.h.request<{ items: { purpose: string; title: string; body: string; ai_written: boolean }[] }>("GET", `/consent-notices?language=${e(lang)}`);
    return r.items.find((i) => i.purpose === "consult_recording") ?? { title: "", body: "", ai_written: false };
  }
  join(t: string, apptId: string) {
    return this.h.request<JoinInfo>("GET", `/appointments/${e(apptId)}/join`, undefined, t);
  }
  dashboard(t: string) {
    return this.h.request<Dashboard>("GET", "/doctor/dashboard", undefined, t);
  }
  myHours(t: string) {
    return this.h.request<MyHours>("GET", "/doctor/my-hours", undefined, t);
  }
  async patients(t: string, q = "") {
    const r = await this.h.request<{ items: DoctorPatient[] }>("GET", `/doctor/patients?q=${e(q)}`, undefined, t);
    return (Array.isArray(r.items) ? r.items : []).map(normalizePatient);
  }
  async record(t: string, pid: string) {
    return normalizeRecord(await this.h.request<PatientRecord>("GET", `/doctor/patients/${e(pid)}/record`, undefined, t));
  }
  // P5.V (6.9): the doctor routes exist only with SAAS_FLAG_VOICE_ASSISTANT on, which GET /auth/options reports (no 404 probe)
  async voiceSummaries(t: string, pid: string) {
    const o = await this.h.request<{ voice_assistant?: boolean }>("GET", "/auth/options").catch(() => null);
    if (o?.voice_assistant !== true) return null;
    const r = await this.h.request<{ items: VoiceSummaryItem[] }>("GET", `/doctor/patients/${e(pid)}/voice-summaries`, undefined, t);
    return Array.isArray(r.items) ? r.items : [];
  }
  // wire-ux (2.13): the library routes exist only with SAAS_FLAG_RECORDS_LIBRARY on, which GET /auth/options reports
  async sharedDocuments(t: string) {
    const o = await this.h.request<{ records_library?: boolean }>("GET", "/auth/options").catch(() => null);
    if (o?.records_library !== true) return null;
    const r = await this.h.request<{ items: SharedGrant[] }>("GET", "/doctor/shared-documents", undefined, t);
    return Array.isArray(r.items) ? r.items : [];
  }
  sharedDocumentContent(t: string, docId: string, download = false) {
    return this.h.file(`/documents/${e(docId)}/content${download ? "?download=1" : ""}`, t);
  }
  voiceSummary(t: string, pid: string, sid: string) {
    return this.h.request<{ id: string; text: string; summary_consent_at: string | null; language: string }>("GET", `/doctor/patients/${e(pid)}/voice-summaries/${e(sid)}`, undefined, t);
  }
  async openEncounter(t: string, pid: string, mode: string, appt?: string | null) {
    return (await this.h.request<{ id: string }>("POST", "/encounters", { patient_id: pid, mode, appointment_id: appt ?? null }, t)).id;
  }
  async closeEncounter(t: string, eid: string) {
    await this.h.request("POST", `/encounters/${e(eid)}/close`, undefined, t);
  }
  async recordingConsent(t: string, eid: string, language: string) {
    await this.h.request("POST", `/encounters/${e(eid)}/recording-consent`, { language, patient_said_yes: true }, t);
  }
  async withdrawRecording(t: string, eid: string) {
    await this.h.request("POST", `/encounters/${e(eid)}/recording-consent/withdraw`, undefined, t);
  }
  transcript(t: string, eid: string, script_id: string, source: string, audio_seconds: number) {
    return this.h.request<Transcript>("POST", `/encounters/${e(eid)}/transcript`, { script_id, source, audio_seconds }, t);
  }
  noteDraft(t: string, eid: string) {
    return this.h.request<Note>("POST", `/encounters/${e(eid)}/note-draft`, undefined, t).then(normalizeNote);
  }
  manualNote(t: string, eid: string, body: Soap) {
    return this.h.request<Note>("POST", `/encounters/${e(eid)}/notes`, body, t).then(normalizeNote);
  }
  saveNote(t: string, nid: string, body: Soap) {
    return this.h.request<Note>("PUT", `/notes/${e(nid)}`, body, t).then(normalizeNote);
  }
  approveNote(t: string, nid: string) {
    return this.h.request<Note>("POST", `/notes/${e(nid)}/approve`, undefined, t).then(normalizeNote);
  }
  amendNote(t: string, nid: string, body: Soap) {
    return this.h.request<Note>("POST", `/notes/${e(nid)}/amend`, body, t).then(normalizeNote);
  }
  async addCarePlan(t: string, eid: string, note_id: string, kind: string, title: string, due_on: string | null) {
    const r = await this.h.request<{ id: string; duplicate?: boolean }>("POST", `/encounters/${e(eid)}/care-plan`, { note_id, kind, title, due_on }, t);
    return Boolean(r.duplicate);
  }
  async removeCarePlan(t: string, id: string) {
    await this.h.request("DELETE", `/care-plan/${e(id)}`, undefined, t);
  }
  stepUpStatus(t: string) {
    return this.h.request<{ fresh: boolean; seconds_left: number }>("GET", "/doctor/step-up", undefined, t);
  }
  async addProblem(t: string, eid: string, description: string, code: string) {
    await this.h.request("POST", `/encounters/${e(eid)}/problems`, { description, code }, t);
  }
  async addVital(t: string, eid: string, kind: string, value: number) {
    await this.h.request("POST", `/encounters/${e(eid)}/vitals`, { kind, value }, t);
  }
  async attach(t: string, eid: string, report_id: string, note: string) {
    await this.h.request("POST", `/encounters/${e(eid)}/attachments`, { report_id, note }, t);
  }
  async catalog(t: string) {
    return (await this.h.request<{ items: Med[] }>("GET", "/medicine-catalog", undefined, t)).items;
  }
  createRx(t: string, encounter_id: string, diagnosis: string) {
    return this.h.request<Rx>("POST", "/prescriptions", { encounter_id, diagnosis }, t);
  }
  aiRx(t: string, eid: string) {
    return this.h.request<Rx>("POST", `/encounters/${e(eid)}/rx-draft`, undefined, t);
  }
  reviewRx(t: string, rid: string) {
    return this.h.request<Rx>("POST", `/prescriptions/${e(rid)}/review`, undefined, t);
  }
  updateRx(t: string, rid: string, diagnosis: string, advice: string) {
    return this.h.request<Rx>("PUT", `/prescriptions/${e(rid)}`, { diagnosis, advice }, t);
  }
  addItem(t: string, rid: string, item: { medicine_id: string; dose: string; frequency: string; days: number | null }) {
    return this.h.request<Rx>("POST", `/prescriptions/${e(rid)}/items`, item, t);
  }
  reviewItem(t: string, rid: string, iid: string, edits: { dose?: string; frequency?: string } = {}) {
    return this.h.request<Rx>("POST", `/prescriptions/${e(rid)}/items/${e(iid)}/review`, edits, t);
  }
  async checks(t: string, rid: string) {
    return (await this.h.request<{ items: Check[] }>("GET", `/prescriptions/${e(rid)}/checks`, undefined, t)).items;
  }
  approveRx(t: string, rid: string, acknowledge_checks: boolean) {
    return this.h.request<Rx>("POST", `/prescriptions/${e(rid)}/approve`, { acknowledge_checks }, t);
  }
  issueRx(t: string, rid: string, pdf_sha256: string, pdf_bytes: number) {
    return this.h.request<Rx>("POST", `/prescriptions/${e(rid)}/issue`, { pdf_sha256, pdf_bytes }, t);
  }
  async verifyRx(t: string, rid: string, hash: string) {
    return (await this.h.request<{ valid_in_demo: boolean }>("GET", `/verify/prescription/${e(rid)}?hash=${e(hash)}`, undefined, t)).valid_in_demo;
  }
  ask(t: string, question: string) {
    return this.h.request<AskResult>("POST", "/assistant/ask", { question }, t);
  }
  async patientClinical(t: string, pid: string) {
    return normalizeClinical(await this.h.request<PatientClinical>("GET", `/patients/${e(pid)}/clinical`, undefined, t));
  }
  async carePlanStatus(t: string, id: string, status: string) {
    await this.h.request("POST", `/care-plan/${e(id)}/status`, { status }, t);
  }
  async timeline(t: string, pid: string) {
    return (await this.h.request<{ items: TimelineItem[] }>("GET", `/patients/${e(pid)}/timeline`, undefined, t)).items;
  }
  // M10 track RX
  rxVerification(t: string, rid: string) {
    return this.h.request<RxVerification>("GET", `/prescriptions/${e(rid)}/verification`, undefined, t);
  }
  rxNotifyStatus(t: string, rid: string) {
    return this.h.request<RxNotifyStatus>("GET", `/prescriptions/${e(rid)}/notify-status`, undefined, t);
  }
  withdrawRx(t: string, rid: string, reason: string) {
    return this.h.request<Rx>("POST", `/prescriptions/${e(rid)}/withdraw`, { reason }, t);
  }
  replaceRx(t: string, rid: string) {
    return this.h.request<Rx>("POST", `/prescriptions/${e(rid)}/replace`, undefined, t);
  }
  redeemRxLink(t: string, token: string) {
    return this.h.request<{ prescription_id: string; patient_id: string }>("POST", "/rx-links/redeem", { token }, t);
  }
}
