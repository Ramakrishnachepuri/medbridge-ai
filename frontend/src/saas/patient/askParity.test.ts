// @vitest-environment jsdom
// M9 parity, Ask MedBridge (v1.1.1 features restored): #25 one conversation per person with follow-ups and
// Clear, #30 suggested questions and the clarifying question, #43 the adults-only line, #26 the confirmed
// country, #29 the waking notice and the safe offline answer, #24 "From your report" with consent, built on
// this device: the values never travel with the question (the fake API records every request).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import parity from "../../../../data/synthetic/patient-ask-parity.json";
import { suggestionsFor } from "../../lib/suggestions";
import { COUNTRY_KEY } from "../shell/prefs";
import { ApiError } from "../types";
import { askPatient, followupQuestion } from "./askLibrary";
import { conversations, fromYourReports, offlineAnswer, outageOf } from "./askLocal";
import { AskView, MIN_AGE } from "./AskView";
import { emergencyText } from "./emergency";
import { HttpPatient } from "./http";
import type { AskAnswer, AskOpts, Lang, PatientApi, Report } from "./types";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PID = "20000000-0000-0000-0000-000000000001";
const REPORTS: Report[] = [
  { id: "r1", report_date: "2026-06-18", lab_name: "Synthetic Lab", source: "manual", label: "patient_entered", values: [{ id: "v1", test_id: "hba1c", name: "HbA1c", value: 6.9, value_text: "6.9", unit: "%", ref_low: 4, ref_high: 5.6, ref_text: null, unreadable: false, flag: "high", provenance: "patient_entered" }] },
  { id: "r2", report_date: "2026-11-22", lab_name: "Synthetic Lab", source: "manual", label: "patient_entered", values: [{ id: "v2", test_id: "hba1c", name: "HbA1c", value: 7.4, value_text: "7.4", unit: "%", ref_low: 4, ref_high: 5.6, ref_text: null, unreadable: false, flag: "high", provenance: "patient_entered" }] },
];

type Call = { q: string; lang: Lang; opts: AskOpts | undefined };
function fakeApi(over: Partial<PatientApi> = {}, profileCountry: string | null = "IN") {
  const calls: Call[] = [];
  const records = vi.fn(async () => ({ patient_id: PID, relation: "owner" as const, my_scopes: null, reports: REPORTS, medicines: [], prescriptions: [] }));
  const api = {
    offline: false,
    emergency: async () => ({ country: profileCountry, numbers: [] }),
    records,
    ask: async (q: string, lang: Lang, opts?: AskOpts): Promise<AskAnswer> => {
      calls.push({ q, lang, opts });
      const f = followupQuestion(q, opts?.history ?? []);
      const r = askPatient(f ?? q, lang, "IN");
      return { kind: r.covered ? "library" : "not_covered", private: false, ai_used: true, answer: r.covered ? r.answer : "not covered", citations: r.citations, language: lang, language_note: null, followup: f !== null };
    },
    ...over,
  } as unknown as PatientApi;
  return { api, calls, records };
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  localStorage.clear();
  conversations.reset();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const all = (id: string) => [...host.querySelectorAll(`[data-testid="${id}"]`)] as HTMLElement[];
const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)));
async function show(api: PatientApi, lang: Lang = "en", name = "Asha") {
  await act(async () => root.render(createElement(AskView, { api, lang, pid: PID, name })));
  await flush();
}
async function type(text: string) {
  const box = q("pa-ask-input") as HTMLTextAreaElement;
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    set.call(box, text);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => (q("pa-ask-submit") as HTMLButtonElement).click());
  await flush();
}

describe("#25 one conversation per person, follow-ups, Clear", () => {
  it("keeps every question and answer, sends the earlier general questions with a follow-up, and Clear empties it", async () => {
    const { api, calls } = fakeApi();
    await show(api);
    await type("What is diabetes?");
    await type("What are its symptoms?");
    expect(all("pa-ask-turn")).toHaveLength(2);
    expect(calls[0].opts?.history ?? []).toEqual([]);
    expect(calls[1].opts?.history).toEqual(["What is diabetes?"]);
    expect(q("pa-ask-answer")?.dataset.followup).toBe("true");
    expect(q("pa-ask-followup")).not.toBeNull();
    expect(all("pa-ask-answer-earlier")).toHaveLength(1); // the newest answer carries the plain test ids
    await act(async () => q("pa-ask-clear")!.click());
    expect(all("pa-ask-turn")).toHaveLength(0);
    expect(q("pa-ask-suggestions")).not.toBeNull();
  });

  it("UAT E4: dengue after fever is not covered (never the Fever page as a follow-up); a question about fever still follows on", async () => {
    const { api } = fakeApi();
    await show(api);
    await type("What is fever?");
    await type("What is dengue fever and how is it treated?");
    expect(q("pa-ask-answer")?.dataset.followup).not.toBe("true");
    expect(q("pa-ask-followup")).toBeNull();
    expect(q("pa-ask-answer")!.textContent).not.toMatch(/aspirin/i);
    expect(followupQuestion("What is dengue fever and how is it treated?", ["What is fever?", "What is dengue?"])).toBeNull();
    expect(followupQuestion("What about typhoid?", ["What is fever?"])).toBeNull();
    expect(followupQuestion("డెంగ్యూ జ్వరం అంటే ఏమిటి, దానికి చికిత్స ఏమిటి?", ["జ్వరం అంటే ఏమిటి?"])).toBeNull();
    expect(followupQuestion("डेंगू बुखार क्या है और इसका इलाज कैसे होता है?", ["बुखार क्या है?"])).toBeNull();
    expect(followupQuestion("What is the treatment for it?", ["What is fever?"])).toBe("What is fever? What is the treatment for it?");
  });

  it("an answer that arrives after Clear is never added back", async () => {
    let release!: (a: AskAnswer) => void;
    const { api } = fakeApi({ ask: () => new Promise<AskAnswer>((r) => (release = r)) });
    await show(api);
    await type("What is fever?");
    expect(q("pa-ask-thinking")).not.toBeNull();
    await act(async () => q("pa-ask-clear")!.click());
    await act(async () => release({ kind: "library", private: false, ai_used: true, answer: "late", citations: [], language: "en", language_note: null }));
    await flush();
    expect(all("pa-ask-turn")).toHaveLength(0);
    expect(host.textContent).not.toContain("late");
  });

  it("each person has their own conversation, and a private or emergency question is never sent again as history", async () => {
    const { api, calls } = fakeApi({
      ask: async (question: string, lang: Lang, opts?: AskOpts) => {
        calls.push({ q: question, lang, opts });
        const kind = /7\.2/.test(question) ? "private" : /chest pain/.test(question) ? "emergency" : "library";
        return { kind, private: kind === "private", ai_used: kind === "library", answer: kind, citations: [], language: lang, language_note: null } as AskAnswer;
      },
    });
    await show(api);
    await type("What is HbA1c?");
    await type("My HbA1c is 7.2, is that bad?");
    await type("I have severe chest pain right now");
    await type("What does it mean?");
    expect(calls.at(-1)?.opts?.history).toEqual(["What is HbA1c?"]);
    expect(conversations.get("someone-else").turns).toHaveLength(0);
  });
});

describe("#30 suggestions and the clarifying question, #43 adults only", () => {
  it("shows four suggested questions in the chosen language and asks one when tapped", async () => {
    const { api, calls } = fakeApi();
    await show(api, "hi");
    const chips = all("pa-ask-suggestion");
    expect(chips.map((c) => c.textContent)).toEqual(suggestionsFor("hi").slice(0, 4));
    await act(async () => chips[0].click());
    await flush();
    expect(calls[0].q).toBe(suggestionsFor("hi")[0]);
    expect(q("pa-ask-suggestions")).toBeNull();
  });

  it("every suggestion gets a cited library answer in English, Telugu and Hindi", () => {
    for (const lang of ["en", "te", "hi"] as const) for (const s of suggestionsFor(lang).slice(0, 4)) expect(askPatient(s, lang, "IN").covered, `${lang}: ${s}`).toBe(true);
  });

  it("a one or two word question the library does not cover gets the clarifying question; a longer one does not", async () => {
    const { api } = fakeApi();
    await show(api);
    await type("xyzzy plugh");
    expect(q("pa-ask-clarify")?.textContent).toContain("Could you tell me a little more?");
    await type("what is xyzzy plugh frobnicate");
    expect(q("pa-ask-clarify")).toBeNull();
  });

  it("says Ask is for adults, with the minimum age, in each language", async () => {
    for (const [lang, word] of [["en", "For adults"], ["te", "పెద్దవారి"], ["hi", "वयस्कों"]] as const) {
      await show(fakeApi().api, lang);
      expect(q("pa-ask-adult")?.textContent).toContain(word);
      expect(q("pa-ask-adult")?.textContent).toContain(`${MIN_AGE}+`);
    }
  });
});

describe("#26 the person confirms the country", () => {
  it("the United Kingdom chosen: 999 on the line and the choice goes with the question; other: no number at all", async () => {
    const { api, calls } = fakeApi({}, null);
    await show(api);
    expect(q("pa-ask-emergency-line")?.dataset.country).toBe("unknown");
    expect(q("pa-ask-emergency-line")?.textContent).not.toMatch(/\d/);
    const sel = q("country-select") as HTMLSelectElement | null;
    if (!sel) await act(async () => q("country-choose")!.click());
    await act(async () => {
      const s = q("country-select") as HTMLSelectElement;
      s.value = "GB";
      s.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(localStorage.getItem(COUNTRY_KEY)).toBe("GB");
    expect(q("pa-ask-emergency-line")?.dataset.country).toBe("GB");
    expect(q("pa-ask-emergency-line")?.textContent).toContain("999");
    await type("What is fever?");
    expect(calls[0].opts?.country).toBe("GB");
    await act(async () => {
      const s = q("country-select") as HTMLSelectElement;
      s.value = "other";
      s.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(q("pa-ask-emergency-line")?.dataset.country).toBe("unknown");
    expect(q("pa-ask-emergency-line")?.textContent).not.toMatch(/\d/);
  });

  it("India from the profile is kept until the person chooses another", async () => {
    await show(fakeApi({}, "IN").api);
    expect(q("pa-ask-emergency-line")?.dataset.country).toBe("IN");
    expect(q("pa-ask-emergency-line")?.textContent).toContain("112");
  });
});

describe("#29 waking notice and the safe offline answer", () => {
  it("says MedBridge may be waking up while a question waits", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { api } = fakeApi({ ask: () => new Promise<AskAnswer>(() => undefined) });
    await show(api);
    await type("What is fever?");
    expect(q("pa-ask-thinking")).not.toBeNull();
    await act(async () => vi.advanceTimersByTime(4600));
    expect(q("pa-ask-waking")?.textContent).toContain("asleep");
  });

  it("no network: an offline answer made on the device, with try again later and the emergency line", async () => {
    const { api } = fakeApi({ ask: () => Promise.reject(new ApiError(0, "network", "x")) });
    await show(api);
    await type("What is fever?");
    expect(q("pa-ask-answer")?.dataset.offline).toBe("network");
    expect(q("pa-ask-offline")?.textContent).toBe("Offline answer, made on this device");
    expect(q("pa-ask-text")?.textContent).toContain("try again later");
    expect(q("pa-ask-text")?.textContent).toContain("112");
  });

  it("no network and red-flag words: the emergency guidance for the confirmed country, with the numbers to call", async () => {
    localStorage.setItem(COUNTRY_KEY, "US");
    const { api } = fakeApi({ ask: () => Promise.reject(new ApiError(503, "unavailable", "x")) });
    await show(api, "te");
    await type("I have severe chest pain right now");
    expect(q("pa-ask-answer")?.dataset.kind).toBe("emergency");
    expect(q("pa-ask-answer")?.dataset.offline).toBe("down");
    expect(q("pa-ask-text")?.textContent).toBe(emergencyText("US", "te"));
    expect(q("pa-ask-call")?.textContent).toContain("911");
  });

  it("M10 p-ask-emergency and p-ask-refusal: the warning before the numbers; a refusal offers Book a visit", async () => {
    const { api } = fakeApi({ ask: () => Promise.reject(new ApiError(503, "unavailable", "x")) });
    await show(api);
    await type("I have severe chest pain right now");
    expect(q("pa-ask-emergency-banner")?.textContent).toBe("This may be an emergency.Call now. Do not wait for an answer here.");
    const links = [...q("pa-ask-call")!.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(links).toEqual(["tel:112", "tel:108", "tel:14416"]);
    expect(q("pa-ask-text")?.textContent).toBe(emergencyText("IN", "en")); // the safety answer stays
    const onBook = vi.fn();
    const r = fakeApi({ ask: async () => ({ kind: "refusal", private: false, ai_used: false, answer: "MedBridge cannot advise on doses.", citations: [], language: "en", language_note: null }) as unknown as AskAnswer });
    conversations.reset();
    await act(async () => root.render(createElement(AskView, { api: r.api, lang: "en", pid: PID, name: "Asha", onBook })));
    await flush();
    await type("Can I stop my metformin?");
    expect(q("pa-ask-emergency-banner")).toBeNull();
    (q("pa-ask-book") as HTMLButtonElement).click();
    expect(onBook).toHaveBeenCalledTimes(1);
  });

  it("busy (429) is an offline answer too; a refusal (403) is shown as an error, never as an answer", async () => {
    expect([outageOf(0), outageOf(429), outageOf(500), outageOf(502), outageOf(403), outageOf(422)]).toEqual(["network", "busy", "down", "down", null, null]);
    const { api } = fakeApi({ ask: () => Promise.reject(new ApiError(403, "forbidden", "You do not have access to this.")) });
    await show(api);
    await type("What is fever?");
    expect(all("pa-ask-turn")).toHaveLength(0);
    expect(q("pa-error")?.textContent).toBe("You do not have access to this.");
  });

  it("the offline answer needs no network in any language", () => {
    for (const lang of ["en", "te", "hi"] as const) {
      expect(offlineAnswer("I have severe chest pain right now", lang, "IN").answer).toBe(emergencyText("IN", lang));
      expect(offlineAnswer("What is fever?", lang, null).answer).not.toMatch(/\d/);
    }
  });
});

describe("#24 From your report, with consent, on this device only", () => {
  it("asks first; No keeps it off and reads nothing", async () => {
    const { api, records } = fakeApi();
    await show(api);
    await act(async () => q("pa-ask-use-data")!.click());
    expect(q("pa-ask-consent")?.getAttribute("role")).toBe("dialog");
    expect(q("pa-ask-consent")?.textContent).toContain("never go to any AI service");
    await act(async () => q("pa-ask-consent-no")!.click());
    expect(q("pa-ask-consent")).toBeNull();
    expect((q("pa-ask-use-data") as HTMLInputElement).checked).toBe(false);
    expect(records).not.toHaveBeenCalled();
  });

  it("after Yes, the answer adds the latest saved value; the question goes alone, without any value", async () => {
    const { api, calls } = fakeApi();
    await show(api);
    await act(async () => q("pa-ask-use-data")!.click());
    await act(async () => q("pa-ask-consent-yes")!.click());
    await flush();
    expect(q("pa-ask-use-data")?.dataset.reports).toBe("loaded");
    await type("What does HbA1c measure?");
    expect(q("pa-ask-yours")?.textContent).toContain("From your report");
    expect(q("pa-ask-yours")?.textContent).toContain("7.4");
    expect(q("pa-ask-yours")?.textContent).toContain("2026-11-22");
    expect(JSON.stringify(calls)).not.toMatch(/7\.4|6\.9|2026-11-22|Synthetic Lab/);
    expect(Object.keys(calls[0].opts ?? {}).sort()).toEqual(["country", "history"]);
    // off again: no From your report part on the next answer
    await act(async () => q("pa-ask-use-data")!.click());
    await type("What does HbA1c measure?");
    expect(q("pa-ask-yours")).toBeNull();
  });

  it("is built only from saved values of the tests the question names", () => {
    expect(fromYourReports("What is my HbA1c?", REPORTS, "en")).toContain("HbA1c on 2026-11-22: 7.4 %");
    expect(fromYourReports("What is ferritin?", REPORTS, "en")).toBeNull();
    expect(fromYourReports("Is my sugar ok?", REPORTS, "hi")).toContain("7.4");
  });

  it("the HTTP adapter sends only the question, the language, the confirmed country and earlier questions", async () => {
    const seen: unknown[] = [];
    const h = { request: async (_m: string, _p: string, b?: unknown) => (seen.push(b), {}) };
    await new HttpPatient(h as never).ask("What are its symptoms?", "en", { country: "GB", history: ["What is diabetes?"] });
    await new HttpPatient(h as never).ask("What is fever?", "te", {});
    expect(seen).toEqual([{ question: "What are its symptoms?", language: "en", country: "GB", history: ["What is diabetes?"] }, { question: "What is fever?", language: "te" }]);
  });
});

describe("follow-ups give the same answers as the API (#25 parity fixture)", () => {
  type F = { lang: string; history: string[]; question: string; expected: { followup: string | null; covered: boolean; urls: string[]; answer: string } };
  for (const c of (parity as unknown as { followups: F[] }).followups) {
    it(`[${c.lang}] ${c.history.join(" / ")} -> ${c.question}`, () => {
      const f = followupQuestion(c.question, c.history);
      expect(f).toBe(c.expected.followup);
      const r = askPatient(f ?? c.question, c.lang, "IN");
      expect([r.covered, r.citations.map((x) => x.url), r.covered ? r.answer : ""]).toEqual([c.expected.covered, c.expected.urls, c.expected.covered ? c.expected.answer : ""]);
    });
  }
});
