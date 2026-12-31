// @vitest-environment jsdom
// UAT QA D5 regression: pressing Ask on an empty box shows "Type your question first"; asking a suggested question
// next answered it but left that line on screen under the (empty again) box, as if the question had been refused.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { askPatient } from "./askLibrary";
import { conversations } from "./askLocal";
import { AskView } from "./AskView";
import type { AskAnswer, Lang, PatientApi } from "./types";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const PID = "20000000-0000-0000-0000-000000000001";
const api = {
  offline: false,
  emergency: async () => ({ country: "IN", numbers: [] }),
  records: async () => ({ patient_id: PID, relation: "owner" as const, my_scopes: null, reports: [], medicines: [], prescriptions: [] }),
  ask: async (q: string, lang: Lang): Promise<AskAnswer> => {
    const r = askPatient(q, lang, "IN");
    return { kind: r.covered ? "library" : "not_covered", private: false, ai_used: true, answer: r.covered ? r.answer : "not covered", citations: r.citations, language: lang, language_note: null, followup: false };
  },
} as unknown as PatientApi;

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
});
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)));

describe("Ask: the too-short line (UAT QA D5)", () => {
  for (const lang of ["en", "te", "hi"] as Lang[]) {
    it(`goes away once a suggested question is asked (${lang})`, async () => {
      await act(async () => root.render(createElement(AskView, { api, lang, pid: PID, name: "Asha" })));
      await flush();
      await act(async () => (q("pa-ask-submit") as HTMLButtonElement).click());
      await flush();
      expect(q("pa-ask-short")).not.toBeNull();
      const sug = q("pa-ask-suggestion") as HTMLButtonElement;
      expect(sug).not.toBeNull();
      await act(async () => sug.click());
      await flush();
      await flush();
      expect(host.querySelectorAll('[data-testid="pa-ask-turn"]').length).toBe(1);
      expect(q("pa-ask-short")).toBeNull();
    });
  }
  it("still shows the line when Ask is pressed on an empty box after an answer", async () => {
    await act(async () => root.render(createElement(AskView, { api, lang: "en", pid: PID, name: "Asha" })));
    await flush();
    await act(async () => (q("pa-ask-suggestion") as HTMLButtonElement).click());
    await flush();
    await act(async () => (q("pa-ask-submit") as HTMLButtonElement).click());
    await flush();
    expect(q("pa-ask-short")).not.toBeNull();
  });
});
