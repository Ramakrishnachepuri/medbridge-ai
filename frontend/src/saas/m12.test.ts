// @vitest-environment jsdom
// M12 UI/UX release (owner 2026-12-22): the landing page's one Sign in, Work with Us and Partner with Us (forms
// checked only when Send is pressed, flags read from the server, nothing stored on the device), the common
// sign-in page that finds the role and opens its page (a chooser only for several roles, Back to home, no
// message before anyone types), the QR code of the authenticator key drawn in the page (no QR service, no
// network) with the typed key kept, and the platform admin's Applications. Synthetic data only.
import { applyHash } from "./shell/applyIntent";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AuthFlow } from "./auth/AuthScreens";
import type { AccountsApi, SessionTokens, SignInOptions } from "./auth/accountsApi";
import { totpQrModules, totpQrPath } from "./auth/totpQrCode";
import { HOME_HREF } from "./auth/home";
import { isStepUpRoute } from "./auth/stepUpRoutes";
import { ApplyForm } from "./landing/ApplyForm";
import { APPLY_HASH, APPLY_TEXT, applyBody, applyErrorKey, applyFromHash, applyProblems } from "./landing/applyText";
import Landing from "./landing/Landing";
import { landingLinks, landingNav } from "./landing/landingText";
import { Applications, approvalWords, type ApplicationsApi } from "./admin/Applications";
import { destinationsFor } from "./signinRoutes";

let root: Root | null = null;
let el: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  root = el = null;
  window.location.hash = "";
});
const q = (id: string) => el!.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
async function mount(node: React.ReactElement) {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(node));
  await act(async () => new Promise((r) => setTimeout(r, 0)));
}
async function type(id: string, value: string) {
  const input = q(id) as HTMLInputElement;
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function click(id: string) {
  const b = q(id);
  if (!b) throw new Error(`no ${id}`);
  await act(async () => b.click());
  await act(async () => new Promise((r) => setTimeout(r, 0)));
}
const URI = "otpauth://totp/MedBridge:dr.synthetic%40example.test?secret=JBSWY3DPEHPK3PXP&issuer=MedBridge";
const DASH = /[\u2013\u2014]/;

describe("QR enrolment of the authenticator (item 7)", () => {
  it("draws the otpauth address as a QR code in the page, and nothing for any other address", () => {
    const m = totpQrModules(URI)!;
    expect(m.length).toBeGreaterThanOrEqual(21);
    expect((m.length - 17) % 4).toBe(0); // a real QR version size
    // the three finder patterns: dark 7x7 frame corners
    for (const [r, c] of [[0, 0], [0, m.length - 7], [m.length - 7, 0]]) expect([m[r][c], m[r + 6][c + 6], m[r + 3][c + 3], m[r + 1][c + 1]]).toEqual([true, true, true, false]);
    expect(totpQrPath(m)).toMatch(/^M\d+ \d+h1v1h-1z/);
    for (const bad of ["", null, undefined, "https://example.test/qr?x=1", "otpauth://hotp/x?secret=A", "javascript:alert(1)"]) expect(totpQrModules(bad)).toBeNull();
  });
  it("the enrol screen shows the QR code and keeps the typed key; the code is drawn locally (no fetch, no image)", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const opts: SignInOptions = { google: { enabled: false, client_id: null }, registration: "invite", password_sign_in: true, password_reset: true, passkeys: { enabled: false, rp_id: null }, google_calendar: false };
    const tokens: SessionTokens = { access_token: "a", csrf_token: "c", aal: "aal1", mfa: "enrol_required" };
    const api = { options: async () => opts, passwordSignIn: vi.fn(async () => ({ kind: "session" as const, tokens })) } as unknown as AccountsApi;
    const session = { adopt: vi.fn(), mfaEnrol: vi.fn(async () => ({ secret: "JBSWY3DPEHPK3PXP", otpauth_uri: URI })), mfaVerify: vi.fn(async () => {}) };
    await mount(createElement(AuthFlow, { api, session, options: opts, lang: "en", onLang: () => {}, onSignedIn: vi.fn() }));
    await type("auth-email", "dr.synthetic@example.test");
    await type("auth-password", "pw-1234567890");
    await click("auth-submit");
    expect(q("auth-enrol-qr")!.tagName.toLowerCase()).toBe("svg");
    expect(q("auth-enrol-qr")!.getAttribute("aria-label")).toBe("QR code of your authenticator key");
    expect(q("auth-enrol-secret")!.textContent).toBe("JBSWY3DPEHPK3PXP");
    expect(el!.querySelectorAll("img").length).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
  it("the bundled encoder is local: no QR service address anywhere in the source", () => {
    const src = ["auth/TotpQr.tsx", "auth/totpQrCode.ts", "WorkspaceApp.tsx", "auth/AuthScreens.tsx"].map((f) => readFileSync(resolve(import.meta.dirname, f), "utf8")).join("\n");
    expect(src).not.toMatch(/https?:\/\/[^"'\s]*(qr|chart\.googleapis|quickchart)/i);
    expect(readFileSync(resolve(import.meta.dirname, "auth/totpQrCode.ts"), "utf8")).toContain('from "qrcode-generator"');
  });
});

describe("common sign-in (item 3)", () => {
  it("every sign-in screen leads back to home, and shows no message before anyone types", async () => {
    const opts: SignInOptions = { google: { enabled: true, client_id: "cid" }, registration: "public", password_sign_in: true, password_reset: true, passkeys: { enabled: false, rp_id: null }, google_calendar: false };
    await mount(createElement(AuthFlow, { api: {} as AccountsApi, session: { adopt: vi.fn(), mfaEnrol: vi.fn(), mfaVerify: vi.fn() }, options: opts, lang: "en", onLang: () => {}, onSignedIn: vi.fn() }));
    expect(q("auth-back-home")!.getAttribute("href")).toBe(HOME_HREF);
    expect(el!.querySelectorAll('[role="alert"], [aria-invalid="true"]').length).toBe(0);
    expect(q("auth-password-eye")).not.toBeNull(); // password visibility
    expect(q("auth-forgot")).not.toBeNull();
    expect(q("auth-google")).not.toBeNull();
    await click("auth-create");
    expect(el!.querySelectorAll('[role="alert"], [aria-invalid="true"]').length).toBe(0);
    expect(q("auth-back-home")).not.toBeNull();
  });
  it("one role opens its page directly; several roles get the chooser; only the server's roles count", () => {
    const one = destinationsFor({ memberships: [{ role: "patient" }], workspaces: ["patient"] } as never);
    expect(one.map((d) => d.id)).toEqual(["patient"]);
    const many = destinationsFor({ memberships: [{ role: "doctor" }, { role: "tenant_admin" }], workspaces: ["doctor", "admin"] } as never);
    expect(many.map((d) => d.id)).toEqual(["doctor", "clinic_admin"]);
    const src = readFileSync(resolve(import.meta.dirname, "CommonSignIn.tsx"), "utf8");
    // P3 (assessment section 6 item 3): the allowlisted page plus, for a doctor or clinic journey, one of two fixed
    // fragments (applyHash returns "#apply-doctor", "#apply-clinic" or ""); never anything from the address
    expect(src).toContain('const href = hrefFor(dest) + (dest.section ? "" : applyHash(apply));');
    expect(src).toContain("if (!__REVIEW_ENV__) return (go ?? ((u: string) => window.location.assign(u)))(href);");
    expect([applyHash("doctor"), applyHash("clinic"), applyHash("tenant_admin"), applyHash(undefined)]).toEqual(["#apply-doctor", "#apply-clinic", "", ""]);
    expect(src).not.toMatch(/location\.(search|hash)[^\n]*assign/);
  });
});

describe("landing page (items 1 and 2)", () => {
  // P2 (owner 2026-12-28 section 2, approved mockup 01): Sign in ONLY in the header; the hero has one Get started (the
  // role chooser); each journey has one button in the journey cards; the audience rows and the hero have no Sign in,
  // Work with Us or Partner with Us buttons any more. Stricter than M12: exactly one "Sign in" link on the page.
  it("one Sign in (header only), one Get started, one button per journey, no repeated cards or workspace list", async () => {
    await mount(createElement(Landing, { root: true }));
    expect(q("landing-signin")!.getAttribute("href")).toBe("/signin.html");
    expect(q("landing-hero-start")!.getAttribute("href")).toBe("/signin.html?start");
    expect(q("landing-journey-patient-cta")!.getAttribute("href")).toBe("/signin.html?start=patient");
    // before the server says it offers doctor and clinic onboarding: Work with Us / Partner with Us (they handle every
    // state); after it says so: the dedicated first step (p2Ui.test.ts)
    expect(q("landing-journey-doctor-cta")!.getAttribute("href")).toBe(APPLY_HASH.doctor);
    expect(q("landing-journey-clinic-cta")!.getAttribute("href")).toBe(APPLY_HASH.clinic);
    const signIns = [...el!.querySelectorAll("a, button")].filter((x) => x.textContent?.trim() === "Sign in");
    expect(signIns.length).toBe(1);
    for (const gone of ["landing-audiences", "landing-signin-list", "landing-get-started", "landing-hero-signin", "landing-patients-cta", "landing-hero-work", "landing-hero-partner", "landing-doctors-cta", "landing-clinics-cta", "landing-invite-only"]) expect(q(gone), gone).toBeNull();
    // every in-page link has a target on the page
    for (const a of el!.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')) {
      const h = a.getAttribute("href")!;
      if (h === APPLY_HASH.doctor || h === APPLY_HASH.clinic || h === "#terms" || h === "#privacy") continue;
      expect(el!.querySelector(h), h).not.toBeNull();
    }
    expect(el!.textContent).not.toMatch(/RSPRS|Powered by|MedBridge AI/);
    expect(el!.textContent).not.toMatch(DASH);
  });
  it("nav fix: the header menu and the phone Menu go somewhere a person can see, with no Pricing item", async () => {
    // live site 2026-12-22: For Patients, For Doctors, For Clinics, Pricing and About all scrolled to the same
    // bottom position on a desktop window, so the menu looked broken
    // P2: For Patients opens the patient sign-up (?start=patient; it has Sign in for an existing account)
    for (const [root, signIn] of [[true, "/signin.html"], [false, "./signin.html"]] as const) {
      const l = landingLinks(false, root);
      expect(landingNav(l.signIn, l.patient)).toEqual([["navHome", "#top"], ["navPatients", `${signIn}?start=patient`], ["navDoctors", APPLY_HASH.doctor], ["navClinics", APPLY_HASH.clinic], ["navAbout", "#about"]]);
    }
    await mount(createElement(Landing, { root: true }));
    for (const where of ["nav", "menu"]) {
      const items = [...el!.querySelectorAll<HTMLAnchorElement>(`[data-testid^="landing-${where}-nav"]`)].map((a) => [a.textContent, a.getAttribute("href")]);
      expect(items, where).toEqual([["Home", "#top"], ["For Patients", "/signin.html?start=patient"], ["For Doctors", "#work-with-us"], ["For Clinics", "#partner-with-us"], ["About", "#about"]]);
    }
    expect(el!.querySelector("header")!.textContent).not.toContain("Pricing");
    expect(q("landing-pricing")).toBeNull(); // M13 (owner 2026-12-23): the Pricing "Coming soon" card is gone
    expect(el!.textContent).not.toMatch(/Coming soon|Pricing/);
    expect(el!.querySelector("#top")).not.toBeNull();
    expect(el!.querySelector("#about")).not.toBeNull();
  });
  it("nav fix: opening a form from a scrolled page starts the form at its top; Back to home returns to the top", async () => {
    const scrollTo = vi.fn();
    vi.stubGlobal("scrollTo", scrollTo);
    window.location.hash = "";
    await mount(createElement(Landing, { root: true }));
    expect(scrollTo).not.toHaveBeenCalled(); // a first load keeps the browser's own position (deep links)
    await act(async () => {
      window.location.hash = APPLY_HASH.doctor;
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(q("apply-doctor")).not.toBeNull();
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    scrollTo.mockClear();
    await act(async () => {
      window.location.hash = "#top";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(q("landing")).not.toBeNull();
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    window.location.hash = "";
    vi.unstubAllGlobals();
  });
  it("#work-with-us and #partner-with-us open their forms; the closed note when the flag is off", async () => {
    expect(applyFromHash("#work-with-us")).toBe("doctor");
    expect(applyFromHash("#partner-with-us")).toBe("clinic");
    expect(applyFromHash("#other")).toBeNull();
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ applications: { doctor: false, clinic: false } }), { status: 200 }));
    await mount(createElement(ApplyForm, { kind: "doctor", lang: "en", fetcher }));
    expect(q("apply-closed")).not.toBeNull();
    expect(q("apply-form")).toBeNull();
    expect(q("apply-back-home")!.getAttribute("href")).toBe("#top");
  });
});

describe("Work with Us / Partner with Us forms (item 5)", () => {
  const open = (kind: "doctor" | "clinic", answer: Response) =>
    vi.fn(async (url: string) => (url.endsWith("/auth/options") ? new Response(JSON.stringify({ applications: { [kind]: true } }), { status: 200 }) : answer.clone()));
  it("checks fields only when Send is pressed, then sends one JSON application and thanks the doctor", async () => {
    const fetcher = open("doctor", new Response(JSON.stringify({ status: "received" }), { status: 202 }));
    await mount(createElement(ApplyForm, { kind: "doctor", lang: "en", fetcher: fetcher as unknown as typeof fetch }));
    expect(el!.querySelectorAll('[role="alert"], [aria-invalid="true"]').length).toBe(0); // nothing before interaction
    await click("apply-send");
    expect(q("apply-full_name")!.getAttribute("aria-invalid")).toBe("true");
    expect(q("apply-terms-error")).not.toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1); // the options call only
    const v: Record<string, string> = { full_name: "Dr Synthetic", email: "dr@example.test", mobile: "+91 90000 00001", qualification: "MBBS", specialization: "General medicine", council: "Synthetic Council", registration_number: "SYN-1", years_experience: "5", city: "Hyderabad", country: "India" };
    for (const [k, x] of Object.entries(v)) await type(`apply-${k}`, x);
    await click("apply-consult-online");
    await act(async () => (el!.querySelector('[data-testid="apply-terms"]') as HTMLInputElement).click());
    await click("apply-send");
    expect(q("apply-done")).not.toBeNull();
    const [url, init] = fetcher.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/api\/v2\/applications\/doctor$/);
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(init.credentials).toBe("omit");
    expect(JSON.parse(String(init.body))).toMatchObject({ full_name: "Dr Synthetic", years_experience: 5, consultation_type: "online", accept_terms: true, practice_name: "" });
  });
  it("shows the server's refusal in plain words (rate limit, synthetic only)", () => {
    expect(applyErrorKey(429, "rate_limited")).toBe("tooMany");
    expect(applyErrorKey(422, "synthetic_only")).toBe("synthetic");
    expect(applyErrorKey(500, undefined)).toBe("failed");
    expect(applyProblems("clinic", {}, false).map(([f]) => f)).toEqual(["clinic_name", "contact_person", "email", "mobile", "city", "country", "doctors_count", "terms"]);
    expect(applyBody("clinic", { doctors_count: "3" }, "both", true)).toMatchObject({ doctors_count: 3, accept_terms: true });
    expect(applyBody("clinic", {}, "both", true)).not.toHaveProperty("consultation_type");
  });
  it("its words are complete in English, Telugu and Hindi, with no em or en dashes", () => {
    for (const [k, v] of Object.entries(APPLY_TEXT)) {
      expect(v.every((x) => x.trim().length > 0), k).toBe(true);
      expect(v.some((x) => DASH.test(x)), k).toBe(false);
    }
  });
});

describe("platform admin Applications", () => {
  it("lists what was sent, and Approve or Reject asks the server (a step-up route); the words say what happened", async () => {
    const decide = vi.fn(async () => ({ next: "invitation_created_email_sent" }));
    const api: ApplicationsApi = {
      available: async () => true,
      list: vi.fn(async () => [{ id: "a1", kind: "doctor" as const, email: "dr@example.test", details: { full_name: "Dr Synthetic", council: "Synthetic Council", registration_number: "SYN-1" }, status: "pending" as const, created_at: "2026-12-22T20:00:00Z" }]),
      decide,
    };
    await mount(createElement(Applications, { api, t: "00000000-0000-0000-0000-000000000001", lang: "en" }));
    expect(q("application-a1")!.textContent).toContain("SYN-1");
    await click("application-approve-a1");
    expect(decide).toHaveBeenCalledWith("00000000-0000-0000-0000-000000000001", "a1", "approve", "");
    expect(q("applications-done")!.textContent).toBe(approvalWords("en", "invitation_created_email_sent"));
    expect(approvalWords("en", "membership_active")).toContain("ask them to open MedBridge");
    expect(isStepUpRoute("POST", "/admin/applications/a1/decision")).toBe(true);
  });
});
