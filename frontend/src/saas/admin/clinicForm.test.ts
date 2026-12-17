// @vitest-environment jsdom
// M10 Phase 1, FUNC-06 (High, data loss) regression: in the clinic admin's Clinic details, pressing Edit on a
// clinic while the Add clinic form (or another clinic's form) was open kept the earlier form's values, and
// Save wrote them to the clinic pressed: the City Clinic was renamed and its fee and opening hours wiped.
// The form is now keyed by the clinic it edits. These tests drive the real screen (AdminSection, tab
// "clinics") with a fake API and check what Save sends. Synthetic data only.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { AdminSection } from "./AdminWorkspace";
import type { AdminApi, Clinic, ClinicIn, Overview } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CITY: Clinic = { id: "c-city", name: "Synthetic City Clinic", city: "Hyderabad", state_code: "TG", timezone: "Asia/Kolkata", status: "active", opening_hours: { "1": ["09:00", "13:00"], "3": ["14:00", "18:00"] }, default_fee_paise: 50000, modes: ["video", "in_clinic"], front_desk_phone: null, token_prefix: "C", doctors: [] } as unknown as Clinic;
const ANNEXE: Clinic = { id: "c-annexe", name: "Synthetic Annexe", city: "Warangal", state_code: "TG", timezone: "Asia/Kolkata", status: "active", opening_hours: { "2": ["10:00", "14:00"] }, default_fee_paise: 25000, modes: ["video"], front_desk_phone: null, token_prefix: "W", doctors: [] } as unknown as Clinic;

let root: Root | null = null;
let el: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  root = null;
  el = null;
});

function fakeApi(saves: { c: ClinicIn; id?: string }[]): AdminApi {
  const known: Partial<AdminApi> = {
    offline: true,
    stepUpHint: () => null,
    clinics: async () => [CITY, ANNEXE],
    saveClinic: async (_t: string, c: ClinicIn, id?: string) => {
      saves.push({ c, id });
      return id ?? "c-new";
    },
  };
  // every other call (plan features and the like) stays loading: this test is about the clinic form only
  return new Proxy(known, { get: (o, k) => (k in o ? o[k as keyof AdminApi] : () => new Promise(() => {})) }) as AdminApi;
}

async function flush() {
  for (let i = 0; i < 5; i++) await act(async () => await Promise.resolve());
}

async function mount(saves: { c: ClinicIn; id?: string }[]) {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(createElement(AdminSection, { api: fakeApi(saves), tenant: "t-synth", tab: "clinics", lang: "en", roles: ["tenant_admin"], overview: {} as Overview })));
  await flush();
}

const q = <T extends Element>(sel: string, from: ParentNode = el!) => from.querySelector<T>(sel)!;
const rows = () => [...el!.querySelectorAll<HTMLElement>("[data-testid=clinic-row]")];
const rowOf = (name: string) => rows().find((r) => r.textContent?.includes(name))!;
async function click(b: HTMLElement) {
  await act(async () => b.click());
  await flush();
}
async function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const formValues = (form: HTMLElement) => ({ name: q<HTMLInputElement>("[data-testid=clinic-name]", form).value, city: q<HTMLInputElement>("[data-testid=clinic-city]", form).value, fee: q<HTMLInputElement>("[data-testid=clinic-fee]", form).value });

describe("FUNC-06: Edit after Add clinic (or after another clinic's Edit) loads the clinic pressed", () => {
  it("Add clinic, then Edit on the City Clinic: the form shows the City Clinic, Save keeps its name, fee and hours", async () => {
    const saves: { c: ClinicIn; id?: string }[] = [];
    await mount(saves);
    expect(rows()).toHaveLength(2);
    await click(q("[data-testid=clinic-new]"));
    expect(formValues(q("[data-testid=clinic-form]"))).toEqual({ name: "", city: "", fee: "" });
    await click(q("[data-testid=clinic-edit]", rowOf("Synthetic City Clinic")));
    expect(el!.querySelectorAll("[data-testid=clinic-form]")).toHaveLength(1);
    const form = q<HTMLElement>("[data-testid=clinic-form]", rowOf("Synthetic City Clinic"));
    expect(formValues(form)).toEqual({ name: "Synthetic City Clinic", city: "Hyderabad", fee: "500" });
    await click(q("[data-testid=clinic-save]", form));
    expect(saves).toHaveLength(1);
    expect(saves[0].id).toBe("c-city");
    expect(saves[0].c).toMatchObject({ name: "Synthetic City Clinic", city: "Hyderabad", state_code: "TG", default_fee_paise: 50000, opening_hours: CITY.opening_hours, modes: CITY.modes, token_prefix: "C" });
  });

  it("Edit on one clinic, then Edit on the other: the second form has the second clinic's values, a change saves to it only", async () => {
    const saves: { c: ClinicIn; id?: string }[] = [];
    await mount(saves);
    await click(q("[data-testid=clinic-edit]", rowOf("Synthetic City Clinic")));
    await type(q("[data-testid=clinic-name]", rowOf("Synthetic City Clinic")), "Typed but not saved");
    await click(q("[data-testid=clinic-edit]", rowOf("Synthetic Annexe")));
    const form = q<HTMLElement>("[data-testid=clinic-form]", rowOf("Synthetic Annexe"));
    expect(formValues(form)).toEqual({ name: "Synthetic Annexe", city: "Warangal", fee: "250" });
    await type(q("[data-testid=clinic-fee]", form), "300");
    await click(q("[data-testid=clinic-save]", form));
    expect(saves).toEqual([{ id: "c-annexe", c: expect.objectContaining({ name: "Synthetic Annexe", default_fee_paise: 30000, opening_hours: ANNEXE.opening_hours }) }]);
  });

  it("Edit, then Add clinic: the new clinic's form starts empty and Save creates a clinic (no id)", async () => {
    const saves: { c: ClinicIn; id?: string }[] = [];
    await mount(saves);
    await click(q("[data-testid=clinic-edit]", rowOf("Synthetic City Clinic")));
    await click(q("[data-testid=clinic-new]"));
    const form = q<HTMLElement>("[data-testid=clinic-form]");
    expect(formValues(form)).toEqual({ name: "", city: "", fee: "" });
    await type(q("[data-testid=clinic-name]", form), "Synthetic Second Clinic");
    await type(q("[data-testid=clinic-city]", form), "Guntur");
    await type(q("[data-testid=clinic-state]", form), "ap");
    await click(q("[data-testid=clinic-save]", form));
    expect(saves).toHaveLength(1);
    expect(saves[0].id).toBeUndefined();
    expect(saves[0].c).toMatchObject({ name: "Synthetic Second Clinic", city: "Guntur", state_code: "AP", default_fee_paise: null });
  });
});
