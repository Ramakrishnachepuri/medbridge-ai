// M10 Phase 2a: /gcal/callback/ helpers (GcalCallback.tsx).
import type { Me } from "../types";

/** The doctor's organisation for the call (X-MB-Tenant): the first membership with the doctor role. */
export function doctorTenant(me: Pick<Me, "memberships">): string | undefined {
  return (me.memberships ?? []).find((m) => m.role === "doctor")?.tenant_id;
}

/** Only the two values the server needs, in their expected shape; anything else in the address is ignored. */
export function callbackParams(search: string): { code: string; state: string } | { error: string } | null {
  const q = new URLSearchParams(search);
  if (q.get("error")) return { error: "denied" };
  const code = q.get("code") ?? "";
  const state = q.get("state") ?? "";
  if (!code || !state || code.length > 2048 || !/^[A-Za-z0-9_-]{16,256}$/.test(state)) return null;
  return { code, state };
}

