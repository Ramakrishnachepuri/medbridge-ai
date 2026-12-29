// @vitest-environment jsdom
// M10 Phase 2b: the family screens (f-home, f-person, f-records, f-switch-person) against a fake patient API:
// people and invitations, a person's page with locked rows that say why, the reports page only when shared,
// Stop helping only after the sheet's yes, and nothing that deletes the person's data (U37).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PatientApi, Person } from "../patient/types";
import type { MessagingApi } from "../messaging/api";
import { FamilyPeople, FamilyProfile, FamilyVisits } from "./FamilyWorkspace";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const asha: Person = { id: "l1", patient_id: "p-asha", relationship: "daughter", scopes: ["view_summary", "view_reports", "book_appointments"], status: "active", is_nri: true, invited_at: "2026-11-01T00:00:00Z", show_name: true, name: "Asha", next_appointment: null };
const gopal: Person = { id: "l2", patient_id: "p-gopal", relationship: "son", scopes: ["view_appointments"], status: "invited", is_nri: false, invited_at: "2026-12-10T00:00:00Z", show_name: true, name: "Gopal", next_appointment: null };

function fakeApi(people: Person[]) {
  const api = {
    offline: false,
    people: vi.fn(async () => people),
    accept: vi.fn(async () => undefined),
    revokeLink: vi.fn(async () => undefined),
    records: vi.fn(async () => ({ patient_id: "p-asha", relation: "family", my_scopes: asha.scopes, reports: [{ id: "r1" }, { id: "r2" }, { id: "r3" }], medicines: null, prescriptions: null })),
  };
  return api as unknown as PatientApi & typeof api;
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  window.scrollTo = () => undefined;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const byId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const all = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];

describe("family People and a person", () => {
  it("lists people you care for and invitations with Accept and Decline, initials avatars only", async () => {
    const api = fakeApi([asha, gopal]);
    act(() => root.render(createElement(FamilyPeople, { api, lang: "en", name: "Meena", onSubpage: () => undefined })));
    await flush();
    expect(host.textContent).toContain("People you care for");
    expect(host.textContent).toContain("Invitations");
    expect(host.textContent).toContain("Gopal invited you");
    expect(byId("fam-accept")).not.toBeNull();
    expect(byId("fam-decline")).not.toBeNull();
    expect(host.querySelectorAll("img").length).toBe(0);
    expect(all("ds-avatar").map((a) => a.textContent)).toEqual(["A", "G"]);
    await act(async () => byId("fam-accept")!.click());
    expect(api.accept).toHaveBeenCalledWith("l2");
  });

  it("a person's page: what they share, rows by permission, locked rows say why, no delete anywhere", async () => {
    const api = fakeApi([asha, gopal]);
    const sub = vi.fn();
    act(() => root.render(createElement(FamilyPeople, { api, lang: "en", name: "Meena", onSubpage: sub })));
    await flush();
    await act(async () => byId("fam-open")!.click());
    await flush();
    expect(sub).toHaveBeenLastCalledWith(true);
    expect(byId("fam-access")!.textContent).toContain("Asha shares:");
    expect(byId("fam-view-summary")!.textContent).toContain("3 reports · View only");
    expect(byId("fam-medicines-locked")!.textContent).toContain("Asha has not shared this");
    expect(byId("fam-visits-not-shared")!.textContent).toContain("Asha has not shared this");
    expect(byId("fam-add-locked")!.textContent).toContain("Asha has not allowed this");
    expect(byId("fam-view-book")).not.toBeNull(); // book_appointments is shared
    expect(byId("fam-medicines-locked")!.tagName).not.toBe("BUTTON"); // a locked row is not a dead button
    expect(host.textContent).not.toMatch(/Delete/i);
    expect(api.records).toHaveBeenCalledTimes(1);
  });

  it("Message a Doctor: no messages row while messaging is off; locked without message_doctors; with it, the person's conversations and doctors", async () => {
    const msg = {
      threads: vi.fn(async () => ({ items: [], unread: 0 })),
      doctors: vi.fn(async () => ({ items: [{ id: "d1", display_name: "Dr Kiran (synthetic)", specialties: [], languages: ["en"], organisation: "Synthetic Solo Practice", reply_days: 2, label: "synthetic_verified", cities: [] }], free: true })),
      open: vi.fn(async () => ({ id: "t1" })),
    };
    const messaging = msg as unknown as MessagingApi;
    // messaging off (no client): no row, nothing asked
    act(() => root.render(createElement(FamilyPeople, { api: fakeApi([asha]), lang: "en", name: "Meena", onSubpage: () => undefined })));
    await flush();
    await act(async () => byId("fam-open")!.click());
    await flush();
    expect(byId("fam-view-messages")).toBeNull();
    expect(byId("fam-messages-locked")).toBeNull();
    act(() => root.unmount());
    // messaging on, scope not given: a locked row that says why, nothing asked
    root = createRoot(host);
    act(() => root.render(createElement(FamilyPeople, { api: fakeApi([asha]), lang: "en", name: "Meena", onSubpage: () => undefined, messaging })));
    await flush();
    await act(async () => byId("fam-open")!.click());
    await flush();
    expect(byId("fam-messages-locked")!.textContent).toContain("Asha has not allowed this");
    expect(byId("fam-view-messages")).toBeNull();
    expect(msg.threads).not.toHaveBeenCalled();
    act(() => root.unmount());
    // messaging on with message_doctors: the row opens the person's Messages, back returns to the rows
    root = createRoot(host);
    const asha2: Person = { ...asha, scopes: [...asha.scopes, "message_doctors"] };
    act(() => root.render(createElement(FamilyPeople, { api: fakeApi([asha2]), lang: "en", name: "Meena", onSubpage: () => undefined, messaging })));
    await flush();
    await act(async () => byId("fam-open")!.click());
    await flush();
    expect(byId("fam-view-messages")!.textContent).toContain("Message doctors for Asha");
    await act(async () => byId("fam-view-messages")!.click());
    await flush();
    expect(byId("msg-patient")).not.toBeNull();
    expect(msg.threads).toHaveBeenCalledWith("p-asha");
    expect(byId("msg-not-emergency")).not.toBeNull();
    await act(async () => byId("msg-write")!.click());
    await flush();
    expect(msg.open).toHaveBeenCalledWith("p-asha", "d1");
    act(() => root.unmount());
    root = createRoot(host);
    act(() => root.render(createElement(FamilyPeople, { api: fakeApi([asha2]), lang: "en", name: "Meena", onSubpage: () => undefined, messaging })));
    await flush();
    await act(async () => byId("fam-open")!.click());
    await flush();
    await act(async () => byId("fam-view-messages")!.click());
    await flush();
    await act(async () => byId("pa-back")!.click());
    await flush();
    expect(byId("fam-rows")).not.toBeNull();
  });

  it("Stop helping asks in a sheet; Keep helping keeps the link; Yes stops it", async () => {
    const api = fakeApi([asha]);
    act(() => root.render(createElement(FamilyPeople, { api, lang: "en", name: "Meena", onSubpage: () => undefined })));
    await flush();
    await act(async () => byId("fam-open")!.click());
    await flush();
    expect(byId("fam-switch")).toBeNull(); // nobody else to switch to
    await act(async () => byId("fam-leave")!.click());
    expect(byId("fam-leave-confirm")!.textContent).toContain("Stop helping Asha?");
    await act(async () => byId("fam-leave-no")!.click());
    expect(byId("fam-leave-confirm")).toBeNull();
    expect(api.revokeLink).not.toHaveBeenCalled();
    await act(async () => byId("fam-leave")!.click());
    await act(async () => byId("fam-leave-yes")!.click());
    await flush();
    expect(api.revokeLink).toHaveBeenCalledWith("l1");
  });

  it("Switch person lists the people who share with you and the waiting invitation", async () => {
    const api = fakeApi([asha, gopal]);
    act(() => root.render(createElement(FamilyPeople, { api, lang: "en", name: "Meena", onSubpage: () => undefined })));
    await flush();
    await act(async () => byId("fam-open")!.click());
    await flush();
    await act(async () => byId("fam-switch")!.click());
    const sheet = byId("fam-switch-sheet")!;
    expect(sheet.textContent).toContain("Who are you helping?");
    expect(all("fam-switch-row").map((r) => r.textContent)).toEqual([expect.stringContaining("Asha"), expect.stringContaining("Invitation waiting")]);
  });

  it("Telugu and Hindi screens are in their language", async () => {
    const api = fakeApi([asha]);
    act(() => root.render(createElement(FamilyPeople, { api, lang: "te", name: "Meena", onSubpage: () => undefined })));
    await flush();
    expect(host.textContent).toContain("మీరు చూసుకునే వారు");
    act(() => root.render(createElement(FamilyPeople, { api, lang: "hi", name: "Meena", onSubpage: () => undefined })));
    await flush();
    expect(host.textContent).toContain("जिनकी आप देखभाल करते हैं");
  });
});

describe("family Visits and Profile", () => {
  it("visits in India time; people who do not share visits are named", async () => {
    const withVisit: Person = { ...asha, scopes: ["view_appointments"], next_appointment: { id: "a1", starts_at: "2026-12-17T05:00:00Z", doctor_name: "Dr Kiran", status: "confirmed", mode: "video" } as Person["next_appointment"] };
    const api = fakeApi([withVisit, { ...gopal, status: "active", scopes: ["view_reports"] }]);
    act(() => root.render(createElement(FamilyVisits, { api, lang: "en", emptyText: "none" })));
    await flush();
    expect(byId("fam-visit-row")!.textContent).toContain("Asha with Dr Kiran");
    expect(byId("fam-visit-row")!.textContent).toContain("India time");
    expect(byId("fam-visits")!.textContent).toContain("Gopal has not shared visits with you.");
  });
  it("Profile: language chips change the language, sign out is offered", async () => {
    const onLang = vi.fn();
    const out = vi.fn();
    act(() => root.render(createElement(FamilyProfile, { name: "Meena", lang: "en", onLang, onSignOut: out })));
    await act(async () => byId("fam-lang-hi")!.click());
    expect(onLang).toHaveBeenCalledWith("hi");
    await act(async () => byId("fam-signout")!.click());
    expect(out).toHaveBeenCalled();
  });
});
