// A small stateful stand-in for /api/v2 (the real API is covered by backend/tests_saas against
// PostgreSQL). It follows the API contract: email code, MFA for doctor/admin, workspace homes.
import type { Page, Route } from "@playwright/test";

type Persona = { name: string; mfa: boolean; workspaces: string[]; memberships: { tenant_id: string; tenant_name: string; tenant_kind: string; role: string; scope: string }[] };
const CLINIC = "00000000-0000-0000-0000-0000000000c1";
const PLATFORM = "00000000-0000-0000-0000-000000000001";
export const PERSONAS: Record<string, Persona> = {
  "asha.patient@example.test": { name: "Asha (synthetic patient)", mfa: false, workspaces: ["patient"], memberships: [{ tenant_id: PLATFORM, tenant_name: "MedBridge platform", tenant_kind: "platform", role: "patient", scope: "tenant" }] },
  "meena.family@example.test": { name: "Meena (synthetic family member)", mfa: false, workspaces: ["family", "patient"], memberships: [{ tenant_id: PLATFORM, tenant_name: "MedBridge platform", tenant_kind: "platform", role: "family_member", scope: "tenant" }, { tenant_id: PLATFORM, tenant_name: "MedBridge platform", tenant_kind: "platform", role: "patient", scope: "tenant" }] },
  "farah.doctor@example.test": { name: "Dr Farah (synthetic)", mfa: true, workspaces: ["doctor"], memberships: [{ tenant_id: CLINIC, tenant_name: "Synthetic City Clinic", tenant_kind: "clinic", role: "doctor", scope: "tenant" }] },
  "clinic.admin@example.test": { name: "Clinic admin (synthetic)", mfa: true, workspaces: ["admin"], memberships: [{ tenant_id: CLINIC, tenant_name: "Synthetic City Clinic", tenant_kind: "clinic", role: "tenant_admin", scope: "tenant" }] },
};
export const CODE = "246810";
export const TOTP = "135790";

// Routes every patient screen now calls, shared by this stand-in and by the specs that stub /api/v2 themselves
// (each spec keeps its own missing-route guard: an unserved route is still recorded and fails the test).
// WS6 CA-1: the records list asks GET /clinical/approvals; a real (non-synthetic) account has no clinical area
// approved by default, so the stand-in answers "none approved" (the factual layer and urgent lines still show).
export function sharedPatientRoute(method: string, path: string): { status: number; data: unknown } | null {
  if (method === "GET" && path === "/clinical/approvals") return { status: 200, data: { areas: {} } };
  return null;
}

export async function mockApi(page: Page) {
  const state = { email: "", aal: "aal1", calls: [] as string[] };
  await page.route("**/api/v2/**", async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v2/, "");
    const body = req.postDataJSON?.() ?? {};
    const auth = req.headers()["authorization"];
    state.calls.push(`${req.method()} ${path}`);
    const json = (status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    const p = PERSONAS[state.email];
    if (path === "/auth/otp/start") {
      if (!String(body.email).endsWith("@example.test")) return json(422, { error: "synthetic_only", message: "This test environment accepts only @example.test addresses." });
      state.email = String(body.email);
      return json(200, { challenge_id: "c-1", expires_in: 600 });
    }
    if (path === "/auth/otp/verify") {
      if (body.code !== CODE) return json(400, { error: "code_invalid", message: "That code is not right." });
      return json(200, { access_token: "a1", csrf_token: "c1", aal: "aal1", mfa: p?.mfa ? "enrol_required" : "not_required" });
    }
    if (!auth) return json(401, { error: "unauthenticated", message: "unauthenticated" });
    if (path === "/auth/mfa/enrol") return json(200, { secret: "JBSWY3DPEHPK3PXP", otpauth_uri: "otpauth://totp/x" });
    if (path === "/auth/mfa/verify") {
      if (body.code !== TOTP) return json(400, { error: "mfa_invalid", message: "That code is not right." });
      state.aal = "aal2";
      return json(200, { access_token: "a2", csrf_token: "c2", aal: "aal2", mfa: "done" });
    }
    if (path === "/me") return json(200, { user_id: "u", display_name: p.name, aal: state.aal, mfa_required: p.mfa, mfa_satisfied: !p.mfa || state.aal === "aal2", workspaces: p.workspaces, memberships: p.memberships });
    if (path === "/auth/logout") return json(200, { ok: true });
    if (p?.mfa && state.aal !== "aal2") return json(403, { error: "mfa_required", message: "Please finish two-step sign-in first." });
    const ws = path.match(/^\/workspaces\/(\w+)$/)?.[1];
    if (ws) {
      if (!p.workspaces.includes(ws)) return json(403, { error: "no_workspace_access", message: "You have no access to this workspace." });
      const roles = p.memberships.map((m) => m.role);
      if (ws === "patient") return json(200, { workspace: ws, tenant_id: PLATFORM, roles, profiles: [{ id: "20000000-0000-0000-0000-000000000001", name: "Asha (synthetic)", dob: "1958-03-14" }], active_consents: 2 });
      if (ws === "family") return json(200, { workspace: ws, tenant_id: PLATFORM, roles, people: [{ id: "l1", patient_id: "20000000-0000-0000-0000-000000000001", relationship: "daughter", scopes: ["view_reports"], status: "active", is_nri: true }] });
      if (ws === "doctor") return json(200, { workspace: ws, tenant_id: CLINIC, roles, patients: [{ patient_id: "20000000-0000-0000-0000-000000000001", scopes: ["demographics", "reports"], valid_until: "2026-12-15T10:00:00Z", source: "appointment" }] });
      return json(200, { workspace: ws, tenant_id: CLINIC, roles, appointments: [{ id: "a1", doctor_name: "Dr Farah (synthetic)", mode: "video", status: "confirmed", kind: "first", starts_at: "2026-12-12T10:00:00Z" }], member_count: 3 });
    }
    if (path.startsWith("/consents") && req.method() === "GET") return json(200, { items: [{ id: "30000000-0000-0000-0000-000000000003", tenant_id: CLINIC, purpose: "telemedicine_consult", scopes: [], notice_version: "2026-12-m1", language: "en", given_at: "2026-12-12T00:00:00Z", withdrawn_at: null }] });
    if (path.endsWith("/access-history")) return json(200, { items: [] });
    const area = path.match(/^\/patients\/[^/]+\/(reports|medicines)$/)?.[1];
    if (area) return area === "reports" ? json(200, { items: [{ id: "r1" }] }) : json(403, { error: "no_access", message: "You do not have access to this." });
    const shared = sharedPatientRoute(req.method(), path);
    if (shared) return json(shared.status, shared.data);
    return json(404, { error: "not_found", message: "not found" });
  });
  return state;
}
