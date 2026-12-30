// M7: one shell, five workspaces (patient, family member, doctor, clinic admin, platform admin). The
// shell (shell/WorkspaceShell.tsx) draws the brand once, the role badge, Switch workspace (only for
// people with two or more authorised workspaces), the clinic picker (only for two or more clinics),
// one language picker, the sidebar or phone bottom bar, and the page title with its purpose line.
// Data comes from a SaasClient, so the same screens run against the FastAPI API or, in the demo, the
// in-browser database. The server checks every request; this file only decides what is offered.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { btnQuiet, btnSecondary, Notice, Spinner } from "./ui/kit";
import { DsIcon, type DsIconName } from "./ds";
import { adminToday, ta } from "./admin/i18n";
import type { Overview } from "./admin/types";
import type { DoctorTab } from "./clinical/DoctorWorkspace";
import { LargeTextRoot } from "./shell/largeText";
import { ft } from "./family/famText";
import { messagingFor } from "./messaging/api";
import { creditsFor, creditsOn } from "./credits/api";
import { RestoreCtx } from "./patient/restoreParts";
import { rt, v1 } from "./patient/restoreText";
import { FirstProfile, type PersonRow } from "./patient/ProfileSection";
import { fmtDay, fmtWhen, MODE_WORD } from "./shell/format";
import { type Lang, ts } from "./shell/i18n";
import { greeting, td } from "./shell/dashText";
import { ShellIcon } from "./shell/icons";
import { navFor, type NavItem, tabText } from "./shell/navConfig";
import { CanSee, EmptyState } from "./shell/parts";
import { WorkspaceShell } from "./shell/WorkspaceShell";
import { rememberLang, storedLang } from "./shell/prefs";
import { conversations } from "./patient/askLocal";
import { pt } from "./patient/ptText";
import { tp } from "./patient/i18n";
import { SafetyFooter } from "./patient/SafetyFooter";
import { destOf, shellWsFor } from "./shell/route";
import { type Group, group, part } from "./lazyPart";

import { placesFor, type ShellWs } from "./shell/workspaces";
import { type AdminSection as SignInSection, type Dest, pageAfterAccept, tenantForSection } from "./signinRoutes";
import { type AccessEvent, type Area, type AreaResult, type Consent, type InAppNotice, type Me, PURPOSE_LABEL, SCOPE_LABEL, type SaasClient, type WorkspaceHome, type Ws, WS_LABEL } from "./types";
import { deviceZone } from "./shell/zone";
import { REVEAL_MARGIN, revealStart, useReveal } from "./ui/reveal";
import { dropStaleV1Database } from "./offline/register";
import { Onboarding } from "./onboarding/Onboarding";
import type { OnboardKind } from "./onboarding/api";
import { dropApplyIntent, peekApplyIntent } from "./shell/applyIntent";
import { rt3 } from "./shell/rolesText";
import { PageHeader } from "./shell/WorkspaceShell";
import { SelfDoctorCard } from "./admin/SelfDoctor";
import { Button } from "./ds/components";

// UAT P1: each workspace's screens are their own chunk (lazyPart.tsx); a page starts loading its own at once.
const adminG = group(() => import("./admin/AdminWorkspace"));
const insightsG = group(() => import("./admin/ClinicInsights"));
const doctorG = group(() => import("./clinical/DoctorWorkspace"));
const careG = group(() => import("./clinical/PatientCare"));
const recordsG = group(() => import("./patient/PatientWorkspace"));
const visitG = group(() => import("./patient/VisitPrepSection"));
const familyG = group(() => import("./family/FamilyWorkspace"));
const patientG = group(() => import("./patient/v2/PatientApp"));
const messagesG = group(() => import("./messaging/DoctorMessages"));
const AdminOverview = part(adminG, "AdminOverview");
const AdminSection = part(adminG, "AdminSection");
const MyInvitations = part(adminG, "MyInvitations");
const ClinicInsights = part(insightsG, "ClinicInsights");
const DoctorWorkspace = part(doctorG, "DoctorWorkspace");
const MedicalReference = part(doctorG, "MedicalReference");
const PatientCare = part(careG, "PatientCare");
const RecordsView = part(recordsG, "RecordsView");
const VisitPrepSection = part(visitG, "VisitPrepSection");
const FamilyPeople = part(familyG, "FamilyPeople");
const FamilyProfile = part(familyG, "FamilyProfile");
const FamilyUpdates = part(familyG, "FamilyUpdates");
const FamilyVisits = part(familyG, "FamilyVisits");
const PatientApp = part(patientG, "PatientApp");
const DoctorMessages = part(messagesG, "DoctorMessages");
const PAGE_GROUPS: Record<Ws, Group<unknown>[]> = {
  patient: [patientG, recordsG, visitG, careG],
  family: [familyG, careG],
  doctor: [doctorG, messagesG, careG],
  admin: [adminG, insightsG],
};
/** Starts loading the screens of the page's own workspace (entry.tsx, before the first paint). */
export function preloadWorkspace(ws: Ws): Promise<unknown> {
  return Promise.all((PAGE_GROUPS[ws] ?? []).map((g) => g.load())).catch(() => undefined);
}

/** The language picker's test ids, kept per page from M2 (doctor), M4 (admin) and M5 (patient, family). */
const LANG_IDS: Record<Ws, { bar: string; select: string; note: string }> = {
  patient: { bar: "pa-bar", select: "pa-lang", note: "pa-lang-note" },
  family: { bar: "pa-bar", select: "pa-lang", note: "pa-lang-note" },
  doctor: { bar: "dc-bar", select: "dc-lang", note: "dc-lang-note" },
  admin: { bar: "adm-bar", select: "adm-lang", note: "adm-lang-note" },
};
const DEFAULT_TAB: Record<ShellWs, string> = { doctor: "today", patient: "home", family: "people", clinic_admin: "appointments", platform_admin: "home" };
const QUEUE_ROLES = ["front_desk", "tenant_admin", "doctor_assistant"];

/** Where Accept on a clinic invitation goes: the accepted role's own page, or this page again. Tests pass a fake. */
const browserGo = { assign: (href: string) => window.location.assign(href), reload: () => window.location.reload() };

export function NoAccess({ ws, client, go = browserGo, me, onSignOut, initialKind }: { ws: string; client?: SaasClient; go?: { assign(href: string): void; reload(): void }; me?: Pick<Me, "memberships">; onSignOut?: () => void; initialKind?: OnboardKind }) {
  // P3: Work with Us / Partner with Us opened the application kind the person chose (applyIntent.ts), used once
  const [kind] = useState<OnboardKind | undefined>(() => initialKind ?? peekApplyIntent());
  useEffect(() => dropApplyIntent(), []);
  // M10 final: a doctor invited as staff creates the account on admin.html; once they accept the clinic's doctor
  // invitation here, doctor.html opens (admin.html is not their workspace) instead of reloading this page.
  const accepted = (role: string) => {
    const href = pageAfterAccept(role, ws as Ws);
    if (href) go.assign(__REVIEW_ENV__ ? href : `.${href}`);
    else go.reload();
  };
  // M12 follow-up (demo a): an approved applicant opens this page before accepting the role; the waiting
  // invitation and its Accept come first, and the no-access notice shows only when nothing is waiting.
  const [waiting, setWaiting] = useState<number | null>(client?.admin ? null : 0);
  // M13: an account with no role at all (made by "Apply as a doctor / clinic") opens its onboarding workspace here
  // while the server offers it; the no-access notice is then not shown.
  const onboardingApi = me && me.memberships.length === 0 ? client?.admin?.onboarding : undefined;
  const [onboarding, setOnboarding] = useState<boolean | null>(onboardingApi ? null : false);
  return (
    <div className="grid gap-3" data-testid="ws-no-access" data-waiting={waiting ?? "loading"}>
      {/* Pilot UAT-15 (2026-12-28): this page (an applicant's application, or a workspace the account has no access to)
          has no workspace header, so it offers Sign out itself; before, the only way out was closing the browser */}
      {onSignOut ? (
        <div className="flex justify-end">
          <button type="button" className={btnSecondary} onClick={onSignOut} data-testid="ws-no-access-signout">{ts(storedLang() ?? "en", "signOut")}</button>
        </div>
      ) : null}
      {onboardingApi ? <Onboarding api={onboardingApi} onAvailable={setOnboarding} initialKind={kind} /> : null}
      {client?.admin ? <MyInvitations api={client.admin} onAccepted={accepted} onCount={setWaiting} /> : null}
      {waiting === 0 && onboarding === false ? <Notice kind="warning">You have no access to the {WS_LABEL[ws as Ws] ?? ws} workspace. If you think this is wrong, ask your clinic admin.</Notice> : null}
      {waiting === null ? <Spinner label="Loading" /> : null}
    </div>
  );
}

function Panel({ title, children, testId }: { title: string; children: React.ReactNode; testId?: string }) {
  return (
    <section className="rounded-[14px] border border-brand-200 bg-white p-4" data-testid={testId}>
      <h2 className="mb-3 mt-0 text-[18px] font-semibold text-ink">{title}</h2>
      {children}
    </section>
  );
}

function AreaButton({ client, pid, area, tenant }: { client: SaasClient; pid: string; area: Area; tenant: string }) {
  const [res, setRes] = useState<AreaResult | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {/* M10 Phase 1 (FUNC-25): a failed read says so instead of failing silently */}
      <button type="button" className={btnQuiet} onClick={async () => { setFail(null); try { setRes(await client.readArea(pid, area, tenant)); } catch (e) { setRes(null); setFail(e instanceof Error ? e.message : "Something went wrong. Please try again."); } }} data-testid={`open-${area}-${pid.slice(-4)}`}>
        {area === "reports" ? "Reports" : area === "medicines" ? "Medicines" : "Visits"}
      </button>
      {res ? (
        <span className="text-[15px]" data-testid={`result-${area}-${pid.slice(-4)}`}>
          {res.status === 200 ? `${res.items.length} item${res.items.length === 1 ? "" : "s"}` : res.status === 403 ? "No access to this part" : "Not available to you"}
        </span>
      ) : null}
      {fail ? <span className="text-[15px] text-danger" role="alert" data-testid={`result-${area}-${pid.slice(-4)}-error`}>{fail}</span> : null}
    </span>
  );
}

/** M10 Phase 2b (p-notifications): each update leads with the icon of what it is about. */
function noticeIcon(template: string): DsIconName {
  const t = template.toLowerCase();
  if (/appointment|booking|visit|slot/.test(t)) return "calendar";
  if (/prescription|rx/.test(t)) return "rx";
  if (/medicine|reminder/.test(t)) return "pill";
  if (/family|invite|link/.test(t)) return "users";
  if (/consent|privacy|access|emergency/.test(t)) return "lock";
  if (/report|result|lab/.test(t)) return "file";
  return "bell";
}

function Updates({ client, lang, full }: { client: SaasClient; lang: Lang; full?: boolean }) {
  const [items, setItems] = useState<InAppNotice[] | null>(null);
  useEffect(() => {
    if (client.notifications) client.notifications().then(setItems, () => setItems([]));
    else setItems([]);
  }, [client]);
  if (!items) return <p className="m-0">{ts(lang, "loading")}</p>;
  if (!items.length) return full ? <EmptyState icon="bell" text={ts(lang, "noUpdates")} testId="updates-empty" /> : <p className="m-0 text-muted" data-testid="updates-empty">{ts(lang, "noUpdates")}</p>;
  return (
    <ul className="m-0 grid list-none gap-2.5 p-0" data-testid="updates-list">
      {items.map((n) => (
        <li key={n.id} className="flex items-start gap-3 rounded-[12px] border border-[#e4dfe1] bg-white px-3.5 py-3 text-[15px]" data-testid="update-row" data-read={n.read_at ? "true" : "false"}>
          <span className="mt-0.5 shrink-0 text-[#800020]"><DsIcon name={noticeIcon(n.template)} /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-semibold leading-snug text-[#1f1f22]">{n.subject}</span>
            <span className="mt-0.5 block text-[14px] leading-snug text-[#5f6166]">{n.body}</span>
            <span className="mt-0.5 block text-[14px] text-[#5f6166]">{fmtWhen(n.created_at)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Bell({ client, lang }: { client: SaasClient; lang: Lang }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
      <button type="button" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-[12px] border border-brand-200 bg-white text-brand-600 hover:border-brand-600" aria-label={ts(lang, "updates")} aria-expanded={open} onClick={() => setOpen((o) => !o)} data-testid="ws-bell">
        <ShellIcon name="bell" size={20} />
      </button>
      {open ? (
        <div className="absolute right-0 top-12 z-40 grid max-h-[min(70vh,560px)] w-[min(380px,calc(100vw-24px))] gap-2.5 overflow-y-auto rounded-[14px] border border-[#e4dfe1] bg-[#faf8f9] p-3.5 shadow-lg" role="dialog" aria-label={ts(lang, "updates")} data-testid="ws-bell-panel">
          <p className="m-0 text-[18px] font-bold text-[#1f1f22]">{ts(lang, "updates")}</p>
          <Updates client={client} lang={lang} />
        </div>
      ) : null}
    </span>
  );
}

/** Patient: My health records with its parts as sub-tabs (Health Passport and My Care Journey kept whole). */
function RecordsHub({ client, tenant, pid, name, lang, patientOn, initial, profile }: { client: SaasClient; tenant: string; pid: string; name: string; lang: Lang; patientOn: boolean; initial?: string; profile?: React.ReactNode }) {
  const subs = [
    ...(patientOn ? [["reports", pt(lang, "recReports")] as const] : []),
    ...(patientOn ? [["visit", v1(lang, "prepare_visit")] as const] : []), // M9 restore WP-H
    ...(client.clinical ? [["passport", pt(lang, "recPassport")] as const, ["care", pt(lang, "recCare")] as const] : []),
    // M10 Phase 1 (FUNC-18): the person's profile (and the people they manage) where people look for it
    ...(profile ? [["profile", rt(lang, "prof_title")] as const] : []),
  ];
  // M10 Phase 1 (FUNC-04): "medicines" (Home: My medicines, Reminders, the Medicines number) opens Reports
  // and medicines scrolled to the Medicines part, which reveals itself once it has loaded. "upload" (Home:
  // Add a report) opens it at the box that adds a report (CI #175, iPhone 13: below the bottom bar).
  const want = initial === "medicines" || initial === "upload" ? "reports" : initial;
  const [sub, setSub] = useState<string>(subs.some(([id]) => id === want) ? want! : (subs[0]?.[0] ?? "reports"));
  // M10 Phase 2a (CI #178, iPhone 13): a pressed sub-tab shows its part where the person looks. Its start is
  // brought above the phone bottom bar once the part is drawn (only when it is not already on screen).
  const [opened, setOpened] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (opened) revealStart(panel.current);
  }, [opened]);
  const open = (id: string) => {
    setSub(id);
    setOpened((n) => n + 1);
  };
  return (
    <div className="grid gap-3" data-testid="pa-records-hub">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label={tp(lang, "records")}>
        {subs.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={sub === id} className={`min-h-11 rounded-full border px-4 text-[15px] font-semibold ${sub === id ? "border-brand-600 bg-brand-600 text-white" : "border-brand-200 bg-white text-ink hover:border-brand-600"}`} onClick={() => open(id)} data-testid={`rec-tab-${id}`}>
            {label}
          </button>
        ))}
      </div>
      <div ref={panel} className={`grid gap-3 ${REVEAL_MARGIN}`} data-testid="pa-records-part">
      {sub === "reports" && patientOn && client.patient ? <RecordsView api={client.patient} pid={pid} lang={lang} focusMedicines={initial === "medicines"} focusUpload={initial === "upload"} /> : null}
      {sub === "visit" && patientOn && client.patient ? <VisitPrepSection api={client.patient} pid={pid} lang={lang} name={name} onAddReport={() => open("reports")} /> : null}
      {(sub === "passport" || sub === "care") && client.clinical ? <PatientCare key={sub} api={client.clinical} tenant={tenant} pid={pid} name={name} view={sub} lang={lang} /> : null}
      {sub === "profile" ? profile : null}
      </div>
    </div>
  );
}

export function WorkspaceView({ client, me, ws, healthToolsHref, onSignOut, extraHeader, section, onSwitch }: { client: SaasClient; me: Me; ws: Ws; healthToolsHref?: string; onSignOut?: () => void; extraHeader?: React.ReactNode; section?: SignInSection; onSwitch?: (w: ShellWs) => void }) {
  const shellWs = shellWsFor(me, ws, section);
  const places = useMemo(() => placesFor(me, shellWs), [me, shellWs]);
  // P3 (assessment section 6): Add a role from any workspace. The application kind kept by the sign-in page (Work with
  // Us or Partner with Us with an account that already has a role) opens that application once.
  const rolesApi = client.admin?.onboarding;
  const [applyFirst] = useState<OnboardKind | undefined>(() => peekApplyIntent());
  const [applying, setApplying] = useState<OnboardKind | null>(() => (rolesApi && me.memberships.length > 0 ? applyFirst ?? null : null));
  useEffect(() => dropApplyIntent(), []);
  // admin.html serves clinic and platform admins: a fixed section picks the organisation it opens on.
  const [tenant, setTenant] = useState(() => tenantForSection(places, ws === "admin" ? section : undefined));
  const [tab, setTab] = useState(DEFAULT_TAB[shellWs]);
  // M9 parity #3: the language this device chose last (only "en", "te" or "hi" is ever stored), else
  // English. Kept across reloads, tabs and workspaces. (The profile's language is the language for
  // messages and consent notices; following it would switch screens without the person choosing.)
  const [lang, setLangState] = useState<Lang>(() => storedLang() ?? "en");
  const setLang = useCallback((l: Lang) => (rememberLang(l), setLangState(l)), []);
  // M9: keep <html lang> in step with the picker (screen readers, and plain-words network errors in that language).
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const [home, setHome] = useState<WorkspaceHome | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [consents, setConsents] = useState<Consent[] | null>(null);
  const [history, setHistory] = useState<AccessEvent[] | null>(null);
  const [careFor, setCareFor] = useState<string | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [ptOn, setPtOn] = useState(false);
  const [people, setPeople] = useState<PersonRow[] | null>(null);
  const [pidSel, setPidSel] = useState<string | null>(null);
  const [rightsNotice, setRightsNotice] = useState<string | null>(null); // M9 restore WP-D: what a delete did, shown after the list reloads
  const rightsRef = useReveal<HTMLParagraphElement>(rightsNotice); // M10 Phase 1: brought into view (the delete was pressed at the foot of Privacy)
  // Pilot UAT-11 (owner, 2026-12-28): a new patient must save a first profile before any other screen can show (every
  // patient screen is about one person). The menu buttons used to change the tab behind the form, so nothing on the
  // screen changed. Now a press says why, each time (a counter, so the same words are revealed again).
  const [gateSeq, setGateSeq] = useState(0);
  const gateRef = useReveal<HTMLParagraphElement>(gateSeq || null);
  const [fallbackErr, setFallbackErr] = useState<string | null>(null);
  const [clinOn, setClinOn] = useState<boolean | null>(null);
  const [medRef, setMedRef] = useState(false);
  // M10 Phase 2b: while a family member has a person open, that page's own back header is the heading
  const [famSub, setFamSub] = useState(false);
  // M10 Phase 2b (d-chart): while the doctor has a chart open, the chart's own back header is the heading
  const [drChart, setDrChart] = useState(false);
  // M9: a Home quick action can open My health records on one of its parts (Health Passport)
  const [recSub, setRecSub] = useState<string | undefined>(undefined);
  // M10 Phase 1 (FUNC-05, FUNC-24): every move to a tab (menu, Home tiles, doctor Open chart / Start
  // consultation) counts here; the shell then opens the page at its top with focus on its heading.
  const [navKey, setNavKey] = useState(0);
  const go = useCallback((t: string, sub?: string) => (setRecSub(sub), setTab(t), setNavKey((n) => n + 1)), []);
  const [now] = useState(() => Date.now());
  // UAT 2026-12-19 (owner item 5): the staff emergency line reads the configured service country (stable function)
  const serviceCountry = useMemo(() => (client.serviceCountry ? () => client.serviceCountry!() : undefined), [client]);
  // M16 UAT-02: the edge's suggested country (confirmed by the person before any number is shown)
  const detectCountry = useMemo(() => (client.detectCountry ? () => client.detectCountry!() : undefined), [client]);
  // The tabs depend on which parts this server offers (probed below); nothing is drawn until then, so
  // the navigation never flashes a shorter list first.
  const [probed, setProbed] = useState(false);
  // Message a Doctor (0062): a client only when this server says messaging is on (no request otherwise)
  const msgOn = Boolean(home?.features?.includes("messaging"));
  const msgApi = useMemo(() => (msgOn && tenant ? messagingFor(client, tenant) : undefined), [msgOn, client, tenant]);
  // P5.C credits: read from GET /auth/options (no credits request at all while they are off), patient and family workspaces
  const [crOn, setCrOn] = useState(false);
  useEffect(() => {
    if (shellWs !== "patient" && shellWs !== "family") return;
    let live = true;
    creditsOn(client).then((x) => live && setCrOn(x), () => undefined);
    return () => {
      live = false;
    };
  }, [client, shellWs]);
  const crApi = useMemo(() => (crOn && tenant ? creditsFor(client, tenant) : undefined), [crOn, client, tenant]);

  const load = useCallback(async () => {
    if (!tenant) return;
    setErr(null);
    try {
      const h = await client.home(ws, tenant);
      setHome(h);
      if (ws === "admin" && client.admin) {
        // M4: the admin sections appear only when this server offers the admin API
        setOverview(await client.admin.overview(tenant).catch(() => null));
      }
      if ((ws === "patient" || ws === "family") && client.patient) {
        // M5: the patient and family sections appear only when this server offers the patient API
        const probe = ws === "patient" ? client.patient.profiles() : client.patient.people();
        const got = await probe.then((x) => x, () => null);
        setPtOn(got !== null);
        if (ws === "patient") setPeople((got as PersonRow[] | null) ?? null); // M9 restore WP-P: the person switcher
      }
      if (ws === "doctor") {
        // M2: the doctor sections appear only when this server offers the clinical API
        setClinOn(client.clinical && h.roles.includes("doctor") ? await client.clinical.dashboard(tenant).then(() => true, () => false) : false);
      }
      if (ws === "patient" && h.profiles?.[0]) {
        setConsents(await client.consents(h.profiles[0].id));
        setHistory(await client.accessHistory(h.profiles[0].id));
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setProbed(true);
    }
  }, [client, ws, tenant]);
  useEffect(() => {
    void load();
  }, [load]);

  const roles = useMemo(() => home?.roles ?? places.find((t) => t.id === tenant)?.roles ?? [], [home, places, tenant]);
  const adminOn = ws === "admin" && Boolean(client.admin) && overview !== null && overview.tenant.id === tenant;
  const items: NavItem[] = useMemo(() => {
    if (!probed) return [];
    const keep = (ids: string[]) => ids.map((id) => tabText(shellWs, id, lang)).filter((x): x is NavItem => x !== null);
    if (shellWs === "doctor") return clinOn ? navFor("doctor", roles, lang) : keep(["today", "patients"]);
    if (shellWs === "patient") return ptOn ? navFor("patient", roles, lang) : keep(["home", ...(client.clinical ? ["records"] : []), "privacy"]);
    if (shellWs === "family") return ptOn ? navFor("family", roles, lang) : keep(["people"]);
    if (shellWs === "clinic_admin") return adminOn ? navFor("clinic_admin", roles, lang) : keep(["appointments", ...(roles.includes("tenant_admin") ? ["members"] : [])]);
    return adminOn ? navFor("platform_admin", roles, lang) : keep(["home", ...(roles.includes("platform_admin") ? ["members"] : [])]);
  }, [probed, shellWs, clinOn, ptOn, adminOn, roles, lang, client.clinical]);

  if (!me.workspaces.includes(ws) || places.length === 0) return <NoAccess ws={ws} client={client} me={me} onSignOut={onSignOut ? () => (conversations.reset(), onSignOut()) : undefined} initialKind={applyFirst} />;
  // M9 restore WP-P: the chosen person (own profile first), else the first profile the home lists.
  const pid = (pidSel && people?.some((p) => p.id === pidSel) ? pidSel : people?.[0]?.id) ?? home?.profiles?.[0]?.id;
  const pname = people?.find((p) => p.id === pid)?.name ?? home?.profiles?.[0]?.name ?? "";
  const empty = (id: string) => tabText(shellWs, id, lang)?.empty ?? "";
  const show = (id: string) => tab === id && items.some((n) => n.id === id);
  // Pilot UAT-11: the first-profile form is the only screen until it is saved (Sign out is not a menu item and stays usable)
  const firstProfileGate = Boolean(home && probed && shellWs === "patient" && ptOn && client.patient && people && people.length === 0 && client.restore);
  // CI #166 a2: the Medical reference button used to appear only once the clinical probe answered, so the
  // top bar changed under the doctor's first click (on a desktop the context row wrapped, the bar grew and
  // Sign out moved down). Its place is now kept from the first frame: while the probe is out the same box
  // is drawn invisible (not focusable, hidden from screen readers), then the button takes it. If the probe
  // says there is no clinical part the place goes, as the rest of the doctor screen changes then anyway.
  const medRefBox = "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-[12px] border-2 border-brand-600 bg-white px-2 text-[15px] font-semibold text-brand-600 md:px-3";
  const medRefInner = (
    <>
      <ShellIcon name="book" size={18} />
      <span className="hidden xl:inline">{ts(lang, "medRef")}</span>
    </>
  );
  const topActions = (
    <>
      {shellWs === "doctor" && clinOn && client.clinical ? (
        <button type="button" className={`${medRefBox} hover:bg-brand-100`} onClick={() => setMedRef(true)} aria-label={ts(lang, "medRef")} title={ts(lang, "medRefPurpose")} data-testid="dc-nav-assistant">
          {medRefInner}
        </button>
      ) : shellWs === "doctor" && clinOn === null && client.clinical ? (
        <span className={`${medRefBox} invisible`} aria-hidden="true" data-testid="dc-nav-assistant-place">
          {medRefInner}
        </span>
      ) : null}
      <Bell client={client} lang={lang} />
    </>
  );

  // M9: dashboards greet the person (India time) instead of repeating the tab name
  const first = shellWs === "patient" ? (home?.profiles?.[0]?.name ?? me.display_name) : me.display_name;
  const heading =
    shellWs === "patient" && tab === "home"
      ? { title: greeting(lang, first, now, deviceZone()), purpose: td(lang, "patientSummary") }
      : shellWs === "doctor" && tab === "consultations" && clinOn
        ? null // M10 Phase 2b (d-visit-1 to 5): the visit's own back header "Visit: name" is the heading
      : shellWs === "doctor" && tab === "patients" && clinOn && drChart
        ? null
      : shellWs === "doctor" && tab === "today" && clinOn
        ? { title: greeting(lang, me.display_name, now), purpose: td(lang, "doctorSummary") }
        : shellWs === "family" && tab === "people" && ptOn
          ? famSub ? null : { title: ft(lang, "hello", { name: me.display_name }), purpose: ft(lang, "homeLine") }
          : shellWs === "clinic_admin" && tab === "home" && overview
            ? { title: overview.tenant.name, purpose: adminToday(lang, now) }
            : shellWs === "platform_admin" && tab === "home" && overview
              ? { title: ta(lang, "platformOverview"), purpose: adminToday(lang, now) }
              : undefined;
  return (
    <WorkspaceShell
      me={me}
      ws={shellWs}
      page={ws}
      lang={lang}
      onLang={setLang}
      langIds={LANG_IDS[ws]}
      tenantId={tenant}
      places={places}
      onTenant={(id) => (setProbed(false), setTenant(id), go(DEFAULT_TAB[shellWs]), setOverview(null), setHome(null), setClinOn(null))}
      items={items}
      tab={tab}
      onTab={(t) => (setApplying(null), firstProfileGate ? setGateSeq((n) => n + 1) : go(t))}
      navKey={navKey}
      onSwitch={onSwitch}
      onSignOut={onSignOut ? () => (conversations.reset(), onSignOut()) : undefined}
      topActions={topActions}
      // UX review: the Ask page carries its own disclaimer, emergency line and country picker next to the question
      // box, so the page footer (the same three) is not drawn under it a second time
      footer={shellWs === "patient" && tab === "ask" ? undefined : <SafetyFooter api={shellWs === "patient" || shellWs === "family" ? client.patient : undefined} lang={lang} staff={shellWs !== "patient" && shellWs !== "family"} serviceCountry={serviceCountry} detect={detectCountry} profiles={people?.length ?? home?.profiles?.length ?? 0} />}
      extraHeader={extraHeader}
      heading={shellWs === "patient" && ptOn ? null : heading}
      hideSubNav={shellWs === "doctor" && Boolean(clinOn) && (tab === "consultations" || (tab === "patients" && drChart))}
      rolesApi={rolesApi}
      onApply={rolesApi ? setApplying : undefined}
      overlay={
        applying && rolesApi ? (
          <section className="grid gap-4" data-testid="add-role" data-kind={applying}>
            <div>
              <Button kind="secondary" small icon="chevl" onClick={() => setApplying(null)} testId="add-role-back">{rt3(lang, "back")}</Button>
            </div>
            <PageHeader title={rt3(lang, "addRoleTitle")} purpose={rt3(lang, "oneAccount")} />
            <Onboarding key={applying} api={rolesApi} lang={lang} initialKind={applying} addRole />
          </section>
        ) : undefined
      }
    >
      <RestoreCtx.Provider value={client.restore ?? null}>
      {err ? <Notice kind="error">{err}</Notice> : null}
      {(!home || !probed) && !err ? <Spinner label={ts(lang, "loading")} /> : null}
      {medRef && client.clinical ? <MedicalReference api={client.clinical} tenant={tenant} lang={lang} onClose={() => setMedRef(false)} /> : null}

      {/* ---------------- doctor ---------------- */}
      {home && probed && shellWs === "doctor" && clinOn && client.clinical ? (
        <>
        {msgApi && tab === "today" ? <DoctorMessages api={msgApi} lang={lang} /> : null}
        <DoctorWorkspace key={tenant} api={client.clinical} tenant={tenant} lang={lang} tab={tab as DoctorTab} setTab={(t) => go(t)} doctorName={me.display_name} emptyFor={empty} onChart={setDrChart} />
        </>
      ) : null}
      {home && probed && shellWs === "doctor" && clinOn === false ? (
        <>
          {show("today") ? (
            <Panel title={tabText("doctor", "today", lang)!.label} testId="ws-doctor-today">
              <p className="m-0 text-[16px]">{home.patients?.length ? `${home.patients.length} patient${home.patients.length === 1 ? " has" : "s have"} shared records with you.` : empty("today")}</p>
              {home.patients?.length ? <button type="button" className={`${btnSecondary} mt-3`} onClick={() => go("patients")}>Open Patients</button> : null}
            </Panel>
          ) : null}
          {show("patients") ? (
            <Panel title={tabText("doctor", "patients", lang)!.label} testId="ws-doctor-home">
              {home.patients?.length ? (
                <ul className="m-0 grid list-none gap-2 p-0">
                  {home.patients.map((p) => (
                    <li key={p.patient_id} className="grid gap-2 rounded-[10px] border border-brand-200 p-3" data-testid="doctor-patient-row">
                      <span className="font-semibold">A patient who shared records with you (access until {fmtDay(p.valid_until)})</span>
                      <CanSee items={p.scopes.map((s) => SCOPE_LABEL[s] ?? "Shared item")} lang={lang} />
                      <span className="flex flex-wrap gap-2">
                        <AreaButton client={client} pid={p.patient_id} area="reports" tenant={tenant} />
                        <AreaButton client={client} pid={p.patient_id} area="medicines" tenant={tenant} />
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="m-0" data-testid="doctor-no-patients">{empty("patients")}</p>
              )}
            </Panel>
          ) : null}
        </>
      ) : null}

      {/* ---------------- patient ---------------- */}
      {rightsNotice && shellWs === "patient" ? (
        <p ref={rightsRef} tabIndex={-1} className={`m-0 rounded-[10px] bg-[#eaf5ef] p-3 text-[15px] text-[#245a3f] outline-none ${REVEAL_MARGIN}`} role="status" data-testid="dr-notice">{rightsNotice}</p>
      ) : null}
      {home && probed && shellWs === "patient" && ptOn && client.patient && people && people.length === 0 && client.restore ? (
        <>
          {gateSeq ? (
            <p key={gateSeq} ref={gateRef} tabIndex={-1} className={`m-0 rounded-[10px] border-2 border-brand-600 bg-brand-50 p-3 text-[16px] font-semibold text-ink outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${REVEAL_MARGIN}`} role="alert" data-testid="prof-first-gate">{rt(lang, "prof_first_gate")}</p>
          ) : null}
          <FirstProfile lang={lang} onDone={(id) => (setGateSeq(0), setPidSel(id), void load())} />
        </>
      ) : null}
      {home && probed && shellWs === "patient" && ptOn && client.patient && pid ? (
        <>
          {/* M10 Phase 2b: the redesigned patient screens (patient/v2/PatientApp.tsx, mockups p-*) */}
          <PatientApp
            client={client}
            tenant={tenant}
            pid={pid}
            name={pname}
            people={people}
            lang={lang}
            setLang={setLang}
            tab={tab}
            sub={recSub}
            navKey={navKey}
            go={(t, sub) => go(t, sub)}
            onPick={setPidSel}
            onChanged={(id) => (id ? setPidSel(id) : null, void load())}
            onRights={(msg) => (setRightsNotice(msg), setPidSel(null), void load())}
            onClosed={(msg) => (setRightsNotice(msg), onSignOut ? onSignOut() : void load())}
            onSignOut={onSignOut ? () => (conversations.reset(), onSignOut()) : undefined}
            messaging={msgApi}
            credits={crApi}
          />
        </>
      ) : null}
      {home && probed && shellWs === "patient" && !ptOn ? (
        <>
          {show("home") ? (
            <Panel title="Your health profile" testId="ws-patient-home">
              {home.profiles?.length ? <p className="m-0 text-[16px]">{home.profiles.map((p) => p.name).join(", ")}</p> : <p className="m-0">No profile yet.</p>}
              <p className="mt-1 text-[15px] text-muted">{home.active_consents ?? 0} permissions given. See them on Privacy.</p>
              {healthToolsHref ? (
                <a className={`${btnSecondary} mt-3`} href={healthToolsHref} data-testid="ws-health-tools">Open Ask AI, reports and medicines</a>
              ) : null}
            </Panel>
          ) : null}
          {show("records") && pid ? <RecordsHub client={client} tenant={tenant} pid={pid} name={home.profiles?.[0]?.name ?? ""} lang={lang} patientOn={false} /> : null}
          {show("privacy") ? (
            <div className="grid gap-4" data-testid="pa-privacy">
              <Panel title="Who opened your records" testId="ws-history">
                {history?.filter((h) => !h.by_me).length ? (
                  <ul className="m-0 grid list-none gap-1 p-0 text-[15px]">
                    {history.filter((h) => !h.by_me).map((h, i) => (
                      <li key={i} data-testid="history-row">{fmtWhen(h.occurred_at)}: {h.outcome === "success" ? "opened" : "tried to open"} your records ({h.actor_roles ? "clinic staff" : "MedBridge"})</li>
                    ))}
                  </ul>
                ) : (
                  <p className="m-0">{empty("privacy")}</p>
                )}
              </Panel>
              <Panel title="Your permissions" testId="ws-consents">
                <ul className="m-0 grid list-none gap-2 p-0">
                  {(consents ?? []).map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-brand-200 p-3" data-testid="consent-row">
                      <span className="grid gap-1">
                        <span className="font-semibold">{PURPOSE_LABEL[c.purpose] ?? "A permission you gave"}</span>
                        {c.scopes.length ? <CanSee items={c.scopes.map((s) => SCOPE_LABEL[s] ?? "Shared item")} lang={lang} /> : null}
                        <span className="text-[14px] text-muted">Agreed on {fmtDay(c.given_at)}{c.withdrawn_at ? ", withdrawn" : ""}</span>
                      </span>
                      {!c.withdrawn_at && pid ? (
                        <button type="button" className={btnQuiet} onClick={async () => { setFallbackErr(null); try { await client.withdrawConsent(c.id); await load(); } catch (e) { setFallbackErr(e instanceof Error ? e.message : "Something went wrong. Please try again."); } }} data-testid={`withdraw-${c.id.slice(-4)}`}>Withdraw</button>
                      ) : (
                        <span className="text-[14px] font-semibold text-muted">Withdrawn</span>
                      )}
                    </li>
                  ))}
                </ul>
                {fallbackErr ? <p className="mb-0 mt-2 text-[15px] text-danger" role="alert" data-testid="withdraw-error">{fallbackErr}</p> : null}
                <p className="mb-0 mt-2 text-[14px] text-muted">Withdrawing works straight away: anyone who relied on that permission loses access.</p>
              </Panel>
            </div>
          ) : null}
        </>
      ) : null}

      {/* ---------------- family member ---------------- */}
      {home && probed && shellWs === "family" && ptOn && client.patient ? (
        <>
          {/* M10 Phase 2b: the redesigned family screens (family/FamilyWorkspace.tsx, mockups f-*) */}
          <LargeTextRoot />
          {show("people") ? (
            <FamilyPeople
              key={navKey}
              api={client.patient}
              lang={lang}
              name={me.display_name}
              onSubpage={setFamSub}
              messaging={msgApi}
              care={client.clinical ? (p) => <PatientCare api={client.clinical!} tenant={tenant} pid={p.patient_id} name={p.name ?? p.relationship} view="care" lang={lang} family /> : undefined}
            />
          ) : null}
          {show("visits") ? <FamilyVisits api={client.patient} emptyText={empty("visits")} lang={lang} /> : null}
          {show("updates") ? <FamilyUpdates src={client} lang={lang} emptyText={ts(lang, "noUpdates")} /> : null}
          {show("profile") ? <FamilyProfile name={me.display_name} lang={lang} onLang={setLang} tenantId={tenant} onSignOut={onSignOut ? () => (conversations.reset(), onSignOut()) : undefined} credits={crApi} /> : null}
        </>
      ) : null}
      {home && probed && shellWs === "family" && !ptOn ? (
        <Panel title={tabText("family", "people", lang)!.label} testId="ws-family-home">
          {home.people?.length ? (
            <ul className="m-0 grid list-none gap-2 p-0">
              {home.people.map((p) => (
                <li key={p.id} className="grid gap-2 rounded-[10px] border border-brand-200 p-3" data-testid="family-row">
                  <span className="font-semibold">{p.relationship[0].toUpperCase() + p.relationship.slice(1)} {p.is_nri ? "(you live abroad)" : ""}, {p.status === "active" ? "active" : "invited"}</span>
                  <CanSee items={p.scopes.map((s) => SCOPE_LABEL[s] ?? "Shared item")} lang={lang} />
                  {p.status === "active" ? (
                    <span className="flex flex-wrap gap-2">
                      <AreaButton client={client} pid={p.patient_id} area="reports" tenant={tenant} />
                      <AreaButton client={client} pid={p.patient_id} area="medicines" tenant={tenant} />
                      {client.clinical ? (
                        <button type="button" className={btnQuiet} onClick={() => setCareFor(careFor === p.patient_id ? null : p.patient_id)} data-testid={`family-care-${p.patient_id.slice(-4)}`}>
                          Care plan and summary
                        </button>
                      ) : null}
                    </span>
                  ) : null}
                  {careFor === p.patient_id && client.clinical ? <PatientCare api={client.clinical} tenant={tenant} pid={p.patient_id} name={p.relationship} view="care" lang={lang} family /> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0">{empty("people")}</p>
          )}
        </Panel>
      ) : null}

      {/* ---------------- clinic admin and platform admin ---------------- */}
      {/* M10 Phase 2b (O9): the clinic opens on Appointments (its queue first); Home keeps the day's numbers,
          what needs attention and the week's visits. The privacy line stays on Home. */}
      {home && probed && ws === "admin" && tab === "home" ? (
        <p className="m-0 text-[14px] text-muted" data-testid="adm-privacy-line">{ta(lang, shellWs === "platform_admin" ? "noPatientDataPlatform" : "noPatientData")}</p>
      ) : null}
      {home && probed && adminOn && overview && shellWs === "clinic_admin" && show("home") ? (
        <>
          <AdminOverview o={overview} lang={lang} onNav={go} />
          {/* P3 (decision 8, recommended option): the clinic owner who is also a doctor, with the same account */}
          {client.admin?.selfDoctor && roles.includes("tenant_admin") && me.memberships.some((m) => m.tenant_id === tenant && m.role === "tenant_admin" && m.tenant_kind === "clinic") && !me.memberships.some((m) => m.tenant_id === tenant && m.role === "doctor") ? (
            <SelfDoctorCard key={tenant} api={{ selfDoctor: (t, c, r) => client.admin!.selfDoctor!(t, c, r) }} tenant={tenant} lang={lang} />
          ) : null}
          {roles.some((r) => QUEUE_ROLES.includes(r)) ? <ClinicInsights api={client.admin!} tenant={tenant} lang={lang} /> : null}
        </>
      ) : null}
      {home && probed && adminOn && overview && shellWs === "clinic_admin" && show("appointments") && roles.some((r) => QUEUE_ROLES.includes(r)) ? (
        <AdminSection api={client.admin!} tenant={tenant} tab="appointments" lang={lang} roles={roles} overview={overview} />
      ) : null}
      {home && probed && adminOn && overview && shellWs === "platform_admin" && show("home") ? (
        <>
          <AdminOverview o={overview} lang={lang} onNav={go} apps={roles.includes("platform_admin") ? client.admin?.applications : undefined} tenant={tenant} />
          {roles.includes("platform_admin") ? <AdminSection api={client.admin!} tenant={tenant} tab="analytics" lang={lang} roles={roles} overview={overview} /> : null}
        </>
      ) : null}
      {home && probed && adminOn && overview && !["appointments", "home"].includes(tab) && items.some((n) => n.id === tab) ? (
        <AdminSection api={client.admin!} tenant={tenant} tab={tab} lang={lang} roles={roles} overview={overview} />
      ) : null}
      {home && probed && ws === "admin" && (!adminOn ? ["appointments", "home"].includes(tab) : shellWs === "clinic_admin" && tab === "appointments" && !roles.some((r) => QUEUE_ROLES.includes(r))) ? (
        <Panel title="Coming up" testId="ws-admin-home">
          {home.appointments?.length ? (
            <ul className="m-0 grid list-none gap-1 p-0 text-[15px]">
              {home.appointments.map((a) => (
                <li key={a.id} data-testid="admin-appt-row">{fmtWhen(a.starts_at)} India time, {a.doctor_name}, {MODE_WORD[a.mode] ?? a.mode}, {a.status === "confirmed" ? "confirmed" : a.status.replace(/_/g, " ")}</li>
              ))}
            </ul>
          ) : (
            <p className="m-0">{empty("appointments")}</p>
          )}
        </Panel>
      ) : null}
      {home && probed && ws === "admin" && !adminOn && tab === "members" ? (
        <Panel title={tabText(shellWs, "members", lang)!.label} testId="ws-admin-members">
          <p className="m-0" data-testid="admin-members">{home.member_count ?? 0} people in this organisation.</p>
        </Panel>
      ) : null}
      </RestoreCtx.Provider>
    </WorkspaceShell>
  );
}

/**
 * A workspace that can switch to another of the person's authorised workspaces in the same page
 * (same signed-in session, nothing stored). The page address follows the fixed allowlist of
 * signinRoutes.DESTINATIONS, never the URL, so no link can choose where anyone lands.
 */
export function SwitchableWorkspace({ client, me, ws, section, onSignOut, healthToolsHref, extraHeader, updateUrl }: { client: SaasClient; me: Me; ws: Ws; section?: SignInSection; onSignOut?: () => void; healthToolsHref?: (ws: Ws) => string | undefined; extraHeader?: React.ReactNode; updateUrl?: (d: Dest) => void }) {
  const [cur, setCur] = useState<{ ws: Ws; section?: SignInSection }>({ ws, section });
  const switchTo = (w: ShellWs) => {
    void dropStaleV1Database(); // M9 WP-O: defence in depth, see offline/register.ts
    const d = destOf(w);
    updateUrl?.(d);
    setCur({ ws: d.ws, section: d.section });
  };
  return <WorkspaceView key={`${cur.ws}-${cur.section ?? ""}`} client={client} me={me} ws={cur.ws} section={cur.section} onSignOut={onSignOut} healthToolsHref={healthToolsHref?.(cur.ws)} extraHeader={extraHeader} onSwitch={switchTo} />;
}
