// @vitest-environment jsdom
// Recorder: the microphone button is decided by plain feature detection (MediaRecorder and
// navigator.mediaDevices.getUserMedia), never by the user agent, so Safari/iPhone/iPad (MediaRecorder
// since Safari 14.1) get the button and only a browser without the APIs gets the not-available note.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Recorder } from "./DoctorClinical";
import { canRecordAudio } from "./logic";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SAFARI_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
let root: Root | null = null;
let el: HTMLDivElement | null = null;
const g = globalThis as unknown as { MediaRecorder?: unknown };

function setMedia(present: boolean) {
  const stop = vi.fn();
  const track = { stop };
  const stream = { getTracks: () => [track] };
  const getUserMedia = vi.fn(async () => stream);
  const starts: number[] = [];
  const recStop = vi.fn();
  class FakeRecorder {
    stream: typeof stream;
    ondataavailable: (() => void) | null = null;
    constructor(s: typeof stream) {
      this.stream = s;
    }
    start(n: number) {
      starts.push(n);
    }
    stop() {
      recStop();
    }
  }
  if (present) {
    g.MediaRecorder = FakeRecorder;
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
  } else {
    delete g.MediaRecorder;
    Object.defineProperty(navigator, "mediaDevices", { value: undefined, configurable: true });
  }
  return { getUserMedia, starts, recStop, trackStop: stop };
}

async function mount(onStopped = vi.fn()) {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(createElement(Recorder, { onStopped })));
  return onStopped;
}
const q = (id: string) => el!.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  el?.remove();
  root = null;
  el = null;
  vi.restoreAllMocks();
});

describe("canRecordAudio (feature detection only)", () => {
  it("true with MediaRecorder and getUserMedia, whatever the user agent", () => {
    const w = { MediaRecorder: class {}, navigator: { userAgent: SAFARI_UA, mediaDevices: { getUserMedia: () => undefined } } };
    expect(canRecordAudio(w)).toBe(true);
  });
  it("false without MediaRecorder, without mediaDevices or without getUserMedia", () => {
    expect(canRecordAudio({ navigator: { mediaDevices: { getUserMedia: () => undefined } } })).toBe(false);
    expect(canRecordAudio({ MediaRecorder: class {}, navigator: {} })).toBe(false);
    expect(canRecordAudio({ MediaRecorder: class {}, navigator: { mediaDevices: {} } })).toBe(false);
    expect(canRecordAudio(undefined)).toBe(false);
  });
});

describe("Recorder", () => {
  it("with MediaRecorder and getUserMedia (Safari user agent): rec-start renders and recording starts, then stops", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(SAFARI_UA);
    const m = setMedia(true);
    const onStopped = await mount();
    expect(q("rec-start")).not.toBeNull();
    expect(q("rec-unsupported")).toBeNull();
    await act(async () => q("rec-start")!.click());
    expect(m.getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(m.starts).toEqual([1000]);
    expect(q("rec-live")).not.toBeNull();
    await act(async () => q("rec-stop")!.click());
    expect(m.recStop).toHaveBeenCalledTimes(1);
    expect(m.trackStop).toHaveBeenCalledTimes(1); // the microphone is released
    expect(onStopped).toHaveBeenCalledTimes(1);
    expect(q("rec-start")).not.toBeNull();
  });

  it("without the APIs: rec-unsupported renders and there is no microphone button", async () => {
    setMedia(false);
    await mount();
    expect(q("rec-unsupported")?.textContent).toContain("Microphone recording is not available in this browser");
    expect(q("rec-start")).toBeNull();
  });

  it("a refused microphone at runtime shows the not-available note instead of failing silently", async () => {
    const m = setMedia(true);
    m.getUserMedia.mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"));
    await mount();
    await act(async () => q("rec-start")!.click());
    expect(q("rec-unsupported")).not.toBeNull();
    expect(q("rec-live")).toBeNull();
  });
});
