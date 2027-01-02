// M4 Clinic and Admin workspace screens: overview, front desk queue, members and invitations, clinics,
// doctor verification, schedules, plan and refunds, analytics, audit log, break-glass, feature flags and
// organisations. Every screen shows only what the caller's role allows; the database functions make
// the final decision (db/migrations/0013_clinic_admin_workspace.sql). No patient names anywhere here.
import { useCallback, useEffect, useRef, useState } from "react";
import { REVEAL_MARGIN, ResultLine, reveal, useReveal, useRevealOnMount } from "../ui/reveal";
import { ax, axs, type AXKey } from "./adText";
import { BTN, BTN_SMALL, CARD, DsIcon, INPUT, Segmented, Sheet } from "../ds";
import { Avatar } from "./Avatar";
import { StepUpDialog } from "../clinical/DoctorClinical";
import { Icon, type IconName } from "../clinical/Icon";
import { ApiError } from "../types";
import { authErrorText } from "../auth/authErrors";
import { guarded, submitGuard } from "../ui/pendingSubmit";
import { PendingLine } from "../ui/PendingLine";
import { AUDIT_KINDS, CHECK_NAME, FEATURE_NAME, KIND_NAME, type Lang, MODE_NAME, PLAN_NAME, REQUESTABLE, ROLE_NAME, SERVICE_NAME, STATUS_NAME, ta, WEEKDAY } from "./i18n";
import { actionWords, auditKindWords } from "./actionWords";
import { fmtDay, fmtWhen } from "../shell/format";
import { SOLO_TEXT, pick, tip } from "../shell/i18n";
import { HelpTip, Steps } from "../shell/parts";
import { has } from "./nav";
import { AccountInvites } from "./AccountInvites";
import { Applications, type ApplicationsApi, PilotAccounts } from "./Applications";
import { AccountsDirectory, PlatformListView, ProviderStatus, RegistrationCard } from "./PlatformLists";
import { PricingAdmin } from "../credits/PricingAdmin";
import { CreditsAdmin } from "../credits/CreditsAdmin";
import {
  type AdminApi,
  type Analytics,
  type AuditFilter,
  type AuditRow,
  type BreakGlass,
  CHECK_KINDS,
  type Checks,
  type Clinic,
  type Count,
  CANCEL_REASONS,
  type CancelReason,
  type Doctor,
  DOCTOR_STAGE,
  type FeatureRequest,
  type Flag,
  type Flags,
  flagOptions,
  INVITE_ROLES,
  type Members,
  newKey,
  type OpenTimesResult,
  type Overview,
  type Payment,
  PLATFORM_INVITE_ROLES,
  type Queue,
  rupees,
  type Schedules,
  type Subscription,
  type TenantRow,
  timeIst,
  todayIst,
} from "./types";
import { CLINIC_TZ, zoneLabel } from "../shell/zone";
import { NamedTestersCard } from "../tester/NamedTesters";

// M10 Phase 2b: the redesign's looks (ds/tokens.ts, mockups c-* and x-*). Row buttons are the small size
// (still 44 px tall); a pause, withdraw or remove is the outlined burgundy button of the mockups.
const bPrimary = `${BTN.primary} ${BTN_SMALL}`;
const bSecondary = `${BTN.secondary} ${BTN_SMALL}`;
const bQuiet = `${BTN.secondary} ${BTN_SMALL}`;
const bDanger = `${BTN.danger} ${BTN_SMALL}`;
const input = INPUT;
/** Pilot UAT-16: the Add hours boxes, one fixed height in every browser (WebKit draws a select 4 px taller than an input) */
const HOURS_BOX = `${INPUT} h-12`;
const card = `${CARD} p-4`;
/**
 * M10 Phase 2b: after a form was checked on press, bring its first message on screen and put the cursor in
 * the first field that needs a change (the owner: buttons are always pressable, the message is at the field).
 */
function showFirstError(root: Element | null) {
  const later = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (f: () => void) => setTimeout(f, 0);
  later(() => {
    const msg = root?.querySelector<HTMLElement>("[data-field-error]");
    if (!msg) return;
    root?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus({ preventScroll: true });
    if (typeof msg.scrollIntoView === "function") msg.scrollIntoView({ block: "center", inline: "nearest" });
  });
}
/** One list row of the mockups (.row): white, light border, 12 px corners. */
const ROWBOX = "rounded-[12px] border border-[#e4dfe1] bg-white px-3.5 py-3";

/** O6: people and organisations are shown as initials only (admin/Avatar.tsx, re-exported for existing callers). */
export { Avatar };

/** A status tag (.tag in the mockups): green done, amber waiting or stopped, burgundy in progress. */
function Chip({ children, tone = "brand", testId }: { children: React.ReactNode; tone?: "brand" | "ok" | "warn" | "muted"; testId?: string }) {
  const cls = { brand: "bg-[#fbe7ec] text-[#800020]", ok: "bg-[#e8f4ec] text-[#1d6b3a]", warn: "bg-[#fff4e0] text-[#8a5300]", muted: "bg-[#f0eeef] text-[#4a474b]" }[tone];
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-[10px] px-2 py-0.5 text-[14px] font-semibold ${cls}`} data-testid={testId}>
      {children}
    </span>
  );
}

/**
 * One part of a page. The page's own heading is the shell's (the tab name), so a part that is the whole
 * page keeps its name for screen readers only; a second part on the page shows its name (`showTitle`).
 * `right` holds the page's main action (Invite, Add, Request), as the mockups draw it beside the heading.
 */
function Section({ title, icon, children, testId, right, showTitle = false }: { title: string; icon: IconName; children: React.ReactNode; testId: string; right?: React.ReactNode; showTitle?: boolean }) {
  return (
    <section className="grid min-w-0 gap-3" data-testid={testId}>
      <div className={`flex flex-wrap items-center gap-2 ${showTitle ? "justify-between" : "justify-end"} ${!showTitle && !right ? "hidden" : ""}`}>
        <h2 className={showTitle ? "m-0 flex items-center gap-2 text-[18px] font-bold text-[#1f1f22]" : "sr-only"}>
          {showTitle ? <span className="text-[#800020]"><Icon name={icon} /></span> : null} {title}
        </h2>
        {right}
      </div>
      {!showTitle && !right ? <h2 className="sr-only">{title}</h2> : null}
      {children}
    </section>
  );
}

const statusTone = (s: string): "ok" | "warn" | "muted" | "brand" =>
  ["verified", "active", "checked_in", "completed", "captured", "processed", "reviewed", "accepted"].includes(s) ? "ok" : ["suspended", "rejected", "no_show", "cancelled_by_clinic", "revoked", "expired", "failed", "refused"].includes(s) ? "warn" : ["under_review", "awaiting_approval", "ended", "invited", "pending"].includes(s) ? "brand" : "muted";
/** Counts from 1 to 4 come back as "<5" (small numbers are hidden); shown in words. */
const countText = (c: Count | undefined, lang: Lang = "en") => (c === undefined ? "0" : c === "<5" ? ax(lang, "Fewer than 5") : String(c));

/**
 * Runs an action; asks for a fresh authenticator code when the server says so, then retries.
 * M10 Phase 1 (FUNC-17): the result is shown at the row or form pressed (`at`, rendered by `here(at)`)
 * or, without a key, in `banner`; either way it scrolls into view and takes focus (ui/reveal.tsx).
 */
function useAction(api: AdminApi, after: () => void, lang: Lang = "en") {
  const [res, setRes] = useState<{ ok: string | null; err: string | null; at?: string; seq: number; pending?: boolean }>({ ok: null, err: null, seq: 0 });
  const [retry, setRetry] = useState<null | { f: () => Promise<unknown>; done?: string | ((r: unknown) => string); at?: string }>(null);
  // UAT 2026-12-19 (owner items 2, 6): the pressed button is held pending, the same action never runs twice
  // at once, and "Working on it" shows where the result will appear (ui/pendingSubmit.ts). `done` may be
  // built from the server's answer (what a save made bookable).
  const [guard] = useState(submitGuard);
  const run = useCallback(
    async (f: () => Promise<unknown>, done?: string | ((r: unknown) => string), at?: string) => {
      await guarded(guard, at ?? "", async () => {
        setRes((r) => ({ ok: null, err: null, at, seq: r.seq, pending: true }));
        try {
          const v = await f();
          setRes((r) => ({ ok: (typeof done === "function" ? done(v) : done) ?? null, err: null, at, seq: r.seq + 1 }));
          after();
        } catch (e) {
          if (e instanceof ApiError && e.code === "step_up_required") {
            setRetry({ f, done, at });
            setRes((r) => ({ ...r, pending: false }));
          }
          // pilot: the platform admin lock speaks the admin's language (EN/TE/HI)
          else setRes((r) => ({ ok: null, err: e instanceof ApiError && e.code === "platform_admin_locked" ? authErrorText(lang, e) : errText(e), at, seq: r.seq + 1 }));
        }
      });
    },
    [after, guard],
  );
  const dialog = retry ? (
    <StepUpDialog lang={lang}
      api={api}
      onCancel={() => setRetry(null)}
      onDone={() => {
        const r = retry;
        setRetry(null);
        void run(r.f, r.done ?? ax(lang, "Done."), r.at);
      }}
    />
  ) : null;
  const line = res.pending ? <PendingLine lang={lang} testId="adm-pending" /> : <ResultLine ok={res.ok} err={res.err} seq={res.seq} okId="adm-ok" errId="adm-error" />;
  const banner = res.at === undefined ? line : null;
  const here = (key: string) => (res.at === key ? line : null);
  // A result whose row is no longer listed (a doctor verified, rejected or suspended leaves the filter it was
  // pressed in when the list reloads) is shown where the banner would be, never dropped with its row.
  const orphan = (keys: string[] | null) => (res.at !== undefined && keys !== null && !keys.includes(res.at) ? line : null);
  return { run, dialog, banner, here, orphan };
}

function useLoad<T>(load: () => Promise<T>, deps: unknown[]): [T | null, string | null, () => void] {
  const [v, setV] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    setErr(null);
    load().then(
      (x) => live && setV(x),
      (e) => live && setErr(errText(e)),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return [v, err, () => setN((x) => x + 1)];
}

const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));

// ---------------------------------------------------------------- overview (c-home, x-home)
/** A number on Home that opens the page it counts (.kpi of the mockups, pressable). */
function KpiButton({ value, label, testId, onClick, help, lang }: { value: number | string; label: string; testId: string; onClick?: () => void; help?: string; lang: Lang }) {
  const inner = (
    <>
      <b className="block text-[26px] leading-tight text-[#800020]">{value}</b>
      <span className="block text-[14px] leading-snug text-[#5f6166]">{label}</span>
    </>
  );
  const box = "block w-full min-w-0 rounded-[12px] border border-[#e4dfe1] bg-white px-3.5 py-3 text-left";
  return (
    <div className="relative min-w-0" data-testid={testId}>
      {onClick ? (
        <button type="button" className={`${box} min-h-11 hover:border-[#800020] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#800020] focus-visible:ring-offset-2`} onClick={onClick}>
          {inner}
        </button>
      ) : (
        <div className={box}>{inner}</div>
      )}
      {help ? <span className="absolute right-1 top-1"><HelpTip text={help} lang={lang} /></span> : null}
    </div>
  );
}

/** One "Needs attention" / "Needs you" row: what is waiting, and the page that deals with it. */
function AttentionRow({ icon, title, sub, onClick, testId }: { icon: IconName; title: string; sub?: string; onClick?: () => void; testId: string }) {
  const inner = (
    <>
      <span className="text-[#800020]"><Icon name={icon} /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-semibold leading-snug">{title}</span>
        {sub ? <span className="mt-0.5 block text-[14px] leading-snug text-[#5f6166]">{sub}</span> : null}
      </span>
      {onClick ? <span className="text-[#5f6166]"><DsIcon name="chevr" size={22} /></span> : null}
    </>
  );
  const cls = `flex w-full min-w-0 items-center gap-3 ${ROWBOX} text-left`;
  return onClick ? (
    <button type="button" className={`${cls} min-h-11 hover:border-[#800020] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#800020] focus-visible:ring-offset-2`} onClick={onClick} data-testid={testId}>{inner}</button>
  ) : (
    <div className={cls} data-testid={testId}>{inner}</div>
  );
}

/**
 * Home of the clinic and of the platform (owner O9: the clinic opens on Appointments, Home keeps the
 * overview). The day's numbers, each opening its page, then what needs a person. Only counts the
 * overview already returns; nothing here is estimated.
 */
/** M12 follow-up (demo e): how many applications wait for a platform admin (null: none offered or not known yet). */
export function usePendingApplications(api: ApplicationsApi | undefined, t: string | undefined, platform: boolean): number | null {
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    setN(null);
    if (!platform || !api || !t) return;
    let live = true;
    api.available().then(
      (on) => (on ? api.list(t).then((rows) => live && setN(rows.filter((r) => r.status === "pending").length)) : undefined),
      () => undefined,
    ).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [api, t, platform]);
  return n;
}

export function AdminOverview({ o, lang, onNav, apps, tenant }: { o: Overview; lang: Lang; onNav?: (tab: string) => void; queue?: boolean; apps?: ApplicationsApi; tenant?: string }) {
  const to = (tab?: string) => (onNav && tab ? () => onNav(tab) : undefined);
  // P4.1: the Applications list has its own page (Directory > Applications); Home says how many wait and opens it
  const pendingApps = usePendingApplications(apps, tenant, Boolean(o.platform));
  const waiting = (o.doctors.under_review ?? 0) + (o.doctors.applied ?? 0);
  // the platform organisation is called "MedBridge platform" (owner, 2026-12-16), whatever an older seed named it
  const orgName = o.platform ? axs(lang, "MedBridge platform") : o.tenant.name;
  const k = (label: string, value: number | null, id: string, tab?: string, help?: string) =>
    value === null ? null : <KpiButton key={id} label={label} value={value} testId={`kpi-${id}`} onClick={to(tab)} help={help} lang={lang} />;
  const needs: React.ReactNode[] = [];
  if (o.platform && (pendingApps ?? 0) > 0) needs.push(<AttentionRow key="apps" icon="users" testId="adm-needs-applications" title={pendingApps === 1 ? ax(lang, "1 application is waiting for you") : ax(lang, "{n} applications are waiting for you", { n: pendingApps ?? 0 })} sub={ax(lang, "Doctors and clinics who applied. Open Applications to approve or reject.")} onClick={to("applications")} />);
  if (waiting > 0) needs.push(<AttentionRow key="d" icon="shield" testId="adm-needs-doctors" title={waiting === 1 ? ax(lang, "1 doctor is waiting for checks") : ax(lang, "{n} doctors are waiting for checks", { n: waiting })} sub={o.platform ? ax(lang, "Two different platform admins check every registration.") : ax(lang, "MedBridge checks every registration before the doctor sees patients.")} onClick={to("doctors")} />);
  if (o.platform && (o.break_glass_waiting ?? 0) > 0) needs.push(<AttentionRow key="bw" icon="alert" testId="adm-needs-bg" title={ax(lang, "Emergency access request")} sub={ax(lang, "Waiting for a second admin")} onClick={to("breakglass")} />);
  if (o.platform && (o.break_glass_to_review ?? 0) > 0) needs.push(<AttentionRow key="br" icon="alert" testId="adm-needs-bg-review" title={ax(lang, "Emergency session to review")} sub={ax(lang, "Another admin reviews it, then the patient is told")} onClick={to("breakglass")} />);
  if (!o.platform && (o.doctors_paused ?? 0) > 0) needs.push(<AttentionRow key="p" icon="stethoscope" testId="adm-needs-paused" title={o.doctors_paused === 1 ? ax(lang, "1 doctor has new bookings paused") : ax(lang, "{n} doctors have new bookings paused", { n: o.doctors_paused ?? 0 })} sub={ax(lang, "Resume in Team when they can see patients again")} onClick={to("doctors")} />);
  if (!o.platform && o.open_invites > 0) needs.push(<AttentionRow key="i" icon="users" testId="adm-needs-invites" title={o.open_invites === 1 ? ax(lang, "1 invitation not accepted yet") : ax(lang, "{n} invitations not accepted yet", { n: o.open_invites })} sub={ax(lang, "Withdraw one that is no longer needed")} onClick={to("members")} />);
  return (
    <section className="grid gap-3" data-testid="adm-overview" aria-label={orgName}>
      <span className="flex flex-wrap items-center gap-2">
        {o.platform ? <span className="text-[14px] font-semibold text-[#5f6166]" data-testid="adm-org-label">{orgName}</span> : null}
        {o.tenant.is_synthetic ? <Chip tone="muted">{ax(lang, "Made-up test data")}</Chip> : null}
      </span>
      <h2 className="sr-only">{orgName}</h2>
      <div className={`grid grid-cols-2 gap-2.5 ${o.platform ? "md:grid-cols-3 xl:grid-cols-5" : "md:grid-cols-3"}`}>
        {o.platform ? null : k(ax(lang, "Appointments today"), o.appointments_today, "today", "appointments")}
        {o.platform ? null : k(ax(lang, "Checked in today"), o.checked_in_today, "checked-in", "appointments")}
        {o.platform ? null : k(ax(lang, "No-shows today"), o.no_show_today ?? null, "no-show", "appointments")}
        {o.platform ? null : k(ax(lang, "Open times left today"), o.open_today ?? null, "open-today", "schedules")}
        {o.platform ? k(ax(lang, "Organisations"), o.tenants, "tenants", "organisations") : null}
        {o.platform ? k(ax(lang, "Verified doctors"), o.doctors.verified ?? 0, "doctors-verified", "doctors") : null}
        {k(o.platform ? ax(lang, "Doctors waiting for checks") : ax(lang, "Doctors waiting for MedBridge checks"), waiting, "doctors-review", "doctors", tip(lang, "doctorChecks"))}
        {o.platform ? null : k(ax(lang, "Invitations waiting"), o.open_invites, "invites", "members")}
        {o.platform && pendingApps !== null ? k(ax(lang, "Applications waiting"), pendingApps, "applications", "applications") : null}
        {o.platform ? k(ax(lang, "Emergency requests waiting"), o.break_glass_waiting, "bg-waiting", "breakglass", tip(lang, "emergencyAccess")) : null}
        {o.platform ? k(ax(lang, "Emergency sessions to review"), o.break_glass_to_review, "bg-review", "breakglass") : null}
      </div>
      <h2 className="m-0 mt-3 text-[18px] font-bold text-[#1f1f22]" id="adm-needs-title">{o.platform ? ax(lang, "Needs you") : ax(lang, "Needs attention")}</h2>
      <div className="grid gap-2.5" data-testid="adm-needs" aria-labelledby="adm-needs-title">
        {needs.length ? needs : <p className="m-0 rounded-[12px] border border-dashed border-[#e4dfe1] px-3.5 py-3 text-[15px] text-[#5f6166]" data-testid="adm-needs-none">{ax(lang, "Nothing is waiting for you.")}</p>}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- appointments (c-queue, c-cancel)
/** M10 final (gap 2): the words for each clinic cancel reason (EN key of adText; the patient sees the same reason). */
export const CANCEL_REASON_TEXT: Record<CancelReason, AXKey> = {
  doctor_unavailable: "The doctor is not available",
  clinic_closed: "The clinic is closed",
  patient_asked: "The patient asked to cancel",
  emergency: "An emergency at the clinic",
  other: "Another reason",
};
/** The next day on the clinic's calendar (YYYY-MM-DD). */
const nextDay = (d: string) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + 1);
  return x.toISOString().slice(0, 10);
};

export function FrontDesk({ api, t, lang }: { api: AdminApi; t: string; lang: Lang }) {
  const [today] = useState(todayIst());
  const [day, setDay] = useState(today);
  const [doc, setDoc] = useState("");
  // a fresh object per answer, so a day picked by the person is shown once its own answer is in (below)
  const [q, err, reload] = useLoad<Queue>(() => api.queue(t, day).then((x) => ({ ...x })), [t, day]);
  const { run, dialog, banner, here, orphan } = useAction(api, reload, lang);
  const [confirming, setConfirming] = useState<string | null>(null);
  // M10 final (gap 2): the cancel sheet asks why (one of the fixed reasons; nothing typed, so no health detail)
  const [why, setWhy] = useState<CancelReason | null>(null);
  const [whyMissing, setWhyMissing] = useState(false);
  const askCancel = (id: string | null) => (setConfirming(id), setWhy(null), setWhyMissing(false));
  const zone = zoneLabel(q?.timezone ?? CLINIC_TZ);
  const doctors = [...new Set((q?.items ?? []).map((a) => a.doctor_name))].sort();
  const items = (q?.items ?? []).filter((a) => !doc || a.doctor_name === doc);
  const asked = confirming ? q?.items.find((a) => a.id === confirming) : undefined;
  // M10 Phase 2b (CI #182, iPhone 13 at 390x664): a day or a doctor picked by the person shows that day's
  // visits on screen. With a visit listed the Doctor menu wraps onto its own line and the first row starts
  // under the phone bottom bar, so Tomorrow seemed to do nothing. Once the chosen day's queue has loaded
  // (or at once for the doctor filter, which does not reload), the first row or the "No visits" line is
  // brought just above the bar; nothing moves when it is already readable, and focus stays where it was.
  const results = useRef<HTMLDivElement>(null);
  const shown = useRef<{ from: Queue | null } | null>(null);
  const pickDay = (d: string) => {
    if (d === day) return;
    shown.current = { from: q };
    setDay(d);
  };
  const pickDoc = (d: string) => {
    shown.current = { from: null };
    setDoc(d);
  };
  useEffect(() => {
    const want = shown.current;
    if (!want || !q || (want.from !== null && q === want.from)) return;
    shown.current = null;
    const first = results.current?.firstElementChild?.matches("ul") ? results.current.firstElementChild.firstElementChild : results.current?.firstElementChild;
    if (first instanceof HTMLElement) reveal(first, { focus: false, block: "nearest" });
  }, [q, doc]);
  const dayChip = (d: string, label: string, id: string) => (
    <button type="button" aria-pressed={day === d} onClick={() => pickDay(d)} className={`inline-flex min-h-11 items-center rounded-full border px-4 text-[15px] ${day === d ? "border-[#800020] bg-[#800020] font-semibold text-white" : "border-[#d6cfd2] bg-white text-[#1f1f22] hover:border-[#800020]"} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#800020] focus-visible:ring-offset-2`} data-testid={id}>
      {label}
    </button>
  );
  return (
    <Section title={ta(lang, "frontDesk")} icon="calendar" testId="adm-queue">
      <div className="flex flex-wrap items-end gap-2" role="group" aria-label={ax(lang, "Which day")}>
        {dayChip(today, ax(lang, "Today"), "queue-today")}
        {dayChip(nextDay(today), ax(lang, "Tomorrow"), "queue-tomorrow")}
        <label className="grid gap-1 text-[14px] font-semibold text-[#38363a]">
          <span>{zone === "India time" ? ax(lang, "Day (India time)") : `${ax(lang, "Day")} (${zone})`}{day ? `: ${fmtDay(day)}` : ""}</span>
          <input type="date" className={`${input} !w-auto`} value={day} onChange={(e) => pickDay(e.target.value)} data-testid="queue-day" />
        </label>
        <label className="grid gap-1 text-[14px] font-semibold text-[#38363a]">
          <span>{ax(lang, "Doctor")}</span>
          <select className={`${input} !w-auto`} value={doc} onChange={(e) => pickDoc(e.target.value)} data-testid="queue-doctor">
            <option value="">{ax(lang, "All doctors")}</option>
            {doctors.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>
      </div>
      {banner}
      {orphan(q ? items.map((a) => `q:${a.id}`) : null)}
      {err ? <p className="m-0 text-danger" role="alert">{err}</p> : null}
      <div ref={results} className="contents">
      {q && items.length === 0 ? <p className={`m-0 rounded-[12px] border border-dashed border-[#e4dfe1] px-3.5 py-3 text-[15px] text-[#5f6166] ${REVEAL_MARGIN}`} data-testid="queue-empty">{ax(lang, "No visits booked on this day. Open more times in Schedules so patients can book.")}</p> : null}
      <ul className="m-0 grid list-none gap-2.5 p-0">
        {items.map((a) => (
          <li key={a.id} className={`flex flex-wrap items-center gap-3 ${ROWBOX} ${REVEAL_MARGIN}`} data-testid="queue-row">
            <span className="grid h-12 min-w-14 shrink-0 place-items-center rounded-[10px] bg-[#f8edf0] px-2 text-[17px] font-bold text-[#800020]" data-testid="queue-token" title={ax(lang, "Token")}>
              {a.token ?? "--"}
            </span>
            <span className="grid min-w-0 flex-1 basis-48">
              <span className="text-[16px] font-semibold leading-snug">
                {timeIst(a.starts_at, q!.timezone)} · {a.doctor_name}
              </span>
              <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[14px] text-[#5f6166]">
                <span>{axs(lang, MODE_NAME[a.mode]) ?? a.mode}, {a.kind === "follow_up" ? ax(lang, "follow-up") : ax(lang, "first visit")}</span>
                <Chip tone={statusTone(a.status)} testId="queue-status">{axs(lang, STATUS_NAME[a.status]) ?? a.status}</Chip>
                {a.status === "cancelled_by_clinic" && a.cancel_reason && CANCEL_REASON_TEXT[a.cancel_reason] ? <span data-testid="queue-cancel-reason">{ax(lang, CANCEL_REASON_TEXT[a.cancel_reason])}</span> : null}
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-2">
              {a.can_check_in ? (
                <button type="button" className={bPrimary} onClick={() => run(() => api.checkIn(t, a.id), ax(lang, "Checked in. Please give the token to the patient."), `q:${a.id}`)} data-testid="queue-checkin">
                  {ta(lang, "checkIn")}
                </button>
              ) : null}
              {a.can_no_show ? (
                <button type="button" className={bQuiet} onClick={() => run(() => api.setAppointmentStatus(t, a.id, "no_show"), ax(lang, "Marked as no-show."), `q:${a.id}`)} data-testid="queue-noshow">
                  {ta(lang, "noShow")}
                </button>
              ) : null}
              {a.can_cancel ? (
                <button type="button" className={bQuiet} aria-haspopup="dialog" onClick={() => askCancel(a.id)} data-testid="queue-cancel">
                  {ta(lang, "cancel")}
                </button>
              ) : null}
            </span>
            {here(`q:${a.id}`) ? <div className="basis-full">{here(`q:${a.id}`)}</div> : null}
          </li>
        ))}
      </ul>
      </div>
      {asked ? (
        <Sheet title={ax(lang, "Cancel this visit?")} onClose={() => askCancel(null)} lang={lang} testId="queue-cancel-confirm">
          <p className="m-0 text-[16px] font-semibold">{ax(lang, "{time} with {doctor}, {day}.", { time: timeIst(asked.starts_at, q!.timezone), doctor: asked.doctor_name, day: fmtDay(day) })}</p>
          <p className="mt-2 text-[15px] text-[#38363a]">{ax(lang, "The doctor's access for this appointment ends now, and the time opens again for booking.")}</p>
          <fieldset className="mt-3 grid gap-1.5" data-testid="queue-cancel-reasons" aria-invalid={whyMissing || undefined} aria-describedby={whyMissing ? "queue-why-msg" : undefined}>
            <legend className="mb-1 text-[15px] font-semibold">{ax(lang, "Why is the clinic cancelling?")}</legend>
            {CANCEL_REASONS.map((r) => (
              <label key={r} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-[10px] border border-[#e4dfe1] px-3 text-[15px] has-[:checked]:border-[#800020]">
                <input type="radio" name="queue-why" className="h-5 w-5 accent-[#800020]" checked={why === r} onChange={() => (setWhy(r), setWhyMissing(false))} data-testid={`queue-why-${r}`} />
                {ax(lang, CANCEL_REASON_TEXT[r])}
              </label>
            ))}
            {whyMissing ? <p id="queue-why-msg" role="alert" className="m-0 text-[14px] font-semibold text-danger" data-testid="queue-why-missing">{ax(lang, "Please pick a reason. The patient sees it.")}</p> : null}
            <p className="m-0 text-[14px] text-[#5f6166]">{ax(lang, "The patient sees this reason with the cancelled visit.")}</p>
          </fieldset>
          <div className="mt-4 flex flex-wrap gap-2.5 [&>*]:flex-1">
            <button type="button" className={BTN.secondary} onClick={() => askCancel(null)} data-testid="queue-cancel-no">
              {ax(lang, "Keep")}
            </button>
            <button type="button" className={BTN.danger} onClick={() => {
                if (!why) return setWhyMissing(true);
                const r = why;
                askCancel(null);
                void run(() => api.setAppointmentStatus(t, asked.id, "cancelled_by_clinic", r), ax(lang, "Cancelled. The doctor's access for this appointment has ended."), `q:${asked.id}`);
              }} data-testid="queue-cancel-yes">
              {ax(lang, "Cancel visit")}
            </button>
          </div>
        </Sheet>
      ) : null}
      {items.length ? <p className="m-0 flex items-center text-[14px] text-[#5f6166]">{ax(lang, "The number on the left is the patient's token, given at check-in.")}<HelpTip text={ax(lang, "Call patients in token order. The token appears when you check the patient in.")} lang={lang} /></p> : null}
      {dialog}
    </Section>
  );
}

// ---------------------------------------------------------------- members (c-staff, c-invite; platform team)
/** What each role may do, shown beside it when inviting (c-invite: the role is always chosen on purpose). */
const ROLE_DOES: Record<string, string> = {
  doctor: "Doctor workspace only, never clinic admin",
  doctor_assistant: "Schedules, check-in",
  front_desk: "Check-in, appointments",
  tenant_admin: "Everything at this clinic",
  billing_admin: "Payments and plan",
  platform_admin: "Everything on the platform, a code for each change",
  platform_support: "Overview and doctor checks",
  auditor: "Activity log only",
};

function MembersView({ api, t, lang, platform }: { api: AdminApi; t: string; lang: Lang; platform: boolean }) {
  const title = ta(lang, platform ? "team" : "members");
  const [m, err, reload] = useLoad<Members>(() => api.members(t), [t]);
  const { run, dialog, banner, here, orphan } = useAction(api, reload, lang);
  const roles = platform ? PLATFORM_INVITE_ROLES : INVITE_ROLES;
  // M10 Phase 1 (FUNC-17): Pause access and Withdraw invitation ask first, at the row; results show there
  const [ask, setAsk] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("");
  const [bad, setBad] = useState<{ email?: string; role?: string }>({});
  // M10 Phase 2b: staff sign-in reset through an admin, only where the server offers it (accounts and email on)
  const [canReset, setCanReset] = useState(false);
  useEffect(() => {
    let live = true;
    api.staffReset?.available().then((ok) => live && setCanReset(ok), () => undefined);
    return () => {
      live = false;
    };
  }, [api]);
  // M10 final, access track: account invitations (platform admins, where the server offers them)
  const [acct, setAcct] = useState<{ invites: boolean; patients: boolean } | null>(null);
  useEffect(() => {
    if (!platform || !api.accountInvites) return;
    let live = true;
    api.accountInvites.available().then((a) => live && setAcct(a), () => undefined);
    return () => {
      live = false;
    };
  }, [api, platform]);
  // M12 applications moved to their own Applications page in P4.1 (owner decision 6): AppDecisions below
  const keys = m ? [...m.members.map((x) => `m:${x.membership_id}`), "invites", "invite-form"] : null;
  return (
    <Section title={title} icon="users" testId="adm-members" right={<button type="button" className={bPrimary} aria-expanded={inviting} onClick={() => setInviting((v) => !v)} data-testid="invite-open"><DsIcon name="plus" size={20} /> {ax(lang, "Invite")}</button>}>
      {banner}
      {platform && api.applications ? <PilotAccounts api={api.applications} t={t} lang={lang} stepApi={api} /> : null}
      {platform && acct?.invites && api.accountInvites ? <AccountInvites api={api.accountInvites} t={t} lang={lang} patients={acct.patients} stepApi={api} /> : null}
      {orphan(keys)}
      {err ? <p className="m-0 text-danger" role="alert">{err}</p> : null}
      {inviting ? (
        <InviteForm
          lang={lang}
          roles={roles}
          email={email}
          role={role}
          bad={bad}
          onEmail={(v) => (setEmail(v), setBad((b) => ({ ...b, email: undefined })))}
          onRole={(v) => (setRole(v), setBad((b) => ({ ...b, role: undefined })))}
          onCancel={() => setInviting(false)}
          onSend={() => {
            // validated on press, the message at the field (owner: no pale buttons that cannot be pressed)
            const e = email.trim();
            const nb = { email: !e ? ax(lang, "Enter their email address.") : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? ax(lang, "That does not look like an email address.") : undefined, role: role ? undefined : ax(lang, "Choose what they will do.") };
            setBad(nb);
            if (nb.email || nb.role) return showFirstError(document.querySelector("[data-testid=invite-form]"));
            void run(async () => {
              await api.invite(t, e, role);
              setEmail("");
              setRole("");
            }, ax(lang, "Invitation sent to {email}. They accept it after signing in with that email.", { email: e }), "invite-form");
          }}
          result={here("invite-form")}
        />
      ) : null}
      <ul className="m-0 grid list-none gap-2.5 p-0">
        {m?.members.map((x) => (
          <li key={x.membership_id} className={`flex flex-wrap items-center gap-3 ${ROWBOX}`} data-testid="member-row">
            <Avatar name={x.display_name} />
            <span className="grid min-w-0 flex-1 basis-48">
              <span className="text-[16px] font-semibold leading-snug">
                {x.display_name} {x.is_me ? <span className="text-[14px] font-normal text-[#5f6166]">{ax(lang, "(you)")}</span> : null}
              </span>
              <span className="min-w-0 text-[14px] text-[#5f6166] [overflow-wrap:anywhere]">{axs(lang, ROLE_NAME[x.role]) ?? x.role}{x.email ? ` · ${x.email}` : ""}</span>
              <span className="mt-1 flex flex-wrap items-center gap-1.5">
                <Chip tone={x.mfa_on ? "ok" : "warn"}>{x.mfa_on ? ax(lang, "Sign-in set up") : ax(lang, "Needs to finish sign-in setup")}</Chip>
                {!x.mfa_on ? <HelpTip text={tip(lang, "signInSetup")} lang={lang} /> : null}
                {x.status !== "active" ? <Chip tone={statusTone(x.status)}>{axs(lang, STATUS_NAME[x.status]) ?? x.status}</Chip> : null}
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-2">
              {!x.is_me && canReset && x.status === "active" ? (
                <button type="button" className={bQuiet} aria-expanded={ask === `r:${x.membership_id}`} onClick={() => setAsk(`r:${x.membership_id}`)} data-testid="member-reset">
                  {ax(lang, "Reset sign-in")}
                </button>
              ) : null}
              {!x.is_me ? (
                x.status === "active" ? (
                  <button type="button" className={bQuiet} aria-expanded={ask === `m:${x.membership_id}`} onClick={() => setAsk(`m:${x.membership_id}`)} data-testid="member-suspend">
                    {ta(lang, "suspend")}
                  </button>
                ) : (
                  <button type="button" className={bQuiet} onClick={() => run(() => api.setMemberStatus(t, x.membership_id, "active"), ax(lang, "{name} is active again.", { name: x.display_name }), `m:${x.membership_id}`)} data-testid="member-reactivate">
                    {ta(lang, "reactivate")}
                  </button>
                )
              ) : null}
            </span>
            {ask === `m:${x.membership_id}` ? (
              <RowConfirm testId="member-suspend-confirm" text={ax(lang, "Pause access for {name}? They cannot sign in to this organisation until you turn it back on.", { name: x.display_name })} yes={ax(lang, "Yes, pause access")} no={ax(lang, "Keep access")} yesId="member-suspend-yes" noId="member-suspend-no" onNo={() => setAsk(null)} onYes={() => (setAsk(null), void run(() => api.setMemberStatus(t, x.membership_id, "suspended"), ax(lang, "{name} is suspended and has no access now.", { name: x.display_name }), `m:${x.membership_id}`))} />
            ) : null}
            {ask === `r:${x.membership_id}` && api.staffReset ? (
              <StaffResetForm lang={lang} name={x.display_name} onCancel={() => setAsk(null)} onReset={(reason) => (setAsk(null), void run(() => api.staffReset!.reset(t, x.user_id, reason, true), ax(lang, "{name}'s sign-in is reset and every device is signed out. They got an email with a link to set a new password.", { name: x.display_name }), `m:${x.membership_id}`))} />
            ) : null}
            {here(`m:${x.membership_id}`) ? <div className="basis-full">{here(`m:${x.membership_id}`)}</div> : null}
          </li>
        ))}
        {m?.invitations.map((i) => (
          <li key={i.id} className={`flex flex-wrap items-center gap-3 ${ROWBOX}`} data-testid="invite-row">
            <Avatar name={i.email} light />
            <span className="grid min-w-0 flex-1 basis-48">
              <span className="min-w-0 text-[16px] font-semibold leading-snug [overflow-wrap:anywhere]">{i.email}</span>
              <span className="text-[14px] text-[#5f6166]">
                {axs(lang, ROLE_NAME[i.role] ?? i.role)} · {i.status === "invited" ? ax(lang, "Invitation sent, open until {date}", { date: fmtDay(i.expires_at) }) : axs(lang, STATUS_NAME[i.status]) ?? i.status}
              </span>
            </span>
            {i.status === "invited" ? (
              <button type="button" className={bQuiet} aria-expanded={ask === `i:${i.id}`} onClick={() => setAsk(`i:${i.id}`)} data-testid="invite-revoke">
                {ax(lang, "Withdraw")}
              </button>
            ) : <Chip tone={statusTone(i.status)}>{axs(lang, STATUS_NAME[i.status]) ?? i.status}</Chip>}
            {ask === `i:${i.id}` ? (
              <RowConfirm testId="invite-revoke-confirm" text={ax(lang, "Withdraw the invitation to {email}? The link in their email stops working.", { email: i.email })} yes={ax(lang, "Yes, withdraw")} no={ax(lang, "Keep it")} yesId="invite-revoke-yes" noId="invite-revoke-no" onNo={() => setAsk(null)} onYes={() => (setAsk(null), void run(() => api.revokeInvite(t, i.id), ax(lang, "Invitation withdrawn."), "invites"))} />
            ) : null}
          </li>
        ))}
      </ul>
      {here("invites")}
      <p className="m-0 text-[14px] text-[#5f6166]">{ax(lang, "Doctors, front desk and admins add an authenticator app the first time they sign in. You cannot change your own access. A doctor you invite gets the Doctor workspace only, never clinic admin.")}</p>
      {canReset ? <p className="m-0 text-[14px] text-[#5f6166]" data-testid="member-reset-note">{ax(lang, "Staff who lost their password or authenticator ask an admin. Reset sign-in sends them a new link by email.")}</p> : null}
      {dialog}
    </Section>
  );
}

/** c-invite: email, then the role as a clear choice with what it may do. Doctors never get admin automatically. */
function InviteForm({ lang, roles, email, role, bad, onEmail, onRole, onSend, onCancel, result }: { lang: Lang; roles: readonly string[]; email: string; role: string; bad: { email?: string; role?: string }; onEmail: (v: string) => void; onRole: (v: string) => void; onSend: () => void; onCancel: () => void; result: React.ReactNode }) {
  const ref = useRevealOnMount<HTMLFormElement>();
  return (
    <form
      ref={ref}
      tabIndex={-1}
      noValidate
      aria-label={ax(lang, "Invite someone")}
      className={`grid gap-3 ${ROWBOX} p-4 outline-none ${REVEAL_MARGIN}`}
      onSubmit={(e) => (e.preventDefault(), onSend())}
      data-testid="invite-form"
    >
      <h3 className="m-0 text-[18px] font-bold">{ax(lang, "Invite someone")}</h3>
      <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
        {ax(lang, "Email")}
        <input className={`${input} ${bad.email ? "border-[#800020] ring-1 ring-[#800020]" : ""}`} type="email" value={email} onChange={(e) => onEmail(e.target.value)} placeholder="name@example.test" aria-invalid={bad.email ? true : undefined} aria-describedby={bad.email ? "invite-email-err" : undefined} data-testid="invite-email" />
        {bad.email ? <span id="invite-email-err" className="text-[14px] font-semibold text-[#800020]" data-field-error data-testid="invite-email-error">{bad.email}</span> : null}
      </label>
      <fieldset className="m-0 grid gap-2 border-0 p-0" data-testid="invite-role" aria-invalid={bad.role ? true : undefined} aria-describedby={bad.role ? "invite-role-err" : undefined}>
        <legend className="mb-1.5 text-[14px] font-semibold text-[#38363a]">{ax(lang, "Role")}</legend>
        {bad.role ? <span id="invite-role-err" className="text-[14px] font-semibold text-[#800020]" data-field-error data-testid="invite-role-error">{bad.role}</span> : null}
        {roles.map((r) => (
          <label key={r} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-[12px] border px-3.5 py-2.5 ${role === r ? "border-[#800020] shadow-[inset_0_0_0_1px_#800020]" : "border-[#e4dfe1]"}`}>
            <input type="radio" name="invite-role" value={r} checked={role === r} onChange={() => onRole(r)} className="h-5 w-5 accent-[#800020]" data-testid={`invite-role-${r}`} />
            <span className="grid">
              <span className="text-[16px] font-semibold">{axs(lang, ROLE_NAME[r]) ?? r}</span>
              <span className="text-[14px] text-[#5f6166]">{axs(lang, ROLE_DOES[r]) ?? ""}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap gap-2.5">
        <button type="submit" className={BTN.primary} data-testid="invite-send">{ax(lang, "Send invitation")}</button>
        <button type="button" className={BTN.ghost} onClick={onCancel} data-testid="invite-cancel">{ax(lang, "Cancel")}</button>
      </div>
      {result}
      <p className="m-0 text-[14px] text-[#5f6166]">{ax(lang, "Doctors join as doctors only. Admin access is a separate, explicit choice.")}</p>
    </form>
  );
}

/**
 * M10 Phase 2b: an admin resets a staff member's sign-in (the backend asks for the admin's code again, a
 * reason of 10 characters or more and a confirmed identity check; it signs out every device and emails a link).
 */
export function StaffResetForm({ lang, name, onReset, onCancel }: { lang: Lang; name: string; onReset: (reason: string) => void; onCancel: () => void }) {
  const ref = useRevealOnMount<HTMLDivElement>();
  const [reason, setReason] = useState("");
  const [checked, setChecked] = useState(false);
  const [bad, setBad] = useState<{ reason?: string; checked?: string }>({});
  return (
    <div ref={ref} tabIndex={-1} role="group" aria-label={ax(lang, "Reset sign-in for {name}", { name })} className={`grid basis-full gap-2.5 rounded-[12px] bg-[#faf7f8] p-3 outline-none ${REVEAL_MARGIN}`} data-testid="member-reset-form">
      <p className="m-0 text-[15px]">{ax(lang, "Reset sign-in for {name}? Their password and authenticator are removed, every device is signed out, and they get an email to set a new password.", { name })}</p>
      <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
        {ax(lang, "Why (at least 10 characters)")}
        <input className={`${input} ${bad.reason ? "border-[#800020] ring-1 ring-[#800020]" : ""}`} aria-invalid={bad.reason ? true : undefined} value={reason} maxLength={300} onChange={(e) => (setReason(e.target.value), setBad((b) => ({ ...b, reason: undefined })))} data-testid="member-reset-reason" />
        {bad.reason ? <span className="text-[14px] font-semibold text-[#800020]" data-field-error data-testid="member-reset-reason-error">{bad.reason}</span> : null}
      </label>
      <label className="flex min-h-11 items-start gap-3 text-[15px]">
        <input type="checkbox" className="mt-0.5 h-5 w-5 accent-[#800020]" checked={checked} onChange={(e) => (setChecked(e.target.checked), setBad((b) => ({ ...b, checked: undefined })))} data-testid="member-reset-checked" />
        <span>{ax(lang, "I checked it is really them, in person or by calling a number we already had.")}</span>
      </label>
      {bad.checked ? <span className="text-[14px] font-semibold text-[#800020]" data-field-error data-testid="member-reset-checked-error">{bad.checked}</span> : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={bDanger}
          onClick={() => {
            const nb = { reason: reason.trim().length < 10 ? ax(lang, "Please write why (at least 10 characters).") : undefined, checked: checked ? undefined : ax(lang, "Check who they are first.") };
            setBad(nb);
            if (!nb.reason && !nb.checked) onReset(reason.trim());
            else showFirstError(ref.current);
          }}
          data-testid="member-reset-yes"
        >
          {ax(lang, "Reset sign-in")}
        </button>
        <button type="button" className={bQuiet} onClick={onCancel} data-testid="member-reset-no">{ax(lang, "Keep as it is")}</button>
      </div>
      <p className="m-0 text-[14px] text-[#5f6166]">{ax(lang, "Asks for your code again.")}</p>
    </div>
  );
}

/** A yes/no question under the row it is about (M10 Phase 1, FUNC-17). */
function RowConfirm({ text, yes, no, onYes, onNo, testId, yesId, noId }: { text: string; yes: string; no: string; onYes: () => void; onNo: () => void; testId: string; yesId: string; noId: string }) {
  const ref = useRevealOnMount<HTMLDivElement>();
  return (
    <div ref={ref} tabIndex={-1} role="alertdialog" aria-label={text} className={`flex basis-full flex-wrap items-center gap-2 rounded-[10px] bg-danger-soft p-2 outline-none ${REVEAL_MARGIN}`} data-testid={testId}>
      <span className="text-[15px]">{text}</span>
      <button type="button" className={bDanger} onClick={onYes} data-testid={yesId}>{yes}</button>
      <button type="button" className={bQuiet} onClick={onNo} data-testid={noId}>{no}</button>
    </div>
  );
}

// ---------------------------------------------------------------- clinics
function ClinicsView({ api, t, lang, canEdit }: { api: AdminApi; t: string; lang: Lang; canEdit: boolean }) {
  const [cs, err, reload] = useLoad<Clinic[]>(() => api.clinics(t), [t]);
  const { run, dialog, banner, here } = useAction(api, reload, lang);
  const [edit, setEdit] = useState<Clinic | null>(null);
  // M10 Phase 1 (FUNC-06): the form is keyed by the clinic it edits ("new" for Add clinic), so pressing Edit
  // on another clinic always loads that clinic's own values; Save sends exactly what the form shows.
  const form = edit ? (
    <ClinicForm key={edit.id || "new"} lang={lang}
      c={edit}
      onCancel={() => setEdit(null)}
      onSave={(x) => {
        const id = edit.id;
        void run(async () => {
          await api.saveClinic(t, x, id || undefined);
          setEdit(null);
        }, ax(lang, "Clinic saved."), id ? `clinic:${id}` : "clinic:new");
      }}
    />
  ) : null;
  return (
    <Section title={ta(lang, "clinics")} icon="clipboard" testId="adm-clinics" right={canEdit ? <button type="button" className={bSecondary} onClick={() => setEdit({ id: "", name: "", city: "", state_code: "", timezone: "Asia/Kolkata", status: "active", opening_hours: {}, default_fee_paise: null, modes: ["video"], front_desk_phone: null, token_prefix: "A", doctors: [] })} data-testid="clinic-new">{ax(lang, "Add clinic")}</button> : null}>
      {banner}
      {err ? <p className="text-danger" role="alert">{err}</p> : null}
      <ul className="grid gap-2">
        {cs?.map((c) => (
          <li key={c.id} className={`grid gap-1 ${ROWBOX}`} data-testid="clinic-row">
            <span className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                {c.name}, {c.city} ({c.state_code})
              </span>
              {canEdit ? (
                <button type="button" className={bQuiet} onClick={() => setEdit(c)} data-testid="clinic-edit">
                  {ax(lang, "Edit")}
                </button>
              ) : null}
            </span>
            <span className="grid gap-0.5 text-[14px] text-muted">
              <span>{ax(lang, "Fee {fee} per visit. Patients can visit by {modes}.", { fee: rupees(c.default_fee_paise), modes: c.modes.map((m) => (lang === "en" ? (axs(lang, MODE_NAME[m]) ?? m).toLowerCase() : axs(lang, MODE_NAME[m] ?? m))).join(ax(lang, " or ")) })}</span>
              <span>{ax(lang, "Queue tokens start with {prefix}. Doctors: {doctors}.", { prefix: c.token_prefix, doctors: c.doctors.map((d) => d.name).join(", ") || ax(lang, "none yet") })}</span>
            </span>
            <span className="text-[14px] text-muted">
              {ax(lang, "Hours (India time):")}{" "}
              {Object.keys(c.opening_hours).length
                ? Object.entries(c.opening_hours)
                    .sort()
                    .map(([d, [a, b]]) => `${axs(lang, WEEKDAY[Number(d)])} ${a} to ${b}`)
                    .join(", ")
                : "not set"}
            </span>
            {edit?.id === c.id ? form : null}
            {here(`clinic:${c.id}`)}
          </li>
        ))}
      </ul>
      {edit && !edit.id ? form : null}
      {here("clinic:new")}
      {dialog}
    </Section>
  );
}

export function ClinicForm({ c, onSave, onCancel, lang = "en" }: { c: Clinic; onSave: (x: Omit<Clinic, "id" | "status" | "doctors">) => void; onCancel: () => void; lang?: Lang }) {
  const [x, setX] = useState({ ...c, fee: c.default_fee_paise === null ? "" : String(c.default_fee_paise / 100) });
  const ref = useRevealOnMount<HTMLFormElement>();
  // M10 Phase 2b: checked when Save is pressed, each message under its field (no pale button, no browser bubble)
  const [bad, setBad] = useState<Record<string, string>>({});
  const errOf = (k: string) => (bad[k] ? <span className="text-[14px] font-semibold text-[#800020]" data-field-error data-testid={`clinic-${k}-error`}>{bad[k]}</span> : null);
  const ring = (k: string) => (bad[k] ? "border-[#800020] ring-1 ring-[#800020]" : "");
  const day = (d: number) => x.opening_hours[String(d)];
  const setDay = (d: number, v: [string, string] | null) => {
    const h = { ...x.opening_hours };
    if (v) h[String(d)] = v;
    else delete h[String(d)];
    setX({ ...x, opening_hours: h });
  };
  return (
    <form
      ref={ref}
      tabIndex={-1}
      aria-label={c.id ? ax(lang, "Edit clinic: {name}", { name: c.name }) : ax(lang, "New clinic")}
      className={`grid gap-3 rounded-[14px] border border-[#800020] bg-white p-4 outline-none ${REVEAL_MARGIN}`}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const nb: Record<string, string> = {};
        if (!x.name.trim()) nb.name = ax(lang, "Enter the clinic's name.");
        if (!x.city.trim()) nb.city = ax(lang, "Enter the city.");
        if (!/^[A-Za-z]{2}$/.test(x.state_code.trim())) nb.state = ax(lang, "Two letters, for example TG.");
        if (x.fee !== "" && !(Number(x.fee) >= 0)) nb.fee = ax(lang, "Enter the fee in rupees, for example 300.");
        setBad(nb);
        if (Object.keys(nb).length) return showFirstError(ref.current);
        onSave({ name: x.name, city: x.city, state_code: x.state_code.toUpperCase(), timezone: "Asia/Kolkata", opening_hours: x.opening_hours, default_fee_paise: x.fee === "" ? null : Math.round(Number(x.fee) * 100), modes: x.modes, front_desk_phone: x.front_desk_phone || null, token_prefix: x.token_prefix.toUpperCase() });
      }}
      data-testid="clinic-form"
    >
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "Name")}
          <input className={`${input} ${ring("name")}`} aria-invalid={bad.name ? true : undefined} value={x.name} onChange={(e) => setX({ ...x, name: e.target.value })} data-testid="clinic-name" />
          {errOf("name")}
        </label>
        <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "City")}
          <input className={`${input} ${ring("city")}`} aria-invalid={bad.city ? true : undefined} value={x.city} onChange={(e) => setX({ ...x, city: e.target.value })} data-testid="clinic-city" />
          {errOf("city")}
        </label>
        <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "State code")}
          <input className={`${input} ${ring("state")}`} aria-invalid={bad.state ? true : undefined} maxLength={2} value={x.state_code} onChange={(e) => setX({ ...x, state_code: e.target.value })} placeholder="TG" data-testid="clinic-state" />
          {errOf("state")}
        </label>
        <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "Consultation fee (₹)")}
          <input className={`${input} ${ring("fee")}`} aria-invalid={bad.fee ? true : undefined} inputMode="decimal" value={x.fee} onChange={(e) => setX({ ...x, fee: e.target.value })} data-testid="clinic-fee" />
          {errOf("fee")}
        </label>
        <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "Token prefix")}
          <input className={input} maxLength={3} value={x.token_prefix} onChange={(e) => setX({ ...x, token_prefix: e.target.value })} data-testid="clinic-token" />
        </label>
        <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "Front desk phone")}
          <input className={input} value={x.front_desk_phone ?? ""} onChange={(e) => setX({ ...x, front_desk_phone: e.target.value })} placeholder="+91..." />
        </label>
      </div>
      <fieldset className="flex flex-wrap gap-3 text-[15px]">
        <legend className="font-semibold">{ax(lang, "Consultation modes")}</legend>
        {Object.entries(MODE_NAME).map(([m, label]) => (
          <label key={m} className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={x.modes.includes(m)} onChange={(e) => setX({ ...x, modes: e.target.checked ? [...x.modes, m] : x.modes.filter((y) => y !== m) })} />
            {label}
          </label>
        ))}
      </fieldset>
      <fieldset className="grid gap-1 text-[15px]">
        <legend className="font-semibold">{ax(lang, "Opening hours (India time)")}</legend>
        {[1, 2, 3, 4, 5, 6, 7].map((d) => (
          <div key={d} className="flex flex-wrap items-center gap-2">
            <label className="flex min-h-11 w-24 items-center gap-2">
              <input type="checkbox" checked={Boolean(day(d))} onChange={(e) => setDay(d, e.target.checked ? ["09:00", "17:00"] : null)} />
              {axs(lang, WEEKDAY[d])}
            </label>
            {day(d) ? (
              <>
                <input type="time" className={`${input} !w-auto`} value={day(d)![0]} onChange={(e) => setDay(d, [e.target.value, day(d)![1]])} aria-label={`${axs(lang, WEEKDAY[d])} opens`} />
                <span>{ax(lang, "to")}</span>
                <input type="time" className={`${input} !w-auto`} value={day(d)![1]} onChange={(e) => setDay(d, [day(d)![0], e.target.value])} aria-label={`${axs(lang, WEEKDAY[d])} closes`} />
              </>
            ) : (
              <span className="text-muted">{ax(lang, "Closed")}</span>
            )}
          </div>
        ))}
      </fieldset>
      <div className="flex gap-2">
        <button type="submit" className={BTN.primary} data-testid="clinic-save">
          {ax(lang, "Save")}
        </button>
        <button type="button" className={bQuiet} onClick={onCancel}>
          {ax(lang, "Cancel")}
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- doctors and verification
function DoctorsView({ api, t, lang, roles, platform }: { api: AdminApi; t: string; lang: Lang; roles: string[]; platform: boolean }) {
  const [status, setStatus] = useState("");
  // M10 final (gap 5, I3): Doctor checks on the platform show the mockup's two lists, Waiting (applied,
  // under review) and Done (verified, suspended, rejected); a clinic keeps its status filters.
  const [stage, setStage] = useState<"waiting" | "done">("waiting");
  const [all, err, reload] = useLoad<Doctor[]>(() => api.doctors(t, platform ? "" : status), [t, status, platform]);
  // P4.1 put the all-doctors list above these checks, so Waiting / Done can sit low on the screen: the first row
  // of the list just picked is brought on screen (CI #331 run 52475983142, tablet, saas-m10-results-in-view:345)
  const rowsRef = useRef<HTMLUListElement>(null);
  const stagePicked = useRef(false);
  const pickStage = (s: "waiting" | "done") => {
    stagePicked.current = true;
    setStage(s);
  };
  useEffect(() => {
    if (!stagePicked.current) return;
    stagePicked.current = false;
    const first = rowsRef.current?.firstElementChild;
    if (first instanceof HTMLElement) reveal(first, { focus: false, block: "nearest" });
  }, [stage]);
  const ds = all && platform ? all.filter((d) => (DOCTOR_STAGE[stage] as readonly string[]).includes(d.status)) : all;
  const waitingN = all && platform ? all.filter((d) => (DOCTOR_STAGE.waiting as readonly string[]).includes(d.status)).length : 0;
  const [open, setOpen] = useState<string | null>(null);
  const { run, dialog, banner, here, orphan } = useAction(api, reload, lang);
  const isAdmin = roles.includes("tenant_admin");
  // M10 Phase 1: a check, approval or profile change shows its result at the doctor it is about (CI #175:
  // "Doctor verified." went with the row when the reloaded Under review list no longer held that doctor)
  const runAt = (id: string): Run => (f, done) => run(f, done, `doc:${id}`);
  return (
    <Section title={ta(lang, "doctors")} icon="stethoscope" testId="adm-doctors">
      {platform ? (
        <Segmented label={ax(lang, "Show")} value={stage} onChange={pickStage} testId="doc-stage" options={[{ id: "waiting", label: ax(lang, "Waiting ({n})", { n: waitingN }), testId: "doc-stage-waiting" }, { id: "done", label: ax(lang, "Done"), testId: "doc-stage-done" }]} />
      ) : (
      <div className="flex flex-wrap gap-1" role="group" aria-label={ax(lang, "Filter by status")}>
        {["", "applied", "under_review", "verified", "suspended", "rejected"].map((s) => (
          <button key={s || "all"} type="button" aria-pressed={status === s} className={`inline-flex min-h-11 items-center rounded-full border px-3.5 text-[14px] font-semibold ${status === s ? "border-[#800020] bg-[#800020] text-white" : "border-[#d6cfd2] bg-white text-[#1f1f22] hover:border-[#800020]"} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#800020] focus-visible:ring-offset-2`} onClick={() => setStatus(s)} data-testid={`doc-filter-${s || "all"}`}>
            {s ? axs(lang, STATUS_NAME[s]) : ax(lang, "All")}
          </button>
        ))}
      </div>
      )}
      {banner}
      {orphan(ds ? ds.map((d) => `doc:${d.id}`) : null)}
      {err ? <p className="text-danger" role="alert">{err}</p> : null}
      {ds && ds.length === 0 ? <p className="m-0 text-muted" data-testid="doctors-empty">{platform ? (stage === "waiting" ? ax(lang, "No doctors are waiting for checks.") : ax(lang, "No checks are done yet.")) : ax(lang, "No doctors with this status.")}</p> : null}
      <ul className="grid gap-2" ref={rowsRef}>
        {ds?.map((d) => (
          <li key={d.id} className={`grid gap-2 ${ROWBOX} ${REVEAL_MARGIN}`} data-testid="doctor-row">
            <span className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-3">
                <Avatar name={d.display_name} />
                <span className="grid min-w-0">
                  <span className="font-semibold">{d.display_name}</span>
                  <span className="text-[14px] text-muted">
                    {platform ? `${d.tenant_name}. ` : ""}
                    {d.council && d.registration_number ? ax(lang, "Registration {council} {number}", { council: d.council, number: d.registration_number }) + (d.is_synthetic ? ax(lang, " (made-up, for testing)") : "") : ax(lang, "Registration not added yet")}
                    {d.specialties.length ? `. ${d.specialties.join(", ")}` : ""}
                  </span>
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-2">
                <Chip tone={statusTone(d.status)} testId="doctor-status">{axs(lang, STATUS_NAME[d.status]) ?? d.status}</Chip>
                {d.paused_at ? <Chip tone="warn" testId="doctor-paused">{ax(lang, "Bookings paused")}</Chip> : null}
                {d.status !== "verified" ? (
                  <Chip tone="muted" testId="doctor-checks">
                    {ax(lang, "{done} of {required} checks done", { done: d.checks_passed, required: d.checks_required })}
                  </Chip>
                ) : null}
                {platform || isAdmin ? (
                  <button type="button" className={bQuiet} onClick={() => setOpen(open === d.id ? null : d.id)} data-testid="doctor-open">
                    {open === d.id ? ax(lang, "Close") : platform ? ax(lang, "Review") : ax(lang, "Open")}
                  </button>
                ) : null}
              </span>
            </span>
            {open === d.id ? (
              platform ? (
                <VerifyPanel lang={lang} api={api} t={t} d={d} run={runAt(d.id)} />
              ) : (
                <ProfilePanel d={d} run={runAt(d.id)} api={api} t={t} lang={lang} />
              )
            ) : null}
            {here(`doc:${d.id}`)}
          </li>
        ))}
      </ul>
      <p className="m-0 flex items-center text-[14px] text-muted">{ax(lang, "A doctor sees patients only after two different MedBridge admins have checked the registration. Nobody fills in registration details for a doctor.")}<HelpTip text={tip(lang, "doctorChecks")} lang={lang} /></p>
      {dialog}
    </Section>
  );
}

type Run = (f: () => Promise<unknown>, done?: string) => Promise<void>;

/** M10 final (gap 4): the clinic pauses a doctor's new bookings here (booked visits stay), asked first at the row. */
function PauseBookings({ d, run, api, t, lang }: { d: Doctor; run: Run; api: AdminApi; t: string; lang: Lang }) {
  const [asking, setAsking] = useState(false);
  const paused = !!d.paused_at;
  return (
    <div className="grid gap-2 rounded-[12px] border border-[#e4dfe1] bg-white p-3" data-testid="doctor-pause-box">
      <span className="text-[15px] font-semibold">{paused ? ax(lang, "New bookings are paused since {day}.", { day: fmtDay(d.paused_at!) }) : ax(lang, "Patients can book this doctor.")}</span>
      <span className="text-[14px] text-[#5f6166]">{ax(lang, "Pausing stops new bookings at this clinic only. Visits already booked stay; cancel them in Appointments if needed.")}</span>
      {asking ? (
        <RowConfirm
          text={paused ? ax(lang, "Let patients book {name} again?", { name: d.display_name }) : ax(lang, "Pause new bookings for {name}? {n} booked visits stay.", { name: d.display_name, n: d.upcoming_visits ?? 0 })}
          yes={paused ? ax(lang, "Yes, resume") : ax(lang, "Yes, pause")}
          no={ax(lang, "Keep")}
          onYes={() => (setAsking(false), void run(() => api.pauseDoctor(t, d.id, !paused), paused ? ax(lang, "Bookings resumed. Patients can book this doctor again.") : ax(lang, "New bookings paused. Booked visits stay.")))}
          onNo={() => setAsking(false)}
          testId="doctor-pause-confirm"
          yesId="doctor-pause-yes"
          noId="doctor-pause-no"
        />
      ) : (
        <span>
          <button type="button" className={paused ? bSecondary : bQuiet} onClick={() => setAsking(true)} data-testid={paused ? "doctor-resume" : "doctor-pause"}>
            {paused ? ax(lang, "Resume bookings") : ax(lang, "Pause new bookings")}
          </button>
        </span>
      )}
    </div>
  );
}

function ProfilePanel({ d, run, api, t, lang }: { d: Doctor; run: Run; api: AdminApi; t: string; lang: Lang }) {
  const [council, setCouncil] = useState(d.council ?? (d.is_synthetic ? "SYNTH" : ""));
  const [reg, setReg] = useState(d.registration_number ?? "");
  const [spec, setSpec] = useState(d.specialties.join(", "));
  const locked = d.status !== "applied";
  const ref = useRevealOnMount<HTMLFormElement>(); // M10 Phase 2b: the profile opened under its row is brought on screen
  return (
    <form
      ref={ref}
      tabIndex={-1}
      className={`grid gap-3 rounded-[12px] bg-[#faf7f8] p-3.5 outline-none ${REVEAL_MARGIN}`}
      onSubmit={(e) => {
        e.preventDefault();
        const specialties = spec.split(",").map((s) => s.trim()).filter(Boolean);
        void run(() => api.saveDoctorProfile(t, d.id, locked ? { specialties } : { council, registration_number: reg, specialties }), ax(lang, "Doctor details saved."));
      }}
      data-testid="doctor-profile"
    >
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "Medical council")}
          <input className={input} value={council} disabled={locked} onChange={(e) => setCouncil(e.target.value)} data-testid="doctor-council" />
        </label>
        <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "Registration number")}
          <input className={input} value={reg} disabled={locked} onChange={(e) => setReg(e.target.value)} data-testid="doctor-reg" />
        </label>
        <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "Specialties (comma separated)")}
          <input className={input} value={spec} onChange={(e) => setSpec(e.target.value)} data-testid="doctor-spec" />
        </label>
      </div>
      {d.is_synthetic ? <p className="m-0 text-[14px] text-muted">{ax(lang, "Test organisation: the council and number are made up. Never enter a real doctor's registration here.")}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={bPrimary} data-testid="doctor-save">
          {ta(lang, "save")}
        </button>
        {d.status === "applied" ? (
          <button type="button" className={bSecondary} onClick={() => run(() => api.submitDoctor(t, d.id), ax(lang, "Sent to MedBridge for checks."))} data-testid="doctor-submit">
            {ta(lang, "sendReview")}
          </button>
        ) : null}
      </div>
      <PauseBookings d={d} run={run} api={api} t={t} lang={lang} />
    </form>
  );
}

function VerifyPanel({ api, t, d, run, lang = "en" }: { api: AdminApi; t: string; d: Doctor; run: Run; lang?: Lang }) {
  const [c, err, reload] = useLoad<Checks>(() => api.checks(t, d.id), [t, d.id]);
  const [kind, setKind] = useState("telemedicine_course");
  const [result, setResult] = useState("pass");
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const latest = new Map<string, Checks["checks"][number]>();
  for (const x of c?.checks ?? []) if (!latest.has(x.kind)) latest.set(x.kind, x);
  const act = (f: () => Promise<unknown>, done: string) => run(async () => (await f(), reload()), done);
  const ref = useRevealOnMount<HTMLDivElement>(); // M10 Phase 2b (x-verify): the checks open on screen under the doctor
  return (
    <div ref={ref} tabIndex={-1} className={`grid gap-3 rounded-[12px] bg-[#faf7f8] p-3.5 outline-none ${REVEAL_MARGIN}`} data-testid="checks-panel">
      {err ? <p className="text-danger" role="alert">{err}</p> : null}
      <ul className="grid gap-1">
        {(c?.required ?? []).map((k) => {
          const x = latest.get(k);
          return (
            <li key={k} className="flex flex-wrap items-center justify-between gap-2 text-[15px]" data-testid="check-row">
              <span>{axs(lang, CHECK_NAME[k]) ?? k}</span>
              <span className="flex flex-wrap items-center gap-2">
                {x ? <Chip tone={x.result === "pass" ? "ok" : "warn"}>{x.result === "pass" ? ax(lang, "Passed") : x.result === "fail" ? ax(lang, "Failed") : ax(lang, "Does not match")}</Chip> : <Chip tone="muted">{ax(lang, "Not done yet")}</Chip>}
                {x ? (
                  <span className="text-[14px] text-muted">
                    by {x.by_me ? "you" : x.checked_by_name}
                    {x.second_reviewer_name ? `, second review ${x.second_reviewer_name}` : ""}
                  </span>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
      <form
        className="grid gap-2 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          void act(() => api.recordCheck(t, d.id, kind, result, url || null, note || null), ax(lang, "Check recorded."));
        }}
      >
        <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "Check")}
          <select className={input} value={kind} onChange={(e) => setKind(e.target.value)} data-testid="check-kind">
            {CHECK_KINDS.map((k) => (
              <option key={k} value={k}>
                {axs(lang, CHECK_NAME[k])}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "Result")}
          <select className={input} value={result} onChange={(e) => setResult(e.target.value)} data-testid="check-result">
            <option value="pass">{ax(lang, "Pass")}</option>
            <option value="fail">{ax(lang, "Fail")}</option>
            <option value="mismatch">{ax(lang, "Does not match")}</option>
          </select>
        </label>
        <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "Source link (https)")}
          <input className={input} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" data-testid="check-url" />
        </label>
        <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "Note")}
          <input className={input} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} data-testid="check-note" />
        </label>
        <button type="submit" className={`${bSecondary} sm:col-span-2`} data-testid="check-save">
          {ax(lang, "Record check")}
        </button>
      </form>
      <div className="flex flex-wrap items-center gap-2">
        {d.status === "under_review" ? (
          <button type="button" className={bPrimary} disabled={!c?.checks.length} onClick={() => act(() => api.verifyDoctor(t, d.id), ax(lang, "Doctor verified."))} data-testid="doctor-verify">
            <Icon name="shield" /> {ax(lang, "Verify as second reviewer")}
          </button>
        ) : null}
        <input className={`${input} !w-auto min-w-64 flex-1`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={ax(lang, "Reason (needed to suspend or reject)")} data-testid="doctor-reason" />
        {d.status === "verified" ? (
          <button type="button" className={bDanger} onClick={() => act(() => api.setDoctorStatus(t, d.id, "suspended", reason), ax(lang, "Doctor suspended."))} data-testid="doctor-suspend">
            {ax(lang, "Suspend")}
          </button>
        ) : null}
        {["applied", "under_review"].includes(d.status) ? (
          <button type="button" className={bDanger} onClick={() => act(() => api.setDoctorStatus(t, d.id, "rejected", reason), ax(lang, "Application rejected."))} data-testid="doctor-reject">
            {ax(lang, "Reject")}
          </button>
        ) : null}
      </div>
      <p className="text-[14px] text-muted">{ax(lang, "Whoever recorded a check cannot also be its second reviewer. Verifying, suspending and rejecting ask for your authenticator code again.")}</p>
    </div>
  );
}

// ---------------------------------------------------------------- schedules
function SchedulesView({ api, t, lang }: { api: AdminApi; t: string; lang: Lang }) {
  const [s, err, reload] = useLoad<Schedules>(() => api.schedules(t), [t]);
  const { run, dialog, banner, here } = useAction(api, reload, lang);
  const [weeks, setWeeks] = useState(2);
  const blank = { doctor_id: "", weekday: 1, start_local: "09:00", end_local: "12:00", slot_minutes: 20, modes: ["video"], fee: "" };
  const [f, setF] = useState(blank);
  const [off, setOff] = useState({ on_date: "", reason: "Holiday", doctor_id: "" });
  const [pick_, setPick] = useState("");
  // UAT 2026-12-19 (owner item 3): one flow. Saving a session (new or edited) opens its times for booking at
  // once and says what became bookable; a session can be edited or removed from its row.
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const doctors = s?.doctors ?? [];
  const live = (s?.schedules ?? []).filter((x) => x.active !== false && (!pick_ || x.doctor_id === pick_));
  const opened = (r: OpenTimesResult) => {
    if (r.skipped_doctors.length) return ax(lang, "Saved. Times were not opened: MedBridge has not finished checking {names}.", { names: r.skipped_doctors.join(", ") });
    if (!r.open || !r.first_open || !r.last_open) return ax(lang, "Saved. No times could open in the next {weeks} weeks. Check the days off.", { weeks: r.weeks });
    const base = ax(lang, "Saved. {n} times are open for patients to book, from {first} to {last}.", { n: r.open, first: fmtWhen(r.first_open), last: fmtWhen(r.last_open) });
    return r.removed ? `${base} ${ax(lang, "{n} open times that no longer fit these hours were taken away.", { n: r.removed })}` : base;
  };
  const saveHours = async () => {
    const body = { doctor_id: f.doctor_id || doctors[0]?.id || "", clinic_id: null, weekday: f.weekday, start_local: f.start_local, end_local: f.end_local, slot_minutes: f.slot_minutes, modes: f.modes, fee_paise: f.fee === "" ? null : Math.round(Number(f.fee) * 100), active: true };
    const id = await api.saveSchedule(t, body, editing ?? undefined);
    const r: OpenTimesResult = api.openTimes
      ? await api.openTimes(t, id, weeks)
      : await api.generateSlots(t, weeks, id).then((g) => ({ ...g, removed: 0, open: g.created, first_open: null, last_open: null }));
    setEditing(null);
    setF(blank);
    return r;
  };
  const done = (v: unknown) => {
    const r = v as OpenTimesResult;
    return api.openTimes ? opened(r) : r.skipped_doctors.length ? opened(r) : ax(lang, "Saved. {n} new times are open for patients to book.", { n: r.created });
  };
  const edit = (x: (typeof live)[number]) => {
    setEditing(x.id);
    setRemoving(null);
    setF({ doctor_id: x.doctor_id, weekday: x.weekday, start_local: x.start_local, end_local: x.end_local, slot_minutes: x.slot_minutes, modes: x.modes, fee: x.fee_paise === null || x.fee_paise === undefined ? "" : String(x.fee_paise / 100) });
    requestAnimationFrame(() => reveal(formRef.current));
  };
  return (
    <Section
      title={ta(lang, "schedules")}
      icon="calendar"
      testId="adm-schedules"
      right={
        <span className="flex flex-wrap items-center gap-2">
          <select className={`${input} !w-auto`} value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} aria-label={ax(lang, "Weeks ahead")} data-testid="sched-weeks">
            {[1, 2, 4, 8].map((w) => (
              <option key={w} value={w}>
                {w === 1 ? ax(lang, "Next week") : ax(lang, "Next {n} weeks", { n: w })}
              </option>
            ))}
          </select>
          <button type="button" className={bPrimary} onClick={() => run(async () => {
            const r = await api.generateSlots(t, weeks);
            if (r.skipped_doctors.length) throw new Error(ax(lang, "{n} new times opened. Not opened for {names}: MedBridge has not finished checking them.", { n: r.created, names: r.skipped_doctors.join(", ") }));
            return r;
          }, ax(lang, "New times are open for booking."))} data-testid="sched-generate">
            {ta(lang, "generate")}
          </button>
        </span>
      }
    >
      {banner}
      {err ? <p className="text-danger" role="alert">{err}</p> : null}
      <p className="m-0 flex items-center text-[15px]" data-testid="sched-open-slots">
        {s?.open_slots ? (s.open_slots === 1 ? ax(lang, "1 open time for patients to book.") : ax(lang, "{n} open times for patients to book.", { n: s.open_slots })) : ax(lang, "No open times to book yet.")}
        <HelpTip text={tip(lang, "openTimes")} lang={lang} />
      </p>
      {doctors.length > 1 ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label={ax(lang, "Doctor")}>
          {[{ id: "", name: ax(lang, "All doctors") }, ...doctors].map((d) => (
            <button key={d.id || "all"} type="button" aria-pressed={pick_ === d.id} onClick={() => setPick(d.id)} className={`inline-flex min-h-11 items-center rounded-full border px-3.5 text-[14px] font-semibold ${pick_ === d.id ? "border-[#800020] bg-[#800020] text-white" : "border-[#d6cfd2] bg-white text-[#1f1f22] hover:border-[#800020]"} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#800020] focus-visible:ring-offset-2`} data-testid={`sched-pick-${d.id || "all"}`}>
              {d.name}
            </button>
          ))}
        </div>
      ) : null}
      <h3 className="m-0 mt-1 text-[18px] font-bold">{ax(lang, "Weekly hours")}</h3>
      {s && live.length === 0 ? <p className="m-0 rounded-[12px] border border-dashed border-[#e4dfe1] px-3.5 py-3 text-[15px] text-[#5f6166]" data-testid="sched-empty">{ax(lang, "No weekly hours yet. Add them below.")}</p> : null}
      {here("sched-row")}
      <ul className="m-0 grid list-none gap-2.5 p-0" aria-label={ax(lang, "Weekly hours")}>
        {live.map((x) => (
            <li key={x.id} className={`flex flex-wrap items-center gap-3 ${ROWBOX}`} data-testid="sched-row">
              <span className="text-[#800020]"><Icon name="calendar" /></span>
              <span className="grid min-w-0 flex-1">
                <span className="text-[16px] font-semibold leading-snug">
                  {axs(lang, WEEKDAY[x.weekday])} · {x.start_local} {ax(lang, "to")} {x.end_local} <span className="font-normal text-[#5f6166]">({ax(lang, "India time")})</span>
                </span>
                <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[14px] text-[#5f6166]">
                  <span>{x.doctor_name} · {ax(lang, "{n} min each", { n: x.slot_minutes })} · {x.modes.map((m) => axs(lang, MODE_NAME[m]) ?? m).join(", ")} · <span data-testid="sched-row-fee">{x.fee_paise === null || x.fee_paise === undefined ? ax(lang, "Fee not set") : rupees(x.fee_paise)}</span></span>
                  {x.doctor_status !== "verified" ? <Chip tone="warn">{axs(lang, STATUS_NAME[x.doctor_status])}</Chip> : null}
                </span>
              </span>
              <span className="flex flex-wrap gap-2">
                <button type="button" className={bQuiet} onClick={() => edit(x)} aria-pressed={editing === x.id} data-testid="sched-edit">{ax(lang, "Edit")}</button>
                {api.removeSchedule ? <button type="button" className={bQuiet} onClick={() => setRemoving(removing === x.id ? null : x.id)} aria-expanded={removing === x.id} data-testid="sched-remove">{ax(lang, "Remove")}</button> : null}
              </span>
              {removing === x.id && api.removeSchedule ? (
                <div className="flex w-full flex-wrap items-center gap-2 rounded-[10px] bg-[#faf3f5] px-3 py-2" role="group" data-testid="sched-remove-ask">
                  <span className="min-w-0 flex-1 basis-[14rem] text-[15px]">{ax(lang, "Remove this weekly session? Its open times are taken away. Booked visits stay.")}</span>
                  <button type="button" className={bSecondary} onClick={() => run(async () => { const r = await api.removeSchedule!(t, x.id); setRemoving(null); if (editing === x.id) { setEditing(null); setF(blank); } return r; }, (v) => { const r = v as { removed: number; kept_booked: number }; const a = ax(lang, "Session removed. {n} open times taken away.", { n: r.removed }); return r.kept_booked ? `${a} ${ax(lang, "{n} booked visits stay; please tell those patients if anything changes.", { n: r.kept_booked })}` : a; }, "sched-row")} data-testid="sched-remove-yes">{ax(lang, "Yes, remove")}</button>
                  <button type="button" className={bQuiet} onClick={() => setRemoving(null)} data-testid="sched-remove-no">{ax(lang, "Cancel")}</button>
                </div>
              ) : null}
            </li>
          ))}
      </ul>
      <h3 className="m-0 mt-1 text-[18px] font-bold">{ax(lang, "Add hours")}</h3>
      <p className="m-0 text-[14px] text-[#5f6166]" data-testid="sched-one-step">{ax(lang, "Saving hours opens their times for booking at once, for the weeks chosen above.")}</p>
      {editing ? <p className="m-0 text-[15px] font-semibold text-[#800020]" data-testid="sched-editing">{ax(lang, "Editing this session. Save changes to move its open times.")}</p> : null}
      {/* Pilot UAT-16 (2026-12-28 audit): two columns up to the lg width (at tablet width four columns left the From and
          To boxes about 96 px wide, cutting "12:00 PM"), and content-end so a label on two lines ("Length of each
          visit") never stretches or lowers the box beside it. Every box has one fixed height (HOURS_BOX): WebKit (Safari,
          iPad) draws a select 52 px tall next to 48 px inputs, which CI #300 caught on desktop WebKit and iPad */}
      <form
        ref={formRef}
        className={`grid gap-2 ${ROWBOX} sm:grid-cols-2 lg:grid-cols-4`}
        onSubmit={(e) => {
          e.preventDefault();
          void run(saveHours, done, "sched-form");
        }}
        data-testid="sched-form"
      >
        <label className="grid content-end gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "Doctor")}
          <select className={HOURS_BOX} value={f.doctor_id} onChange={(e) => setF({ ...f, doctor_id: e.target.value })} data-testid="sched-doctor">
            {doctors.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid content-end gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "Day")}
          <select className={HOURS_BOX} value={f.weekday} onChange={(e) => setF({ ...f, weekday: Number(e.target.value) })} data-testid="sched-day">
            {[1, 2, 3, 4, 5, 6, 7].map((d) => (
              <option key={d} value={d}>
                {axs(lang, WEEKDAY[d])}
              </option>
            ))}
          </select>
        </label>
        <label className="grid content-end gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "From")}
          <input type="time" className={HOURS_BOX} value={f.start_local} onChange={(e) => setF({ ...f, start_local: e.target.value })} data-testid="sched-start" />
        </label>
        <label className="grid content-end gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "To")}
          <input type="time" className={HOURS_BOX} value={f.end_local} onChange={(e) => setF({ ...f, end_local: e.target.value })} data-testid="sched-end" />
        </label>
        <label className="grid content-end gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "Length of each visit")}
          <select className={HOURS_BOX} value={f.slot_minutes} onChange={(e) => setF({ ...f, slot_minutes: Number(e.target.value) })}>
            {[10, 15, 20, 30, 45, 60].map((m) => (
              <option key={m} value={m}>
                {ax(lang, "{n} minutes", { n: m })}
              </option>
            ))}
          </select>
        </label>
        <label className="grid content-end gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "Fee (₹)")}
          <input className={HOURS_BOX} inputMode="decimal" value={f.fee} onChange={(e) => setF({ ...f, fee: e.target.value })} aria-describedby="sched-fee-hint" data-testid="sched-fee" />
        </label>
        <button type="submit" className={`${bSecondary} self-end sm:col-span-2`} data-testid="sched-add">
          {editing ? ax(lang, "Save changes") : ax(lang, "Add video session")}
        </button>
        {editing ? <button type="button" className={`${bQuiet} self-end`} onClick={() => (setEditing(null), setF(blank))} data-testid="sched-edit-cancel">{ax(lang, "Cancel")}</button> : null}
        <p className="m-0 text-[14px] font-normal text-[#5f6166] col-span-full" id="sched-fee-hint">{ax(lang, "Leave the fee empty if there is none yet. Patients then see: Fee not set by the clinic yet.")}</p>
        <div className="col-span-full">{here("sched-form")}</div>
      </form>
      <h3 className="m-0 mt-1 text-[18px] font-bold">{ax(lang, "Days off")}</h3>
      <ul className="m-0 grid list-none gap-2.5 p-0">
        {s?.exceptions.map((x) => (
          <li key={x.id} className={`flex flex-wrap items-center gap-3 ${ROWBOX}`} data-testid="dayoff-row">
            <span className="grid min-w-0 flex-1">
              <span className="text-[16px] font-semibold">{fmtDay(x.on_date)}</span>
              <span className="text-[14px] text-[#5f6166]">{x.doctor_name ?? ax(lang, "Whole clinic")} · {x.reason}</span>
            </span>
            <button type="button" className={bQuiet} onClick={() => run(() => api.removeDayOff(t, x.id), ax(lang, "Day off removed."), "dayoff")}>
              {ax(lang, "Remove")}
            </button>
          </li>
        ))}
      </ul>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => api.addDayOff(t, off.on_date, off.reason, off.doctor_id || null), ax(lang, "Day off added. No new slots will open on that day."), "dayoff");
        }}
      >
        <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "Date")}
          <input type="date" className={input} required value={off.on_date} onChange={(e) => setOff({ ...off, on_date: e.target.value })} data-testid="dayoff-date" />
        </label>
        <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "For")}
          <select className={input} value={off.doctor_id} onChange={(e) => setOff({ ...off, doctor_id: e.target.value })} aria-label={ax(lang, "Day off for")} data-testid="dayoff-doctor">
            <option value="">{ax(lang, "Whole clinic")}</option>
            {doctors.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "Reason")}
          <input className={input} value={off.reason} maxLength={80} onChange={(e) => setOff({ ...off, reason: e.target.value })} aria-label={ax(lang, "Reason for the day off")} data-testid="dayoff-reason" />
        </label>
        <button type="submit" className={bQuiet} data-testid="dayoff-add">
          {ax(lang, "Add day off")}
        </button>
        <div className="basis-full">{here("dayoff")}</div>
      </form>
      {dialog}
    </Section>
  );
}

// ---------------------------------------------------------------- billing
function BillingView({ api, t, lang, roles }: { api: AdminApi; t: string; lang: Lang; roles: string[] }) {
  const [sub] = useLoad<Subscription>(() => api.subscription(t), [t]);
  const [ps, err, reload] = useLoad<Payment[]>(() => api.payments(t), [t]);
  const { run, dialog, banner } = useAction(api, reload, lang);
  const [open, setOpen] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [key, setKey] = useState(newKey("refund"));
  const canRefund = roles.includes("billing_admin");
  return (
    <Section title={ta(lang, "billing")} icon="book" testId="adm-billing">
      <p className="m-0 rounded-[12px] bg-[#fff4e0] px-3.5 py-3 text-[15px] text-[#5c3800]" data-testid="billing-mock">{ax(lang, "Payments here are test payments for review. No real money moves.")}</p>
      {sub ? (
        <div className={`grid gap-2 ${ROWBOX}`} data-testid="plan-card">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-[17px] font-semibold">{ax(lang, "Your plan: {plan}", { plan: axs(lang, (sub.plan_code && axs(lang, PLAN_NAME[sub.plan_code])) || undefined) ?? sub.plan_name ?? ax(lang, "None") })}</span>
            <Chip tone="warn" testId="billing-inactive">{ax(lang, "Billing not active")}</Chip>
          </span>
          <ul className="flex flex-wrap gap-2 text-[14px]">
            {sub.features.map((f) => (
              <li key={f.key} className="rounded-[10px] bg-brand-100 px-2 py-1" data-testid="plan-feature">
                {axs(lang, FEATURE_NAME[f.key]) ?? ax(lang, "Feature")}: {f.enabled ? (f.limit === null ? "included" : `up to ${f.limit}`) : "not included"}
              </li>
            ))}
          </ul>
          <p className="text-[14px] text-muted">
            {ax(lang, "Doctors on the plan now: {n}.", { n: sub.usage.doctor_seats })} {ta(lang, "billingOff")} {ax(lang, "The limits are for testing.")}
          </p>
        </div>
      ) : null}
      {banner}
      {err ? <p className="text-danger" role="alert">{err}</p> : null}
      <h3 className="m-0 text-[18px] font-bold">{ax(lang, "Payments received")}</h3>
      {ps && ps.length === 0 ? <p className="m-0 text-muted">{ax(lang, "No payments yet.")}</p> : null}
      <ul className="grid gap-2">
        {ps?.map((p) => (
          <li key={p.id} className={`grid gap-2 ${ROWBOX}`} data-testid="payment-row">
            <span className="flex flex-wrap items-center justify-between gap-2">
              <span className="grid">
                <span className="font-semibold">
                  {rupees(p.amount_paise)}, {p.doctor_name}
                </span>
                <span className="text-[14px] text-muted">
                  {p.test_mode ? ax(lang, "Test payment (no money moved)") : ax(lang, "Payment reference {ref}", { ref: p.provider_payment_id ?? p.provider_order_id ?? "" })}, {fmtWhen(p.created_at)}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-2">
                {p.test_mode ? <Chip tone="muted">{ax(lang, "Test")}</Chip> : null}
                <Chip tone={statusTone(p.status)} testId="payment-status">{axs(lang, STATUS_NAME[p.status]) ?? p.status}</Chip>
                {p.refunded_paise ? <span className="text-[14px]">{ax(lang, "Refunded {amount}", { amount: rupees(p.refunded_paise) })}</span> : null}
                {canRefund && ["captured", "partially_refunded"].includes(p.status) ? (
                  <button type="button" className={bQuiet} onClick={() => (setOpen(open === p.id ? null : p.id), setKey(newKey("refund")))} data-testid="refund-open">
                    {ta(lang, "refund")}
                  </button>
                ) : null}
              </span>
            </span>
            {open === p.id ? (
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(async () => {
                    await api.refund(t, p.id, Math.round(Number(amount) * 100), reason, key);
                    setOpen(null);
                    setAmount("");
                    setReason("");
                  }, ax(lang, "Refund done in test mode."));
                }}
              >
                <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
                  Amount (₹)
                  <input className={`${input} w-32`} inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="refund-amount" />
                </label>
                <label className="grid flex-1 gap-1 text-[15px] font-semibold">
                  {ax(lang, "Reason")}
                  <input className={input} required minLength={5} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="refund-reason" />
                </label>
                <button type="submit" className={bPrimary} data-testid="refund-submit">
                  {ax(lang, "Refund")}
                </button>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="text-[14px] text-muted">{ax(lang, "Card, UPI and bank details are never stored. Refunds ask for your authenticator code again and are sent once even if you press twice.")}</p>
      {dialog}
    </Section>
  );
}

// ---------------------------------------------------------------- analytics
function Bars({ data, testId, lang = "en" }: { data: Record<string, Count>; testId: string; lang?: Lang }) {
  const entries = Object.entries(data);
  const max = Math.max(5, ...entries.map(([, v]) => (typeof v === "number" ? v : 4)));
  if (!entries.length) return <p className="text-[15px] text-muted">{ax(lang, "No data in this period.")}</p>;
  return (
    <ul className="grid gap-1" data-testid={testId}>
      {entries.map(([k, v]) => (
        <li key={k} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_6.5rem] items-center gap-2 text-[15px]">
          <span className="min-w-0 [overflow-wrap:anywhere]">{axs(lang, STATUS_NAME[k]) ?? axs(lang, MODE_NAME[k]) ?? k}</span>
          <span className="h-3 rounded-full bg-brand-100">
            <span className="block h-3 rounded-full bg-brand-600" style={{ width: `${((typeof v === "number" ? v : 2) / max) * 100}%`, opacity: typeof v === "number" ? 1 : 0.4 }} />
          </span>
          <span className="text-right font-semibold" data-testid="bar-value">{countText(v, lang)}</span>
        </li>
      ))}
    </ul>
  );
}

function AnalyticsView({ api, t, lang, showTitle = false }: { api: AdminApi; t: string; lang: Lang; showTitle?: boolean }) {
  const [days, setDays] = useState(30);
  const [a, err] = useLoad<Analytics>(() => api.analytics(t, days), [t, days]);
  return (
    <Section
      title={ta(lang, "analytics")}
      icon="activity"
      testId="adm-analytics"
      showTitle={showTitle}
      right={
        <select className={`${input} !w-auto`} value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label={ax(lang, "Period")} data-testid="analytics-days">
          {[7, 30, 90, 365].map((d) => (
            <option key={d} value={d}>
              {ax(lang, "Last {d} days", { d })}
            </option>
          ))}
        </select>
      }
    >
      {err ? <p className="text-danger" role="alert">{err}</p> : null}
      {a ? (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="grid gap-2">
              <h3 className="text-[16px] font-semibold">{ax(lang, "Appointments")}</h3>
              <Bars lang={lang} data={a.appointments_by_status} testId="an-status" />
            </div>
            <div className="grid gap-2">
              <h3 className="text-[16px] font-semibold">{ax(lang, "Consultation mode")}</h3>
              <Bars lang={lang} data={a.appointments_by_mode} testId="an-mode" />
            </div>
          </div>
          <ul className="grid gap-1 text-[15px]" data-testid="an-ai">
            <li>{ax(lang, "Notes signed by doctors: {n}", { n: countText(a.notes_signed, lang) })}</li>
            <li>{ax(lang, "AI drafts signed after a doctor's review: {n}", { n: countText(a.ai_drafts_signed_after_review, lang) })}</li>
            <li>{ax(lang, "AI drafts discarded: {n}", { n: countText(a.ai_drafts_discarded, lang) })}</li>
            <li>{ax(lang, "Prescriptions signed: {n}", { n: countText(a.prescriptions_signed, lang) })}</li>
            <li>{ax(lang, "Minutes listened to by the AI Medical Scribe: {n}", { n: a.scribe_minutes })}</li>
            <li>{ax(lang, "Typical minutes from the end of a consultation to a signed note: {n}", { n: a.median_minutes_to_signed_note ?? ax(lang, "not enough notes yet") })}</li>
          </ul>
          <p className="m-0 flex items-center text-[14px] text-muted" data-testid="an-suppression">
            {ax(lang, "Numbers from 1 to 4 show as \"Fewer than 5\". Counts only: no names, no notes.")}
            <HelpTip text={tip(lang, "fewerThanFive")} lang={lang} />
          </p>
        </>
      ) : null}
    </Section>
  );
}

// ---------------------------------------------------------------- audit
function AuditView({ api, t, lang, roles }: { api: AdminApi; t: string; lang: Lang; roles: string[] }) {
  const [f, setF] = useState<AuditFilter>({ limit: 100 });
  const [applied, setApplied] = useState<AuditFilter>({ limit: 100 });
  const [rows, err] = useLoad<AuditRow[]>(() => api.audit(t, applied), [t, JSON.stringify(applied)]);
  const [chain, setChain] = useState<string | null>(null);
  const [dl, setDl] = useState<string | null>(null);
  // M10 Phase 2b: the check and the download say what happened next to the buttons, on screen (ui/reveal.tsx)
  const [seq, setSeq] = useState(0);
  return (
    <Section title={ta(lang, "audit")} icon="shield" testId="adm-audit">
      <form
        className="grid gap-2 sm:grid-cols-5"
        onSubmit={(e) => {
          e.preventDefault();
          setApplied({ ...f });
        }}
      >
        <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "What kind")}
          <select className={input} value={f.action ?? ""} onChange={(e) => setF({ ...f, action: e.target.value })} data-testid="audit-action">
            {AUDIT_KINDS.map(([k, l]) => (
              <option key={k || "any"} value={k}>{auditKindWords(lang, l)}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "Outcome")}
          <select className={input} value={f.outcome ?? ""} onChange={(e) => setF({ ...f, outcome: e.target.value })} data-testid="audit-outcome">
            <option value="">{ax(lang, "Any")}</option>
            <option value="success">{ax(lang, "Done")}</option>
            <option value="denied">{ax(lang, "Refused")}</option>
          </select>
        </label>
        <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "From")}
          <input type="date" className={input} value={f.from ?? ""} onChange={(e) => setF({ ...f, from: e.target.value })} />
        </label>
        <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {ax(lang, "To")}
          <input type="date" className={input} value={f.to ?? ""} onChange={(e) => setF({ ...f, to: e.target.value })} />
        </label>
        <button type="submit" className={`${bSecondary} self-end`} data-testid="audit-apply">
          {ax(lang, "Show")}
        </button>
      </form>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={bQuiet}
          onClick={async () => {
            try {
              const csv = await api.auditCsv(t, applied);
              const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
              const a = document.createElement("a");
              a.href = url;
              a.download = "medbridge-activity-log.csv";
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 10_000);
              setSeq((n) => n + 1);
              setDl(ax(lang, "Downloaded {n} entries.", { n: csv.trim().split("\n").length - 1 }));
            } catch (e) {
              setSeq((n) => n + 1);
              setDl(errText(e));
            }
          }}
          data-testid="audit-download"
        >
          <Icon name="download" /> {ta(lang, "download")}
        </button>
        {has(roles, "platform_admin", "auditor") ? (
          <button
            type="button"
            className={bQuiet}
            onClick={async () => {
              try {
                const r = await api.auditChain(t);
                setSeq((n) => n + 1);
                setChain(r.ok === null ? (r.note ?? "") : r.ok ? ax(lang, "The log has not been changed ({n} entries checked).", { n: r.rows }) : ax(lang, "The log may have been changed: {problems}", { problems: r.problems.join("; ") }));
              } catch (e) {
                setSeq((n) => n + 1);
                setChain(errText(e));
              }
            }}
            data-testid="audit-chain"
          >
            {ax(lang, "Check the log is intact")}
          </button>
        ) : null}
      </div>
      <ResultLine ok={dl} seq={seq} okId="audit-dl" errId="audit-dl" />
      <ResultLine ok={chain} seq={seq} okId="audit-chain-result" errId="audit-chain-result" />
      {err ? <p className="text-danger" role="alert">{err}</p> : null}
      {rows && rows.length === 0 ? <p className="m-0 text-muted" data-testid="audit-empty">{ax(lang, "Nothing recorded yet for the dates you picked.")}</p> : null}
      <ul className="m-0 grid list-none gap-1 p-0 text-[15px]">
        {rows?.map((r) => (
          <li key={r.id} className="flex flex-wrap items-start justify-between gap-2 border-t border-[#e4dfe1] py-2" data-testid="audit-row">
            <span className="min-w-0">
              <span className="font-semibold">{r.actor_name ?? "MedBridge"}</span>
              {r.actor_roles ? <span className="text-muted"> ({r.actor_roles.split(",").map((x) => axs(lang, ROLE_NAME[x]) ?? "staff").join(", ")})</span> : null} <span data-testid="audit-action-words">{actionWords(lang, r.action)}</span>
              {r.patient_id ? <span className="text-muted">{ax(lang, ", about one patient")}</span> : null}
              <span className="block text-[14px] text-muted">{fmtWhen(r.occurred_at)}</span>
            </span>
            <Chip tone={r.outcome === "success" ? "ok" : "warn"}>{r.outcome === "success" ? ax(lang, "Done") : ax(lang, "Refused")}</Chip>
          </li>
        ))}
      </ul>
      <p className="m-0 text-[14px] text-muted">{ax(lang, "Nobody can change or delete this log. Opening and downloading it is recorded too. The downloaded file has every detail for your auditor.")}</p>
    </Section>
  );
}

// ---------------------------------------------------------------- emergency access (was break-glass)
// A guided three-step request. Every rule is unchanged and enforced by the database: platform admins
// only, a fresh authenticator code, a reason of at least 20 characters, a SECOND platform admin must
// approve, at most 60 minutes, every read recorded, and the patient is told after a second admin's
// review. The patient is named by their record number, never searched by name.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function EmergencyAccessView({ api, t, lang }: { api: AdminApi; t: string; lang: Lang }) {
  const [bs, err, reload] = useLoad<BreakGlass[]>(() => api.breakGlass(t), [t]);
  const { run, dialog, banner, here, orphan } = useAction(api, reload, lang);
  const [asking, setAsking] = useState(false);
  const [pid, setPid] = useState("");
  const [reason, setReason] = useState("");
  const okPid = UUID_RE.test(pid.trim());
  const okReason = reason.trim().length >= 20;
  const step = !okPid ? 0 : !okReason ? 1 : 2;
  const ending = (id: string) => id.slice(-4);
  const formRef = useReveal<HTMLFormElement>(asking ? 1 : null);
  return (
    <Section title={ta(lang, "breakGlass")} icon="alert" testId="adm-breakglass" right={<button type="button" className={bPrimary} aria-expanded={asking} onClick={() => setAsking((v) => !v)} data-testid="bg-open"><DsIcon name="plus" size={20} /> {ax(lang, "Request")}</button>}>
      {banner}
      {orphan(bs ? [...bs.map((b) => `bg:${b.id}`), "bg-form"] : null)}
      {err ? <p className="m-0 text-danger" role="alert">{err}</p> : null}
      {asking ? (
      <form
        ref={formRef}
        tabIndex={-1}
        className={`grid gap-3 rounded-[14px] border-2 border-[#8a5300] bg-[#fffaf0] p-4 outline-none ${REVEAL_MARGIN}`}
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await api.requestBreakGlass(t, pid.trim(), reason.trim());
            setPid("");
            setReason("");
          }, ax(lang, "Request sent. A second platform admin must approve it before anyone can open the records."), "bg-form");
        }}
        data-testid="bg-form"
      >
        <h3 className="m-0 text-[17px] font-semibold">{ax(lang, "Ask for emergency access")}</h3>
        <Steps steps={[ax(lang, "Which patient"), ax(lang, "Why it is urgent"), ax(lang, "Send for approval")]} current={step} testId="bg-steps" />
        <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
          <span className="flex items-center">{ax(lang, "1. Patient's record number")}<HelpTip text={tip(lang, "recordNumber")} lang={lang} /></span>
          <input className={input} required value={pid} onChange={(e) => setPid(e.target.value)} autoComplete="off" spellCheck={false} data-testid="bg-patient" />
          {pid && !okPid ? <span className="text-[14px] font-normal text-danger" data-testid="bg-patient-help">{ax(lang, "That does not look like a record number. It has 32 letters and numbers in five groups.")}</span> : null}
        </label>
        {okPid ? (
          <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
            {ax(lang, "2. Why is it urgent? (at least 20 characters)")}
            <textarea className={`${input} min-h-20 py-2`} required minLength={20} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="bg-reason" />
            <span className={`text-[14px] font-normal ${okReason ? "text-muted" : "text-[#6b4600]"}`} data-testid="bg-reason-count">{ax(lang, "{n} of at least 20 characters", { n: reason.trim().length })}</span>
          </label>
        ) : null}
        {okPid && okReason ? (
          <div className="grid gap-2" data-testid="bg-confirm">
            <p className="m-0 text-[15px]"><span className="font-semibold">{ax(lang, "3. Check and send.")}</span> {ax(lang, "You are asking for up to 60 minutes of access to one patient's records (record ending {ending}). It starts only when a second platform admin approves. You will be asked for your authenticator code.", { ending: ending(pid.trim()) })}</p>
            <button type="submit" className={`${bDanger} justify-self-start`} data-testid="bg-request">
              {ax(lang, "Send for approval")}
            </button>
          </div>
        ) : null}
        {here("bg-form")}
      </form>
      ) : null}
      <h3 className="sr-only">{ax(lang, "Requests and sessions")}</h3>
      {bs && bs.length === 0 ? <p className="m-0 text-muted" data-testid="bg-empty">{ax(lang, "No emergency requests or sessions to review.")}</p> : null}
      <ul className="m-0 grid list-none gap-2 p-0">
        {bs?.map((b) => (
          <li key={b.id} className={`grid gap-1 ${ROWBOX}`} data-testid="bg-row">
            <span className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                {ax(lang, "{name} asked for one patient's records (record ending {ending})", { name: b.requester_name, ending: ending(b.patient_id) })}
              </span>
              <Chip tone={statusTone(b.state)} testId="bg-state">{axs(lang, STATUS_NAME[b.state]) ?? b.state}</Chip>
            </span>
            <span className="text-[14px] text-muted">
              {ax(lang, "Reason: \"{reason}\". Asked {when}.", { reason: b.reason, when: fmtWhen(b.created_at) })} {b.approver_name ? ax(lang, "Approved by {name}.", { name: b.approver_name }) : ""} {b.reads === 1 ? ax(lang, "1 record view recorded.") : ax(lang, "{n} record views recorded.", { n: b.reads })}
            </span>
            {b.refused_at ? <span className="text-[14px] font-semibold text-[#8a5300]" data-testid="bg-refused">{ax(lang, "The patient refused this request on {when}. It cannot be approved.", { when: fmtWhen(b.refused_at) })}</span> : null}
            <span className="flex flex-wrap gap-2">
              {b.state === "awaiting_approval" && !b.mine ? (
                <button type="button" className={bPrimary} onClick={() => run(() => api.approveBreakGlass(t, b.id), ax(lang, "Approved for 60 minutes."), `bg:${b.id}`)} data-testid="bg-approve">
                  {ax(lang, "Approve as second admin")}
                </button>
              ) : null}
              {b.state === "awaiting_approval" && b.mine ? <span className="text-[14px] text-muted">{ax(lang, "Waiting for another platform admin. You cannot approve your own request.")}</span> : null}
              {b.state === "active" ? (
                <button type="button" className={bQuiet} onClick={() => run(() => api.endBreakGlass(t, b.id), ax(lang, "Session ended."), `bg:${b.id}`)} data-testid="bg-end">
                  {ax(lang, "End now")}
                </button>
              ) : null}
              {(b.state === "ended" || (b.state === "refused" && b.can_review)) && !b.mine ? (
                <button type="button" className={bSecondary} onClick={() => run(() => api.reviewBreakGlass(t, b.id), ax(lang, "Reviewed. The patient can see this on their Privacy page."), `bg:${b.id}`)} data-testid="bg-review">
                  {ax(lang, "Review and tell the patient")}
                </button>
              ) : null}
              {(b.state === "ended" || (b.state === "refused" && b.approved_at)) && b.mine ? <span className="text-[14px] text-muted">{ax(lang, "Another platform admin must review this session.")}</span> : null}
            </span>
            {here(`bg:${b.id}`)}
          </li>
        ))}
      </ul>
      <p className="m-0 flex items-center text-[14px] text-[#5f6166]" data-testid="bg-intro">{/* UX review: the page lead and the help tip already say urgent, at most 60 minutes, second admin, patient told */}{ax(lang, "Every record opened is recorded, and the patient is told after another admin reviews the session.")}<HelpTip text={tip(lang, "emergencyAccess")} lang={lang} /></p>
      {dialog}
    </Section>
  );
}

// ---------------------------------------------------------------- platform settings (was feature flags)
const show = (v: unknown, lang: Lang = "en") => (v === null || v === undefined ? ax(lang, "Default") : typeof v === "boolean" ? (v ? ax(lang, "On") : ax(lang, "Off")) : (axs(lang, SERVICE_NAME[String(v)]) ?? String(v)));

// adapter.email is read by no code (M17 UAT-09); registration.open_pilot is changed on the Accounts card only (P4.1)
const HIDDEN_FLAG_KEYS = new Set(["adapter.email", "registration.open_pilot"]);
function FlagsView({ api, t, lang }: { api: AdminApi; t: string; lang: Lang }) {
  const [fl, err, reload] = useLoad<Flags>(() => api.flags(t), [t]);
  const [reqs] = useLoad<FeatureRequest[]>(() => api.featureRequests(t), [t]);
  const { run, dialog, banner } = useAction(api, reload, lang);
  return (
    <Section title={ta(lang, "flags")} icon="sparkle" testId="adm-flags" right={fl ? <Chip tone="muted">{ax(lang, "Running as: {env}", { env: fl.environment })}</Chip> : null}>
      {banner}
      {err ? <p className="m-0 text-danger" role="alert">{err}</p> : null}
      {fl && !fl.editable ? <p className="m-0 text-[15px]" data-testid="flags-readonly">{ax(lang, "These settings can only be read here. Changes are made on the main site.")}</p> : null}
      <ul className="m-0 grid list-none gap-2 p-0">
        {fl?.items.filter((f) => !HIDDEN_FLAG_KEYS.has(f.key)).map((f) => (
          <FlagRow lang={lang} key={f.key} f={f} editable={Boolean(fl.editable)} onSet={(v) => run(() => api.setFlag(t, f.key, v), `${axs(lang, FEATURE_NAME[f.key]) ?? f.key} changed.`)} onClear={() => run(() => api.clearFlag(t, f.key), `${axs(lang, FEATURE_NAME[f.key]) ?? f.key} is back to its default.`)} />
        ))}
      </ul>
      {fl?.email_sending ? <EmailSendingRow lang={lang} st={fl.email_sending} /> : null}
      <p className="m-0 text-[14px] text-muted">{ax(lang, "Live payments, messages and document seals can be chosen only on the main site. Every change asks for your authenticator code and is recorded in the activity log. The small grey names are for the MedBridge team.")}</p>
      <h3 className="m-0 text-[17px] font-semibold">{ax(lang, "Requests from clinics")}</h3>
      {reqs && reqs.length === 0 ? <p className="m-0 text-muted" data-testid="freq-empty">{ax(lang, "No clinic has asked for a change.")}</p> : null}
      <ul className="m-0 grid list-none gap-2 p-0">
        {reqs?.map((r) => (
          <li key={r.id} className={`${ROWBOX} text-[15px]`} data-testid="freq-row">
            <span className="font-semibold">{r.tenant_name}</span> {ax(lang, "{clinic} asks to turn {wanted} {feature}.", { clinic: "", wanted: axs(lang, String(r.wanted)), feature: axs(lang, FEATURE_NAME[r.key]) ?? r.key }).trim()} <span className="text-muted">{fmtWhen(r.requested_at)}</span>
            {r.note ? <span className="block text-muted">Note: "{r.note}"</span> : null}
          </li>
        ))}
      </ul>
      {dialog}
    </Section>
  );
}

/** M17 UAT-09: Email sending is read from the real sender on the server, never from the obsolete adapter.email row. */
export function EmailSendingRow({ st, lang = "en" }: { st: NonNullable<Flags["email_sending"]>; lang?: Lang }) {
  const state = st.sender === "resend" && st.on ? ax(lang, "On, sent through Resend") : st.sender === "capture" ? ax(lang, "Test capture, kept on this computer only") : ax(lang, "Off, nothing is sent");
  return (
    <div className={`flex flex-wrap items-center justify-between gap-2 ${ROWBOX}`} data-testid="email-sending">
      <span className="grid min-w-0">
        <span className="font-semibold">{ax(lang, "Email sending")}</span>
        {st.domain ? <span className="break-words text-[14px] text-muted" data-testid="email-sending-domain">{ax(lang, "Sender domain: {domain}", { domain: st.domain })}</span> : null}
        <span className="text-[14px] text-muted">{ax(lang, "Set on the server. It cannot be changed here.")}</span>
      </span>
      <Chip testId="email-sending-state">{state}</Chip>
    </div>
  );
}

function FlagRow({ f, editable, onSet, onClear, lang = "en" }: { f: Flag; editable: boolean; onSet: (v: boolean | string) => void; onClear: () => void; lang?: Lang }) {
  const opts = flagOptions(f);
  const [v, setV] = useState(String(f.effective ?? ""));
  return (
    <li className={`flex flex-wrap items-center justify-between gap-2 ${ROWBOX}`} data-testid="flag-row">
      <span className="grid min-w-0">
        <span className="font-semibold">{axs(lang, FEATURE_NAME[f.key]) ?? f.description}</span>
        <span className="break-words text-[14px] text-muted" data-tech="1">{f.key}: {f.description}</span>
      </span>
      <span className="flex flex-wrap items-center gap-2">
        <Chip testId="flag-effective">{show(f.effective, lang)}</Chip>
        {editable ? (
          opts ? (
            <>
              <select className={`${input} !w-auto`} value={v} onChange={(e) => setV(e.target.value)} aria-label={ax(lang, "{name}: choose", { name: axs(lang, FEATURE_NAME[f.key]) ?? f.key })} data-testid="flag-select">
                {opts.map((o) => (
                  <option key={o} value={o}>
                    {axs(lang, SERVICE_NAME[o]) ?? o}
                  </option>
                ))}
              </select>
              <button type="button" className={bQuiet} onClick={() => onSet(v)} data-testid="flag-save">
                {ax(lang, "Set")}
              </button>
            </>
          ) : (
            <button type="button" className={bQuiet} onClick={() => onSet(!(f.effective === true))} data-testid="flag-toggle">
              Turn {f.effective === true ? "off" : "on"}
            </button>
          )
        ) : null}
        {editable && f.environment_value !== null ? (
          <button type="button" className={bQuiet} onClick={onClear} data-testid="flag-clear">
            {ax(lang, "Use default")}
          </button>
        ) : null}
      </span>
    </li>
  );
}

// ---------------------------------------------------------------- features on the clinic's plan (M7, tracker #7)
export function PlanFeatures({ api, t, lang, canRequest }: { api: AdminApi; t: string; lang: Lang; canRequest: boolean }) {
  const [sub] = useLoad<Subscription>(() => api.subscription(t), [t]);
  const [fl] = useLoad<Flags>(() => api.flags(t), [t]);
  const [reqs, , reloadReqs] = useLoad<FeatureRequest[]>(() => api.featureRequests(t), [t]);
  const { run, dialog, banner } = useAction(api, reloadReqs, lang);
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(REQUESTABLE[0]);
  const [wanted, setWanted] = useState<"on" | "off">("off");
  const [note, setNote] = useState("");
  const settings = (fl?.items ?? []).filter((f) => REQUESTABLE.includes(f.key));
  return (
    <Section showTitle title={ta(lang, "features")} icon="sparkle" testId="plan-features" right={canRequest ? <button type="button" className={bSecondary} onClick={() => setOpen((o) => !o)} aria-expanded={open} data-testid="freq-open">{ta(lang, "requestChange")}</button> : null}>
      {banner}
      <ul className="m-0 grid list-none gap-1 p-0 text-[15px]">
        {sub?.features.map((f) => (
          <li key={f.key} className="flex flex-wrap items-center justify-between gap-2 border-b border-[#efeaec] py-1" data-testid="plan-feature-row">
            <span>{axs(lang, FEATURE_NAME[f.key]) ?? ax(lang, "Feature")}</span>
            <Chip tone={f.enabled ? "ok" : "muted"}>{f.enabled ? (f.limit === null ? ax(lang, "Included") : ax(lang, "Up to {n}", { n: f.limit })) : ax(lang, "Not included")}</Chip>
          </li>
        ))}
        {settings.map((f) => (
          <li key={f.key} className="flex flex-wrap items-center justify-between gap-2 border-b border-[#efeaec] py-1" data-testid="plan-setting-row">
            <span>{axs(lang, FEATURE_NAME[f.key]) ?? ax(lang, "Setting")}</span>
            <Chip tone={f.effective === true ? "ok" : "muted"} testId="plan-setting-state">{f.effective === true ? "On" : "Off"}</Chip>
          </li>
        ))}
      </ul>
      {open ? (
        <form
          className="grid gap-2 rounded-[12px] border border-[#e4dfe1] bg-[#faf7f8] p-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await api.requestFeatureChange(t, key, wanted, note.trim());
              setOpen(false);
              setNote("");
            }, ax(lang, "Request sent to the MedBridge team. Nothing changes until they reply."));
          }}
          data-testid="freq-form"
        >
          <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
            {ax(lang, "Feature")}
            <select className={input} value={key} onChange={(e) => setKey(e.target.value)} data-testid="freq-key">
              {REQUESTABLE.map((k) => <option key={k} value={k}>{axs(lang, FEATURE_NAME[k])}</option>)}
            </select>
          </label>
          <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
            {ax(lang, "What you would like")}
            <select className={input} value={wanted} onChange={(e) => setWanted(e.target.value as "on" | "off")} data-testid="freq-wanted">
              <option value="off">{ax(lang, "Turn it off")}</option>
              <option value="on">{ax(lang, "Turn it on")}</option>
            </select>
          </label>
          <label className="grid gap-1 text-[15px] font-semibold sm:col-span-2">
            {ax(lang, "Note for the MedBridge team (optional, no patient details)")}
            <input className={input} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} data-testid="freq-note" />
          </label>
          <span className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <button type="submit" className={bPrimary} data-testid="freq-send">{ax(lang, "Send request")}</button>
            <HelpTip text={tip(lang, "featureRequest")} lang={lang} />
          </span>
        </form>
      ) : null}
      {reqs?.length ? (
        <>
          <h3 className="m-0 text-[16px] font-semibold">{ax(lang, "Your requests")}</h3>
          <ul className="m-0 grid list-none gap-1 p-0 text-[15px]">
            {reqs.map((r) => <li key={r.id} data-testid="freq-mine">{ax(lang, "Turn {wanted} {feature}, asked {when}. Waiting for the MedBridge team.", { wanted: axs(lang, String(r.wanted)), feature: axs(lang, FEATURE_NAME[r.key]) ?? ax(lang, "a feature"), when: fmtWhen(r.requested_at) })}</li>)}
          </ul>
        </>
      ) : null}
      {dialog}
    </Section>
  );
}

// ---------------------------------------------------------------- organisations (x-orgs, x-org-new)
type OrgKind = "clinic" | "organisation" | "independent_doctor";
function OrganisationsView({ api, t, lang }: { api: AdminApi; t: string; lang: Lang }) {
  const [ts, err, reload] = useLoad<TenantRow[]>(() => api.tenants(t), [t]);
  const { run, dialog, banner, here, orphan } = useAction(api, reload, lang);
  const [adding, setAdding] = useState(false);
  const [ask, setAsk] = useState<string | null>(null);
  const [x, setX] = useState({ kind: "clinic" as OrgKind, name: "", slug: "", parent_id: "" });
  const [runsIt, setRunsIt] = useState<"" | "yes" | "no">("");
  const [bad, setBad] = useState<Record<string, string>>({});
  const groups = (ts ?? []).filter((g) => g.kind === "organisation");
  const errOf = (k: string) => (bad[k] ? <span className="text-[14px] font-semibold text-[#800020]" data-field-error data-testid={`org-${k}-error`}>{bad[k]}</span> : null);
  const ring = (k: string) => (bad[k] ? "border-[#800020] ring-1 ring-[#800020]" : "");
  const kinds: [OrgKind, string][] = [["clinic", ax(lang, "Clinic")], ["organisation", ax(lang, "Group of clinics")], ["independent_doctor", ax(lang, "Solo doctor practice")]];
  const formRef = useReveal<HTMLFormElement>(adding ? 1 : null);
  return (
    <Section title={ta(lang, "organisations")} icon="book" testId="adm-orgs" right={<button type="button" className={bPrimary} aria-expanded={adding} onClick={() => setAdding((v) => !v)} data-testid="org-add"><DsIcon name="plus" size={20} /> {ax(lang, "Add")}</button>}>
      {banner}
      {orphan(ts ? [...ts.map((o) => `o:${o.id}`), "org-form"] : null)}
      {err ? <p className="m-0 text-danger" role="alert">{err}</p> : null}
      {adding ? (
        <form
          ref={formRef}
          tabIndex={-1}
          noValidate
          aria-label={ax(lang, "Add organisation")}
          className={`grid gap-3 ${ROWBOX} p-4 outline-none ${REVEAL_MARGIN}`}
          onSubmit={(e) => {
            e.preventDefault();
            const nb: Record<string, string> = {};
            if (!x.name.trim()) nb.name = ax(lang, "Enter a name.");
            if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(x.slug.trim())) nb.slug = ax(lang, "Small letters, numbers and dashes, for example my-clinic.");
            if (x.kind === "independent_doctor" && !runsIt) nb.solo = ax(lang, "Choose Yes or No.");
            setBad(nb);
            if (Object.keys(nb).length) return showFirstError(formRef.current);
            void run(async () => {
              await api.createTenant(t, { kind: x.kind, name: x.name.trim(), slug: x.slug.trim(), parent_id: x.kind === "clinic" && x.parent_id ? x.parent_id : null });
              setX({ ...x, name: "", slug: "" });
            }, x.kind === "independent_doctor" ? ax(lang, "Practice created with a free pilot plan. {help}", { help: pick(runsIt === "yes" ? SOLO_TEXT.yesHelp : SOLO_TEXT.noHelp, lang) }) : ax(lang, "Organisation created with a free pilot plan."), "org-form");
          }}
          data-testid="org-form"
        >
          <h3 className="m-0 text-[18px] font-bold">{ax(lang, "Add organisation")}</h3>
          <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
            {ax(lang, "Name")}
            <input className={`${input} ${ring("name")}`} aria-invalid={bad.name ? true : undefined} value={x.name} onChange={(e) => (setX({ ...x, name: e.target.value }), setBad((b) => ({ ...b, name: "" })))} data-testid="org-name" />
            {errOf("name")}
          </label>
          <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
            {ax(lang, "Short web name")}
            <input className={`${input} ${ring("slug")}`} aria-invalid={bad.slug ? true : undefined} value={x.slug} onChange={(e) => (setX({ ...x, slug: e.target.value.toLowerCase() }), setBad((b) => ({ ...b, slug: "" })))} placeholder="my-clinic" data-testid="org-slug" />
            {errOf("slug")}
          </label>
          <fieldset className="m-0 border-0 p-0" data-testid="org-kind">
            <legend className="mb-1.5 text-[14px] font-semibold text-[#38363a]">{ax(lang, "Kind")}</legend>
            <div className="flex flex-wrap gap-2">
              {kinds.map(([k, label]) => (
                <button key={k} type="button" aria-pressed={x.kind === k} onClick={() => setX({ ...x, kind: k })} className={`inline-flex min-h-11 items-center rounded-full border px-3.5 text-[14px] font-semibold ${x.kind === k ? "border-[#800020] bg-[#800020] text-white" : "border-[#d6cfd2] bg-white text-[#1f1f22] hover:border-[#800020]"} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#800020] focus-visible:ring-offset-2`} data-testid={`org-kind-${k}`}>
                  {label}
                </button>
              ))}
            </div>
          </fieldset>
          {x.kind === "clinic" && groups.length ? (
            <label className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
              {ax(lang, "Part of group")}
              <select className={input} value={x.parent_id} onChange={(e) => setX({ ...x, parent_id: e.target.value })} data-testid="org-parent">
                <option value="">{ax(lang, "None")}</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {x.kind === "independent_doctor" ? (
            <fieldset className="m-0 grid gap-1 border-0 p-0" data-testid="org-solo">
              <legend className="mb-1.5 text-[14px] font-semibold text-[#38363a]">{pick(SOLO_TEXT.question, lang)}</legend>
              <label className="flex min-h-11 items-center gap-2 text-[15px]"><input type="radio" name="solo" className="h-5 w-5 accent-[#800020]" checked={runsIt === "yes"} onChange={() => (setRunsIt("yes"), setBad((b) => ({ ...b, solo: "" })))} data-testid="org-solo-yes" /> {pick(SOLO_TEXT.yes, lang)}</label>
              <label className="flex min-h-11 items-center gap-2 text-[15px]"><input type="radio" name="solo" className="h-5 w-5 accent-[#800020]" checked={runsIt === "no"} onChange={() => (setRunsIt("no"), setBad((b) => ({ ...b, solo: "" })))} data-testid="org-solo-no" /> {pick(SOLO_TEXT.no, lang)}</label>
              {errOf("solo")}
              <p className="m-0 text-[14px] text-[#5f6166]" data-testid="org-solo-help">{runsIt ? pick(runsIt === "yes" ? SOLO_TEXT.yesHelp : SOLO_TEXT.noHelp, lang) : ax(lang, "Yes gives that doctor clinic admin too. Never automatic.")}</p>
            </fieldset>
          ) : null}
          <div className="flex flex-wrap gap-2.5">
            <button type="submit" className={BTN.primary} data-testid="org-create">
              {ax(lang, "Create organisation")}
            </button>
            <button type="button" className={BTN.ghost} onClick={() => setAdding(false)} data-testid="org-cancel">{ax(lang, "Cancel")}</button>
          </div>
          {here("org-form")}
        </form>
      ) : null}
      <ul className="m-0 grid list-none gap-2.5 p-0">
        {ts?.map((o) => (
          <li key={o.id} className={`flex flex-wrap items-center gap-3 ${ROWBOX}`} data-testid="org-row">
            <Avatar name={o.name} />
            <span className="grid min-w-0 flex-1 basis-48">
              <span className="text-[16px] font-semibold leading-snug">{o.name}</span>
              <span className="text-[14px] text-[#5f6166]">
                {axs(lang, KIND_NAME[o.kind]) ?? ax(lang, "Organisation")}
                {o.parent_name ? ax(lang, ", part of {name}", { name: o.parent_name }) : ""} · {o.plan ? (axs(lang, PLAN_NAME[o.plan]) ?? ax(lang, "Plan set")) : ax(lang, "No plan yet")} · {o.members === 1 ? ax(lang, "1 person") : ax(lang, "{n} people", { n: o.members })}, {o.doctors === 1 ? ax(lang, "1 doctor") : ax(lang, "{n} doctors", { n: o.doctors })}
              </span>
              <span className="mt-1 flex flex-wrap gap-1.5">
                <Chip tone={statusTone(o.status)}>{axs(lang, STATUS_NAME[o.status]) ?? o.status}</Chip>
                {o.is_synthetic ? <Chip tone="muted">{ax(lang, "Test data")}</Chip> : null}
              </span>
            </span>
            {o.status === "active" ? (
              <button type="button" className={bQuiet} aria-expanded={ask === o.id} onClick={() => setAsk(o.id)} data-testid="org-status">
                {ax(lang, "Pause")}
              </button>
            ) : (
              <button type="button" className={bQuiet} onClick={() => run(() => api.setTenantStatus(t, o.id, "active"), ax(lang, "{name} is active again.", { name: o.name }), `o:${o.id}`)} data-testid="org-status">
                {ax(lang, "Start again")}
              </button>
            )}
            {ask === o.id ? (
              <RowConfirm testId="org-status-confirm" text={ax(lang, "Pause {name}? Its staff cannot sign in to it until you start it again.", { name: o.name })} yes={ax(lang, "Yes, pause")} no={ax(lang, "Keep it")} yesId="org-status-yes" noId="org-status-no" onNo={() => setAsk(null)} onYes={() => (setAsk(null), void run(() => api.setTenantStatus(t, o.id, "suspended"), ax(lang, "{name} is paused. Its staff cannot sign in to it.", { name: o.name }), `o:${o.id}`))} />
            ) : null}
            {here(`o:${o.id}`) ? <div className="basis-full">{here(`o:${o.id}`)}</div> : null}
          </li>
        ))}
      </ul>
      {dialog}
    </Section>
  );
}

// ---------------------------------------------------------------- invitee view
/** `onCount` (M12 follow-up): how many invitations are waiting, once known (0 when the list fails), so
 * NoAccess shows the invitation first and the no-access notice only when nothing is waiting. */
export function MyInvitations({ api, onAccepted, lang = "en", onCount }: { api: AdminApi; onAccepted: (role: string) => void; lang?: Lang; onCount?: (n: number) => void }) {
  const [items, setItems] = useState<Awaited<ReturnType<AdminApi["myInvitations"]>> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api.myInvitations().then(
      (xs) => (setItems(xs), onCount?.(xs.length)),
      () => (setItems([]), onCount?.(0)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);
  if (!items?.length) return null;
  return (
    <section className={`${card} grid gap-2`} data-testid="my-invitations">
      <h2 className="text-[18px] font-semibold text-brand-600">{ax(lang, "Invitations for you")}</h2>
      {err ? <p className="text-danger" role="alert">{err}</p> : null}
      {items.map((i) => (
        <div key={i.id} className="flex flex-wrap items-center justify-between gap-2" data-testid="my-invite-row">
          <span>
            {ax(lang, "{clinic} invited you as {role}.", { clinic: i.tenant_name, role: axs(lang, ROLE_NAME[i.role] ?? i.role) })}
          </span>
          <button
            type="button"
            className={bPrimary}
            onClick={() =>
              api.acceptInvitation(i.id).then(() => onAccepted(i.role), (e) => setErr(errText(e)))
            }
            data-testid="my-invite-accept"
          >
            {ax(lang, "Accept")}
          </button>
        </div>
      ))}
    </section>
  );
}

// ---------------------------------------------------------------- router
/** P4.1: the M12 decision block (approve or reject, documents) on its own Applications page, while the server
 * has an application form on (it was inside Platform team before, owner decision 6). */
function AppDecisions({ api, t, lang }: { api: ApplicationsApi; t: string; lang: Lang }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    api.available().then((a) => live && setOn(a), () => undefined);
    return () => {
      live = false;
    };
  }, [api]);
  return on ? <Applications api={api} t={t} lang={lang} /> : null;
}

export function AdminSection({ api, tenant, tab, lang, roles, overview }: { api: AdminApi; tenant: string; tab: string; lang: Lang; roles: string[]; overview: Overview }) {
  const platform = overview.platform;
  switch (tab) {
    case "appointments":
      return <FrontDesk api={api} t={tenant} lang={lang} />;
    case "members":
      return <MembersView api={api} t={tenant} lang={lang} platform={platform} />;
    case "clinics":
      return (
        <>
          <ClinicsView api={api} t={tenant} lang={lang} canEdit={roles.includes("tenant_admin")} />
          {roles.includes("tenant_admin") ? <PlanFeatures api={api} t={tenant} lang={lang} canRequest /> : null}
        </>
      );
    case "doctors":
      return (
        <>
          {platform && roles.includes("platform_admin") && api.platform ? <PlatformListView key="p41-doctors" api={api.platform} t={tenant} kind="doctors" title={ta(lang, "allDoctors")} testId="p41-doctors" lang={lang} stepApi={api} canChange={platform && roles.includes("platform_admin")} /> : null}
          <DoctorsView api={api} t={tenant} lang={lang} roles={roles} platform={platform} />
        </>
      );
    case "schedules":
      return <SchedulesView api={api} t={tenant} lang={lang} />;
    case "billing":
      return <BillingView api={api} t={tenant} lang={lang} roles={roles} />;
    case "analytics":
      return <AnalyticsView api={api} t={tenant} lang={lang} showTitle={platform} />;
    case "audit":
      return <AuditView api={api} t={tenant} lang={lang} roles={roles} />;
    case "breakglass":
      return <EmergencyAccessView api={api} t={tenant} lang={lang} />;
    case "flags":
      return (
        <>
          <FlagsView api={api} t={tenant} lang={lang} />
          {platform && api.platform ? <ProviderStatus api={api.platform} t={tenant} lang={lang} /> : null}
          {/* P5.C: credits and pricing (platform admins on the HTTP API, only while the server has credits on) */}
          {platform && !api.offline && api.pricing ? <PricingAdmin api={api.pricing} t={tenant} lang={lang} stepApi={api} /> : null}
          {/* WS4 7.12, 7.13: plans, promo codes and credit changes for one person (same conditions) */}
          {platform && !api.offline && api.creditsAdmin ? (
            <CreditsAdmin
              api={api.creditsAdmin}
              t={tenant}
              lang={lang}
              stepApi={api}
              findPeople={
                api.platform && roles.includes("platform_admin")
                  ? async (q) => (await api.platform!.list(tenant, "accounts", { status: "active", q, sort: "name", limit: 10 })).items.map((r) => ({ id: r.id, email: "email" in r ? r.email : "" }))
                  : undefined
              }
            />
          ) : null}
        </>
      );
    case "accounts":
      return platform && api.platform ? (
        <>
          <RegistrationCard api={api.platform} t={tenant} stepApi={api} lang={lang} />
          {roles.includes("platform_admin") && !api.offline && api.testers ? <NamedTestersCard api={api.testers} t={tenant} stepApi={api} lang={lang} /> : null}
          <AccountsDirectory key="p41-accounts" api={api.platform} t={tenant} title={ta(lang, "accounts")} testId="p41-accounts" lang={lang} stepApi={api} canChange={platform && roles.includes("platform_admin")} retention={roles.includes("platform_admin")} />
        </>
      ) : null;
    case "applications":
      return platform ? (
        <>
          {api.platform ? <PlatformListView key="p41-applications" api={api.platform} t={tenant} kind="applications" title={ta(lang, "applications")} testId="p41-applications" lang={lang} stepApi={api} canChange={platform && roles.includes("platform_admin")} /> : null}
          {api.applications ? <AppDecisions api={api.applications} t={tenant} lang={lang} /> : null}
        </>
      ) : null;
    case "organisations":
      return (
        <>
          {api.platform ? <PlatformListView key="p41-clinics" api={api.platform} t={tenant} kind="clinics" title={ta(lang, "allOrganisations")} testId="p41-clinics" lang={lang} stepApi={api} canChange={platform && roles.includes("platform_admin")} /> : null}
          <OrganisationsView api={api} t={tenant} lang={lang} />
        </>
      );
    default:
      return null;
  }
}
