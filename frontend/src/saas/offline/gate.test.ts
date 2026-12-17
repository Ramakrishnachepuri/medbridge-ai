// @vitest-environment jsdom
// M9 WP-O: offline, network actions are disabled (nothing can be booked, deleted or prescribed and
// nothing is queued); the patient's Ask stays usable; back online everything is enabled again and the
// content that was disabled is drawn again (so it reloads fresh data). The banner in EN / TE / HI.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { OfflineBanner } from "./OfflineBanner";
import { OfflineGate } from "./OfflineGate";
import { offlineAllowed } from "./rules";
import { OFFLINE_TEXT } from "./offlineText";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let online = true;
let root: Root;
let el: HTMLDivElement;
let mounts = 0;

function setOnline(v: boolean) {
  online = v;
  act(() => {
    window.dispatchEvent(new Event(v ? "online" : "offline"));
  });
}
function Page() {
  useEffect(() => {
    mounts++;
  }, []);
  return createElement(
    "div",
    null,
    createElement("button", { type: "button", "data-testid": "book" }, "Book"),
    createElement("input", { "data-testid": "reason" }),
    createElement("select", { "data-testid": "pick" }, createElement("option", null, "a")),
    createElement("button", { type: "button", disabled: true, "data-testid": "busy" }, "Busy"),
  );
}
const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement & HTMLInputElement;
const render = (node: React.ReactElement) => act(() => root.render(node));

beforeEach(() => {
  online = true;
  mounts = 0;
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => online });
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root.unmount());
  el.remove();
  document.documentElement.lang = "en";
});

describe("OfflineGate", () => {
  it("disables every control natively while offline and gives them back online, drawing the content again", () => {
    render(createElement(OfflineGate, null, createElement(Page)));
    expect(q("book").disabled).toBe(false);
    expect(q("book").matches(":disabled")).toBe(false);
    expect(mounts).toBe(1);
    setOnline(false);
    for (const id of ["book", "reason", "pick"]) expect(q(id).matches(":disabled"), id).toBe(true);
    expect(q("offline-gate-notice").textContent).toBe(OFFLINE_TEXT.needsNetwork.en);
    expect(q("offline-gate").getAttribute("data-offline")).toBe("1");
    expect(mounts).toBe(1); // going offline keeps what is on screen
    setOnline(true);
    for (const id of ["book", "reason", "pick"]) expect(q(id).matches(":disabled"), id).toBe(false);
    expect(q("busy").matches(":disabled")).toBe(true); // the page's own disabled state is untouched
    expect(q("offline-gate-notice")).toBeNull();
    expect(mounts).toBe(2); // drawn again: fresh data from the API
  });

  it("the patient's Ask stays usable offline and is not redrawn", () => {
    expect(offlineAllowed("patient", "ask")).toBe(true);
    for (const [ws, tab] of [["patient", "bookings"], ["patient", "privacy"], ["patient", "home"], ["doctor", "today"], ["family", "people"], ["clinic_admin", "appointments"]]) expect(offlineAllowed(ws, tab), `${ws}/${tab}`).toBe(false);
    render(createElement(OfflineGate, { allow: true }, createElement(Page)));
    setOnline(false);
    expect(q("book").matches(":disabled")).toBe(false);
    expect(q("offline-gate-notice")).toBeNull();
    setOnline(true);
    expect(mounts).toBe(1);
  });

  it("sign-in pages say signing in needs the internet, in the page language", () => {
    document.documentElement.lang = "hi";
    render(createElement(OfflineGate, { notice: "signin", testId: "signin-offline-gate" }, createElement(Page)));
    setOnline(false);
    expect(q("signin-offline-gate-notice").textContent).toBe(OFFLINE_TEXT.signInNeedsNetwork.hi);
    expect(q("book").matches(":disabled")).toBe(true);
  });
});

describe("OfflineBanner", () => {
  it("shows only offline, in EN / TE / HI with no AI-written note (O10), then 'back online'", () => {
    render(createElement(OfflineBanner));
    expect(q("offline-banner")).toBeNull();
    setOnline(false);
    expect(q("offline-banner").textContent).toContain(OFFLINE_TEXT.title.en);
    expect(q("offline-ai-note")).toBeNull();
    act(() => {
      document.documentElement.lang = "te";
    });
    // the MutationObserver on <html lang> runs as a microtask
    return Promise.resolve().then(() => {
      act(() => undefined);
      expect(q("offline-banner").getAttribute("data-lang")).toBe("te");
      expect(q("offline-banner").textContent).toContain(OFFLINE_TEXT.title.te);
      expect(q("offline-ai-note")).toBeNull(); // M10 O10: no AI-written notice in ordinary navigation
      expect(q("offline-banner").textContent).not.toMatch(/AI-written|AI సహాయంతో|AI की मदद/);
      render(createElement(OfflineBanner, { lang: "hi" }));
      expect(q("offline-banner").textContent).toContain(OFFLINE_TEXT.body.hi);
      setOnline(true);
      expect(q("offline-banner")).toBeNull();
      expect(q("online-again").textContent).toContain(OFFLINE_TEXT.back.hi);
      act(() => q("online-again-close").click());
      expect(q("online-again")).toBeNull();
    });
  });

  it("no em dash in any offline text; every Telugu and Hindi text is filled in", () => {
    for (const [k, v] of Object.entries(OFFLINE_TEXT)) {
      for (const l of ["en", "te", "hi"] as const) expect(v[l].includes("\u2014"), `${k}.${l}`).toBe(false);
      if (k !== "aiNote") for (const l of ["te", "hi"] as const) expect(v[l].length, `${k}.${l}`).toBeGreaterThan(0);
    }
    expect(OFFLINE_TEXT.aiNote.te).toMatch(/AI-written/);
    expect(OFFLINE_TEXT.aiNote.hi).toMatch(/AI-written/);
  });
});
