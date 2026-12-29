// @vitest-environment jsdom
// M17 UAT-08: "Already registered? Sign in" below Apply with Google and Apply with email on Work with Us and
// Partner with Us (EN/TE/HI), opening the existing sign-in page; the existing role routing after sign-in
// (signinRoutes.destinationsFor): doctor -> Doctor, clinic admin -> Clinic, no role yet (applicant) -> the
// patient page whose onboarding screen shows the application status, several roles -> the chooser. Synthetic.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApplyForm } from "./ApplyForm";
import { destinationsFor, hrefFor } from "../signinRoutes";
import type { Me } from "../types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let el: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  root = el = null;
});
const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const OPTS = { applications: { doctor: true, clinic: true }, professional_onboarding: true, google: { enabled: true } };
async function form(kind: "doctor" | "clinic", lang: "en" | "te" | "hi") {
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  const fetcher = vi.fn(async () => new Response(JSON.stringify(OPTS), { status: 200, headers: { "Content-Type": "application/json" } }));
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(createElement(ApplyForm, { kind, lang, fetcher: fetcher as never })));
  for (let i = 0; i < 6; i++) await act(async () => await Promise.resolve());
}

// P2 (2026-12-28): Work with Us and Partner with Us now have ONE start button (apply-start-link) to the dedicated
// application screen, where Google or email are chosen side by side; the sign-in line under it reads "Applied already?
// Sign in to see your status". Same order check (sign-in line after the start button), same link, all three languages.
describe("UAT-08 Already registered? Sign in", () => {
  const WORDS = { en: ["Applied already?", "Sign in to see your status"], te: ["ఇప్పటికే దరఖాస్తు చేశారా?", "మీ స్థితి చూడటానికి సైన్ ఇన్ చేయండి"], hi: ["पहले ही आवेदन कर चुके हैं?", "अपनी स्थिति देखने के लिए साइन इन करें"] } as const;
  for (const kind of ["doctor", "clinic"] as const)
    for (const lang of ["en", "te", "hi"] as const)
      it(`${kind === "doctor" ? "Work with Us" : "Partner with Us"} ${lang}: below the start button, opens the existing sign-in`, async () => {
        await form(kind, lang);
        const block = q("apply-google")!;
        const kids = [...block.children].map((c) => c.getAttribute("data-testid"));
        expect(kids.indexOf("apply-start-link")).toBeGreaterThan(-1);
        expect(kids.indexOf("apply-signin")).toBeGreaterThan(kids.indexOf("apply-start-link"));
        expect(kids).not.toContain("apply-google-link"); // no second Google-or-email choice before the application screen
        expect(kids).not.toContain("apply-email-link");
        expect(q("apply-start-link")!.getAttribute("href")).toBe(`/signin.html?join=${kind}`);
        expect(q("apply-signin")!.textContent).toBe(`${WORDS[lang][0]} ${WORDS[lang][1]}`);
        const a = q("apply-signin-link") as HTMLAnchorElement;
        expect(a.getAttribute("href")).toBe("/signin.html");
        expect(a.textContent).toBe(WORDS[lang][1]);
        act(() => root?.unmount());
        el?.remove();
        root = el = null;
      });
});

describe("UAT-08 existing routing after that sign-in", () => {
  const me = (roles: string[], ws: string[]) => ({ memberships: roles.map((role, i) => ({ role, tenant_id: `t${i}`, tenant_name: "Synthetic clinic", membership_id: `m${i}` })), workspaces: ws }) as unknown as Me;
  it("approved doctor -> Doctor workspace", () => {
    const d = destinationsFor(me(["doctor"], ["doctor"]));
    expect(d.map(hrefFor)).toEqual(["/doctor.html"]);
  });
  it("approved clinic admin -> Clinic workspace", () => {
    const d = destinationsFor(me(["tenant_admin"], ["admin"]));
    expect(d.length).toBe(1);
    expect(hrefFor(d[0])).toMatch(/^\/admin\.html/);
  });
  it("applicant awaiting approval (no role yet) -> no workspace; the sign-in opens the application status page", () => {
    expect(destinationsFor(me([], ["patient"]))).toEqual([]);
  });
  it("several roles -> the chooser (more than one destination)", () => {
    expect(destinationsFor(me(["doctor", "tenant_admin"], ["doctor", "admin"])).length).toBe(2);
  });
});
