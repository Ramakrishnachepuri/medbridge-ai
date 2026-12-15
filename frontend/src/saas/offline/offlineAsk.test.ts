// M9 WP-O: Ask MedBridge offline, from the built-in library, with the same rules as the API.
import { afterEach, describe, expect, it, vi } from "vitest";
import table from "../../../../data/emergency.json";
import { ASK_TEXT } from "../patient/i18n";
import type { AskAnswer, PatientApi } from "../patient/types";
import { ApiError } from "../types";
import { askOnce } from "../patient/askLocal";
import { COUNTRY_KEY, deviceCountryChoice, offlineAware, offlineCountry, offlineLibraryAnswer, rememberServerCountry, resetOfflineState } from "./offlineAsk";

const IN = (table.countries as Record<string, { numbers: string[] }>).IN.numbers;

function setOnline(v: boolean) {
  vi.stubGlobal("navigator", { onLine: v });
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {}, localStorage: store });
}
const mem = new Map<string, string>();
const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };

afterEach(() => {
  vi.unstubAllGlobals();
  mem.clear();
  resetOfflineState();
});

describe("offlineLibraryAnswer", () => {
  it("a red flag gets the emergency text with the confirmed country's numbers, before anything else", () => {
    const a = offlineLibraryAnswer("my father has chest pain right now and is sweating", "en", "IN");
    expect(a.kind).toBe("emergency");
    expect(a.offline).toBe(true);
    expect(a.ai_used).toBe(false);
    expect(a.emergency_country).toBe("IN");
    for (const n of IN) expect(a.answer).toContain(n);
  });
  it("no confirmed country: no phone number at all, only local emergency services", () => {
    const a = offlineLibraryAnswer("I can't breathe", "en", null);
    expect(a.kind).toBe("emergency");
    expect(a.answer).not.toMatch(/\b(112|108|911|999|000)\b/);
    expect(a.answer.toLowerCase()).toContain("emergency");
  });
  it("Telugu and Hindi red flags", () => {
    expect(offlineLibraryAnswer("I can't breathe", "te", "IN").answer).toMatch(/[\u0c00-\u0c7f]/);
    expect(offlineLibraryAnswer("I can't breathe", "hi", "IN").answer).toMatch(/[\u0900-\u097f]/);
  });
  it("doses and medicine changes are refused, as online", () => {
    const a = offlineLibraryAnswer("how many tablets of metformin should I take", "en", "IN");
    expect(a.kind).toBe("refusal");
    expect(a.answer).toBe(ASK_TEXT.scope.en);
  });
  it("a question with the person's own values is kept private", () => {
    const a = offlineLibraryAnswer("My name is Ravi and my sugar is 240, is that bad?", "en", null);
    expect(a.kind).toBe("private");
    expect(a.private).toBe(true);
    expect(a.answer).toBe(ASK_TEXT.private.en);
  });
  it("a general question is answered from the bundled MedlinePlus library with citations", () => {
    const a = offlineLibraryAnswer("What is HbA1c?", "en", null);
    expect(a.kind).toBe("library");
    expect(a.answer.length).toBeGreaterThan(40);
    expect(a.citations.length).toBeGreaterThan(0);
    expect(a.citations.every((c) => c.url.startsWith("https://"))).toBe(true);
  });
  it("Hindi general question: answer plus the AI-written language note", () => {
    const a = offlineLibraryAnswer("What is HbA1c?", "hi", null);
    expect(a.kind).toBe("library");
    expect(a.language_note).toMatch(/AI-written/);
  });
  it("not in the library: ask your doctor", () => {
    const a = offlineLibraryAnswer("What is the capital of France?", "en", null);
    expect(a.kind).toBe("not_covered");
    expect(a.answer).toBe(ASK_TEXT.notCovered.en);
  });
  it("fever in pregnancy: the fixed guidance with the confirmed country's line", () => {
    const a = offlineLibraryAnswer("I am pregnant and have a fever", "en", "IN");
    expect(a.kind).toBe("guidance");
    expect(a.citations.length).toBeGreaterThan(0);
  });
});

describe("the confirmed country", () => {
  it("mb.country (saas-m9-parity's key) wins; 'other' means no number; junk is ignored", () => {
    setOnline(false);
    expect(deviceCountryChoice()).toBeNull();
    mem.set(COUNTRY_KEY, "GB");
    expect(offlineCountry(undefined, "IN")).toBe("GB");
    mem.set(COUNTRY_KEY, "other");
    expect(offlineCountry(undefined, "IN")).toBeNull();
    mem.set(COUNTRY_KEY, "<script>");
    expect(deviceCountryChoice()).toBeNull();
    expect(offlineCountry(undefined, "IN")).toBe("IN");
    expect(offlineCountry(null, "XX")).toBeNull();
  });
});

const answerOnline: AskAnswer = { kind: "library", private: false, ai_used: true, answer: "from the server", citations: [], language: "en", language_note: null };
function fakeApi(over: Partial<PatientApi> = {}) {
  const calls: string[] = [];
  const api = {
    ask: async () => (calls.push("ask"), answerOnline),
    emergency: async () => (calls.push("emergency"), { country: "IN", numbers: IN }),
    profiles: async () => (calls.push("profiles"), []),
    ...over,
  } as unknown as PatientApi;
  return { api, calls };
}

describe("offlineAware(api)", () => {
  it("online: the API's own answer, nothing else changes", async () => {
    setOnline(true);
    const { api, calls } = fakeApi();
    const o = offlineAware(api);
    expect(o).toBe(offlineAware(api));
    expect(await o.ask("What is HbA1c?", "en")).toBe(answerOnline);
    await o.profiles();
    expect(calls).toEqual(["ask", "profiles"]);
  });
  it("offline: the library answer, without calling the API; numbers from the country the server named earlier (memory only)", async () => {
    setOnline(true);
    const { api, calls } = fakeApi();
    const o = offlineAware(api);
    expect((await o.emergency()).country).toBe("IN");
    setOnline(false);
    const a = (await o.ask("chest pain right now", "en")) as AskAnswer & { offline?: true };
    expect(a.offline).toBe(true);
    expect(a.kind).toBe("emergency");
    for (const n of IN) expect(a.answer).toContain(n);
    expect(await o.emergency()).toEqual({ country: "IN", numbers: IN });
    expect(calls).toEqual(["emergency"]);
    resetOfflineState(); // sign-out
    expect(await o.emergency()).toEqual({ country: null, numbers: [] });
  });
  it("online but the API cannot be reached (status 0): Ask's own outage answer (saas-m9-parity), never a blank; a real refusal still shows", async () => {
    // M9 final: one outage path. Online, an unreachable API goes to parity's askOnce (askLocal.ts), which
    // answers on the device with "MedBridge could not be reached" (and the emergency text for red flags).
    setOnline(true);
    const { api, calls } = fakeApi({ ask: async () => Promise.reject(new ApiError(0, "network", "x")) });
    await expect(offlineAware(api).ask("What is HbA1c?", "en")).rejects.toMatchObject({ status: 0 });
    expect(calls).toEqual([]);
    const r = await askOnce(offlineAware(api), "What is HbA1c?", "en", null, null, []);
    expect(r.offline).toBe("network");
    expect(r.a.kind).toBe("guidance");
    expect((r.a as { offline?: true }).offline).toBeUndefined();
    const { api: api2 } = fakeApi({ ask: async () => Promise.reject(new ApiError(403, "forbidden", "no")) });
    await expect(offlineAware(api2).ask("What is HbA1c?", "en")).rejects.toThrow("no");
    await expect(askOnce(offlineAware(api2), "What is HbA1c?", "en", null, null, [])).rejects.toThrow("no");
  });
  it("offline: the country picked in Ask (parity's option) names the numbers, without calling the API", async () => {
    setOnline(false);
    const { api, calls } = fakeApi();
    const a = (await offlineAware(api).ask("chest pain right now", "en", { country: "US", history: [] })) as AskAnswer & { offline?: true };
    expect(a.offline).toBe(true);
    expect(a.kind).toBe("emergency");
    expect(a.emergency_country).toBe("US");
    expect(a.answer).toContain("911");
    expect(calls).toEqual([]);
    setOnline(true);
  });
  it("rememberServerCountry ignores codes outside data/emergency.json", () => {
    rememberServerCountry("ZZ");
    expect(offlineCountry(null)).toBeNull();
    rememberServerCountry("AU");
    expect(offlineCountry(null)).toBe("AU");
  });
});
