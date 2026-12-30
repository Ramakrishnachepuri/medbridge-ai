// @vitest-environment jsdom
// M9 restore WP-V (rows 32, 33): microphone input and read aloud in EN/TE/HI with plain fallbacks.
// The browser speech APIs are mocked: no button without speech recognition, the language follows the
// workspace, refused or unheard speech gives a plain message, no voice for a language says so.
import { createElement } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SpeakButton, VoiceInput } from "./voice";
import { SPEECH_LANG, VT, voiceFor } from "./voiceCore";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
type W = Record<string, unknown>;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(() => {
  host.remove();
  delete (window as unknown as W).webkitSpeechRecognition;
  delete (window as unknown as W).speechSynthesis;
});
const render = async (el: ReturnType<typeof createElement>) => {
  const root = createRoot(host);
  await act(async () => root.render(el));
  return root;
};
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;

class FakeRec {
  static last: FakeRec;
  lang = "";
  interimResults = true;
  maxAlternatives = 5;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  started = false;
  constructor() {
    FakeRec.last = this;
  }
  start() {
    this.started = true;
  }
  stop() {
    this.onend?.();
  }
}

describe("voice input", () => {
  it("shows no microphone button where the browser cannot listen", async () => {
    await render(createElement(VoiceInput, { lang: "en", onText: () => undefined }));
    expect(q("voice-input")).toBeNull();
  });

  it("listens in the workspace language and fills the question; says so in that language", async () => {
    (window as unknown as W).webkitSpeechRecognition = FakeRec;
    const got: string[] = [];
    await render(createElement(VoiceInput, { lang: "te", onText: (s: string) => got.push(s) }));
    expect(q("voice-input")!.textContent).toContain(VT.speak.te);
    expect(q("voice-input-note")!.textContent).toContain("Google");
    await act(async () => q("voice-input")!.click());
    expect(FakeRec.last.lang).toBe("te-IN");
    expect(FakeRec.last.started && FakeRec.last.interimResults === false).toBe(true);
    expect(q("voice-input")!.getAttribute("aria-pressed")).toBe("true");
    await act(async () => FakeRec.last.onresult!({ results: [[{ transcript: "షుగర్ అంటే ఏమిటి" }]] }));
    expect(got).toEqual(["షుగర్ అంటే ఏమిటి"]);
    await act(async () => FakeRec.last.onend!());
    expect(q("voice-input")!.getAttribute("aria-pressed")).toBe("false");
  });

  it("gives plain messages when the microphone is refused or nothing is heard", async () => {
    (window as unknown as W).webkitSpeechRecognition = FakeRec;
    await render(createElement(VoiceInput, { lang: "hi", onText: () => undefined }));
    await act(async () => q("voice-input")!.click());
    expect(FakeRec.last.lang).toBe("hi-IN");
    await act(async () => FakeRec.last.onerror!({ error: "not-allowed" }));
    expect(q("voice-msg")!.textContent).toBe(VT.mic_denied.hi);
    await act(async () => FakeRec.last.onerror!({ error: "no-speech" }));
    expect(q("voice-msg")!.textContent).toBe(VT.mic_failed.hi);
    await act(async () => FakeRec.last.onerror!({ error: "language-not-supported" }));
    expect(q("voice-msg")!.textContent).toBe(VT.mic_lang.hi);
  });
});

describe("read aloud", () => {
  const synth = (voices: { lang: string; localService?: boolean }[]) => {
    const s = { speak: vi.fn(), cancel: vi.fn(), getVoices: () => voices };
    (window as unknown as W).speechSynthesis = s;
    (globalThis as unknown as W).SpeechSynthesisUtterance = class {
      lang = "";
      voice: unknown = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(public text: string) {}
    };
    return s;
  };

  it("has no button where the browser cannot speak", async () => {
    await render(createElement(SpeakButton, { text: "x", lang: "en" }));
    expect(q("speak")).toBeNull();
  });

  it("speaks with the Hindi voice, and the same button stops it", async () => {
    const s = synth([{ lang: "en-US", localService: true }, { lang: "hi-IN", localService: true }]);
    await render(createElement(SpeakButton, { text: "नमस्ते", lang: "hi" }));
    await act(async () => q("speak")!.click());
    const u = s.speak.mock.calls[0][0] as { text: string; lang: string; voice: { lang: string } };
    expect([u.text, u.lang, u.voice.lang]).toEqual(["नमस्ते", "hi-IN", "hi-IN"]);
    expect(q("speak")!.textContent).toContain(VT.stop.hi);
    await act(async () => q("speak")!.click());
    expect(s.cancel).toHaveBeenCalled();
  });

  it("says when there is no voice for Telugu instead of reading in another language", async () => {
    const s = synth([{ lang: "en-US", localService: true }]);
    await render(createElement(SpeakButton, { text: "నమస్తే", lang: "te" }));
    await act(async () => q("speak")!.click());
    expect(s.speak).not.toHaveBeenCalled();
    expect(q("speak-msg")!.textContent).toBe(VT.no_voice.te);
  });

  it("P5.3: never uses a voice that is not on the device, English included (the words would go to a speech service)", async () => {
    const s = synth([{ lang: "en-IN", localService: false }, { lang: "hi-IN" }]);
    await render(createElement(SpeakButton, { text: "Your report", lang: "en" }));
    await act(async () => q("speak")!.click());
    expect(s.speak).not.toHaveBeenCalled();
    expect(q("speak-msg")!.textContent).toBe(VT.no_voice.en);
  });

  it("P5.3: picks the device voice over a network voice of the same language", async () => {
    const s = synth([{ lang: "hi-IN", localService: false }, { lang: "hi-IN", localService: true }]);
    await render(createElement(SpeakButton, { text: "नमस्ते", lang: "hi" }));
    await act(async () => q("speak")!.click());
    const u = s.speak.mock.calls[0][0] as { voice: { localService: boolean } };
    expect(u.voice.localService).toBe(true);
  });

  it("picks the closest device voice", () => {
    expect(voiceFor([{ lang: "te" }, { lang: "te-IN" }], "te")?.lang).toBe("te-IN");
    expect(voiceFor([{ lang: "TE-in" }], "te")?.lang).toBe("TE-in");
    expect(voiceFor([{ lang: "en-GB" }], "hi")).toBeUndefined();
    expect(SPEECH_LANG).toEqual({ en: "en-IN", te: "te-IN", hi: "hi-IN" });
  });
});
