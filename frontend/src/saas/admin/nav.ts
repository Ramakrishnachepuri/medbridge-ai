// Admin workspace navigation by role (kept apart from the components for fast refresh).
import { type Key, type Lang, ta } from "./i18n";

export type AdminTab = { id: string; label: string };
export const has = (roles: string[], ...rs: string[]) => rs.some((r) => roles.includes(r));

/** Sections beyond the M1 Home / Appointments / Members tabs, by role (mirrors role_permissions). */
export function adminTabs(roles: string[], platform: boolean, lang: Lang): AdminTab[] {
  const t: AdminTab[] = [];
  const add = (id: string, k: Key, ok: boolean) => ok && t.push({ id, label: ta(lang, k) });
  add("clinics", "clinics", !platform && has(roles, "tenant_admin", "front_desk", "doctor_assistant", "billing_admin"));
  add("doctors", "doctors", true);
  add("schedules", "schedules", !platform && has(roles, "tenant_admin", "front_desk", "doctor_assistant"));
  add("billing", "billing", !platform && has(roles, "tenant_admin", "billing_admin"));
  add("analytics", "analytics", has(roles, "tenant_admin", "billing_admin", "platform_admin"));
  add("audit", "audit", has(roles, "tenant_admin", "platform_admin", "auditor"));
  add("breakglass", "breakGlass", platform && has(roles, "platform_admin"));
  add("flags", "flags", has(roles, "tenant_admin", "platform_admin"));
  add("organisations", "organisations", platform && has(roles, "platform_admin"));
  return t;
}

