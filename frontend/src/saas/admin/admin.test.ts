// M4 admin helpers and role-based navigation, plus the EN / TE / HI strings.
import { describe, expect, it } from "vitest";
import { navFor } from "../WorkspaceView";
import { ADMIN_KEYS, ADMIN_RAW, ta } from "./i18n";
import { adminTabs } from "./nav";
import { auditCsvText, type AuditRow, flagOptions, initials, newKey, rupees, todayIst } from "./types";

describe("admin navigation follows the role matrix", () => {
  const ids = (roles: string[], platform = false) => navFor("admin", roles, false, adminTabs(roles, platform, "en")).map((t) => t.id);
  it("keeps the M1 tabs when the server has no admin API", () => {
    expect(navFor("admin", ["tenant_admin"]).map((t) => t.label)).toEqual(["Home", "Appointments", "Members"]);
  });
  it("clinic admin, front desk, billing, platform admin and auditor each get their own sections", () => {
    expect(ids(["tenant_admin"])).toEqual(["home", "appointments", "members", "clinics", "doctors", "schedules", "billing", "analytics", "audit", "flags"]);
    expect(ids(["front_desk"])).toEqual(["home", "appointments", "clinics", "doctors", "schedules"]);
    expect(ids(["billing_admin"])).toEqual(["home", "appointments", "clinics", "doctors", "billing", "analytics"]);
    expect(ids(["platform_admin"], true)).toEqual(["home", "appointments", "members", "doctors", "analytics", "audit", "breakglass", "flags", "organisations"]);
    expect(ids(["auditor"], true)).toEqual(["home", "doctors", "audit"]);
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
