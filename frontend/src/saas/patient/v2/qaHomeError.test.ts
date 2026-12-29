// @vitest-environment jsdom
// UAT QA D1 regression: when Home cannot be read (API 500, timeout, offline) the summary rows say "Not available
// right now" instead of a stuck "Loading.", a Try again button reads Home again, and a server failure in Telugu or
// Hindi is shown in the page language, never the server's English line.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerError, SERVER_PROBLEM_MESSAGES, UNAVAILABLE_MESSAGES } from "../../networkError";
import { ApiError } from "../../types";
import type { PatientApi, PatientHome, Records } from "../types";
import { HomeScreen } from "./Home";
import { vt } from "./text";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const PID = "20000000-0000-0000-0000-000000000001";
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  localStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.documentElement.lang = "en";
});
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)));
const render = async (el: ReturnType<typeof createElement>) => {
  await act(async () => root.render(el));
  await flush();
  await flush();
};
const home = { patient_id: PID, relation: "owner", my_scopes: null, show_name: true, name: "Asha (synthetic)", in_india: true, reports: 0, medicines: 0, prescriptions: 0, next_appointment: null } as unknown as PatientHome;
const records = { patient_id: PID, relation: "owner", my_scopes: null, reports: [], medicines: [], prescriptions: [] } as unknown as Records;

function api(homeFn: () => Promise<PatientHome>, recordsFn: () => Promise<Records> = async () => records): PatientApi {
  return { offline: false, home: homeFn, records: recordsFn } as unknown as PatientApi;
}

describe("Home when it cannot be read", () => {
  for (const lang of ["en", "te", "hi"] as const) {
    it(`${lang}: no stuck Loading, says not available, Try again reads Home again`, async () => {
      let calls = 0;
      const homeFn = vi.fn(async () => {
        calls++;
        if (calls === 1) throw new ApiError(500, "server_error", SERVER_PROBLEM_MESSAGES[lang]);
        return home;
      });
      await render(createElement(HomeScreen, { api: api(homeFn), pid: PID, lang, onNav: () => undefined, onVisit: () => undefined }));
      expect(q("pa-error")?.textContent).toBe(SERVER_PROBLEM_MESSAGES[lang]);
      expect(q("pa-next-loading")).toBeNull();
      expect(q("pa-next-empty")?.textContent).toBe(vt(lang, "homeUnavailable"));
      expect(host.textContent).not.toContain("Loading.");
      const retry = q("pa-retry");
      expect(retry?.textContent).toBe(vt(lang, "homeRetry"));
      await act(async () => retry!.click());
      await flush();
      await flush();
      expect(homeFn).toHaveBeenCalledTimes(2);
      expect(q("pa-error")).toBeNull();
      expect(q("pa-next-empty")?.textContent).toBe(vt(lang, "noUpcoming"));
    });
  }

  it("records failing alone does not leave Recent reports loading", async () => {
    await render(createElement(HomeScreen, { api: api(async () => home, async () => Promise.reject(new Error("x"))), pid: PID, lang: "en", onNav: () => undefined, onVisit: () => undefined }));
    expect(q("pa-recent-loading")).toBeNull();
    expect(q("pa-recent-empty")?.textContent).toBe(vt("en", "homeUnavailable"));
    expect(q("pa-retry")).not.toBeNull();
  });
});

describe("server failure text follows the page language", () => {
  const res = (status: number) => new Response("{}", { status, headers: { "content-type": "application/json" } });
  it("TE and HI show their own words for a 5xx with an English server message; EN keeps the server's line", () => {
    for (const lang of ["te", "hi"] as const) {
      document.documentElement.lang = lang;
      const e500 = answerError(res(500), { error: "internal", message: "boom" })!;
      expect(e500.message).toBe(SERVER_PROBLEM_MESSAGES[lang]);
      expect(e500.code).toBe("internal");
      const e503 = answerError(res(503), { error: "restore_pending", message: "The service is not open yet. Please try again later." })!;
      expect(e503.message).toBe(UNAVAILABLE_MESSAGES[lang]);
      expect(e503.code).toBe("restore_pending");
      expect(answerError(res(400), {})!.message).not.toMatch(/Something went wrong/);
    }
    document.documentElement.lang = "en";
    expect(answerError(res(503), { error: "adapter_unavailable", message: "Email is not set up on this server." })!.message).toBe("Email is not set up on this server.");
  });
});
