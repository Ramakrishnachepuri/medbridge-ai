// P5.V Voice Health Assistant. Production build (dist-demo) against a mocked /api/v2; the turns are REAL dialogue
// manager output (fixtures/p5v-voice.json, scripts/p5v/make_e2e_fixtures.py) on synthetic words, synthetic doctors.
// Speech is mocked in the page: a fake SpeechRecognition (on-device capable unless a test says not) hears a scripted
// line, and a fake speechSynthesis records what is spoken. Proves: with the flag off there is no tile, no voice
// request and no 404; speaking sends the words heard (never audio), the read-back is shown and spoken, large answer
// buttons carry the warning-signs question, how long, how bad and conditions to the suggestion; slow speech and
// replay; Book hands off to Visits and "booked" is recorded through the voice route; the summary is saved only
// after consent; Hindi chest pain gives the emergency first with a call button; a real account on a device that
// cannot recognise speech privately types in Telugu; the Which Doctor voice hook fills its text box.
import { readFileSync } from "node:fs";
import { expect, type Page, type Route, test } from "@playwright/test";

const FX = JSON.parse(readFileSync(new URL("./fixtures/p5v-voice.json", import.meta.url), "utf8"));
const WD = JSON.parse(readFileSync(new URL("./fixtures/p52-which-doctor.json", import.meta.url), "utf8"));
const PLATFORM = "00000000-0000-0000-0000-000000000001";
const PID = "20000000-0000-0000-0000-000000000001";
const DOC = FX.calm_en_finish.doctors[0];
const SLOT = { id: "60000000-0000-0000-0000-000000000001", starts_at: "Sun 2027-01-03 10:30 PM CST (UTC-06:00)", ends_at: "Sun 2027-01-03 10:50 PM CST (UTC-06:00)", mode: "video", clinic: "Synthetic Skin Clinic", city: "Hyderabad", fee_paise: 50000 };

type Call = { method: string; path: string; body: unknown; key?: string };
type S = { calls: Call[]; missing: string[]; n404: string[]; turns: unknown[] };

/** The fake speech engines: SpeechRecognition hears window.__hear (one line per start), speechSynthesis records. */
async function fakeSpeech(page: Page, opt: { local: boolean }) {
  await page.addInitScript((local: boolean) => {
    const w = window as unknown as Record<string, unknown>;
    w.__hear = [] as string[];
    w.__spoken = [] as { text: string; rate: number; lang: string }[];
    w.__recs = [] as { lang: string; processLocally?: boolean }[];
    class FakeRec {
      lang = "";
      interimResults = false;
      maxAlternatives = 1;
      processLocally?: boolean;
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      static available() {
        return Promise.resolve(local ? "available" : "unavailable");
      }
      start() {
        (w.__recs as unknown[]).push({ lang: this.lang, processLocally: this.processLocally });
        const line = (w.__hear as string[]).shift() ?? "";
        setTimeout(() => {
          this.onresult?.({ results: [Object.assign([{ transcript: line.split(" ")[0] }], { isFinal: false })] });
          this.onresult?.({ results: [Object.assign([{ transcript: line }], { isFinal: true })] });
          this.onend?.();
        }, 30);
      }
      stop() {
        this.onend?.();
      }
    }
    w.SpeechRecognition = FakeRec;
    w.webkitSpeechRecognition = FakeRec;
    class Utt {
      lang = "";
      rate = 1;
      voice: unknown = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(public text: string) {}
    }
    w.SpeechSynthesisUtterance = Utt;
    const synth = {
      getVoices: () => ["en-IN", "hi-IN", "te-IN"].map((l) => ({ lang: l, localService: true, name: `device ${l}`, default: false, voiceURI: l })),
      speak: (u: Utt) => {
        (w.__spoken as unknown[]).push({ text: u.text, rate: u.rate, lang: u.lang });
        setTimeout(() => u.onend?.(), 0);
      },
      cancel: () => undefined,
    };
    try {
      Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
    } catch {
      w.speechSynthesis = synth;
    }
  }, opt.local);
}

async function patient(page: Page, opt: { voice: boolean; wd?: boolean; lang?: "te" | "hi"; real?: boolean; local?: boolean; turns?: unknown[] }) {
  const S: S = { calls: [], missing: [], n404: [], turns: [...(opt.turns ?? [])] };
  await fakeSpeech(page, { local: opt.local ?? true });
  if (opt.lang) await page.addInitScript((l) => localStorage.setItem("mb.lang", l), opt.lang);
  const me = { user_id: "u-asha", display_name: "Asha Synthetic", aal: "aal2", mfa_required: false, mfa_satisfied: true, workspaces: ["patient"], memberships: [{ tenant_id: PLATFORM, tenant_name: "MedBridge", tenant_kind: "platform", role: "patient", scope: "tenant" }] };
  const profile = { id: PID, name: "Asha (synthetic)", dob: "1986-03-14", age: 40, kind: "self", relationship: "self" };
  page.on("response", (r) => {
    if (r.status() === 404 && r.url().includes("/api/")) S.n404.push(new URL(r.url()).pathname);
  });
  await page.route("**/api/v2/**", async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^.*\/api\/v2/, "");
    const m = req.method();
    const json = (status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", headers: { "Cache-Control": "no-store" }, body: JSON.stringify(data) });
    if (path.includes("/voice") || path.includes("which-doctor")) S.calls.push({ method: m, path, body: m === "POST" ? req.postDataJSON() : null, key: req.headers()["idempotency-key"] });
    if (path === "/health") return json(200, { ok: true });
    if (path === "/auth/options") return json(200, { google: { enabled: false }, registration: "invite", password_sign_in: true, invite_pilot: true, open_pilot: true, email_code_signin: true, passkeys: { enabled: false }, ...(opt.voice ? { voice_assistant: true } : {}), ...(opt.wd ? { which_doctor: true } : {}) });
    if (path === "/auth/resume") return json(200, { access_token: "a0", csrf_token: "c0", aal: "aal2", mfa: "done", me });
    if (path === "/auth/session") return json(200, { csrf_token: "c0" });
    if (path === "/auth/refresh") return json(200, { access_token: "a0", csrf_token: "c0", aal: "aal2", mfa: "done" });
    if (path === "/me") return json(200, me);
    if (path === "/emergency/detect") return json(200, { country: "IN" });
    if (path === "/patient/emergency") return json(200, { country: "IN", numbers: ["112"] });
    if (path === "/me/pilot") return json(200, { pilot: true, notice_required: false, version: "pilot-2026-12-27" });
    if (path === "/me/invitations") return json(200, { items: [] });
    if (path === "/consents" || path === `/patients/${PID}/access-history`) return json(200, { items: [] });
    if (path === "/workspaces/patient") return json(200, { workspace: "patient", tenant_id: PLATFORM, roles: ["patient"], profiles: [{ id: PID, name: profile.name, dob: profile.dob }], active_consents: 1 });
    if (path === "/patient/profiles") return json(200, { items: [profile] });
    if (path === `/patient/${PID}/home`) return json(200, { patient_id: PID, relation: "owner", my_scopes: null, show_name: true, name: profile.name, in_india: true, reports: 0, medicines: 0, prescriptions: 0, next_appointment: null, active_consents: 1, family_links: 0, doctors_with_access: 0, emergency_notices: 0 });
    if (path === `/patient/${PID}/records`) return json(200, { patient_id: PID, relation: "owner", my_scopes: null, reports: [], medicines: [], prescriptions: [] });
    if (path.startsWith("/directory/doctors") && !path.includes("/slots")) return json(200, { items: [{ ...DOC, council: "Synthetic Council", registration_number: "SYN-1", label: "synthetic_verified" }], drafts: [], environment: "test", synthetic_only: true });
    if (path.startsWith(`/directory/doctors/${DOC.id}/slots`)) return json(200, { items: [SLOT] });
    if (path === `/patient/${PID}/appointments` && m === "GET") return json(200, { items: [] });
    if (path === `/patient/${PID}/appointments` && m === "POST") return json(201, { id: "70000000-0000-0000-0000-000000000001", patient_id: PID, doctor_id: DOC.id, doctor_name: DOC.display_name, organisation: DOC.organisation, mode: "video", status: "confirmed", kind: "first", starts_at: SLOT.starts_at, ends_at: SLOT.ends_at, clinic: SLOT.clinic, city: SLOT.city });
    if (/^\/patient\/[^/]+\/(consents|access-history|grants|family|medicines)$/.test(path)) return json(200, { items: [] });
    if (path === "/patient/voice/options") return json(200, (opt.real ? FX.options_real : FX.options)[url.searchParams.get("language") ?? "en"]);
    if (path === `/patient/${PID}/voice/turn` && m === "POST") return json(200, S.turns.shift());
    if (path === `/patient/${PID}/voice/finish` && m === "POST") return json(200, FX.calm_en_finish);
    const sm = path.match(/^\/patient\/[^/]+\/voice\/([^/]+)\/summary$/);
    if (sm && m === "POST") return json(200, { id: sm[1], summary: true, summary_consent_at: "Tue 2026-12-29 7:00 AM CST (UTC-06:00)", text: "Voice Health Assistant summary (patient-reported; information, not a diagnosis; rules awaiting clinician review)." });
    const om = path.match(/^\/patient\/[^/]+\/voice\/([^/]+)\/outcome$/);
    if (om) return json(200, { id: om[1], outcome: (req.postDataJSON() as { outcome: string }).outcome });
    if (path === "/patient/which-doctor/options") return json(200, WD.options[url.searchParams.get("language") ?? "en"]);
    S.missing.push(`${m} ${path}`);
    return json(404, { error: "not_found", message: "not found" });
  });
  await page.goto("./patient.html");
  await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 30_000 });
  return S;
}

const hear = (page: Page, line: string) => page.evaluate((l) => (window as unknown as { __hear: string[] }).__hear.push(l), line);
const spoken = (page: Page) => page.evaluate(() => (window as unknown as { __spoken: { text: string; rate: number; lang: string }[] }).__spoken);
const turnBodies = (S: S) => S.calls.filter((c) => c.path.endsWith("/voice/turn")).map((c) => c.body as Record<string, unknown>);

test.describe("P5.V Voice Health Assistant", () => {
  test("flag off: no tile, no voice request, no 404 anywhere", async ({ page }) => {
    const S = await patient(page, { voice: false });
    await expect(page.getByTestId("pa-quick-book")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("pa-tile-voice")).toHaveCount(0);
    expect(S.calls).toEqual([]);
    expect(S.missing).toEqual([]);
    expect(S.n404).toEqual([]);
  });

  test("speak, confirm, answer with large buttons, get the suggestion, save the summary with consent, book; booked is recorded", async ({ page }) => {
    const S = await patient(page, { voice: true, turns: FX.calm_en });
    await page.getByTestId("pa-tile-voice").click();
    await expect(page.getByTestId("va-screen")).toBeVisible();
    await expect(page.getByTestId("va-hello")).toContainText(FX.options.en.hello);
    await hear(page, "I have an itchy red rash on my arm");
    await page.getByTestId("va-mic").click();
    await expect(page.getByTestId("va-says").last()).toContainText('I understood: "I have an itchy red rash on my arm"');
    expect(turnBodies(S)[0]).toEqual({ state: expect.objectContaining({ utterances: [] }), language: "en", utterance: "I have an itchy red rash on my arm" });
    expect(JSON.stringify(S.calls)).not.toMatch(/audio|base64|blob/i); // words only, never audio
    await expect.poll(async () => (await spoken(page)).map((x) => x.text)).toContain(FX.calm_en[0].say);
    await page.getByTestId("va-slow").check();
    await page.getByTestId("va-replay").click();
    await expect.poll(async () => (await spoken(page)).at(-1)?.rate).toBe(0.75);
    await page.getByTestId("va-choice-yes").click();
    await expect(page.getByTestId("va-question")).toHaveAttribute("data-q", "warning_signs");
    const box = await page.getByTestId("va-choice-chest").boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(63); // large buttons for older users
    await page.getByTestId("va-choice-none").click();
    await page.getByTestId("va-choice-done").click();
    await expect(page.getByTestId("va-question")).toHaveAttribute("data-q", "duration");
    await page.getByTestId("va-choice-days_4_7").click();
    await page.getByTestId("va-choice-mild").click();
    await expect(page.getByTestId("va-question")).toHaveAttribute("data-q", "history");
    await page.getByTestId("va-choice-none").click();
    await page.getByTestId("va-choice-done").click();
    expect(turnBodies(S).slice(1).map((b) => b.choice)).toEqual([
      { id: "confirm", values: ["yes"] },
      { id: "warning_signs", values: ["none"] },
      { id: "duration", values: ["days_4_7"] },
      { id: "severity", values: ["mild"] },
      { id: "history", values: ["none"] },
    ]);
    await expect(page.getByTestId("va-body")).toHaveAttribute("data-status", "recommendation");
    await page.getByTestId("va-finish").click();
    await expect(page.getByTestId("wd-answer")).toBeVisible();
    await expect(page.getByTestId("wd-specialty")).toHaveText(FX.calm_en_finish.specialty.label);
    expect(S.calls.find((c) => c.path.endsWith("/voice/finish"))!.key).toMatch(/^va-/);
    await expect(page.getByTestId("va-summary-save")).toBeDisabled();
    await page.getByTestId("va-summary-consent").check();
    await page.getByTestId("va-summary-save").click();
    await expect(page.getByTestId("va-summary-text")).toContainText("not a diagnosis");
    const save = S.calls.find((c) => c.path.endsWith("/summary"))!;
    expect(save.body).toMatchObject({ consent: true, language: "en" });
    await page.getByTestId("wd-see-all").click();
    await expect(page.getByTestId("pa-directory")).toBeVisible();
    await page.getByTestId("pa-doctor-times").click();
    await page.getByTestId("pa-slot").first().click();
    await page.getByTestId("pa-book-consent").check();
    await page.getByTestId("pa-book-submit").click();
    await expect(page.getByTestId("pa-booked")).toBeVisible();
    await expect.poll(() => S.calls.filter((c) => c.path.endsWith("/outcome")).map((c) => [c.path.includes("/voice/"), (c.body as { outcome: string }).outcome])).toEqual([[true, "booked"]]);
    expect(S.missing).toEqual([]);
    expect(S.n404).toEqual([]);
  });

  test("Hindi: spoken chest pain gives the emergency first, spoken, with a call button", async ({ page }) => {
    const S = await patient(page, { voice: true, lang: "hi", turns: FX.chest_hi });
    await page.getByTestId("pa-tile-voice").click();
    await hear(page, "मुझे सीने में तेज़ दर्द है");
    await page.getByTestId("va-mic").click();
    await expect(page.getByTestId("va-emergency")).toBeVisible();
    await expect(page.getByTestId("va-emergency-text")).toHaveText(FX.chest_hi[0].emergency.text);
    await expect(page.getByTestId("va-call").first()).toHaveAttribute("href", `tel:${FX.chest_hi[0].emergency.numbers[0]}`);
    expect(turnBodies(S)[0]).toMatchObject({ language: "hi", utterance: "मुझे सीने में तेज़ दर्द है" });
    await expect.poll(async () => (await spoken(page)).map((x) => x.lang)).toContain("hi-IN");
    const recs = await page.evaluate(() => (window as unknown as { __recs: { lang: string }[] }).__recs);
    expect(recs[0].lang).toBe("hi-IN");
  });

  test("real account, no private recognition on this device: typing in Telugu works the same way", async ({ page }) => {
    const S = await patient(page, { voice: true, lang: "te", real: true, local: false, turns: FX.typed_te });
    await page.getByTestId("pa-tile-voice").click();
    await expect(page.getByTestId("va-no-mic")).toBeVisible();
    await expect(page.getByTestId("va-mic")).toHaveCount(0);
    await page.getByTestId("va-text").fill("నాకు మోకాలి నొప్పి ఉంది");
    await page.getByTestId("va-send").click();
    await expect(page.getByTestId("va-says").last()).toContainText("నాకు మోకాలి నొప్పి ఉంది");
    expect(turnBodies(S)[0]).toMatchObject({ language: "te", utterance: "నాకు మోకాలి నొప్పి ఉంది" });
    const recs = await page.evaluate(() => (window as unknown as { __recs: unknown[] }).__recs);
    expect(recs).toEqual([]); // nothing was listened to
  });

  test("the Which Doctor voice hook (P5.2) listens on the device and fills the text box", async ({ page }) => {
    const S = await patient(page, { voice: true, wd: true });
    await page.getByTestId("pa-tile-which-doctor").click();
    await expect(page.getByTestId("wd-voice-speak")).toBeVisible();
    await hear(page, "itchy rash on my arms");
    await page.getByTestId("wd-voice-speak").click();
    await expect(page.getByTestId("wd-text")).toHaveValue("itchy rash on my arms");
    expect(S.missing).toEqual([]);
  });
});
