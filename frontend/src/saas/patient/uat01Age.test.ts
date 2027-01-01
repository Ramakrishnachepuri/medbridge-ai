// @vitest-environment jsdom
// M16 UAT-01 (owner, 2026-12-24): in the patient's own profile and in a family member's profile, a valid date of
// birth fills the Age field, which is then read-only; the age is typed by hand only when the date of birth is
// empty; it follows every change of the date of birth, and the saved age is the one worked out from it. Synthetic data.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ageYearsUnchecked as ageFromDob } from "../shell/age";
import { blankProfile, ProfileForm } from "./ProfileSection";
import type { ProfileIn, RestoreApi } from "./restoreTypes";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let el: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  root = null;
  el = null;
});
const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => await Promise.resolve());
};
const q = <T extends Element = HTMLInputElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`);
async function type(id: string, value: string) {
  const i = q(id)!;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    set.call(i, value);
    i.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function api(created: ProfileIn[]): RestoreApi {
  return { createProfile: async (p: ProfileIn) => (created.push(p), { id: "new" }), updateProfile: async (_: string, p: ProfileIn) => void created.push(p) } as unknown as RestoreApi;
}
async function mount(kind: "self" | "dependent", created: ProfileIn[], init?: Partial<ProfileIn>) {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  const base = { ...blankProfile(kind, "en"), name: kind === "self" ? "Asha (synthetic)" : "Nani (synthetic)", ...init };
  await act(async () => root!.render(createElement(ProfileForm, { api: api(created), lang: "en", init: base, onSaved: () => undefined, first: kind === "self" })));
  await flush();
}

describe.each(["self", "dependent"] as const)("UAT-01 age from the date of birth (%s profile)", (kind) => {
  it("fills the age, makes it read-only, follows changes, and is typed by hand only without a date of birth", async () => {
    const created: ProfileIn[] = [];
    await mount(kind, created);
    const age = () => q("prof-age")!;
    expect(age().readOnly).toBe(false);
    await type("prof-age", "51"); // no date of birth: typed by hand
    expect(age().value).toBe("51");
    await type("prof-dob", "1980-06-15");
    expect(age().value).toBe(String(ageFromDob("1980-06-15")));
    expect(age().readOnly).toBe(true);
    expect(age().getAttribute("aria-readonly")).toBe("true");
    await type("prof-age", "9"); // ignored while the date of birth is valid
    expect(age().value).toBe(String(ageFromDob("1980-06-15")));
    await type("prof-dob", "1990-01-02"); // recalculated on change
    expect(age().value).toBe(String(ageFromDob("1990-01-02")));
    await type("prof-dob", ""); // cleared: typed by hand again
    expect(age().readOnly).toBe(false);
    await type("prof-age", "44");
    expect(age().value).toBe("44");
    await type("prof-dob", "1975-12-31");
    if (kind === "dependent") {
      const rel = q<HTMLSelectElement>("prof-relationship");
      expect(rel).not.toBeNull();
    }
    await act(async () => q<HTMLButtonElement>("prof-save")!.click());
    await flush();
    expect(created.at(-1)?.age).toBe(ageFromDob("1975-12-31"));
    expect(created.at(-1)?.dob).toBe("1975-12-31");
  });

  it("an opened profile with a date of birth shows the age worked out from it, not a stale stored age", async () => {
    await mount(kind, [], { dob: "2000-03-01", age: 3 });
    expect(q("prof-age")!.value).toBe(String(ageFromDob("2000-03-01")));
    expect(q("prof-age")!.readOnly).toBe(true);
  });
});

// CI #528 (2027-01-01 13:51 CST): the form counted the age on the device's date and the database on India's, so a
// birthday in India that was still tomorrow on the device showed 56 in the form and 57 once saved. The clock is
// pinned at that moment: the form now shows and saves the age the database works out (shell/age.ts).
describe("UAT-01 age at the India date line (clock pinned at 2027-01-01T19:51Z, 2 January in India)", () => {
  afterEach(() => vi.useRealTimers());
  it.each(["self", "dependent"] as const)("a %s profile born 1970-01-02 shows and saves 57, as mb.pt_age does", async (kind) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-01T19:51:00Z"));
    const created: ProfileIn[] = [];
    await mount(kind, created);
    await type("prof-dob", "1970-01-02");
    expect(q("prof-age")!.value).toBe("57");
    expect(q("prof-age-from-dob")!.textContent).toContain("57");
    await act(async () => q<HTMLButtonElement>("prof-save")!.click());
    await flush();
    expect(created.at(-1)?.age).toBe(57);
    expect(created.at(-1)?.dob).toBe("1970-01-02");
  });
  it("a date of birth that is today in India is accepted and gives 0", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-01T19:51:00Z"));
    const created: ProfileIn[] = [];
    await mount("dependent", created);
    await type("prof-dob", "2027-01-02");
    expect(q("prof-age")!.value).toBe("0");
    await act(async () => q<HTMLButtonElement>("prof-save")!.click());
    await flush();
    expect(q("prof-err-dob")).toBeNull();
    expect(created.at(-1)?.age).toBe(0);
  });
});
