// @vitest-environment jsdom
// M10 final, GAPS track: editing a profile whose stored name or notes could not be opened (older-shaped
// rows). The form says which part could not be opened, refuses to save until the person ticks "replace",
// and only then sends replace_unreadable with what they typed. A readable profile saves as before and
// never sends the flag. EN, TE and HI words exist for every new line. Synthetic data only.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { ProfileForm, profileInit } from "./ProfileSection";
import { RT } from "./restoreText";
import type { ProfileFull, ProfileIn, RestoreApi } from "./restoreTypes";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let el: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  root = null;
  el = null;
});
async function flush() {
  for (let i = 0; i < 6; i++) await act(async () => await Promise.resolve());
}
async function mount(node: React.ReactElement) {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(node));
  await flush();
}
const q = <T extends Element = HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`);
async function type(id: string, value: string) {
  const i = q<HTMLInputElement>(id)!;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    set.call(i, value);
    i.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function click(id: string) {
  const b = q(id);
  expect(b, id).not.toBeNull();
  await act(async () => b!.click());
  await flush();
}

const FULL: ProfileFull = { id: "p1", guardian: false, age_shown: 40, kind: "self", name: "", dob: "", age: 40, relationship: "self", language: "en", sex: "", in_india: true, conditions: "", notes: "", unreadable: true, name_unreadable: true, notes_unreadable: true };

function api(sent: { pid: string; p: ProfileIn }[]): RestoreApi {
  return { updateProfile: async (pid: string, p: ProfileIn) => void sent.push({ pid, p }) } as unknown as RestoreApi;
}

describe("profile with details that could not be opened", () => {
  it("profileInit marks only the parts the server marked", () => {
    expect(profileInit(FULL).unreadable).toEqual({ name: true, notes: true });
    expect(profileInit({ ...FULL, name: "Asha", name_unreadable: false }).unreadable).toEqual({ name: false, notes: true });
    expect(profileInit({ ...FULL, name: "Asha", unreadable: false, name_unreadable: false, notes_unreadable: false }).unreadable).toBeUndefined();
    expect(profileInit({ ...FULL, name: "Asha", unreadable: undefined, name_unreadable: undefined, notes_unreadable: undefined }).unreadable).toBeUndefined();
  });

  it("says what could not be opened and saves only after the person chooses to replace it", async () => {
    const sent: { pid: string; p: ProfileIn }[] = [];
    const saved: string[] = [];
    const { init, unreadable } = profileInit(FULL);
    await mount(createElement(ProfileForm, { api: api(sent), lang: "en", init, unreadable, pid: "p1", onSaved: (id: string) => saved.push(id) }));
    expect(q("prof-unreadable")!.textContent).toContain(RT.prof_unreadable_title.en);
    expect(q("prof-unreadable-name")!.textContent).toBe(RT.prof_unreadable_name.en);
    expect(q("prof-unreadable-notes")!.textContent).toBe(RT.prof_unreadable_notes.en);
    await type("prof-name", "Ravi Fresh");
    await type("prof-notes", "Typed again");
    await click("prof-save");
    expect(sent).toEqual([]); // nothing written over without the choice
    expect(document.body.textContent).toContain(RT.prof_replace_needed.en);
    await click("prof-replace-unreadable");
    expect(q<HTMLInputElement>("prof-replace-unreadable")!.checked).toBe(true);
    await click("prof-save");
    expect(sent).toHaveLength(1);
    expect(sent[0].pid).toBe("p1");
    expect(sent[0].p).toMatchObject({ name: "Ravi Fresh", notes: "Typed again", replace_unreadable: true });
    expect(saved).toEqual(["p1"]);
  });

  it("only the notes unreadable: the name line is not shown", async () => {
    const { init, unreadable } = profileInit({ ...FULL, name: "Asha (synthetic)", name_unreadable: false });
    await mount(createElement(ProfileForm, { api: api([]), lang: "te", init, unreadable, pid: "p1", onSaved: () => {} }));
    expect(q("prof-unreadable-name")).toBeNull();
    expect(q("prof-unreadable-notes")!.textContent).toBe(RT.prof_unreadable_notes.te);
  });

  it("a readable profile shows no notice and never sends the flag", async () => {
    const sent: { pid: string; p: ProfileIn }[] = [];
    const { init, unreadable } = profileInit({ ...FULL, name: "Asha (synthetic)", unreadable: false, name_unreadable: false, notes_unreadable: false });
    await mount(createElement(ProfileForm, { api: api(sent), lang: "hi", init, unreadable, pid: "p1", onSaved: () => {} }));
    expect(q("prof-unreadable")).toBeNull();
    await click("prof-save");
    expect(sent).toHaveLength(1);
    expect("replace_unreadable" in sent[0].p).toBe(false);
  });

  it("every new line has English, Telugu and Hindi, with no dashes", () => {
    for (const k of ["prof_unreadable_title", "prof_unreadable_name", "prof_unreadable_notes", "prof_unreadable_keep", "prof_replace_unreadable", "prof_replace_needed"] as const) {
      for (const l of ["en", "te", "hi"] as const) {
        expect(RT[k][l].trim().length, `${k}.${l}`).toBeGreaterThan(5);
        expect(RT[k][l]).not.toMatch(/[\u2013\u2014]/);
      }
    }
  });
});
