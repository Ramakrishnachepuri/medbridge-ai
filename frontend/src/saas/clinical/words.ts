// Plain words for the doctor screens (kept apart from the components for fast refresh).
import { ApiError } from "../types";

export const SEX_WORD: Record<string, string> = { female: "female", male: "male", other: "other", F: "female", M: "male" };
export const STATUS_WORD: Record<string, string> = { open: "in progress", closed: "finished", active: "current", resolved: "resolved", inactive: "past", signed: "signed", draft: "draft", ai_draft: "AI draft", issued: "issued", approved: "approved", amended: "amended" };
export const SOURCE_WORD: Record<string, string> = { doctor: "by a doctor", patient: "by the patient", device: "from a device", clinic: "at the clinic", self_reported: "by the patient", consultation: "in a consultation" };
export const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));
