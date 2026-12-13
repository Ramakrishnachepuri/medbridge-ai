// Build-time configuration. VITE_API_BASE is the MedBridge FastAPI server (no keys, ever, in the
// frontend). Empty means local-only mode: the assistant answers in the browser.
// On the review site (build:review) VITE_API_BASE is the SaaS API (/api/v2), which has no v1
// /api/v1/chat, so the patient health tools there run in local-only mode.
export const API_BASE = __REVIEW_ENV__ ? "" : ((import.meta.env.VITE_API_BASE as string | undefined) ?? "").trim().replace(/\/+$/, "");
export const remoteEnabled = () => API_BASE !== "";
