// @vitest-environment jsdom
// CI #296 (2026-12-27): adding a person selects them once the profile list reloads (the pid changes). The Profile tab
// must not remount at that moment, or its "Saved" line (pa-ok) disappears after a few milliseconds; with the faster
// sign-in and requests it was on screen about 40 ms (trace of the failed uatfix-age run). This checks the tab keeps
// its state (and the same DOM) across a pid change, and still starts afresh on a new navigation.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PersonRow } from "../ProfileSection";
import { PatientApp } from "./PatientApp";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("scrollTo", () => {});
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const A = "20000000-0000-0000-0000-000000000001";
const B = "20000000-0000-0000-0000-0000000000b2";
const people = (both: boolean): PersonRow[] =>
  [
    { id: A, name: "Asha (synthetic)", kind: "self", age: 68 },
    ...(both ? [{ id: B, name: "Lakshmi Agetest", kind: "dependent", relationship: "mother", age: 41 }] : []),
  ] as unknown as PersonRow[];
const api = new Proxy({}, { get: () => async () => ({ items: [] }) });
const props = (pid: string, both: boolean, navKey = 1) => ({
  client: { kind: "http", patient: api, clinical: undefined } as never,
  tenant: "00000000-0000-0000-0000-000000000001",
  pid,
  name: "Asha (synthetic)",
  people: people(both),
  lang: "en" as const,
  setLang: () => {},
  tab: "account",
  navKey,
  go: () => {},
  onPick: () => {},
  onChanged: () => {},
  onRights: () => {},
  onClosed: () => {},
});

it("the Profile tab keeps its state when the person shown changes (a new person was added), and remounts on navigation", async () => {
  await act(async () => root.render(createElement(PatientApp, props(A, false))));
  const before = host.querySelector('[data-testid="pa-profile"]') as HTMLElement;
  expect(before).not.toBeNull();
  before.dataset.mark = "kept";
  await act(async () => root.render(createElement(PatientApp, props(B, true))));
  const after = host.querySelector('[data-testid="pa-profile"]') as HTMLElement;
  expect(after).toBe(before); // same element: no remount, so a "Saved" line in it stays
  expect(after.dataset.mark).toBe("kept");
  expect(host.textContent).toContain("Lakshmi Agetest");
  await act(async () => root.render(createElement(PatientApp, props(B, true, 2))));
  expect((host.querySelector('[data-testid="pa-profile"]') as HTMLElement).dataset.mark).toBeUndefined(); // new navigation: fresh tab
});
