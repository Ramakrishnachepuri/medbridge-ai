// @vitest-environment jsdom
// P5.V Voice Health Assistant screen with speech mocked (recorded lines in, spoken lines recorded) and a fake API:
// speaking sends the words heard (never audio), the reply is spoken, slow speech and replay work, the warning-signs
// question is answered with large buttons, an emergency is drawn first with a call button, typing works when the
// device cannot recognise speech privately, and the summary is saved only after consent is ticked.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockStt, MockTts, type SpeechToText } from "../../voice/engines";
import type { PatientApi } from "../types";
import type { VaOptions, VaTurn } from "./types";
import { EMPTY_STATE } from "./logic";
import { VoiceAssistantScreen } from "./VoiceAssistant";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const flush = async () => {
  for (let i = 0; i < 5; i++) await act(async () => await Promise.resolve());
};
const click = async (id: string) => {
  await act(async () => q(id)!.click());
  await flush();
};

const OPTS = (over: Partial<VaOptions> = {}): VaOptions => ({
  enabled: true,
  languages: ["en", "te", "hi"],
  speech: { stt: "browser", tts: "browser", audio_to_server: false, audio_stored: false, adapters: [] },
  synthetic_account: true,
  on_device_only: false,
  slow_rate: 0.75,
  hello: "Hello. Tell me in your own words what is troubling you.",
  max_utterance: 400,
  review_status: "awaiting clinician review",
  ...over,
});
const T = (over: Partial<VaTurn>): VaTurn => ({ schema: "p5v.voice_turn.v1", status: "listening", step: "confirm", say: "", question: null, state: { ...EMPTY_STATE, turns: 1 }, red_flags: [], urgency_floor: null, card: null, navigate: null, emergency: null, input_notes: [], language: "en", ...over });
const SIGNS = { id: "warning_signs" as const, text: "Do you have any of these warning signs?", multi: true, choices: [{ id: "chest", text: "Chest pain, pressure or heaviness" }, { id: "none", text: "None of these" }] };

function api(turns: VaTurn[], opts = OPTS()) {
  const a = {
    voiceOptions: vi.fn(async () => opts),
    voiceTurn: vi.fn(async () => turns.shift()!),
    voiceFinish: vi.fn(async () => ({
      status: "recommendation", emergency: null, emergency_guidance: null, specialty: { code: "dermatology", label: "Dermatology" }, alternative: null, gp_first: false,
      urgency: { tier: "routine", text: "A routine visit is fine." }, why: ["Because of the rash"], next_steps: ["Book a visit"], questions: ["How long?"], documents: ["Medicine list"], follow_up: [],
      directory_specialties: ["Dermatology"], book_specialty: "dermatology", red_flags: [], review_status: "awaiting clinician review", translation_note: null, foot_line: "Not a diagnosis.", review_note: "Rules await clinician review.",
      input_notes: [], session_id: "90000000-0000-0000-0000-000000000009", doctors: [], doctors_fallback: false, synthetic_only: true, say: "Dermatology.",
    })),
    voiceOutcome: vi.fn(async () => ({ id: "x", outcome: "dismissed" })),
    voiceSummarySave: vi.fn(async () => ({ id: "x", summary: true, text: "Voice Health Assistant summary (patient-reported; information, not a diagnosis)." })),
    voiceSummaryDelete: vi.fn(async () => ({ id: "x", summary: false })),
  };
  return a as typeof a & PatientApi;
}

async function mount(a: PatientApi, stt: SpeechToText | null, tts: MockTts) {
  root = createRoot(host);
  await act(async () => root.render(createElement(VoiceAssistantScreen, { api: a, pid: "p1", lang: "en", onNav: vi.fn(), onBack: vi.fn(), engines: { stt, tts } })));
  await flush();
}

describe("Voice Health Assistant screen", () => {
  it("sends the words heard (never audio), speaks the reply, and replays it slowly on request", async () => {
    const a = api([T({ say: 'I understood: "I have an itchy rash". Is that right?' })]);
    const tts = new MockTts();
    await mount(a, new MockStt(["I have an itchy rash"]), tts);
    expect(q("va-hello")?.textContent).toContain("Hello");
    expect(q("va-mic")?.className).toMatch(/min-h-20/); // one large Speak button
    await click("va-mic");
    expect(a.voiceTurn).toHaveBeenCalledWith("p1", { state: EMPTY_STATE, language: "en", utterance: "I have an itchy rash" });
    const body = JSON.stringify(a.voiceTurn.mock.calls);
    expect(body).not.toMatch(/audio|blob|base64/i);
    expect(q("va-you")?.textContent).toBe("You: I have an itchy rash"); // the label is for screen readers
    expect(q("va-says")?.textContent).toContain("I understood");
    expect(tts.spoken.at(-1)).toEqual({ text: 'I understood: "I have an itchy rash". Is that right?', lang: "en", rate: 1 });
    await act(async () => q("va-slow")!.click());
    await click("va-replay");
    expect(tts.spoken.at(-1)?.rate).toBe(0.75);
  });

  it("answers the warning-signs question with large buttons and draws an emergency first with a call button", async () => {
    const a = api([
      T({ step: "warning_signs", say: SIGNS.text, question: SIGNS }),
      T({ status: "emergency", step: "emergency", say: "Call 112 now.", red_flags: ["rf_chest_pain"], emergency: { text: "Call 112 now.", numbers: ["112"], country: "IN", warning_signs: ["Chest pain"] } }),
    ]);
    await mount(a, new MockStt(["my chest feels tight"]), new MockTts());
    await click("va-mic");
    expect(q("va-question")?.dataset.q).toBe("warning_signs");
    expect(q("va-choice-chest")?.className).toMatch(/min-h-16/);
    await act(async () => q("va-choice-chest")!.click());
    await click("va-choice-done");
    expect(a.voiceTurn).toHaveBeenLastCalledWith("p1", expect.objectContaining({ choice: { id: "warning_signs", values: ["chest"] } }));
    const em = q("va-emergency")!;
    expect(em.getAttribute("role")).toBe("alert");
    expect((host.querySelector('[data-testid="va-call"]') as HTMLAnchorElement).href).toBe("tel:112");
    expect(em.compareDocumentPosition(q("va-log")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // emergency before the conversation
  });

  it("offers typing when this device cannot recognise speech privately (real account)", async () => {
    const a = api([T({ say: "I understood." })], OPTS({ synthetic_account: false, on_device_only: true }));
    const noLocal: SpeechToText = { name: "browser", available: async () => false, open: () => ({ stop() {}, cancel() {} }) };
    await mount(a, noLocal, new MockTts());
    expect(q("va-mic")).toBeNull();
    expect(q("va-no-mic")?.textContent).toContain("private");
    expect(q("va-privacy")?.textContent).toContain("on this device only");
    const box = q("va-text") as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "  my knee hurts  ");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("va-send");
    expect(a.voiceTurn).toHaveBeenCalledWith("p1", expect.objectContaining({ utterance: "my knee hurts" }));
  });

  it("saves the summary for the doctor only after consent is ticked, and can delete it", async () => {
    const a = api([T({ status: "recommendation", step: "done", say: "Dermatology." })]);
    await mount(a, new MockStt(["itchy rash for five days"]), new MockTts());
    await click("va-mic");
    await click("va-finish");
    expect(a.voiceFinish).toHaveBeenCalledWith("p1", expect.objectContaining({ language: "en" }), expect.stringMatching(/^va-/));
    expect(q("wd-answer")).not.toBeNull();
    const save = q("va-summary-save") as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await click("va-summary-save");
    expect(a.voiceSummarySave).not.toHaveBeenCalled();
    await act(async () => q("va-summary-consent")!.click());
    await click("va-summary-save");
    expect(a.voiceSummarySave).toHaveBeenCalledWith("p1", "90000000-0000-0000-0000-000000000009", expect.objectContaining({ consent: true, language: "en" }));
    expect(q("va-summary-text")?.textContent).toContain("not a diagnosis");
    await click("va-summary-delete");
    expect(a.voiceSummaryDelete).toHaveBeenCalled();
    expect(q("va-summary-msg")?.textContent).toContain("deleted");
  });
});
