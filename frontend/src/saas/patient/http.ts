// HttpPatient: the M5 Patient and Family screens against the FastAPI API (/api/v2/patient, /family, /directory).
import type { HttpClient } from "../http";
import { HttpRecords } from "../records/api";
import type { AccessHistory, Appointment, ConnectedHistory, AskAnswer, AskOpts, BookIn, EmergencyNumbers, ConsentRow, Directory, FamilyLink, Grant, Lang, PatientApi, PatientHome, Person, Profile, Records, ReportIn, RxEmailPref, Slot, ValueFix } from "./types";
import type { WdCard, WdOptions, WdRequest } from "./whichDoctor/types";
import type { VaFinish, VaOptions, VaState, VaSummary, VaTurn, VaTurnIn } from "./voiceAssistant/types";

const e = encodeURIComponent;
const PLATFORM = "00000000-0000-0000-0000-000000000001";
type Items<T> = { items: T[] };

export class HttpPatient implements PatientApi {
  readonly offline = false;
  /** P5.L My Health Records library (404 on every route while the flag is off) */
  readonly library: HttpRecords;
  constructor(private h: HttpClient) {
    this.library = new HttpRecords(h);
  }
  // P5.5 connected history: shown only while the server turns it on (GET /auth/options connected_history)
  readonly history = {
    available: async () => {
      const o = await this.h.request<{ connected_history?: boolean }>("GET", "/auth/options").catch(() => null);
      return o?.connected_history === true;
    },
    get: (pid: string) => this.h.request<ConnectedHistory>("GET", `/patient/${e(pid)}/history`),
  };
  // M10 track RX: prescription email consent (owner only; turning it on or off asks "Confirm it is you" when needed)
  rxEmail(pid: string) {
    return this.h.request<RxEmailPref>("GET", `/patient/${encodeURIComponent(pid)}/rx-email`);
  }
  setRxEmail(pid: string, on: boolean, language: string) {
    return this.h.request<RxEmailPref>("PUT", `/patient/${encodeURIComponent(pid)}/rx-email`, { on, language });
  }
  async profiles() {
    return (await this.h.request<Items<Profile>>("GET", "/patient/profiles")).items;
  }
  home(pid: string) {
    return this.h.request<PatientHome>("GET", `/patient/${e(pid)}/home`);
  }
  records(pid: string) {
    return this.h.request<Records>("GET", `/patient/${e(pid)}/records`);
  }
  addReport(pid: string, r: ReportIn) {
    return this.h.request<{ id: string; values: number }>("POST", `/patient/${e(pid)}/reports`, r);
  }
  correctValue(vid: string, v: ValueFix) {
    return this.h.request<{ id: string; flag: string; changed: string[] }>("POST", `/patient/values/${e(vid)}/correct`, v);
  }
  async deleteReport(rid: string) {
    await this.h.request("POST", `/patient/reports/${e(rid)}/delete`);
  }
  addMedicine(pid: string, name: string, schedule: string) {
    return this.h.request<{ id: string }>("POST", `/patient/${e(pid)}/medicines`, { name, schedule });
  }
  async consents(pid: string) {
    return (await this.h.request<Items<ConsentRow>>("GET", `/patient/${e(pid)}/consents`)).items;
  }
  async giveConsent(pid: string, purpose: string, language: Lang) {
    await this.h.request("POST", `/patient/${e(pid)}/consents`, { purpose, language });
  }
  async withdrawConsent(cid: string) {
    await this.h.request("POST", `/patient/consents/${e(cid)}/withdraw`);
  }
  async grants(pid: string) {
    return (await this.h.request<Items<Grant>>("GET", `/patient/${e(pid)}/grants`)).items;
  }
  async revokeGrant(gid: string) {
    await this.h.request("POST", `/patient/grants/${e(gid)}/revoke`);
  }
  async familyLinks(pid: string) {
    return (await this.h.request<Items<FamilyLink>>("GET", `/patient/${e(pid)}/family`)).items;
  }
  invite(pid: string, email: string, relationship: string, scopes: string[], is_nri: boolean, language: Lang) {
    return this.h.request<{ id: string }>("POST", `/patient/${e(pid)}/family/invite`, { email, relationship, scopes, is_nri, language });
  }
  async setScopes(id: string, scopes: string[]) {
    await this.h.request("POST", `/patient/family/${e(id)}/scopes`, { scopes });
  }
  async revokeLink(id: string) {
    await this.h.request("POST", `/patient/family/${e(id)}/revoke`);
  }
  accessHistory(pid: string) {
    return this.h.request<AccessHistory>("GET", `/patient/${e(pid)}/access-history`);
  }
  async refuseEmergency(id: string) {
    await this.h.request("POST", `/patient/emergency-access/${e(id)}/refuse`);
  }
  async people() {
    return (await this.h.request<Items<Person>>("GET", "/family/people")).items;
  }
  async accept(id: string) {
    await this.h.request("POST", `/family/links/${e(id)}/accept`);
  }
  directory(specialty = "", language = "") {
    return this.h.request<Directory>("GET", `/directory/doctors?specialty=${e(specialty)}&language=${e(language)}`);
  }
  async slots(doctorId: string, days = 14) {
    return (await this.h.request<Items<Slot>>("GET", `/directory/doctors/${e(doctorId)}/slots?days=${days}`)).items;
  }
  async appointments(pid: string) {
    return (await this.h.request<Items<Appointment>>("GET", `/patient/${e(pid)}/appointments`)).items;
  }
  book(pid: string, b: BookIn, key: string) {
    return this.h.send<Appointment>("POST", `/patient/${e(pid)}/appointments`, b, PLATFORM, { "Idempotency-Key": key });
  }
  async cancel(id: string) {
    await this.h.request("POST", `/patient/appointments/${e(id)}/cancel`);
  }
  join(id: string) {
    return this.h.request<{ can_join_now: boolean; join_url: string | null }>("GET", `/appointments/${e(id)}/join`, undefined, PLATFORM);
  }
  rebook(id: string, b: BookIn, key: string) {
    return this.h.send<Appointment>("POST", `/patient/appointments/${e(id)}/rebook`, b, PLATFORM, { "Idempotency-Key": key });
  }
  ask(question: string, language: Lang, opts: AskOpts = {}) {
    // Only the question, the language and (when set) the confirmed country and earlier questions: the
    // person's report values never leave the device with a question (M9 parity #24).
    const history = (opts.history ?? []).slice(-6).map((x) => x.slice(0, 500));
    return this.h.request<AskAnswer>("POST", "/patient/ask", { question, language, ...(opts.country ? { country: opts.country } : {}), ...(history.length ? { history } : {}) });
  }
  emergency() {
    return this.h.request<EmergencyNumbers>("GET", "/patient/emergency");
  }
  // WS6 CA-1: per area, whether this account may see the interpretive layer (synthetic accounts: every area; real
  // accounts: the clinically approved areas only). Any failure means none: the factual layer and urgent lines still show.
  async clinicalApprovals() {
    const o = await this.h.request<{ areas?: Record<string, boolean> }>("GET", "/clinical/approvals").catch(() => null);
    const out: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(o?.areas ?? {})) out[k.toUpperCase()] = v === true;
    return out;
  }
  // P5.2 Which Doctor: the routes exist only with SAAS_FLAG_WHICH_DOCTOR on, which GET /auth/options reports
  async whichDoctorAvailable() {
    const o = await this.h.request<{ which_doctor?: boolean }>("GET", "/auth/options").catch(() => null);
    return o?.which_doctor === true;
  }
  whichDoctorOptions(language: Lang) {
    return this.h.request<WdOptions>("GET", `/patient/which-doctor/options?language=${e(language)}`, undefined, PLATFORM);
  }
  whichDoctor(pid: string, body: WdRequest, key: string) {
    return this.h.send<WdCard>("POST", `/patient/${e(pid)}/which-doctor`, body, PLATFORM, { "Idempotency-Key": key });
  }
  whichDoctorOutcome(pid: string, sessionId: string, outcome: "booked" | "dismissed") {
    return this.h.request<{ id: string; outcome: string }>("POST", `/patient/${e(pid)}/which-doctor/${e(sessionId)}/outcome`, { outcome }, PLATFORM);
  }
  // P5.V Voice Health Assistant: the routes exist only with SAAS_FLAG_VOICE_ASSISTANT on, which GET /auth/options reports
  async voiceAvailable() {
    const o = await this.h.request<{ voice_assistant?: boolean }>("GET", "/auth/options").catch(() => null);
    return o?.voice_assistant === true;
  }
  // P5.4 Upload Prescription and Scan Medicine: served only with SAAS_FLAG_MEDICINE_READS on and the records library on
  // (the files are kept there), both of which GET /auth/options reports
  async medicineReadsAvailable() {
    const o = await this.h.request<{ medicine_reads?: boolean; records_library?: boolean }>("GET", "/auth/options").catch(() => null);
    return o?.medicine_reads === true && o?.records_library === true;
  }
  voiceOptions(language: Lang) {
    return this.h.request<VaOptions>("GET", `/patient/voice/options?language=${e(language)}`, undefined, PLATFORM);
  }
  voiceTurn(pid: string, body: VaTurnIn) {
    return this.h.request<VaTurn>("POST", `/patient/${e(pid)}/voice/turn`, body, PLATFORM);
  }
  voiceFinish(pid: string, body: { state: VaState; language: string }, key: string) {
    return this.h.send<VaFinish>("POST", `/patient/${e(pid)}/voice/finish`, body, PLATFORM, { "Idempotency-Key": key });
  }
  voiceOutcome(pid: string, sessionId: string, outcome: "booked" | "dismissed") {
    return this.h.request<{ id: string; outcome: string }>("POST", `/patient/${e(pid)}/voice/${e(sessionId)}/outcome`, { outcome }, PLATFORM);
  }
  voiceSummarySave(pid: string, sessionId: string, body: { consent: true; state: VaState; language: string }) {
    return this.h.request<VaSummary>("POST", `/patient/${e(pid)}/voice/${e(sessionId)}/summary`, body, PLATFORM);
  }
  voiceSummaryDelete(pid: string, sessionId: string) {
    return this.h.request<VaSummary>("DELETE", `/patient/${e(pid)}/voice/${e(sessionId)}/summary`, undefined, PLATFORM);
  }
}
