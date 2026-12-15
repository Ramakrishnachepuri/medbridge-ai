// HttpRestore: the M9 restored patient features against the FastAPI API (backend/medbridge/saas/restore.py).
import type { HttpClient } from "../http";
import type { MedicineView } from "../../lib/types";
import type { EraseResult, ImportPayload, ImportResult, MedicineIn, MedicineList, ProfileFull, ProfileIn, RestoreApi } from "./restoreTypes";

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
  erasePerson(pid: string) {
    return this.h.request<EraseResult>("POST", `/patient/${e(pid)}/erase`, { confirm: true });
  }
  async eraseAll() {
    return (await this.h.request<{ items: EraseResult[] }>("POST", "/patient/erase-all", { confirm: true })).items;
  }
  async keepSigned() {
    return (await this.h.request<{ keep_signed: boolean }>("GET", "/patient/data-rights")).keep_signed;
  }
}
