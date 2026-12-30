// @vitest-environment jsdom
// saas-int integration (P5.4 Home hooks): Upload Prescription and Scan Medicine are asked of the server only through
// GET /auth/options (medicine_reads and records_library both true, else no tile); the hook asks nothing without the
// records library client; each tile opens My Health Records on its own standard folder, and the library opens there
// (the folder chip pressed, the list asked for that folder, a file added goes there). Synthetic data only.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HttpClient } from "../../http";
import type { RecordsApi } from "../../records/api";
import { RecordsLibrary } from "../../records/Library";
import { canOf } from "../../records/logic";
import { HttpPatient } from "../http";
import type { PatientApi } from "../types";
import { moduleRoute, useMedicineReads } from "./moduleRoutes";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const PID = "20000000-0000-0000-0000-000000000001";
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)));

describe("P5.4 Home hooks", () => {
  it("open Upload Prescription and Scan Medicine on their own library folders, and Message a Doctor and My Credits on their tabs", () => {
    expect(moduleRoute("upload_prescription")).toEqual(["records", "library:printed_prescriptions"]);
    expect(moduleRoute("scan_medicine")).toEqual(["records", "library:medicine_photos"]);
    expect(moduleRoute("messages")).toEqual(["messages"]);
    expect(moduleRoute("credits")).toEqual(["credits"]);
  });
  it("are served only when GET /auth/options says medicine_reads and records_library", async () => {
    const ask = async (o: unknown) => {
      const request = vi.fn(async () => (o instanceof Error ? Promise.reject(o) : o));
      const on = await new HttpPatient({ request } as unknown as HttpClient).medicineReadsAvailable();
      expect(request).toHaveBeenCalledWith("GET", "/auth/options");
      return on;
    };
    expect(await ask({ medicine_reads: true, records_library: true })).toBe(true);
    expect(await ask({ medicine_reads: true, records_library: false })).toBe(false);
    expect(await ask({ medicine_reads: false, records_library: true })).toBe(false);
    expect(await ask({ records_library: true })).toBe(false);
    expect(await ask(new Error("offline"))).toBe(false);
  });
  it("ask nothing without the records library client, and turn on once the server says so", async () => {
    const Probe = ({ api }: { api: PatientApi }) => createElement("p", { "data-testid": "on" }, String(useMedicineReads(api)));
    const avail = vi.fn(async () => true);
    await act(async () => root.render(createElement(Probe, { api: { medicineReadsAvailable: avail } as unknown as PatientApi })));
    await flush();
    expect(q("on")!.textContent).toBe("false");
    expect(avail).not.toHaveBeenCalled();
    await act(async () => root.render(createElement(Probe, { api: { library: {}, medicineReadsAvailable: avail } as unknown as PatientApi })));
    await flush();
    expect(avail).toHaveBeenCalledTimes(1);
    expect(q("on")!.textContent).toBe("true");
  });
  it("the library opens on the folder it is given, and a file added goes there", async () => {
    const list = vi.fn(async () => ({ items: [], total: 0 }));
    const upload = vi.fn(async () => ({ id: "d1", held: false, scan_status: "clean" }));
    const keys = ["medical_reports", "handwritten_prescriptions", "printed_prescriptions", "medicine_photos", "other"];
    const api = {
      storage: async () => ({ used: 0, limit: 26214400, file_limit: 5242880, percent: 0, files: 0, in_bin: 0, held: 0 }),
      folders: async () => keys.map((k, i) => ({ id: `f-${k}`, kind: "system", system_key: k, name: "", sort: i, count: 0 })),
      list,
      upload,
    } as unknown as RecordsApi;
    await act(async () => root.render(createElement(RecordsLibrary, { api, pid: PID, lang: "en", can: canOf("owner"), startFolder: "medicine_photos" })));
    await flush();
    expect(list.mock.calls[0]).toEqual([PID, expect.objectContaining({ folder: "medicine_photos" })]);
    expect(q("rec-folder-medicine_photos")!.getAttribute("aria-pressed")).toBe("true");
    expect(q("rec-folder-all")!.getAttribute("aria-pressed")).toBe("false");
    expect(q("rec-folder-printed_prescriptions")!.getAttribute("aria-pressed")).toBe("false");
    const input = q("rec-camera-input") as HTMLInputElement; // the camera photo, as Scan Medicine is used
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const file = new File([jpeg], "tablet strip.jpg", { type: "image/jpeg" });
    // jsdom 25 File has no arrayBuffer(); a browser File does, and the library reads the photo through it
    if (typeof file.arrayBuffer !== "function") Object.defineProperty(file, "arrayBuffer", { value: async () => jpeg.slice().buffer });
    await act(async () => {
      Object.defineProperty(input, "files", { value: [file], configurable: true });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flush();
    await flush();
    expect(upload).toHaveBeenCalledTimes(1);
    expect((upload.mock.calls[0] as unknown[])[3]).toMatchObject({ folder: "medicine_photos" });
  });
});
