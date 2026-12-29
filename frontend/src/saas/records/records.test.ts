// P5.L My Health Records library: the logic of the screens (headers, file kinds, several JPEG pages into one PDF,
// the timeline by month, refusals, who may do what), the client's headers (X-MB-Meta, X-MB-Query, Idempotency-Key
// with the one retry after a refresh), the "Confirm it is you" routes, the words in three languages, and no em or
// en dash anywhere in the library's sources. Synthetic data only.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isStepUpRoute } from "../auth/stepUpRoutes";
import { HttpClient } from "../http";
import { HttpRecords } from "./api";
import { b64url, byMonth, canOf, fileKind, fromB64url, jpegInfo, jpegsToPdf, MAX_PAGES, monthText, newKey, sizeText, uploadOutcome } from "./logic";
import { FOLDER_NAMES, folderName, REC, rt } from "./text";

/** A tiny synthetic JPEG: SOI, APP0, DQT stub, SOF0 (w x h, channels), SOS, a few bytes, EOI. Not decodable as a
 *  picture, but every header the PDF builder reads is real. */
function jpeg(w: number, h: number, ch = 3, filler: number[] = [0x11, 0x22, 0x33]): Uint8Array {
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00];
  const dqt = [0xff, 0xdb, 0x00, 0x04, 0x00, 0x01];
  const comps: number[] = [];
  for (let i = 1; i <= ch; i++) comps.push(i, 0x11, 0x00);
  const sofLen = 8 + 3 * ch;
  const sof = [0xff, 0xc0, sofLen >> 8, sofLen & 255, 8, h >> 8, h & 255, w >> 8, w & 255, ch, ...comps];
  const sos = [0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00];
  return Uint8Array.from([0xff, 0xd8, ...app0, ...dqt, 0xff, 0xff, ...sof, ...sos, ...filler, 0xff, 0xd9]);
}
const ascii = (u: Uint8Array) => Array.from(u, (b) => String.fromCharCode(b)).join("");

describe("headers in base64url (X-MB-Meta, X-MB-Query)", () => {
  it("UTF-8 in three languages, no padding, no + or /, and back", () => {
    for (const s of ["Blood test (synthetic)", "రక్త పరీక్ష", "रक्त जाँच", JSON.stringify({ title: "a?b/c+d", keep_duplicate: true })]) {
      const e = b64url(s);
      expect(e).toMatch(/^[A-Za-z0-9_-]*$/);
      expect(fromB64url(e)).toBe(s);
    }
  });
});

describe("file kinds from the first bytes", () => {
  it("PDF, JPEG, PNG; anything else refused before the upload", () => {
    expect(fileKind(new TextEncoder().encode("%PDF-1.7"))).toBe("application/pdf");
    expect(fileKind(jpeg(10, 10).subarray(0, 8))).toBe("image/jpeg");
    expect(fileKind(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
    expect(fileKind(new TextEncoder().encode("<html>"))).toBeNull();
    expect(fileKind(Uint8Array.from([0x50, 0x4b, 0x03, 0x04]))).toBeNull();
    expect(fileKind(new Uint8Array())).toBeNull();
  });
  it("sizes as people read them", () => {
    expect(sizeText(900)).toBe("900 B");
    expect(sizeText(512 * 1024)).toBe("512 KB");
    expect(sizeText(4.2 * 1024 * 1024)).toBe("4.2 MB");
    expect(sizeText(25 * 1024 * 1024)).toBe("25 MB");
  });
});

describe("several photographed pages into one PDF (baseline 1.5)", () => {
  it("reads width, height and channels from the frame header, past fill bytes", () => {
    expect(jpegInfo(jpeg(1240, 1754))).toEqual({ width: 1240, height: 1754, channels: 3 });
    expect(jpegInfo(jpeg(800, 600, 1))).toEqual({ width: 800, height: 600, channels: 1 });
    expect(jpegInfo(jpeg(300, 400, 4))).toEqual({ width: 300, height: 400, channels: 4 });
    expect(jpegInfo(new TextEncoder().encode("%PDF-1.4"))).toBeNull();
    expect(jpegInfo(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]))).toBeNull();
  });
  it("one page object per photo under one /Type /Pages tree, images as they are, a valid xref and %%EOF", () => {
    const pages = [jpeg(1240, 1754), jpeg(1754, 1240, 1), jpeg(600, 800, 4)];
    const pdf = jpegsToPdf(pages);
    const s = ascii(pdf);
    expect(s.startsWith("%PDF-1.4\n")).toBe(true);
    expect(s.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(s).toContain("/Type /Pages /Kids [3 0 R 6 0 R 9 0 R] /Count 3");
    expect(s.match(/\/Type \/Page(?![a-z])/g)).toHaveLength(3); // what the server counts as pages
    expect(s).toContain("/Width 1240 /Height 1754 /ColorSpace /DeviceRGB");
    expect(s).toContain("/ColorSpace /DeviceGray");
    expect(s).toContain("/ColorSpace /DeviceCMYK /Decode [1 0 1 0 1 0 1 0]");
    expect(s).toContain("/MediaBox [0 0 842 595]"); // a landscape photo gets a landscape page
    // each JPEG is inside the file byte for byte
    for (const p of pages) expect(s.includes(ascii(p))).toBe(true);
    // the xref offsets point at "n 0 obj"
    const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(s)![1]);
    expect(s.slice(startxref, startxref + 4)).toBe("xref");
    const rows = s.slice(startxref).split("\n").slice(3, 3 + 11);
    rows.forEach((r, i) => {
      const off = Number(r.slice(0, 10));
      expect(s.slice(off, off + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`);
    });
    // nothing the server's PDF check holds for a safety check, in the parts the builder writes
    const skeleton = s.split(/stream\n[\s\S]*?\nendstream/).join("").toLowerCase();
    for (const bad of ["/js", "/javascript", "/launch", "/embeddedfile", "/openaction", "/encrypt", "/xfa"]) expect(skeleton.includes(bad)).toBe(false);
  });
  it("refuses a page that is not a JPEG, no page, or more than the most pages", () => {
    expect(() => jpegsToPdf([new TextEncoder().encode("%PDF-1.4")])).toThrow("not_jpeg");
    expect(() => jpegsToPdf([])).toThrow("page_count");
    expect(() => jpegsToPdf(Array.from({ length: MAX_PAGES + 1 }, () => jpeg(10, 10)))).toThrow("page_count");
    expect(jpegsToPdf(Array.from({ length: MAX_PAGES }, () => jpeg(10, 10))).byteLength).toBeGreaterThan(0);
  });
});

describe("timeline by month (2.12)", () => {
  it("newest month first, order inside a month kept, undated items last", () => {
    const g = byMonth([
      { date: "2026-12-20", id: "a" },
      { date: "2026-12-02", id: "b" },
      { date: "2026-03-14", id: "c" },
      { date: "2025-11-30", id: "d" },
      { date: "", id: "e" },
    ]);
    expect(g.map((x) => x.month)).toEqual(["2026-12", "2026-03", "2025-11", "0000-00"]);
    expect(g[0].items.map((x) => x.id)).toEqual(["a", "b"]);
  });
  it("month names in English, Telugu and Hindi with Western digits", () => {
    expect(monthText("2026-03", "en")).toBe("March 2026");
    for (const l of ["te", "hi"] as const) {
      const t = monthText("2026-03", l);
      expect(t).toContain("2026");
      expect(t).not.toMatch(/[\u0C66-\u0C6F\u0966-\u096F]/);
    }
  });
});

describe("refusals and who may do what", () => {
  it("each server code has its own words", () => {
    expect(uploadOutcome("duplicate", 409)).toBe("duplicate");
    expect(uploadOutcome("file_too_large", 413)).toBe("tooBig");
    expect(uploadOutcome("storage_full", 409)).toBe("full");
    expect(uploadOutcome("uploads_paused", 503)).toBe("paused");
    expect(uploadOutcome("rate_limited", 429)).toBe("busy");
    expect(uploadOutcome("file_type", 415)).toBe("type");
    expect(uploadOutcome("refused", 409)).toBe("failed");
  });
  it("owner and guardian everything; family edits only with manage_records; sharing and delete for good never", () => {
    expect(canOf("owner")).toEqual({ manage: true, owner: true });
    expect(canOf("guardian")).toEqual({ manage: true, owner: true });
    expect(canOf("family", ["view_reports"])).toEqual({ manage: false, owner: false });
    expect(canOf("family", ["view_reports", "manage_records"])).toEqual({ manage: true, owner: false });
  });
  it("a fresh Idempotency-Key per press", () => {
    const a = newKey("rec-up");
    expect(a).toMatch(/^rec-up-[A-Za-z0-9-]{8,}$/);
    expect(newKey("rec-up")).not.toBe(a);
  });
  it("sharing and deleting for good ask 'Confirm it is you'; moving to the bin and the rest do not", () => {
    expect(isStepUpRoute("POST", "/documents/share")).toBe(true);
    expect(isStepUpRoute("DELETE", "/documents/0b8f6f1c-1111-4111-8111-111111111111?permanent=1")).toBe(true);
    expect(isStepUpRoute("DELETE", "/documents/0b8f6f1c-1111-4111-8111-111111111111")).toBe(true); // the server asks only with ?permanent=1
    expect(isStepUpRoute("POST", "/documents/x/restore")).toBe(false);
    expect(isStepUpRoute("PATCH", "/documents/x")).toBe(false);
    expect(isStepUpRoute("GET", "/documents/x/content")).toBe(false);
    expect(isStepUpRoute("POST", "/patient/p/documents")).toBe(false);
  });
});

type Call = { url: string; init: RequestInit };
function fakeFetch(responses: { status: number; body: unknown }[]) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const r = responses.shift() ?? { status: 500, body: {} };
      return { ok: r.status < 400, status: r.status, json: async () => r.body, headers: new Headers({ "content-type": "application/json" }) } as unknown as Response;
    }),
  );
  vi.stubGlobal("navigator", { userAgent: "vitest" });
  return calls;
}
const hdr = (c: Call) => c.init.headers as Record<string, string>;
afterEach(() => vi.unstubAllGlobals());

describe("HttpRecords against HttpClient", () => {
  it("storage asks GET /auth/options first: with records_library off (or an older server) /storage is never asked", async () => {
    const calls = fakeFetch([{ status: 200, body: { registration: "off", records_library: false } }]);
    const r = new HttpRecords(new HttpClient("https://api.test"));
    const err = await r.storage("p1").catch((x) => x);
    expect(err.status).toBe(404);
    await r.storage("p1").catch(() => undefined);
    expect(calls.map((x) => x.url)).toEqual(["https://api.test/api/v2/auth/options"]);
    const old = fakeFetch([{ status: 200, body: { registration: "off" } }]);
    expect(await new HttpRecords(new HttpClient("https://api.test")).storage("p1").catch((x) => x.status)).toBe(404);
    expect(old.map((x) => x.url)).toEqual(["https://api.test/api/v2/auth/options"]);
  });
  it("storage with records_library on: one options call, then /storage for each person", async () => {
    const calls = fakeFetch([
      { status: 200, body: { records_library: true } },
      { status: 200, body: { used: 0, limit: 26214400, file_limit: 5242880, percent: 0, files: 0, in_bin: 0, held: 0 } },
      { status: 200, body: { used: 0, limit: 26214400, file_limit: 5242880, percent: 0, files: 0, in_bin: 0, held: 0 } },
    ]);
    const r = new HttpRecords(new HttpClient("https://api.test"));
    expect((await r.storage("p1")).limit).toBe(26214400);
    await r.storage("p2");
    expect(calls.map((x) => x.url.replace("https://api.test/api/v2", ""))).toEqual(["/auth/options", "/patient/p1/storage", "/patient/p2/storage"]);
  });
  it("upload: the file is the body, details in X-MB-Meta, the same headers again on the one retry after a refresh", async () => {
    const calls = fakeFetch([
      { status: 200, body: { access_token: "a1", csrf_token: "c1", aal: "aal1", mfa: "not_required" } },
      { status: 401, body: { error: "unauthenticated" } },
      { status: 200, body: { access_token: "a2", csrf_token: "c2", aal: "aal1", mfa: "not_required" } },
      { status: 201, body: { id: "d1", scan_status: "clean" } },
    ]);
    const c = new HttpClient("https://api.test");
    await c.verifyOtp("ch", "123456");
    const r = new HttpRecords(c);
    const bytes = new TextEncoder().encode("%PDF-1.4 synthetic").buffer as ArrayBuffer;
    const out = await r.upload("p1", bytes, "application/pdf", { title: "రక్త పరీక్ష", folder: "medical_reports", via: "web" }, "rec-up-1");
    expect(out.id).toBe("d1");
    const [first, retry] = [calls[1], calls[3]];
    for (const x of [first, retry]) {
      expect(x.url).toBe("https://api.test/api/v2/patient/p1/documents");
      expect(hdr(x)["Content-Type"]).toBe("application/pdf");
      expect(hdr(x)["Idempotency-Key"]).toBe("rec-up-1");
      expect(JSON.parse(fromB64url(hdr(x)["X-MB-Meta"]))).toEqual({ title: "రక్త పరీక్ష", folder: "medical_reports", via: "web" });
      expect(x.url).not.toContain("title");
    }
    expect(hdr(retry).Authorization).toBe("Bearer a2");
    expect(new Uint8Array(retry.init.body as ArrayBuffer)).toEqual(new Uint8Array(bytes));
  });
  it("search words in X-MB-Query only, never in the address; Keep both re-sends with keep_duplicate", async () => {
    const calls = fakeFetch([
      { status: 200, body: { items: [], total: 0 } },
      { status: 409, body: { error: "duplicate", message: "This file is already in the library." } },
      { status: 201, body: { id: "d2" } },
    ]);
    const r = new HttpRecords(new HttpClient("https://api.test"));
    await r.list("p1", { q: "Apollo lipid", folder: "medical_reports", sort: "title" });
    expect(calls[0].url).toBe("https://api.test/api/v2/patient/p1/documents?folder=medical_reports&sort=title");
    expect(fromB64url(hdr(calls[0])["X-MB-Query"])).toBe("Apollo lipid");
    const bytes = new TextEncoder().encode("%PDF-1.4 x").buffer as ArrayBuffer;
    const err = await r.upload("p1", bytes, "application/pdf", { title: "x" }, "k1").catch((e) => e);
    expect(err.code).toBe("duplicate");
    expect(uploadOutcome(err.code, err.status)).toBe("duplicate");
    await r.upload("p1", bytes, "application/pdf", { title: "x", keep_duplicate: true }, "k2");
    expect(JSON.parse(fromB64url(hdr(calls[2])["X-MB-Meta"])).keep_duplicate).toBe(true);
  });
  it("share sends consent with the Idempotency-Key; delete for good is ?permanent=1; revoke is the existing route", async () => {
    const calls = fakeFetch([
      { status: 201, body: { grant_id: "g1", valid_until: "2027-01-04T00:00:00Z", files: 2 } },
      { status: 200, body: { ok: true } },
      { status: 200, body: { ok: true } },
      { status: 200, body: { ok: true } },
    ]);
    const r = new HttpRecords(new HttpClient("https://api.test"));
    await r.share("p1", ["d1", "d2"], "doc1", 7, "te", "rec-share-1");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ patient_id: "p1", document_ids: ["d1", "d2"], doctor_id: "doc1", days: 7, consent: true, language: "te" });
    expect(hdr(calls[0])["Idempotency-Key"]).toBe("rec-share-1");
    await r.toBin("d1");
    await r.purge("d1");
    await r.revokeShare("g1");
    expect(calls.slice(1).map((x) => `${x.init.method} ${x.url.replace("https://api.test/api/v2", "")}`)).toEqual(["DELETE /documents/d1", "DELETE /documents/d1?permanent=1", "POST /patient/grants/g1/revoke"]);
  });
});

describe("words in English, Telugu and Hindi", () => {
  it("every phrase has three non-empty versions with the same placeholders", () => {
    for (const [k, v] of Object.entries({ ...REC, ...FOLDER_NAMES })) {
      expect(v, k).toHaveLength(3);
      const ph = v.map((x) => [...x.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(","));
      for (const x of v) expect(x.trim().length, k).toBeGreaterThan(0);
      expect(new Set(ph).size, `${k} placeholders`).toBe(1);
    }
    expect(Object.keys(FOLDER_NAMES)).toEqual(["medical_reports", "handwritten_prescriptions", "printed_prescriptions", "medicine_photos", "discharge_summaries", "consultation_notes", "referral_letters", "other"]);
  });
  it("fills placeholders and names standard and own folders", () => {
    expect(rt("en", "uploading", { n: 2, total: 5 })).toBe("Adding 2 of 5");
    expect(rt("hi", "days", { n: 7 })).toBe("7 दिन");
    expect(folderName("te", { kind: "system", system_key: "other", name: "" })).toBe("ఇతరాలు");
    expect(folderName("en", { kind: "custom", system_key: null, name: "Heart clinic" })).toBe("Heart clinic");
  });
  it("no em or en dash in the library's words or sources", () => {
    const dir = join(__dirname);
    const files = readdirSync(dir).filter((f) => /\.(ts|tsx)$/.test(f));
    expect(files.length).toBeGreaterThanOrEqual(6);
    const dash = new RegExp("[\\u2013\\u2014]");
    for (const f of files) expect(dash.test(readFileSync(join(dir, f), "utf8")), f).toBe(false);
    for (const [k, v] of Object.entries(REC)) for (const x of v) expect(dash.test(x), k).toBe(false);
  });
});
