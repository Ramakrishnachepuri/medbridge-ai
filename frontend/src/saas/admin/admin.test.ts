// M4 admin helpers and role-based navigation, plus the EN / TE / HI strings.
import { describe, expect, it } from "vitest";
import { navFor } from "../shell/navConfig";
import { ADMIN_KEYS, ADMIN_RAW, ta } from "./i18n";
import { auditCsvText, type AuditRow, flagOptions, initials, newKey, rupees, todayIst } from "./types";

describe("admin navigation follows the role matrix", () => {
  // M7: the role matrix is unchanged (same roles see the same areas as in M4); the clinic and the
  // platform are now two workspaces, Home and Appointments merged into "Today at the clinic", the
  // platform's empty Appointments tab is gone and its Reports sit on Overview, and the clinic's
  // developer settings became "Features on your plan" inside Clinic details (shell/navConfig.ts).
  const clinic = (roles: string[]) => navFor("clinic_admin", roles).map((t) => t.id);
  const platform = (roles: string[]) => navFor("platform_admin", roles).map((t) => t.id);
  it("clinic admin, front desk, billing, platform admin and auditor each get their own sections", () => {
    expect(clinic(["tenant_admin"])).toEqual(["home", "appointments", "schedules", "doctors", "members", "clinics", "billing", "analytics", "audit"]);
    expect(clinic(["front_desk"])).toEqual(["home", "appointments", "schedules", "doctors", "clinics"]);
    expect(clinic(["billing_admin"])).toEqual(["home", "appointments", "doctors", "clinics", "billing", "analytics"]);
    // P4.1: Accounts and Applications pages for platform admins only
    expect(platform(["platform_admin"])).toEqual(["home", "accounts", "applications", "doctors", "organisations", "breakglass", "flags", "members", "audit"]);
    expect(platform(["auditor"])).toEqual(["home", "doctors", "audit"]);
  });
  it("front desk never gets staff or payments; billing never gets schedules; only platform admins get emergency access and settings", () => {
    expect(clinic(["front_desk"])).not.toContain("members");
    expect(clinic(["front_desk"])).not.toContain("billing");
    expect(clinic(["billing_admin"])).not.toContain("schedules");
    for (const r of ["tenant_admin", "front_desk", "billing_admin", "doctor_assistant", "auditor"]) {
      expect(clinic([r])).not.toContain("breakglass");
      expect(clinic([r])).not.toContain("flags");
      expect(clinic([r])).not.toContain("organisations");
    }
    expect(platform(["auditor"])).not.toContain("breakglass");
    // P4.1: names and emails of every account are for platform admins only
    for (const r of ["auditor", "platform_support"]) {
      expect(platform([r])).not.toContain("accounts");
      expect(platform([r])).not.toContain("applications");
    }
    for (const r of ["tenant_admin", "front_desk", "billing_admin", "doctor_assistant", "auditor"]) {
      expect(clinic([r])).not.toContain("accounts");
      expect(clinic([r])).not.toContain("applications");
    }
  });
});

describe("admin helpers", () => {
  it("initials avatars never show a photo, only letters", () => {
    expect(initials("Dr Farah (synthetic)")).toBe("F");
    expect(initials("Clinic admin (synthetic)")).toBe("CA");
    expect(initials("Synthetic City Clinic")).toBe("SC");
  });
  it("money in rupees from paise, Indian grouping", () => {
    expect(rupees(50000)).toBe("₹500");
    expect(rupees(12345678)).toBe("₹1,23,456.78");
    expect(rupees(null)).toBe("Not set");
  });
  it("CSV export neutralises spreadsheet formulas and quotes commas", () => {
    const row = { id: 1, occurred_at: "2026-12-13", tenant_id: "t", actor_user_id: null, actor_name: "A, B", actor_roles: null, action: "x", entity_type: "y", entity_id: "=HYPERLINK(1)", patient_id: null, break_glass_id: null, outcome: "success", details: { a: 1 } } as AuditRow;
    const [head, line] = auditCsvText([row]).trim().split("\r\n");
    expect(head.startsWith("id,occurred_at")).toBe(true);
    expect(line).toContain(`"A, B"`);
    expect(line).toContain("'=HYPERLINK(1)");
    expect(line).toContain(`"{""a"":1}"`);
  });
  it("adapter choices come from the flag description, not from names in the bundle", () => {
    expect(flagOptions({ key: "adapter.video", description: "Video adapter: mock | jitsi_link | meet", default: "mock", environment_value: null, tenant_value: null, tenant_overrides: null, effective: "mock" })).toEqual(["mock", "jitsi_link", "meet"]);
    expect(flagOptions({ key: "scribe.enabled", description: "AI scribe in doctor app", default: false, environment_value: null, tenant_value: null, tenant_overrides: null, effective: false })).toBeNull();
  });
  it("idempotency keys are random and well formed", () => {
    const a = newKey("refund");
    expect(a).toMatch(/^refund-[0-9a-f]{24}$/);
    expect(newKey("refund")).not.toBe(a);
  });
  it("today in India", () => {
    expect(todayIst(new Date("2026-12-13T20:00:00Z"))).toBe("2026-12-14");
  });
});

describe("admin strings", () => {
  it("every key has English, Telugu and Hindi, and no em dash anywhere", () => {
    for (const k of ADMIN_KEYS) {
      const [en, te, hi] = ADMIN_RAW[k];
      if (k !== "langNote") expect(en.length).toBeGreaterThan(1);
      expect(te.length).toBeGreaterThan(k === "langNote" ? 5 : 1);
      expect(hi.length).toBeGreaterThan(k === "langNote" ? 5 : 1);
      for (const s of ADMIN_RAW[k]) expect(s).not.toContain("\u2014");
    }
    expect(ta("te", "frontDesk")).not.toBe(ta("en", "frontDesk"));
    expect(ta("hi", "langNote")).toContain("AI");
    expect(ta("te", "langNote")).toContain("AI");
  });
});
