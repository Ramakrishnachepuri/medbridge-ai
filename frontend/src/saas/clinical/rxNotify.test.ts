// @vitest-environment jsdom
// M10 batch, track RX: the prescription PDF with its opaque check code, the public check page, the doctor's
// "patient told" chip, the patient's email setting and the email link token. EN, TE and HI words for every
// status; no medicine or patient on the check page; nothing about the prescription in the QR address.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isStepUpRoute } from "../auth/stepUpRoutes";
import type { PatientApi, RxEmailPref } from "../patient/types";
import { RxEmailSetting } from "../patient/v2/RxEmailSetting";
import { buildRxPdf, PDF_STATUS, qrPayload, verifyUrl } from "./pdf";
import { VerifyView } from "./DoctorClinical";
import { downloadRxPdf, RxCheckCode, RxListPdfButton, RxNotifyChip, RxPdfButtons, RxStateNote } from "./RxDocs";
import { readRxLinkToken } from "./rxLink";
import { rxPdfBytes } from "./rxPdf";
import { RX_TEXT, rt, statusTone, statusWord } from "./rxText";
import type { ClinicalApi, Rx } from "./types";
import { fetchVerify, readVerifyCode, verifyCodeOfText } from "./verifyApi";
import { VerifyPage } from "./VerifyPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CODE = "AbCdEfGhIjKlMnOpQrStUv.0123456789abcdef";
const RID = "7c1b2a90-1111-4222-8333-944455556666";
const rx = (over: Partial<Rx> = {}): Rx =>
  ({
    id: RID, encounter_id: "e1", patient_id: "p1", status: "signed", provenance: "human", diagnosis: "Viral fever", advice: "", rule_check_passed: true, checks_acknowledged: true,
    signed_by: "u1", signed_at: "2026-12-18T10:00:00Z", signature_ref: "ab".repeat(32), doctor_name: "Dr Kiran", council: "SYNTH", registration_number: "SYN-D1", mode_used: "video", follow_up: false,
    items: [{ id: "i1", medicine_id: "m1", name_as_written: "paracetamol", strength: "500 mg", dose_text: "1 tablet", frequency_text: "Once a day", duration_days: 3, instructions: null, tm_list_at_issue: "O", provenance: "human", doctor_reviewed: true }],
    label: "Signed by Dr Kiran", is_simulated: false, ...over,
  }) as Rx;
const ascii = (b: Uint8Array) => new TextDecoder("latin1").decode(b);

let root: Root | null = null;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
async function draw(el: React.ReactElement) {
  root = createRoot(host);
  await act(async () => root!.render(el));
  await act(async () => new Promise((r) => setTimeout(r, 0)));
}
const tid = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;

describe("words (EN, TE, HI)", () => {
  it("every status has words in all three languages and unknown values never show a raw code", () => {
    for (const s of ["queued", "sent", "delivered", "delayed", "bounced", "complained", "failed", "suppressed", "email_off", "opted_out", "email_busy", "not_sent"]) {
      for (const l of ["en", "te", "hi"] as const) {
        const w = statusWord(l, "email", s)!;
        expect(w.length).toBeGreaterThan(3);
        expect(w).not.toContain("_");
      }
    }
    expect(statusWord("en", "email", "weird_value")).toBe(rt("en", "not_sent"));
    expect(statusWord("en", "email", null)).toBeNull();
    expect(statusWord("hi", "in_app", "sent")).toBe(RX_TEXT.inApp[2]);
    expect(statusWord("te", "in_app", "failed")).toBe(RX_TEXT.inAppFailed[1]);
    expect([statusTone("delivered"), statusTone("bounced"), statusTone("email_off")]).toEqual(["good", "bad", "quiet"]);
  });
  it("no table entry has a dash or names a brand other than MedBridge", () => {
    for (const [k, v] of Object.entries(RX_TEXT)) for (const s of v) expect(s, k).not.toMatch(/[\u2013\u2014]|RSPRS|Powered by|HIPAA|DPDP|ABDM/);
  });
});

describe("addresses carry only opaque codes", () => {
  it("the QR address is the site root with the check code in the fragment", () => {
    expect(verifyUrl("https://medbridge-review-web.onrender.com/", CODE)).toBe(`https://medbridge-review-web.onrender.com/#v=${CODE}`);
    expect(readVerifyCode(`#v=${CODE}`)).toBe(CODE);
    for (const bad of ["#v=", `#v=${CODE}x`, `#v=${RID}`, `#rx=${CODE}`, "#v=a.b"]) expect(readVerifyCode(bad)).toBeNull();
  });
  it("the email link token is read only in its exact shape", () => {
    const tok = "A".repeat(43);
    expect(readRxLinkToken(`#rx=${tok}`)).toBe(tok);
    for (const bad of ["#rx=short", `#rx=${tok}A`, `?rx=${tok}`, `#v=${tok}`]) expect(readRxLinkToken(bad)).toBeNull();
  });
  it("redeeming the link and the email setting are confirm-it-is-you routes", () => {
    expect(isStepUpRoute("POST", "/rx-links/redeem")).toBe(true);
    expect(isStepUpRoute("PUT", "/patient/p1/rx-email")).toBe(true);
    expect(isStepUpRoute("GET", "/patient/p1/rx-email")).toBe(false);
  });
});

describe("PDF with the check code", () => {
  it("prints the code and the fingerprint, the QR holds the check address, the demo watermark stays", () => {
    const pdf = ascii(buildRxPdf(rx(), "Asha", new Date("2026-12-18T10:00:00Z"), { url: verifyUrl("https://x.example.test", CODE), code: CODE, hashPrefix: "abababababababab", status: "signed" }));
    expect(pdf).toContain(`(${CODE}) Tj`);
    expect(pdf).toContain("Content fingerprint: abababababababab");
    expect(pdf).toContain("DEMO ONLY - NOT A VALID PRESCRIPTION");
    expect(pdf).not.toContain(qrPayload(rx())); // the old internal payload (row id + full hash) is not on it
    expect(pdf).not.toContain(PDF_STATUS.revoked);
  });
  it("a withdrawn or replaced prescription says so on the PDF", () => {
    for (const st of ["revoked", "superseded"]) {
      const pdf = ascii(buildRxPdf(rx({ status: st }), "Asha", new Date(), { url: "https://x.example.test/#v=" + CODE, code: CODE, hashPrefix: "ab", status: st }));
      expect(pdf).toContain(PDF_STATUS[st]);
    }
  });
  it("without the server's code (demo client) the M2 demo PDF is unchanged", async () => {
    const api = {} as ClinicalApi;
    const a = ascii(await rxPdfBytes(api, "t", rx(), "Asha", "https://x.example.test"));
    expect(a).toContain("Scan the QR in the MedBridge demo to check this hash.");
  });
});

describe("public check page", () => {
  it("valid: date, doctor, clinic; never a medicine or the patient; language switch", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ result: "valid", signed_on: "2026-12-18", doctor: { name: "Dr Kiran (synthetic)", council: "SYNTH", registration: "SYN-D1" }, clinic: "Kiran Solo Practice", hash_prefix: "abababababababab", demo: true }), { status: 200 }));
    vi.stubGlobal("fetch", f);
    await draw(createElement(VerifyPage, { code: CODE, base: "" }));
    expect(f).toHaveBeenCalledWith(`/api/v2/verify/rx/${encodeURIComponent(CODE)}`, expect.objectContaining({ credentials: "omit" }));
    expect(tid("rx-verify-result")?.dataset.result).toBe("valid");
    expect(tid("rx-verify-doctor")?.textContent).toBe("Dr Kiran (synthetic)");
    expect(tid("rx-verify-date")?.textContent).toBe("2026-12-18");
    expect(host.textContent).not.toMatch(/paracetamol|Asha/i);
    await act(async () => tid("rx-verify-lang-hi")!.click());
    expect(tid("rx-verify-result")?.textContent).toContain(RX_TEXT.valid[2]);
    for (const b of host.querySelectorAll("button")) expect(b.className).toContain("min-h-11");
  });
  it("withdrawn, replaced, invalid, switched off and unreachable each say so", async () => {
    for (const [body, status, want] of [
      [{ result: "withdrawn", signed_on: "2026-12-18", doctor: { name: "Dr K", council: null, registration: null }, clinic: "C" }, 200, RX_TEXT.vWithdrawn[0]],
      [{ result: "replaced", signed_on: "2026-12-18", doctor: { name: "Dr K", council: null, registration: null }, clinic: "C" }, 200, RX_TEXT.vReplaced[0]],
      [{ result: "invalid", demo: true }, 200, RX_TEXT.invalid[0]],
      [{ error: "not_found" }, 404, RX_TEXT.verifyOff[0]],
      [{ error: "rate_limited" }, 429, RX_TEXT.verifyError[0]],
    ] as const) {
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));
      await draw(createElement(VerifyPage, { code: CODE, base: "" }));
      expect(host.textContent).toContain(want);
      act(() => root!.unmount());
      root = null;
    }
    expect(await fetchVerify("", CODE, (async () => { throw new TypeError("offline"); }) as unknown as typeof fetch)).toBe("error");
  });
});

describe("doctor chip and patient buttons", () => {
  it("the chip shows what the patient was told and checks again on press", async () => {
    const st = vi.fn().mockResolvedValueOnce({ in_app: "sent", email: "sent", updated_at: null, delivery_status: true }).mockResolvedValueOnce({ in_app: "sent", email: "delivered", updated_at: null, delivery_status: true });
    const api = { rxNotifyStatus: st } as unknown as ClinicalApi;
    await draw(createElement(RxNotifyChip, { api, tenant: "t", rid: RID, lang: "en" }));
    expect(tid("rx-notify-inapp")?.textContent).toBe("Told in MedBridge");
    expect(tid("rx-notify-email")?.dataset.status).toBe("sent");
    await act(async () => tid("rx-notify-refresh")!.click());
    expect(tid("rx-notify-email")?.textContent).toBe("Email delivered");
    expect(tid("rx-notify-refresh")!.className).toContain("min-h-11");
  });
  it("email off reads Email off in Telugu too; no chip without the API", async () => {
    const api = { rxNotifyStatus: vi.fn().mockResolvedValue({ in_app: null, email: "email_off", updated_at: null, delivery_status: false }) } as unknown as ClinicalApi;
    await draw(createElement(RxNotifyChip, { api, tenant: "t", rid: RID, lang: "te" }));
    expect(tid("rx-notify-email")?.textContent).toBe(RX_TEXT.email_off[1]);
    expect(tid("rx-notify-inapp")).toBeNull();
    act(() => root!.unmount());
    await draw(createElement(RxNotifyChip, { api: {} as ClinicalApi, tenant: "t", rid: RID, lang: "en" }));
    expect(tid("rx-notify")).toBeNull();
  });
  it("Download builds the PDF with the server's code; a failure says so", async () => {
    const ver = vi.fn().mockResolvedValue({ verify_code: CODE, hash_prefix: "abababababababab", status: "signed", public_verify: true });
    const urls: Blob[] = [];
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (b: Blob) => (urls.push(b), "blob:x"), revokeObjectURL: () => undefined }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const api = { rxVerification: ver } as unknown as ClinicalApi;
    await draw(createElement(RxPdfButtons, { api, tenant: "t", rx: rx(), name: "Asha", lang: "en" }));
    await act(async () => tid("rx-download")!.click());
    expect(ver).toHaveBeenCalledWith("t", RID);
    expect(click).toHaveBeenCalled();
    const text = await new Promise<string>((res) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.readAsText(urls[0], "latin1");
    });
    expect(text).toContain(`(${CODE}) Tj`);
    ver.mockRejectedValueOnce(new Error("boom"));
    await act(async () => tid("rx-print")!.click());
    expect(tid("rx-docs-error")?.textContent).toBe(RX_TEXT.pdfFail[0]);
  });
  it("withdrawn and replaced prescriptions are marked for the patient", async () => {
    await draw(createElement("div", null, createElement(RxStateNote, { status: "revoked", lang: "hi" }), createElement(RxStateNote, { status: "superseded", lang: "en" }), createElement(RxStateNote, { status: "signed", lang: "en" })));
    expect([...host.querySelectorAll('[data-testid="rx-state"]')].map((e) => e.textContent)).toEqual([RX_TEXT.withdrawn[2], RX_TEXT.replaced[0]]);
  });
});

describe("patient email setting", () => {
  const pref = (over: Partial<RxEmailPref> = {}): RxEmailPref => ({ on: false, opted_out_at: null, suppressed: false, available: true, ...over });
  it("turns on and off through the API and shows the state", async () => {
    const set = vi.fn().mockResolvedValueOnce(pref({ on: true })).mockResolvedValueOnce(pref({ on: false, opted_out_at: "2026-12-18T10:00:00Z" }));
    const api = { rxEmail: vi.fn().mockResolvedValue(pref()), setRxEmail: set } as unknown as PatientApi;
    await draw(createElement(RxEmailSetting, { api, pid: "p1", lang: "en" }));
    expect(tid("rx-email-state")?.textContent).toBe("Emails are off");
    await act(async () => tid("rx-email-on")!.click());
    expect(set).toHaveBeenCalledWith("p1", true, "en");
    expect(tid("rx-email-setting")?.dataset.on).toBe("1");
    await act(async () => tid("rx-email-off")!.click());
    expect(set).toHaveBeenLastCalledWith("p1", false, "en");
    expect(tid("rx-email-state")?.textContent).toBe("Emails are off");
  });
  it("not available on this site: says so and the button cannot turn it on; bounced is explained", async () => {
    const api = { rxEmail: vi.fn().mockResolvedValue(pref({ available: false, suppressed: true })), setRxEmail: vi.fn() } as unknown as PatientApi;
    await draw(createElement(RxEmailSetting, { api, pid: "p1", lang: "hi" }));
    expect(tid("rx-email-unavailable")?.textContent).toBe(RX_TEXT.emailUnavailable[2]);
    expect(tid("rx-email-bounced")?.textContent).toBe(RX_TEXT.emailBounced[2]);
    expect((tid("rx-email-on") as HTMLButtonElement).disabled).toBe(true);
  });
  it("draws nothing for a family member (the API refuses) or without the API", async () => {
    const api = { rxEmail: vi.fn().mockRejectedValue(new Error("not_found")), setRxEmail: vi.fn() } as unknown as PatientApi;
    await draw(createElement(RxEmailSetting, { api, pid: "p1", lang: "en" }));
    expect(tid("rx-email-setting")).toBeNull();
    act(() => root!.unmount());
    await draw(createElement(RxEmailSetting, { api: {} as PatientApi, pid: "p1", lang: "en" }));
    expect(tid("rx-email-setting")).toBeNull();
  });
});

describe("doctor PDF: the same generator and the same check code as the patient's PDF", () => {
  const ver = () => vi.fn().mockResolvedValue({ verify_code: CODE, hash_prefix: "abababababababab", status: "signed", public_verify: true });
  async function blobText(b: Blob): Promise<string> {
    return new Promise<string>((res) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.readAsText(b, "latin1");
    });
  }
  it("the doctor's list download is byte for byte the patient's PDF (QR address, printed check code, no old payload)", async () => {
    const urls: Blob[] = [];
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (b: Blob) => (urls.push(b), "blob:x"), revokeObjectURL: () => undefined }));
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const api = { rxVerification: ver() } as unknown as ClinicalApi;
    await draw(createElement(RxListPdfButton, { api, tenant: "t", rx: rx(), name: "Asha", label: "Download PDF (demo)", lang: "en" }));
    await act(async () => tid("rx-list-pdf")!.click());
    const doctor = await blobText(urls[0]);
    const patient = ascii(await rxPdfBytes(api, "t", rx(), "Asha", window.location.origin));
    expect(doctor).toBe(patient);
    expect(doctor).toContain(`(${CODE}) Tj`);
    expect(doctor).not.toContain(qrPayload(rx()));
    const direct = await downloadRxPdf(api, "t", rx(), "Asha");
    expect(ascii(direct)).toBe(patient);
  });
  it("a failed check-code fetch on the doctor's list says so (no PDF with an old QR)", async () => {
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const api = { rxVerification: vi.fn().mockRejectedValue(new Error("boom")) } as unknown as ClinicalApi;
    await draw(createElement(RxListPdfButton, { api, tenant: "t", rx: rx(), name: "Asha", label: "Download PDF (demo)", lang: "te" }));
    await act(async () => tid("rx-list-pdf")!.click());
    expect(tid("rx-docs-error")?.textContent).toBe(RX_TEXT.pdfFail[1]);
  });
  it("the doctor sees the printed check code; nothing without the API", async () => {
    await draw(createElement(RxCheckCode, { api: { rxVerification: ver() } as unknown as ClinicalApi, tenant: "t", rid: RID, lang: "hi" }));
    expect(tid("rx-check-code")?.textContent).toBe(CODE);
    expect(host.textContent).toContain(RX_TEXT.checkCode[2]);
    act(() => root!.unmount());
    await draw(createElement(RxCheckCode, { api: {} as ClinicalApi, tenant: "t", rid: RID, lang: "en" }));
    expect(tid("rx-check-code")).toBeNull();
  });
  it("the doctor's Check view takes the QR address or the bare code and asks the public check", async () => {
    expect(verifyCodeOfText(`https://x.example/#v=${CODE}`)).toBe(CODE);
    expect(verifyCodeOfText(` ${CODE} `)).toBe(CODE);
    expect(verifyCodeOfText("hello")).toBeNull();
    const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ result: "withdrawn", signed_on: "2026-12-18" }), { status: 200 }));
    vi.stubGlobal("fetch", f);
    const verifyRx = vi.fn();
    await draw(createElement(VerifyView, { api: { verifyRx } as unknown as ClinicalApi, tenant: "t", lang: "en", base: "" }));
    const inp = tid("verify-input") as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(inp, `https://x.example/#v=${CODE}`);
      inp.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => tid("verify-submit")!.click());
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(String(f.mock.calls[0][0])).toContain(`/api/v2/verify/rx/${encodeURIComponent(CODE)}`);
    expect(verifyRx).not.toHaveBeenCalled();
    expect(tid("verify-result")?.textContent).toBe(RX_TEXT.vWithdrawn[0]);
  });
});
