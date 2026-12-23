// @vitest-environment jsdom
// M13 items 3 and 4: supporting documents in the onboarding workspace, the platform admin's view of them, and the
// workspace in Telugu and Hindi.
//   * a file of the wrong type, over 2 MB, or a sixth file is refused on the page and never sent
//   * a PDF is sent with its label; the list shows it; it can be removed until the application is sent; after
//     sending it shows as Sent with no Remove
//   * the platform admin lists the files of one application on request and opens one
//   * every onboarding string has English, Telugu and Hindi, the two translations differ from English, no dashes,
//     and choosing Telugu or Hindi changes the page and is kept
// Synthetic data and made-up file bytes only.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Applications, type ApplicationsApi } from "../admin/Applications";
import { LANG_KEY } from "../shell/prefs";
import type { Mine, MyDocument, OnboardingApi } from "./api";
import { Onboarding } from "./Onboarding";
import { ONB_TEXT } from "./onbText";
import { stepsFor } from "./steps";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let el: HTMLDivElement | null = null;
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("scrollTo", () => {});
});
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  root = el = null;
  vi.unstubAllGlobals();
  localStorage.clear();
});
const q = (id: string) => el!.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
async function render(node: React.ReactElement) {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(node));
  await act(async () => {});
}
async function click(id: string) {
  await act(async () => q(id)!.click());
  await act(async () => {});
}
async function choose(id: string, value: string) {
  const s = q(id) as HTMLSelectElement;
  await act(async () => {
    s.value = value;
    s.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => {});
}
async function pickFile(file: File) {
  const input = q("onb-doc-file") as HTMLInputElement;
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
}
const fileOf = (bytes: number, type: string, name = "synthetic.pdf") => new File([new Uint8Array(bytes)], name, { type });

function fakeApi(state: Partial<Mine> = {}) {
  const mine: Mine = { email: "dr.docs@example.test", mfa_enrolled: false, drafts: {}, applications: [], ...state };
  const docs: MyDocument[] = [];
  const api = {
    mine: vi.fn(async () => mine),
    save: vi.fn(async () => {}),
    submit: vi.fn(async () => {}),
    documents: vi.fn(async () => docs.map((d) => ({ ...d }))),
    addDocument: vi.fn(async (_k: string, label: MyDocument["label"], f: File) => {
      const d: MyDocument = { id: `d${docs.length + 1}`, label, content_type: f.type as MyDocument["content_type"], bytes: f.size, sent: false };
      docs.push(d);
      return d;
    }),
    removeDocument: vi.fn(async (id: string) => void docs.splice(docs.findIndex((d) => d.id === id), 1)),
    openDocument: vi.fn(async () => new Blob(["%PDF-1.4"], { type: "application/pdf" })),
  };
  return { api: api as typeof api & OnboardingApi, docs };
}

describe("supporting documents in the onboarding workspace", () => {
  it("refuses a wrong type, a file over 2 MB and a sixth file on the page; sends a PDF with its label", async () => {
    const { api } = fakeApi();
    await render(createElement(Onboarding, { api }));
    expect(q("onb-docs-none")).not.toBeNull();
    await pickFile(fileOf(10, "text/html", "x.html"));
    await click("onb-doc-add-file");
    expect(q("onb-doc-error")?.textContent).toContain("PDF, JPEG or PNG");
    await pickFile(fileOf(2 * 1024 * 1024 + 1, "application/pdf"));
    await click("onb-doc-add-file");
    expect(q("onb-doc-error")?.textContent).toContain("2 MB");
    expect(api.addDocument).not.toHaveBeenCalled();
    await choose("onb-doc-label", "degree_certificate");
    await pickFile(fileOf(2048, "application/pdf"));
    await click("onb-doc-add-file");
    expect(api.addDocument).toHaveBeenCalledTimes(1);
    expect(api.addDocument.mock.calls[0][0]).toBe("doctor");
    expect(api.addDocument.mock.calls[0][1]).toBe("degree_certificate");
    expect(q("onb-doc-0")?.textContent).toContain("Degree certificate");
    expect(q("onb-doc-0")?.textContent).toContain("PDF, 2 KB");
    // up to 5: the chooser goes away at the fifth
    for (let i = 0; i < 4; i++) {
      await pickFile(fileOf(100, "image/png", "p.png"));
      await click("onb-doc-add-file");
    }
    expect(q("onb-docs")?.dataset.count).toBe("5");
    expect(q("onb-doc-file")).toBeNull();
    // remove one, the chooser is back
    await click("onb-doc-remove-4");
    expect(api.removeDocument).toHaveBeenCalledWith("d5");
    expect(q("onb-docs")?.dataset.count).toBe("4");
    expect(q("onb-doc-file")).not.toBeNull();
  });
  it("a server refusal is shown in plain words", async () => {
    const { api } = fakeApi();
    const { ApiError } = await import("../types");
    api.addDocument.mockRejectedValueOnce(new ApiError(415, "file_type", "x"));
    await render(createElement(Onboarding, { api }));
    await pickFile(fileOf(10, "application/pdf"));
    await click("onb-doc-add-file");
    expect(q("onb-doc-error")?.textContent).toContain("PDF, JPEG or PNG");
  });
  it("after sending, files show as Sent with no Remove and no chooser", async () => {
    const { api, docs } = fakeApi({ applications: [{ id: "a1", kind: "doctor", status: "pending", submitted_at: "", decided_at: null, role: null, doctor_status: null, membership: false, invitation_waiting: false }] });
    docs.push({ id: "d1", label: "registration_certificate", content_type: "application/pdf", bytes: 4096, sent: true });
    await render(createElement(Onboarding, { api }));
    expect(q("onb-form")).toBeNull();
    expect(q("onb-doc-0")?.dataset.sent).toBe("true");
    expect(q("onb-doc-remove-0")).toBeNull();
    expect(q("onb-doc-file")).toBeNull();
    expect(q("onb-doc-0")?.textContent).toContain("Sent");
  });
  it("renders no document section when the api has no document calls", async () => {
    const { api } = fakeApi();
    const bare = { mine: api.mine, save: api.save, submit: api.submit } as OnboardingApi;
    await render(createElement(Onboarding, { api: bare }));
    expect(q("onb-workspace")).not.toBeNull();
    expect(q("onb-docs")).toBeNull();
  });
});

describe("the platform admin sees the files of an application", () => {
  it("lists them on request and opens one", async () => {
    const open = vi.fn(async () => new Blob(["x"], { type: "image/png" }));
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
    const winOpen = vi.fn();
    vi.stubGlobal("open", winOpen);
    const api: ApplicationsApi = {
      available: async () => true,
      list: async () => [{ id: "app1", kind: "doctor", email: "dr.docs@example.test", details: { full_name: "Dr Docs Synthetic" }, status: "pending", created_at: "" }],
      decide: async () => ({ next: null }),
      documents: vi.fn(async () => [{ id: "f1", label: "identity_proof", content_type: "image/png", bytes: 2048 }]),
      openDocument: open,
    };
    await render(createElement(Applications, { api, t: "00000000-0000-0000-0000-000000000001", lang: "en" }));
    await click("application-docs-show-app1");
    expect(q("application-docs-app1")?.textContent).toContain("Proof of identity");
    await click("application-doc-open-app1-0");
    expect(open).toHaveBeenCalledWith("00000000-0000-0000-0000-000000000001", "app1", "f1");
    expect(winOpen).toHaveBeenCalled();
  });
});

describe("the platform admin reads onboarding details in words (M13 demo finding 2026-12-23)", () => {
  it("qualifications, availability, the fee, languages and the clinic's doctors never read [object Object] or a raw key", async () => {
    const details = {
      full_name: "Dr Lists Synthetic", qualification: "MBBS", qualifications: [{ degree: "MBBS", institution: "Synthetic Medical College", year: "2017" }],
      availability: [{ day: "mon", start: "09:00", end: "13:00" }, { day: "thu", start: "16:00", end: "19:00" }], languages: [], consultation_fee_inr: 400,
      doctors: [{ name: "Dr Synthetic One", registration_number: "SYN-DR-0001" }], services: ["General medicine", "Vaccination"],
    };
    const api: ApplicationsApi = { available: async () => true, list: async () => [{ id: "app2", kind: "doctor", email: "dr.lists@example.test", details, status: "pending", created_at: "" }], decide: async () => ({ next: null }) };
    await render(createElement(Applications, { api, t: "00000000-0000-0000-0000-000000000001", lang: "en" }));
    const card = q("application-app2")!.textContent!;
    expect(card).not.toContain("[object Object]");
    expect(card).toContain("MBBS, Synthetic Medical College, 2017");
    expect(card).toContain("Mon 09:00 to 13:00; Thu 16:00 to 19:00");
    expect(card).toContain("Consultation fee (INR)400");
    expect(card).toContain("Dr Synthetic One (SYN-DR-0001)");
    expect(card).toContain("General medicine, Vaccination");
    for (const raw of ["consultation_fee_inr", "availability", "qualifications", "languages"]) expect(card).not.toContain(raw);
    // the flat copy of the qualifications is not shown twice
    expect(card).not.toContain("Qualification" + "MBBS");
  });
});

describe("the onboarding workspace in Telugu and Hindi", () => {
  it("every string has three non-empty versions; Telugu and Hindi differ from English; no dashes", () => {
    for (const [key, t] of Object.entries(ONB_TEXT)) {
      expect(t, key).toHaveLength(3);
      for (const s of t) {
        expect(s.trim().length, key).toBeGreaterThan(0);
        expect(/[\u2013\u2014]/.test(s), key).toBe(false);
      }
      expect(t[1], key).not.toBe(t[0]);
      expect(t[2], key).not.toBe(t[0]);
      expect(/[\u0C00-\u0C7F]/.test(t[1]), `${key} te`).toBe(true);
      expect(/[\u0900-\u097F]/.test(t[2]), `${key} hi`).toBe(true);
      // placeholders survive translation
      for (const m of t[0].match(/\{\w+\}/g) ?? []) expect(t[1].includes(m) && t[2].includes(m), key).toBe(true);
    }
  });
  it("choosing Telugu, then Hindi, changes the page and is kept", async () => {
    const { api } = fakeApi();
    await render(createElement(Onboarding, { api }));
    expect(q("onb-title")?.textContent).toBe(ONB_TEXT.title[0]);
    await choose("onb-lang", "te");
    expect(q("onb-title")?.textContent).toBe(ONB_TEXT.title[1]);
    expect(q("onb-submit")?.textContent).toBe(ONB_TEXT.send[1]);
    expect(q("onb-step-draft")?.textContent).toContain(ONB_TEXT.stDetails[1]);
    expect(localStorage.getItem(LANG_KEY)).toBe("te");
    await choose("onb-lang", "hi");
    expect(q("onb-title")?.textContent).toBe(ONB_TEXT.title[2]);
    expect(q("onb-docs")?.textContent).toContain(ONB_TEXT.docsTitle[2]);
    expect(localStorage.getItem(LANG_KEY)).toBe("hi");
  });
  it("opens in the language already chosen elsewhere; the timeline follows it", async () => {
    localStorage.setItem(LANG_KEY, "hi");
    const { api } = fakeApi();
    await render(createElement(Onboarding, { api }));
    expect(q("onb-title")?.textContent).toBe(ONB_TEXT.title[2]);
    expect(stepsFor("doctor", undefined, false, false, "te")[0].label).toBe(ONB_TEXT.stDetails[1]);
    expect(stepsFor("doctor", undefined, false, false)[0].label).toBe("Your details");
  });
});

describe("item 6: the sample preview before approval", () => {
  it("opens with made-up rows only, makes no server call and closes again; it is not offered after approval", async () => {
    const { api } = fakeApi();
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    await render(createElement(Onboarding, { api }));
    const before = { mine: api.mine.mock.calls.length, save: api.save.mock.calls.length, docs: api.documents.mock.calls.length };
    await click("onb-preview-open");
    expect(q("onb-preview")?.dataset.kind).toBe("doctor");
    expect(q("onb-preview-sample")?.textContent).toContain("made up");
    for (let i = 0; i < 3; i++) expect(q(`onb-preview-row-${i}`)?.textContent).toContain("(synthetic)");
    expect(q("onb-preview")!.querySelectorAll("input, textarea").length).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect({ mine: api.mine.mock.calls.length, save: api.save.mock.calls.length, docs: api.documents.mock.calls.length }).toEqual(before);
    await click("onb-preview-close");
    expect(q("onb-preview")).toBeNull();
    // clinic: the queue and the doctors' hours, in Hindi when chosen
    await click("onb-kind-clinic");
    await choose("onb-lang", "hi");
    await click("onb-preview-open");
    expect(q("onb-preview")?.dataset.kind).toBe("clinic");
    expect(q("onb-preview")?.textContent).toContain(ONB_TEXT.pvHours[2]);
    expect(q("onb-preview")?.textContent).toContain("09:00 से 13:00 तक");
  });
  it("is not offered once the application is approved", async () => {
    const { api } = fakeApi({ applications: [{ id: "a1", kind: "doctor", status: "approved", submitted_at: "", decided_at: "", role: "doctor", doctor_status: "under_review", membership: true, invitation_waiting: false }] });
    await render(createElement(Onboarding, { api }));
    expect(q("onb-preview-offer")).toBeNull();
    expect(q("onb-preview-open")).toBeNull();
  });
});
