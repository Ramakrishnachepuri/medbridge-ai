// @vitest-environment jsdom
// Message a Doctor web app: the client calls the right routes with an Idempotency-Key on sends and reschedules;
// doctor replies carry "Doctor reply" (never AI); message text is drawn as plain text (markup stays text); one short
// not-an-emergency line per screen with an emergency help link; a red-flag answer shows the emergency words with
// "Send to the doctor anyway"; sharing needs the consent box; the Home tile appears only when the server has
// messaging on (six tiles otherwise); the doctor's inbox shows unread counts, the basic profile and the setting.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../types";
import { MessagingApi, messagingFor, type MsgThread, type MsgThreadFull, type Transport } from "./api";
import { DoctorMessages } from "./DoctorMessages";
import { draftProblem, replyText, senderText, totalUnread } from "./logic";
import { PatientMessages } from "./PatientMessages";
import { MSG, mt } from "./text";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const PID = "20000000-0000-0000-0000-000000000001";
const TID = "70000000-0000-0000-0000-000000000001";
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  window.scrollTo = () => undefined;
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const qa = (id: string) => [...host.querySelectorAll(`[data-testid="${id}"]`)] as HTMLElement[];
const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => await Promise.resolve());
};
const click = async (el: HTMLElement | null) => {
  expect(el).not.toBeNull();
  await act(async () => el!.click());
  await flush();
};
const type = async (el: HTMLElement | null, v: string) => {
  const t = el as HTMLTextAreaElement;
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => {
    set.call(t, v);
    t.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

const THREAD: MsgThread = {
  id: TID, patient_id: PID, doctor_id: "40000000-0000-0000-0000-0000000000d1", doctor_name: "Dr Kiran (synthetic)", specialties: ["Internal Medicine"], organisation: "Synthetic Solo Practice",
  reply_days: 2, accepts_messages: true, status: "open", blocked_by: null, reported: false, last_message_at: "2026-12-29T05:00:00Z", unread: 1, price_cents: 0, started_as: "patient", created_at: "2026-12-29T04:00:00Z", side: "patient",
};
const FULL: MsgThreadFull = {
  ...THREAD,
  messages: [
    { id: "m1", sender_role: "patient", label: "patient", mine: true, text: "Hello doctor", document_ids: null, created_at: "2026-12-29T04:10:00Z", read_at: "2026-12-29T04:20:00Z" },
    { id: "m2", sender_role: "doctor", label: "doctor_reply", mine: false, text: "<script>alert(1)</script> Drink water", document_ids: null, created_at: "2026-12-29T05:00:00Z", read_at: null },
  ],
  documents: [{ id: "d1", title: "Lipid report (synthetic)", mime: "application/pdf", doc_date: "2026-12-01", folder_key: "medical_reports", available: false }],
  visits: [], can_book: true, can_share: true,
};

function fakeTransport(over: Partial<Record<string, (path: string, body: unknown, headers?: Record<string, string>) => unknown>> = {}) {
  const calls: { method: string; path: string; body: unknown; headers?: Record<string, string> }[] = [];
  const answer = (method: string, path: string, body: unknown, headers?: Record<string, string>) => {
    calls.push({ method, path, body, headers });
    const k = `${method} ${path.replace(/\?.*$/, "")}`;
    const f = over[k];
    if (f) return Promise.resolve().then(() => f(path, body, headers));
    if (k === `GET /threads`) return Promise.resolve(path.includes("patient_id") ? { items: [THREAD], unread: 1 } : { items: [{ ...THREAD, side: "doctor", person: { patient_id: PID, name: "Asha (synthetic)", age: 68, sex: "female", language: "te" } }], unread: 1, settings: { doctor_id: THREAD.doctor_id, accepts_messages: true, reply_days: 2, verified: true } });
    if (k === `GET /messaging/doctors`) return Promise.resolve({ items: [{ id: THREAD.doctor_id, display_name: "Dr Kiran (synthetic)", specialties: ["Internal Medicine"], languages: ["en", "te"], organisation: "Synthetic Solo Practice", reply_days: 2, label: "synthetic_verified", cities: [] }], free: true, price_cents: 0 });
    if (k === `GET /threads/${TID}`) return Promise.resolve(FULL);
    if (k === `POST /threads/${TID}/read`) return Promise.resolve({ ok: true, read: 1 });
    if (k === `POST /threads/${TID}/messages`) return Promise.resolve({ id: "m3", sender_role: "patient", label: "patient", mine: true, text: "x", document_ids: null, created_at: "", read_at: null, email_queued: false });
    if (k === `GET /patient/${PID}/documents`) return Promise.resolve({ items: [{ id: "d9", title: "CBC (synthetic)", folder_key: "medical_reports", doc_date: "2026-12-02", mime: "application/pdf", scan_status: "clean" }] });
    return Promise.reject(new ApiError(404, "not_found", "not found"));
  };
  const t: Transport = {
    request: <T,>(method: string, path: string, body?: unknown) => answer(method, path, body) as Promise<T>,
    send: <T,>(method: string, path: string, body: unknown, _tenant: string, headers: Record<string, string>) => answer(method, path, body, headers) as Promise<T>,
  };
  return { t, calls };
}

describe("messaging words and helpers", () => {
  it("every string has English, Telugu and Hindi and no em or en dash", () => {
    for (const [k, v] of Object.entries(MSG)) {
      expect(v.every((s) => s.trim().length > 0), k).toBe(true);
      expect(v.join(" "), k).not.toMatch(/[\u2013\u2014]/);
    }
  });
  it("labels a doctor's message as Doctor reply and one's own as You", () => {
    expect(senderText({ label: "doctor_reply", mine: false }, "en", "patient")).toBe("Doctor reply");
    expect(senderText({ label: "patient", mine: true }, "en", "patient")).toBe("You");
    expect(senderText({ label: "family", mine: false }, "hi", "doctor")).toBe(mt("hi", "family"));
    expect(replyText(1, "en")).toBe("Usually replies within 1 day");
    expect(replyText(3, "te")).toContain("3");
    expect(replyText(null, "en")).toBe("");
  });
  it("checks the draft before sending and counts unread", () => {
    expect(draftProblem("  ", "en")).toBe(mt("en", "empty"));
    expect(draftProblem("a".repeat(2001), "en")).toBe(mt("en", "tooLong"));
    expect(draftProblem("Hello", "en")).toBeNull();
    expect(totalUnread([{ unread: 2 }, { unread: 0 }, { unread: 3 }])).toBe(5);
  });
});

describe("messaging client", () => {
  it("calls the messaging and reschedule routes, with an Idempotency-Key on writes that need one", async () => {
    const { t, calls } = fakeTransport({ "PATCH /doctor/messaging-settings": () => ({}), "POST /threads": () => THREAD, "POST /patient/appointments/a1/reschedule": () => ({}), "POST /threads/x/report": () => THREAD, "GET /directory/doctors/doc1/slots": () => ({ items: [] }) });
    const api = new MessagingApi(t, "tenant-1");
    await api.doctors("Pediatrics", "hi");
    await api.open(PID, "doc1");
    await api.threads(PID);
    await api.inbox();
    await api.send(TID, { text: "hi", language: "en" }, "key-1");
    await api.read(TID);
    await api.report("x", "spam", true);
    await api.settings({ accepts_messages: true, reply_days: 2 });
    await api.slots("doc1");
    await api.reschedule("a1", "s1", "en", "key-2");
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "GET /messaging/doctors?specialty=Pediatrics&language=hi",
      "POST /threads",
      `GET /threads?patient_id=${PID}`,
      "GET /threads",
      `POST /threads/${TID}/messages`,
      `POST /threads/${TID}/read`,
      "POST /threads/x/report",
      "PATCH /doctor/messaging-settings",
      "GET /directory/doctors/doc1/slots?days=30",
      "POST /patient/appointments/a1/reschedule",
    ]);
    expect(calls[4].headers).toEqual({ "Idempotency-Key": "key-1" });
    expect(calls[9].headers).toEqual({ "Idempotency-Key": "key-2" });
    expect(calls[9].body).toEqual({ slot_id: "s1", consent: true, language: "en" });
  });
  it("is made only for an HTTP client (the demo build has none)", () => {
    expect(messagingFor({}, "t")).toBeUndefined();
    expect(messagingFor(fakeTransport().t, "t")).toBeInstanceOf(MessagingApi);
  });
});

describe("patient screens", () => {
  it("lists conversations and doctors, then opens a conversation with labels, plain text and one emergency line", async () => {
    const { t } = fakeTransport();
    const nav = vi.fn();
    await act(async () => root.render(createElement(PatientMessages, { api: new MessagingApi(t, "p"), pid: PID, lang: "en", onNav: nav })));
    await flush();
    expect(qa("msg-thread-row")).toHaveLength(1);
    expect(qa("msg-doctor")).toHaveLength(1);
    expect(q("msg-reply-days")!.textContent).toBe("Usually replies within 2 days");
    expect(q("msg-free")).not.toBeNull();
    expect(qa("msg-not-emergency")).toHaveLength(1);
    await click(qa("msg-thread-row")[0]);
    expect(q("msg-thread")).not.toBeNull();
    const msgs = qa("msg-message");
    expect(msgs.map((m) => m.dataset.label)).toEqual(["patient", "doctor_reply"]);
    expect(qa("msg-sender").map((s) => s.textContent)).toEqual(["You", "Doctor reply"]);
    expect(host.querySelector("script")).toBeNull(); // markup stays text
    expect(qa("msg-text")[1].textContent).toBe("<script>alert(1)</script> Drink water");
    expect(qa("msg-not-emergency")).toHaveLength(1);
    expect(q("msg-not-ai")!.textContent).toBe(mt("en", "notAi"));
    expect(q("msg-shared-file")!.textContent).toContain(mt("en", "fileStopped"));
    await click(q("msg-emergency-link"));
    expect(q("msg-emergency-sheet")!.textContent).toContain(mt("en", "emergencyLine"));
    await click(q("msg-book"));
    expect(nav).toHaveBeenCalledWith("bookings", "book");
  });

  it("a red-flag answer shows the emergency words and the person can still send", async () => {
    let n = 0;
    const { t, calls } = fakeTransport({
      [`POST /threads/${TID}/messages`]: (_p, body) => {
        n += 1;
        if (!(body as { emergency_ack: boolean }).emergency_ack) throw new ApiError(409, "emergency_check", "Call 112 now. (synthetic)");
        return { id: "m4", sender_role: "patient", label: "patient", mine: true, text: "", document_ids: null, created_at: "", read_at: null, email_queued: false };
      },
    });
    await act(async () => root.render(createElement(PatientMessages, { api: new MessagingApi(t, "p"), pid: PID, lang: "en", onNav: () => undefined })));
    await flush();
    await click(qa("msg-thread-row")[0]);
    await click(q("msg-send"));
    expect(q("msg-problem")!.textContent).toBe(mt("en", "empty"));
    await type(q("msg-input"), "severe chest pain right now");
    await click(q("msg-send"));
    expect(q("msg-emergency-text")!.textContent).toBe("Call 112 now. (synthetic)");
    await click(q("msg-send-anyway"));
    expect(n).toBe(2);
    const sends = calls.filter((c) => c.path.endsWith("/messages"));
    expect(sends.map((c) => (c.body as { emergency_ack: boolean }).emergency_ack)).toEqual([false, true]);
    expect(sends[0].headers!["Idempotency-Key"]).toBe(sends[1].headers!["Idempotency-Key"]); // the same message
    expect(q("msg-sent")).not.toBeNull();
  });

  it("sharing files needs the consent box before sending", async () => {
    const { t, calls } = fakeTransport();
    await act(async () => root.render(createElement(PatientMessages, { api: new MessagingApi(t, "p"), pid: PID, lang: "en", onNav: () => undefined })));
    await flush();
    await click(qa("msg-thread-row")[0]);
    await click(q("msg-share"));
    await click(q("msg-file"));
    expect((q("msg-file") as HTMLInputElement).checked).toBe(true);
    await click(q("msg-share-done"));
    await type(q("msg-input"), "Here is my report");
    await click(q("msg-send"));
    expect(q("msg-problem")!.textContent).toBe(mt("en", "shareNeedConsent"));
    expect(calls.filter((c) => c.path.endsWith("/messages"))).toHaveLength(0);
  });
});

describe("doctor inbox", () => {
  it("shows unread counts, the setting and the basic profile; the doctor's own messages read Doctor reply", async () => {
    const own: MsgThreadFull = { ...FULL, side: "doctor", person: { patient_id: PID, name: "Asha (synthetic)", age: 68, sex: "female", language: "te" }, messages: [{ ...FULL.messages[0], mine: false }, { ...FULL.messages[1], mine: true }] };
    const { t } = fakeTransport({ [`GET /threads/${TID}`]: () => own });
    await act(async () => root.render(createElement(DoctorMessages, { api: new MessagingApi(t, "c1"), lang: "en" })));
    await flush();
    expect(q("msg-inbox-head")!.textContent).toContain("1 new");
    expect((q("msg-accepts") as HTMLInputElement).checked).toBe(true);
    expect((q("msg-reply-days-input") as HTMLInputElement).value).toBe("2");
    expect(qa("msg-inbox-row")[0].textContent).toContain("Asha (synthetic)");
    expect(qa("msg-inbox-row")[0].textContent).toContain("Age 68");
    await click(qa("msg-inbox-row")[0]);
    expect(q("msg-person-name")!.textContent).toBe("Asha (synthetic)");
    expect(qa("msg-sender").map((s) => s.textContent)).toEqual(["Patient", "Doctor reply (You)"]);
    expect(host.querySelector("script")).toBeNull();
  });
});
