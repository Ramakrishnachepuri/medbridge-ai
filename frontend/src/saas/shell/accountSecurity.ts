// M9 DEC-7: "Sign out on other devices", the account and security control every workspace header
// offers. It ends every other session of the signed-in person (POST /api/v2/auth/sessions/revoke-others);
// this one stays. The server asks for the same fresh identity check as an irreversible delete (a code
// entered for this session in the last 5 minutes), so the control goes through the existing confirm
// step (/auth/reauth/start + /auth/reauth/verify) when the server answers step_up_required. This file
// only decides what is offered; the server checks every request.
import { createContext } from "react";
import type { ReauthStart } from "../patient/restoreTypes";

export interface AccountSecurityApi {
  /** Ends every other session of this person; resolves to how many were ended. */
  revokeOthers(): Promise<number>;
  /** The existing confirm step: an authenticator code, or a new code to the account's own email. */
  reauthStart(tenantId?: string): Promise<ReauthStart>;
  reauthVerify(challengeId: string, code: string, tenantId?: string): Promise<void>;
}

/** What the API client needs to offer (HttpClient.request). */
export interface Requester {
  request<T>(method: string, path: string, body?: unknown, tenantId?: string): Promise<T>;
}

/** The control against the FastAPI API. The confirm step runs in the workspace's own organisation
 * (X-MB-Tenant), because a doctor or clinic admin is a member there, not of the platform. */
export function httpAccountSecurity(h: Requester): AccountSecurityApi {
  return {
    async revokeOthers() {
      return (await h.request<{ ok: boolean; revoked: number }>("POST", "/auth/sessions/revoke-others")).revoked ?? 0;
    },
    async reauthStart(tenantId) {
      // Only what the confirm step needs; a code is never taken from an API response.
      const r = await h.request<ReauthStart>("POST", "/auth/reauth/start", undefined, tenantId);
      return r.method === "email_code" ? { method: "email_code", challenge_id: r.challenge_id } : { method: "authenticator" };
    },
    async reauthVerify(challengeId, code, tenantId) {
      await h.request("POST", "/auth/reauth/verify", { challenge_id: challengeId, code: code.trim() }, tenantId);
    },
  };
}

/** Provided by the pages that talk to the API (WorkspaceApp, CommonSignIn). The in-browser practice
 * site has no server sessions, so it provides none and the control is not drawn there. */
export const AccountSecurityCtx = createContext<AccountSecurityApi | null>(null);
