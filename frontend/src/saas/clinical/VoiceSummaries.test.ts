// @vitest-environment jsdom
// P5.V (6.9) doctor workspace view of consented voice summaries with a fake API: nothing is drawn when the feature is
// off (null) or there is no summary or the API has no such method (demo); the list shows dates only; the words are
// read one at a time when the doctor opens a summary, and a failed read says so; Telugu and Hindi labels; the open
// button is a 44 px target; the HTTP client asks auth/options first and never probes a route that is off.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HttpClient } from "../http";
import { HttpClinical } from "./http";
import type { ClinicalApi, VoiceSummaryItem } from "./types";
import { VoiceSummaries } from "./VoiceSummaries";
import { VS } from "./voiceSummaryText";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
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
const q = (id: string) =>
  host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const flush = async () => {
  for (let i = 0; i < 5; i++) await act(async () => await Promise.resolve());
};
const ITEM: VoiceSummaryItem = {
  id: "s1",
  created_at: "2026-12-20T05:00:00Z",
  summary_consent_at: "2026-12-20T05:01:00Z",
  language: "en",
  specialty: "dermatology",
  urgency: "routine",
};
const draw = async (
  api: Partial<ClinicalApi>,
  lang: "en" | "te" | "hi" = "en",
) => {
  root = createRoot(host);
  await act(async () =>
    root.render(
      createElement(VoiceSummaries, {
        api: api as ClinicalApi,
        tenant: "t1",
        pid: "p1",
        lang,
      }),
    ),
  );
  await flush();
};

describe("doctor view of consented voice summaries", () => {
  it("draws nothing when the feature is off, there is none, or the demo API has no method", async () => {
    await draw({
      voiceSummaries: vi.fn().mockResolvedValue(null),
      voiceSummary: vi.fn(),
    });
    expect(q("chart-voice-summaries")).toBeNull();
    act(() => root.unmount());
    await draw({
      voiceSummaries: vi.fn().mockResolvedValue([]),
      voiceSummary: vi.fn(),
    });
    expect(q("chart-voice-summaries")).toBeNull();
    act(() => root.unmount());
    await draw({});
    expect(q("chart-voice-summaries")).toBeNull();
  });

  it("lists dates only and reads the words one at a time when opened", async () => {
    const read = vi
      .fn()
      .mockResolvedValue({
        id: "s1",
        text: "Rash on the arm for five days. Not a diagnosis.",
        summary_consent_at: ITEM.summary_consent_at,
        language: "en",
      });
    const list = vi.fn().mockResolvedValue([ITEM]);
    await draw({ voiceSummaries: list, voiceSummary: read });
    expect(list).toHaveBeenCalledWith("t1", "p1");
    expect(q("chart-voice-summaries")!.textContent).toContain(VS.title[0]);
    expect(q("chart-voice-summaries")!.textContent).not.toContain("Rash");
    expect(read).not.toHaveBeenCalled();
    const btn = q("voice-summary-open")!;
    expect(btn.className).toContain("min-h-[44px]");
    await act(async () => btn.click());
    await flush();
    expect(read).toHaveBeenCalledWith("t1", "p1", "s1");
    expect(q("voice-summary-text")!.textContent).toContain("Rash on the arm");
    await act(async () => q("voice-summary-open")!.click());
    await flush();
    expect(q("voice-summary-text")).toBeNull();
  });

  it("says so when a summary cannot be opened", async () => {
    await draw({
      voiceSummaries: vi.fn().mockResolvedValue([ITEM]),
      voiceSummary: vi.fn().mockRejectedValue(new Error("404")),
    });
    await act(async () => q("voice-summary-open")!.click());
    await flush();
    expect(host.querySelector('[role="alert"]')!.textContent).toBe(
      VS.failed[0],
    );
  });

  it("speaks Telugu and Hindi", async () => {
    await draw(
      {
        voiceSummaries: vi.fn().mockResolvedValue([ITEM]),
        voiceSummary: vi.fn(),
      },
      "te",
    );
    expect(q("chart-voice-summaries")!.textContent).toContain(VS.title[1]);
    act(() => root.unmount());
    await draw(
      {
        voiceSummaries: vi.fn().mockResolvedValue([ITEM]),
        voiceSummary: vi.fn(),
      },
      "hi",
    );
    expect(q("voice-summary-open")!.textContent).toBe(VS.open[2]);
  });

  it("has no em or en dashes in any language", () => {
    for (const t of Object.values(VS))
      for (const s of t) expect(s).not.toMatch(/[\u2013\u2014]/);
  });
});

describe("HttpClinical voice summaries", () => {
  it("asks auth/options first and never calls the doctor route when the feature is off", async () => {
    const request = vi.fn().mockResolvedValue({ voice_assistant: false });
    const api = new HttpClinical({ request } as unknown as HttpClient);
    expect(await api.voiceSummaries("t1", "p1")).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0].slice(0, 2)).toEqual(["GET", "/auth/options"]);
  });
  it("reads the list and one summary in the doctor's workspace when on", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce({ voice_assistant: true })
      .mockResolvedValueOnce({ items: [ITEM] })
      .mockResolvedValueOnce({ id: "s1", text: "x" });
    const api = new HttpClinical({ request } as unknown as HttpClient);
    expect(await api.voiceSummaries("t1", "p1")).toEqual([ITEM]);
    expect(request.mock.calls[1]).toEqual([
      "GET",
      "/doctor/patients/p1/voice-summaries",
      undefined,
      "t1",
    ]);
    await api.voiceSummary("t1", "p1", "s1");
    expect(request.mock.calls[2]).toEqual([
      "GET",
      "/doctor/patients/p1/voice-summaries/s1",
      undefined,
      "t1",
    ]);
  });
});
