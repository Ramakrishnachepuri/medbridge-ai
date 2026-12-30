// @vitest-environment jsdom
// wire-ux (2.13) the doctor's "Files shared with you" with a fake API: nothing is drawn when the library is not served
// (null) or the API has no such method (demo); each active sharing shows the patient's name (initials, no photo), until
// when and its files; Open reads the file through the grant in the doctor's clinic and shows it, Download saves it; a
// sharing stopped since the list was read says so and the list is read again (the revoked files are gone); an empty
// list says what will appear; Telugu and Hindi words with no em or en dashes; the HTTP client asks auth/options first.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HttpClient } from "../http";
import { HttpClinical } from "./http";
import { SharedFiles } from "./SharedFiles";
import { SF } from "./sharedFilesText";
import type { ClinicalApi, DoctorPatient, SharedGrant } from "./types";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  (URL as unknown as { createObjectURL: (b: Blob) => string }).createObjectURL = () => "blob:synthetic";
  (URL as unknown as { revokeObjectURL: (u: string) => void }).revokeObjectURL = () => undefined;
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined); // jsdom has no download
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const qa = (id: string) => [...host.querySelectorAll(`[data-testid="${id}"]`)] as HTMLElement[];
const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => await Promise.resolve());
};
const PID = "20000000-0000-0000-0000-000000000001";
const GRANT: SharedGrant = {
  grant_id: "g1",
  patient_id: PID,
  valid_until: "2027-01-20T10:00:00Z",
  documents: [
    { id: "d1", patient_id: PID, folder_key: "medical_reports", mime: "application/pdf", bytes: 20480, page_count: 2, doc_date: "2026-12-01", uploaded_at: "2026-12-02T10:00:00Z", title: "Blood test (synthetic)", hospital: "Synthetic Lab", doctor: "" },
    { id: "d2", patient_id: PID, folder_key: "medicine_photos", mime: "image/jpeg", bytes: 2048, page_count: null, doc_date: null, uploaded_at: "2026-12-03T10:00:00Z", title: "", hospital: "", doctor: "" },
  ],
};
const PATIENT = { patient_id: PID, name: "Asha Synthetic", dob: null, sex: null, scopes: ["reports"], valid_until: "2027-01-20T10:00:00Z", next_appointment: null } as DoctorPatient;
const draw = async (api: Partial<ClinicalApi>, lang: "en" | "te" | "hi" = "en") => {
  root = createRoot(host);
  await act(async () => root.render(createElement(SharedFiles, { api: { patients: async () => [PATIENT], ...api } as ClinicalApi, tenant: "t1", lang })));
  await flush();
};

describe("SharedFiles (2.13)", () => {
  it("draws nothing when the library is not served or the API has no such method (demo)", async () => {
    await draw({ sharedDocuments: async () => null });
    expect(q("sf-section")).toBeNull();
    act(() => root.unmount());
    await draw({});
    expect(q("sf-section")).toBeNull();
  });

  it("lists each sharing with the patient's name, until when and its files; Open and Download go through the grant", async () => {
    const content = vi.fn(async () => new Blob(["%PDF-1.4"], { type: "application/pdf" }));
    await draw({ sharedDocuments: async () => [GRANT], sharedDocumentContent: content });
    expect(q("sf-patient")!.textContent).toBe("Asha Synthetic");
    expect(q("sf-avatar")!.textContent).toBe("AS");
    expect(q("sf-until")!.textContent).toContain("2 files");
    expect(qa("sf-doc-title").map((e) => e.textContent)).toEqual(["Blood test (synthetic)", "Untitled file"]);
    expect(qa("sf-open")[0].getAttribute("aria-label")).toBe("Open Blood test (synthetic)");
    expect(host.querySelector("img")).toBeNull();
    await act(async () => qa("sf-open")[0].click());
    await flush();
    expect(content).toHaveBeenCalledWith("t1", "d1", false);
    expect(q("sf-preview")!.tagName).toBe("IFRAME");
    expect(q("sf-preview")!.getAttribute("sandbox")).toBe("");
    await act(async () => q("sf-close")!.click());
    expect(q("sf-preview")).toBeNull();
    await act(async () => qa("sf-download")[1].click());
    await flush();
    expect(content).toHaveBeenLastCalledWith("t1", "d2", true);
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1);
    expect(q("sf-next")).not.toBeNull();
  });

  it("a sharing stopped since the list was read: says so and reads the list again, where it is gone", async () => {
    const list = vi.fn().mockResolvedValueOnce([GRANT]).mockResolvedValueOnce([]);
    await draw({ sharedDocuments: list, sharedDocumentContent: async () => Promise.reject(new Error("not_found")) });
    await act(async () => qa("sf-open")[0].click());
    await flush();
    expect(q("sf-msg")!.textContent).toContain("no longer shared");
    expect(list).toHaveBeenCalledTimes(2);
    expect(q("sf-grant")).toBeNull();
    expect(q("sf-empty")).not.toBeNull();
  });

  it("a failed read says so; the patient's name falls back to 'A patient' when it is not known", async () => {
    await draw({ sharedDocuments: async () => Promise.reject(new Error("x")) });
    expect(q("sf-failed")).not.toBeNull();
    act(() => root.unmount());
    await draw({ sharedDocuments: async () => [GRANT], patients: async () => [] }, "hi");
    expect(q("sf-patient")!.textContent).toBe(SF.aPatient[2]);
    expect(q("sf-section")!.textContent).toContain(SF.title[2]);
  });

  it("every word in English, Telugu and Hindi, no em or en dashes", () => {
    for (const [k, t] of Object.entries(SF)) {
      expect(t, k).toHaveLength(3);
      for (const s of t) expect(s, k).not.toMatch(/[\u2013\u2014]/);
      expect(t[1], k).not.toEqual(t[0]);
      expect(t[2], k).not.toEqual(t[0]);
    }
  });
});

describe("HttpClinical shared documents (2.13)", () => {
  it("asks auth/options first and never calls the doctor route while the library is off", async () => {
    const request = vi.fn().mockResolvedValue({ records_library: false });
    const api = new HttpClinical({ request } as unknown as HttpClient);
    expect(await api.sharedDocuments("t1")).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0].slice(0, 2)).toEqual(["GET", "/auth/options"]);
  });
  it("reads the list in the doctor's clinic and a file through the grant", async () => {
    const request = vi.fn().mockResolvedValueOnce({ records_library: true }).mockResolvedValueOnce({ items: [GRANT] });
    const file = vi.fn().mockResolvedValue(new Blob(["x"]));
    const api = new HttpClinical({ request, file } as unknown as HttpClient);
    expect(await api.sharedDocuments("t1")).toEqual([GRANT]);
    expect(request.mock.calls[1]).toEqual(["GET", "/doctor/shared-documents", undefined, "t1"]);
    await api.sharedDocumentContent("t1", "d1");
    await api.sharedDocumentContent("t1", "d 2", true);
    expect(file.mock.calls).toEqual([["/documents/d1/content", "t1"], ["/documents/d%202/content?download=1", "t1"]]);
  });
});
