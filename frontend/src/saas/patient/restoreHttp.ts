// HttpRestore: the M9 restored patient features against the FastAPI API (backend/medbridge/saas/restore.py).
import type { HttpClient } from "../http";
import type { MedicineView } from "../../lib/types";
import type { EraseKind, EraseResult, ImportPayload, ImportResult, MedicineIn, MedicineList, ProfileFull, ProfileIn, ReauthStart, RestoreApi, RetentionView } from "./restoreTypes";

const e = encodeURIComponent;

export class HttpRestore implements RestoreApi {
  constructor(private h: HttpClient) {}
  medicines(pid: string) {
    return this.h.request<MedicineList>("GET", `/patient/${e(pid)}/medicines`);
  }
  saveMedicine(pid: string, m: MedicineIn, id?: string) {
    return this.h.request<{ id: string }>("POST", `/patient/${e(pid)}/medicines/save`, { ...m, id: id ?? null });
  }
  async deleteMedicine(mid: string) {
    await this.h.request("DELETE", `/patient/medicines/${e(mid)}`);
  }
  setReminder(mid: string, on: boolean, timezone: string) {
    return this.h.request<{ on: boolean; next_at?: string }>("POST", `/patient/medicines/${e(mid)}/reminder`, { on, timezone });
  }
  medicineInfo(query: string) {
    return this.h.request<MedicineView>("GET", `/medicine-info?name=${e(query)}`);
  }
  profile(pid: string) {
    return this.h.request<ProfileFull>("GET", `/patient/${e(pid)}/profile`);
  }
  createProfile(p: ProfileIn) {
    return this.h.request<{ id: string }>("POST", "/patient/profiles", p);
  }
  async updateProfile(pid: string, p: ProfileIn) {
    await this.h.request("PUT", `/patient/${e(pid)}/profile`, p);
  }
  importRecords(pid: string, p: ImportPayload) {
    return this.h.request<ImportResult>("POST", `/patient/${e(pid)}/import`, p);
  }
  async reauthStart(): Promise<ReauthStart> {
    // Only what the confirm step needs; a code is never taken from an API response (the demo build alone shows one).
    const r = await this.h.request<ReauthStart>("POST", "/auth/reauth/start");
    return r.method === "email_code" ? { method: "email_code", challenge_id: r.challenge_id } : { method: "authenticator" };
  }
  async reauthVerify(challengeId: string, code: string) {
    await this.h.request("POST", "/auth/reauth/verify", { challenge_id: challengeId, code });
  }
  eraseItems(pid: string, kinds: EraseKind[], word: string) {
    return this.h.request<EraseResult>("POST", `/patient/${e(pid)}/erase-items`, { kinds, confirm_text: word });
  }
  erasePerson(pid: string, word: string) {
    return this.h.request<EraseResult>("POST", `/patient/${e(pid)}/erase`, { confirm_text: word });
  }
  async eraseAll(word: string) {
    return (await this.h.request<{ items: EraseResult[] }>("POST", "/patient/erase-all", { confirm_text: word })).items;
  }
  closeAccount(word: string) {
    return this.h.request<{ closed: boolean }>("POST", "/account/close", { confirm_text: word });
  }
  retention() {
    return this.h.request<RetentionView>("GET", "/patient/data-rights");
  }
  /** M10 (O3): GET /api/v2/patient/data-rights/exceptions (scheduling.py, the seven retention exceptions). */
  deletionExceptions() {
    return this.h.request<{ immediate: boolean; exceptions: { key: string; title: string; detail: string; applies_to: string[] }[]; note: string }>("GET", "/patient/data-rights/exceptions");
  }
}
