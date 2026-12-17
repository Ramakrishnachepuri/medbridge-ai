// M4 Clinic and Admin workspace screens: overview, front desk queue, members and invitations, clinics,
// doctor verification, schedules, plan and refunds, analytics, audit log, break-glass, feature flags and
// organisations. Every screen shows only what the caller's role allows; the database functions make
// the final decision (db/migrations/0013_clinic_admin_workspace.sql). No patient names anywhere here.
import { useCallback, useEffect, useState } from "react";
import { reveal, REVEAL_MARGIN, ResultLine, useRevealOnMount } from "../ui/reveal";
import { ax, axs } from "./adText";
import { bDanger, bPrimary, bQuiet, bSecondary, card, input } from "../clinical/brand";
import { StepUpDialog } from "../clinical/DoctorClinical";
import { Icon, type IconName } from "../clinical/Icon";
import { ApiError } from "../types";
import { actionText, AUDIT_KINDS, CHECK_NAME, FEATURE_NAME, KIND_NAME, type Lang, MODE_NAME, PLAN_NAME, REQUESTABLE, ROLE_NAME, SERVICE_NAME, STATUS_NAME, ta, WEEKDAY } from "./i18n";
import { fmtDay, fmtWhen } from "../shell/format";
import { SOLO_TEXT, pick, tip } from "../shell/i18n";
import { HelpTip, Steps } from "../shell/parts";
import type { ShellIconName } from "../shell/icons";
import { StatCard } from "../shell/ui";
import { has } from "./nav";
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
  type Doctor,
  type FeatureRequest,
  type Flag,
  type Flags,
  flagOptions,
  initials,
  INVITE_ROLES,
  type Members,
  newKey,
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

export function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  return (
    <span className="inline-flex shrink-0 items-center justify-center rounded-full bg-brand-600 font-semibold text-white" style={{ width: size, height: size, fontSize: size * 0.4 }} aria-hidden="true" data-testid="avatar">
      {initials(name)}
    </span>
  );
}

function Chip({ children, tone = "brand", testId }: { children: React.ReactNode; tone?: "brand" | "ok" | "warn" | "muted"; testId?: string }) {
  const cls = { brand: "border-brand-500 bg-brand-100 text-brand-600", ok: "border-[#2f6f4f] bg-[#eaf5ef] text-[#245a3f]", warn: "border-[#8a5a00] bg-[#fff4df] text-[#6b4600]", muted: "border-ink/20 bg-white text-muted" }[tone];
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[13px] font-semibold ${cls}`} data-testid={testId}>
      {children}
    </span>
  );
}

function Section({ title, icon, children, testId, right }: { title: string; icon: IconName; children: React.ReactNode; testId: string; right?: React.ReactNode }) {
  return (
    <section className={`${card} grid gap-3`} data-testid={testId}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-[18px] font-semibold text-brand-600">
          <Icon name={icon} /> {title}
        </h2>
        {right}
      </div>
      {children}
    </section>
  );
}

const statusTone = (s: string): "ok" | "warn" | "muted" | "brand" =>
  ["verified", "active", "checked_in", "completed", "captured", "processed", "reviewed", "accepted"].includes(s) ? "ok" : ["suspended", "rejected", "no_show", "cancelled_by_clinic", "revoked", "expired", "failed"].includes(s) ? "warn" : ["under_review", "awaiting_approval", "ended", "invited", "pending"].includes(s) ? "brand" : "muted";
/** Counts from 1 to 4 come back as "<5" (small numbers are hidden); shown in words. */
const countText = (c: Count | undefined, lang: Lang = "en") => (c === undefined ? "0" : c === "<5" ? ax(lang, "Fewer than 5") : String(c));

/**
 * Runs an action; asks for a fresh authenticator code when the server says so, then retries.
 * M10 Phase 1 (FUNC-17): the result is shown at the row or form pressed (`at`, rendered by `here(at)`)
 * or, without a key, in `banner`; either way it scrolls into view and takes focus (ui/reveal.tsx).
 */
function useAction(api: AdminApi, after: () => void, lang: Lang = "en") {
  const [res, setRes] = useState<{ ok: string | null; err: string | null; at?: string; seq: number }>({ ok: null, err: null, seq: 0 });
  const [retry, setRetry] = useState<null | { f: () => Promise<unknown>; done?: string; at?: string }>(null);
  const run = useCallback(
    async (f: () => Promise<unknown>, done?: string, at?: string) => {
      setRes((r) => ({ ok: null, err: null, at: r.at, seq: r.seq }));
      try {
        await f();
        setRes((r) => ({ ok: done ?? null, err: null, at, seq: r.seq + 1 }));
        after();
      } catch (e) {
        if (e instanceof ApiError && e.code === "step_up_required") setRetry({ f, done, at });
        else setRes((r) => ({ ok: null, err: errText(e), at, seq: r.seq + 1 }));
      }
    },
    [after],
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
  const line = <ResultLine ok={res.ok} err={res.err} seq={res.seq} okId="adm-ok" errId="adm-error" />;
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

// ---------------------------------------------------------------- overview
export function AdminOverview({ o, lang, onNav, queue = false }: { o: Overview; lang: Lang; onNav?: (tab: string) => void; queue?: boolean }) {
  // M10 Phase 1 (FUNC-21): "Appointments today" and "Checked in today" lead to today's queue below when it is shown
  const toQueue = queue ? () => reveal(document.querySelector<HTMLElement>("[data-testid=adm-queue]"), { block: "start" }) : undefined;
  const k = (label: string, value: number | string | null, icon: IconName, id: string, tab?: string, help?: string, go?: () => void) =>
    value === null ? null : <StatCard key={id} label={label} value={value} icon={SHELL_OF[icon] ?? "dashboard"} testId={`kpi-${id}`} onClick={go ?? (onNav && tab ? () => onNav(tab) : undefined)} help={help} lang={lang} />;
  return (
    <section className="grid gap-3" data-testid="adm-overview" aria-label={o.tenant.name}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="m-0 flex items-center gap-2 text-[18px] font-bold text-brand-600"><Icon name="dashboard" /> {o.tenant.name}</h2>
        {o.tenant.is_synthetic ? <Chip tone="muted">{ax(lang, "Made-up test data")}</Chip> : null}
      </div>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {o.platform ? null : k(ax(lang, "Appointments today"), o.appointments_today, "calendar", "today", undefined, undefined, toQueue)}
        {o.platform ? null : k(ax(lang, "Checked in today"), o.checked_in_today, "check", "checked-in", undefined, undefined, toQueue)}
        {k(o.platform ? ax(lang, "Doctors waiting for checks") : ax(lang, "Doctors waiting for MedBridge checks"), (o.doctors.under_review ?? 0) + (o.doctors.applied ?? 0), "shield", "doctors-review", "doctors", tip(lang, "doctorChecks"))}
        {k(ax(lang, "Verified doctors"), o.doctors.verified ?? 0, "stethoscope", "doctors-verified", "doctors")}
        {k(o.platform ? ax(lang, "Platform team") : ax(lang, "Active staff"), o.members, "users", "members", "members")}
        {k(ax(lang, "Invitations waiting"), o.open_invites, "bell", "invites", "members")}
        {o.platform ? null : k(ax(lang, "Clinics"), o.clinics, "clipboard", "clinics", "clinics")}
        {o.platform ? k(ax(lang, "Organisations"), o.tenants, "book", "tenants", "organisations") : null}
        {o.platform ? k(ax(lang, "Emergency requests waiting"), o.break_glass_waiting, "alert", "bg-waiting", "breakglass", tip(lang, "emergencyAccess")) : null}
        {o.platform ? k(ax(lang, "Emergency sessions to review"), o.break_glass_to_review, "alert", "bg-review", "breakglass") : null}
      </div>
    </section>
  );
}
/** The admin overview's icons in the shell set (M9 stat cards). */
const SHELL_OF: Partial<Record<IconName, ShellIconName>> = { calendar: "calendar", check: "check", shield: "shield", stethoscope: "stethoscope", users: "users", bell: "bell", clipboard: "clinic", book: "building", alert: "alert" };

// ---------------------------------------------------------------- front desk
export function FrontDesk({ api, t, lang }: { api: AdminApi; t: string; lang: Lang }) {
  const [day, setDay] = useState(todayIst());
  const [q, err, reload] = useLoad<Queue>(() => api.queue(t, day), [t, day]);
  const { run, dialog, banner } = useAction(api, reload, lang);
  const [confirming, setConfirming] = useState<string | null>(null);
  return (
    <Section
      title={ta(lang, "frontDesk")}
      icon="calendar"
      testId="adm-queue"
      right={
        <label className="flex flex-wrap items-center gap-2 text-[15px]">
          <span>{zoneLabel(q?.timezone ?? CLINIC_TZ) === "India time" ? ax(lang, "Day (India time)") : `${ax(lang, "Day")} (${zoneLabel(q?.timezone ?? CLINIC_TZ)})`}{day ? `: ${fmtDay(day)}` : ""}</span>
          <input type="date" className={`${input} w-auto`} value={day} onChange={(e) => setDay(e.target.value)} data-testid="queue-day" />
        </label>
      }
    >
      {banner}
      {err ? <p className="text-danger" role="alert">{err}</p> : null}
      {q && q.items.length === 0 ? <p className="m-0 text-muted" data-testid="queue-empty">{ax(lang, "No visits booked on this day. Open more times in Schedules so patients can book.")}</p> : null}
      <ul className="grid gap-2">
        {q?.items.map((a) => (
          <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-brand-200 p-3" data-testid="queue-row">
            <span className="flex min-w-0 items-center gap-3">
              <span className="flex h-12 min-w-14 items-center justify-center rounded-[10px] bg-brand-100 px-2 text-[17px] font-semibold text-brand-600" data-testid="queue-token">
                {a.token ?? "--"}
              </span>
              <span className="grid min-w-0">
                <span className="font-semibold">
                  {timeIst(a.starts_at, q.timezone)}, {a.doctor_name}
                </span>
                <span className="text-[14px] text-muted">
                  {axs(lang, MODE_NAME[a.mode]) ?? a.mode}, {a.kind === "follow_up" ? "follow-up" : "first visit"}
                </span>
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-2">
              <Chip tone={statusTone(a.status)} testId="queue-status">{axs(lang, STATUS_NAME[a.status]) ?? a.status}</Chip>
              {a.can_check_in ? (
                <button type="button" className={bPrimary} onClick={() => run(() => api.checkIn(t, a.id), ax(lang, "Checked in. Please give the token to the patient."))} data-testid="queue-checkin">
                  {ta(lang, "checkIn")}
                </button>
              ) : null}
              {a.can_no_show ? (
                <button type="button" className={bQuiet} onClick={() => run(() => api.setAppointmentStatus(t, a.id, "no_show"), ax(lang, "Marked as no-show."))} data-testid="queue-noshow">
                  {ta(lang, "noShow")}
                </button>
              ) : null}
              {a.can_cancel && confirming !== a.id ? (
                <button type="button" className={bDanger} onClick={() => setConfirming(a.id)} data-testid="queue-cancel">
                  {ta(lang, "cancel")}
                </button>
              ) : null}
              {confirming === a.id ? (
                <span className="flex flex-wrap items-center gap-2" data-testid="queue-cancel-confirm">
                  <span className="text-[14px]">{ax(lang, "The doctor's access for this appointment ends now, and the time opens again for booking.")}</span>
                  <button type="button" className={bDanger} onClick={() => (setConfirming(null), run(() => api.setAppointmentStatus(t, a.id, "cancelled_by_clinic"), ax(lang, "Cancelled. The doctor's access for this appointment has ended.")))} data-testid="queue-cancel-yes">
                    {ax(lang, "Yes, cancel")}
                  </button>
                  <button type="button" className={bQuiet} onClick={() => setConfirming(null)}>
                    {ax(lang, "Keep")}
                  </button>
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      {q && q.items.length ? <p className="m-0 flex items-center text-[14px] text-muted">{ax(lang, "The number on the left is the patient's token, given at check-in.")}<HelpTip text={ax(lang, "Call patients in token order. The token appears when you check the patient in.")} lang={lang} /></p> : null}
      {dialog}
    </Section>
  );
}

// ---------------------------------------------------------------- members
function MembersView({ api, t, lang, platform }: { api: AdminApi; t: string; lang: Lang; platform: boolean }) {
  const title = ta(lang, platform ? "team" : "members");
  const [m, err, reload] = useLoad<Members>(() => api.members(t), [t]);
  const { run, dialog, banner, here } = useAction(api, reload, lang);
  const roles = platform ? PLATFORM_INVITE_ROLES : INVITE_ROLES;
  // M10 Phase 1 (FUNC-17): Pause access and Withdraw invitation ask first, at the row; results show there
  const [ask, setAsk] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState(roles[0]);
  return (
    <Section title={title} icon="users" testId="adm-members">
      {banner}
      {err ? <p className="text-danger" role="alert">{err}</p> : null}
      <form
        className="grid gap-2 rounded-[12px] border border-brand-200 bg-brand-100/40 p-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await api.invite(t, email, role);
            setEmail("");
          }, ax(lang, "Invitation sent to {email}. They accept it after signing in with that email.", { email }), "invite-form");
        }}
      >
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "Email")}
          <input className={input} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.test" data-testid="invite-email" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "Role")}
          <select className={input} value={role} onChange={(e) => setRole(e.target.value)} data-testid="invite-role">
            {roles.map((r) => (
              <option key={r} value={r}>
                {axs(lang, ROLE_NAME[r]) ?? r}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={`${bPrimary} self-end`} data-testid="invite-send">
          {ta(lang, "invite")}
        </button>
        <div className="sm:col-span-3">{here("invite-form")}</div>
      </form>
      <ul className="grid gap-2">
        {m?.members.map((x) => (
          <li key={x.membership_id} className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-brand-200 p-3" data-testid="member-row">
            <span className="flex min-w-0 items-center gap-3">
              <Avatar name={x.display_name} />
              <span className="grid min-w-0">
                <span className="font-semibold">
                  {x.display_name} {x.is_me ? <span className="text-[13px] text-muted">(you)</span> : null}
                </span>
                <span className="truncate text-[14px] text-muted">{x.email}</span>
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-2">
              <Chip>{axs(lang, ROLE_NAME[x.role]) ?? x.role}</Chip>
              <Chip tone={x.mfa_on ? "ok" : "warn"}>{x.mfa_on ? ax(lang, "Sign-in set up") : ax(lang, "Needs to finish sign-in setup")}</Chip>
              {!x.mfa_on ? <HelpTip text={tip(lang, "signInSetup")} lang={lang} /> : null}
              <Chip tone={statusTone(x.status)}>{axs(lang, STATUS_NAME[x.status]) ?? x.status}</Chip>
              {!x.is_me ? (
                x.status === "active" ? (
                  <button type="button" className={bQuiet} aria-expanded={ask === `m:${x.membership_id}`} onClick={() => setAsk(`m:${x.membership_id}`)} data-testid="member-suspend">
                    {ta(lang, "suspend")}
                  </button>
                ) : (
                  <button type="button" className={bQuiet} onClick={() => run(() => api.setMemberStatus(t, x.membership_id, "active"), `${x.display_name} is active again.`, `m:${x.membership_id}`)} data-testid="member-reactivate">
                    {ta(lang, "reactivate")}
                  </button>
                )
              ) : null}
            </span>
            {ask === `m:${x.membership_id}` ? (
              <RowConfirm testId="member-suspend-confirm" text={ax(lang, "Pause access for {name}? They cannot sign in to this organisation until you turn it back on.", { name: x.display_name })} yes={ax(lang, "Yes, pause access")} no={ax(lang, "Keep access")} yesId="member-suspend-yes" noId="member-suspend-no" onNo={() => setAsk(null)} onYes={() => (setAsk(null), void run(() => api.setMemberStatus(t, x.membership_id, "suspended"), `${x.display_name} is suspended and has no access now.`, `m:${x.membership_id}`))} />
            ) : null}
            {here(`m:${x.membership_id}`) ? <div className="basis-full">{here(`m:${x.membership_id}`)}</div> : null}
          </li>
        ))}
      </ul>
      {m?.invitations.length ? (
        <>
          <h3 className="text-[16px] font-semibold">{ax(lang, "Invitations")}</h3>
          <ul className="grid gap-2">
            {m.invitations.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-dashed border-brand-200 p-3" data-testid="invite-row">
                <span className="grid">
                  <span className="font-semibold">{i.email}</span>
                  <span className="text-[14px] text-muted">
                    {axs(lang, ROLE_NAME[i.role] ?? i.role)}{ax(lang, ", open until {date}", { date: fmtDay(i.expires_at) })}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <Chip tone={statusTone(i.status)}>{axs(lang, STATUS_NAME[i.status]) ?? i.status}</Chip>
                  {i.status === "invited" ? (
                    <button type="button" className={bQuiet} aria-expanded={ask === `i:${i.id}`} onClick={() => setAsk(`i:${i.id}`)} data-testid="invite-revoke">
                      {ax(lang, "Withdraw")}
                    </button>
                  ) : null}
                </span>
                {ask === `i:${i.id}` ? (
                  <RowConfirm testId="invite-revoke-confirm" text={ax(lang, "Withdraw the invitation to {email}? The link in their email stops working.", { email: i.email })} yes={ax(lang, "Yes, withdraw")} no={ax(lang, "Keep it")} yesId="invite-revoke-yes" noId="invite-revoke-no" onNo={() => setAsk(null)} onYes={() => (setAsk(null), void run(() => api.revokeInvite(t, i.id), ax(lang, "Invitation withdrawn."), "invites"))} />
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {here("invites")}
      <p className="m-0 text-[14px] text-muted">{ax(lang, "Doctors, front desk and admins add an authenticator app the first time they sign in. You cannot change your own access. A doctor you invite gets the Doctor workspace only, never clinic admin.")}</p>
      {dialog}
    </Section>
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
          <li key={c.id} className="grid gap-1 rounded-[12px] border border-brand-200 p-3" data-testid="clinic-row">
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
      className={`grid gap-2 rounded-[12px] border-2 border-brand-200 p-3 outline-none ${REVEAL_MARGIN}`}
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ name: x.name, city: x.city, state_code: x.state_code.toUpperCase(), timezone: "Asia/Kolkata", opening_hours: x.opening_hours, default_fee_paise: x.fee === "" ? null : Math.round(Number(x.fee) * 100), modes: x.modes, front_desk_phone: x.front_desk_phone || null, token_prefix: x.token_prefix.toUpperCase() });
      }}
      data-testid="clinic-form"
    >
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "Name")}
          <input className={input} required value={x.name} onChange={(e) => setX({ ...x, name: e.target.value })} data-testid="clinic-name" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "City")}
          <input className={input} required value={x.city} onChange={(e) => setX({ ...x, city: e.target.value })} data-testid="clinic-city" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "State code")}
          <input className={input} required maxLength={2} value={x.state_code} onChange={(e) => setX({ ...x, state_code: e.target.value })} placeholder="TG" data-testid="clinic-state" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "Consultation fee (₹)")}
          <input className={input} inputMode="decimal" value={x.fee} onChange={(e) => setX({ ...x, fee: e.target.value })} data-testid="clinic-fee" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "Token prefix")}
          <input className={input} maxLength={3} value={x.token_prefix} onChange={(e) => setX({ ...x, token_prefix: e.target.value })} data-testid="clinic-token" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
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
                <input type="time" className={`${input} w-auto`} value={day(d)![0]} onChange={(e) => setDay(d, [e.target.value, day(d)![1]])} aria-label={`${axs(lang, WEEKDAY[d])} opens`} />
                <span>{ax(lang, "to")}</span>
                <input type="time" className={`${input} w-auto`} value={day(d)![1]} onChange={(e) => setDay(d, [day(d)![0], e.target.value])} aria-label={`${axs(lang, WEEKDAY[d])} closes`} />
              </>
            ) : (
              <span className="text-muted">{ax(lang, "Closed")}</span>
            )}
          </div>
        ))}
      </fieldset>
      <div className="flex gap-2">
        <button type="submit" className={bPrimary} data-testid="clinic-save">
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
  const [status, setStatus] = useState(platform ? "under_review" : "");
  const [ds, err, reload] = useLoad<Doctor[]>(() => api.doctors(t, status), [t, status]);
  const [open, setOpen] = useState<string | null>(null);
  const { run, dialog, banner, here, orphan } = useAction(api, reload, lang);
  const isAdmin = roles.includes("tenant_admin");
  // M10 Phase 1: a check, approval or profile change shows its result at the doctor it is about (CI #175:
  // "Doctor verified." went with the row when the reloaded Under review list no longer held that doctor)
  const runAt = (id: string): Run => (f, done) => run(f, done, `doc:${id}`);
  return (
    <Section title={ta(lang, "doctors")} icon="stethoscope" testId="adm-doctors">
      <div className="flex flex-wrap gap-1" role="group" aria-label={ax(lang, "Filter by status")}>
        {["", "applied", "under_review", "verified", "suspended", "rejected"].map((s) => (
          <button key={s || "all"} type="button" aria-pressed={status === s} className={`min-h-11 rounded-full border px-3 text-[14px] font-semibold ${status === s ? "border-brand-600 bg-brand-600 text-white" : "border-brand-200 bg-white"}`} onClick={() => setStatus(s)} data-testid={`doc-filter-${s || "all"}`}>
            {s ? axs(lang, STATUS_NAME[s]) : "All"}
          </button>
        ))}
      </div>
      {banner}
      {orphan(ds ? ds.map((d) => `doc:${d.id}`) : null)}
      {err ? <p className="text-danger" role="alert">{err}</p> : null}
      {ds && ds.length === 0 ? <p className="m-0 text-muted" data-testid="doctors-empty">{platform && status === "under_review" ? ax(lang, "No doctors are waiting for checks.") : ax(lang, "No doctors with this status.")}</p> : null}
      <ul className="grid gap-2">
        {ds?.map((d) => (
          <li key={d.id} className="grid gap-2 rounded-[12px] border border-brand-200 p-3" data-testid="doctor-row">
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

function ProfilePanel({ d, run, api, t, lang }: { d: Doctor; run: Run; api: AdminApi; t: string; lang: Lang }) {
  const [council, setCouncil] = useState(d.council ?? (d.is_synthetic ? "SYNTH" : ""));
  const [reg, setReg] = useState(d.registration_number ?? "");
  const [spec, setSpec] = useState(d.specialties.join(", "));
  const locked = d.status !== "applied";
  return (
    <form
      className="grid gap-2 rounded-[12px] bg-brand-100/40 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        const specialties = spec.split(",").map((s) => s.trim()).filter(Boolean);
        void run(() => api.saveDoctorProfile(t, d.id, locked ? { specialties } : { council, registration_number: reg, specialties }), ax(lang, "Doctor details saved."));
      }}
      data-testid="doctor-profile"
    >
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "Medical council")}
          <input className={input} value={council} disabled={locked} onChange={(e) => setCouncil(e.target.value)} data-testid="doctor-council" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "Registration number")}
          <input className={input} value={reg} disabled={locked} onChange={(e) => setReg(e.target.value)} data-testid="doctor-reg" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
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
  return (
    <div className="grid gap-3 rounded-[12px] bg-brand-100/40 p-3" data-testid="checks-panel">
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
                  <span className="text-[13px] text-muted">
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
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "Check")}
          <select className={input} value={kind} onChange={(e) => setKind(e.target.value)} data-testid="check-kind">
            {CHECK_KINDS.map((k) => (
              <option key={k} value={k}>
                {axs(lang, CHECK_NAME[k])}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "Result")}
          <select className={input} value={result} onChange={(e) => setResult(e.target.value)} data-testid="check-result">
            <option value="pass">{ax(lang, "Pass")}</option>
            <option value="fail">{ax(lang, "Fail")}</option>
            <option value="mismatch">{ax(lang, "Does not match")}</option>
          </select>
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "Source link (https)")}
          <input className={input} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" data-testid="check-url" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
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
        <input className={`${input} w-auto min-w-64 flex-1`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={ax(lang, "Reason (needed to suspend or reject)")} data-testid="doctor-reason" />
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
  const [f, setF] = useState({ doctor_id: "", weekday: 1, start_local: "09:00", end_local: "12:00", slot_minutes: 20, modes: ["video"], fee: "" });
  const [off, setOff] = useState({ on_date: "", reason: "Holiday", doctor_id: "" });
  const doctors = s?.doctors ?? [];
  return (
    <Section
      title={ta(lang, "schedules")}
      icon="calendar"
      testId="adm-schedules"
      right={
        <span className="flex flex-wrap items-center gap-2">
          <select className={`${input} w-auto`} value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} aria-label={ax(lang, "Weeks ahead")} data-testid="sched-weeks">
            {[1, 2, 4, 8].map((w) => (
              <option key={w} value={w}>
                Next {w} week{w > 1 ? "s" : ""}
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
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-[15px]">
          <thead>
            <tr className="text-muted">
              <th className="py-1">{ax(lang, "Doctor")}</th>
              <th>{ax(lang, "Day")}</th>
              <th>{ax(lang, "Time (India)")}</th>
              <th>{ax(lang, "Each visit")}</th>
              <th>{ax(lang, "Modes")}</th>
              <th>{ax(lang, "Fee")}</th>
            </tr>
          </thead>
          <tbody>
            {s?.schedules.map((x) => (
              <tr key={x.id} className="border-t border-brand-200" data-testid="sched-row">
                <td className="py-2">
                  {x.doctor_name} {x.doctor_status !== "verified" ? <Chip tone="warn">{axs(lang, STATUS_NAME[x.doctor_status])}</Chip> : null}
                </td>
                <td>{axs(lang, WEEKDAY[x.weekday])}</td>
                <td>
                  {x.start_local} to {x.end_local}
                </td>
                <td>{x.slot_minutes} min</td>
                <td>{x.modes.map((m) => axs(lang, MODE_NAME[m]) ?? m).join(", ")}</td>
                <td>{rupees(x.fee_paise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <form
        className="grid gap-2 rounded-[12px] border border-brand-200 p-3 sm:grid-cols-4"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => api.saveSchedule(t, { doctor_id: f.doctor_id || doctors[0]?.id || "", clinic_id: null, weekday: f.weekday, start_local: f.start_local, end_local: f.end_local, slot_minutes: f.slot_minutes, modes: f.modes, fee_paise: f.fee === "" ? null : Math.round(Number(f.fee) * 100), active: true }), ax(lang, "Session added."), "sched-form");
        }}
        data-testid="sched-form"
      >
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "Doctor")}
          <select className={input} value={f.doctor_id} onChange={(e) => setF({ ...f, doctor_id: e.target.value })} data-testid="sched-doctor">
            {doctors.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "Day")}
          <select className={input} value={f.weekday} onChange={(e) => setF({ ...f, weekday: Number(e.target.value) })} data-testid="sched-day">
            {[1, 2, 3, 4, 5, 6, 7].map((d) => (
              <option key={d} value={d}>
                {axs(lang, WEEKDAY[d])}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "From")}
          <input type="time" className={input} value={f.start_local} onChange={(e) => setF({ ...f, start_local: e.target.value })} data-testid="sched-start" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "To")}
          <input type="time" className={input} value={f.end_local} onChange={(e) => setF({ ...f, end_local: e.target.value })} data-testid="sched-end" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "Length of each visit")}
          <select className={input} value={f.slot_minutes} onChange={(e) => setF({ ...f, slot_minutes: Number(e.target.value) })}>
            {[10, 15, 20, 30, 45, 60].map((m) => (
              <option key={m} value={m}>
                {m} minutes
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          Fee (₹)
          <input className={input} inputMode="decimal" value={f.fee} onChange={(e) => setF({ ...f, fee: e.target.value })} />
        </label>
        <button type="submit" className={`${bSecondary} self-end sm:col-span-2`} data-testid="sched-add">
          {ax(lang, "Add video session")}
        </button>
        <div className="sm:col-span-4">{here("sched-form")}</div>
      </form>
      <h3 className="text-[16px] font-semibold">{ax(lang, "Days off")}</h3>
      <ul className="grid gap-1">
        {s?.exceptions.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 text-[15px]" data-testid="dayoff-row">
            <span>
              {fmtDay(x.on_date)}, {x.doctor_name ?? "whole clinic"}: {x.reason}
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
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "Date")}
          <input type="date" className={input} required value={off.on_date} onChange={(e) => setOff({ ...off, on_date: e.target.value })} data-testid="dayoff-date" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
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
        <label className="grid gap-1 text-[15px] font-semibold">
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
      {sub ? (
        <div className="grid gap-2 rounded-[12px] border border-brand-200 p-3" data-testid="plan-card">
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
      <h3 className="m-0 text-[16px] font-semibold">{ax(lang, "Payments received")}</h3>
      {ps && ps.length === 0 ? <p className="m-0 text-muted">{ax(lang, "No payments yet.")}</p> : null}
      <ul className="grid gap-2">
        {ps?.map((p) => (
          <li key={p.id} className="grid gap-2 rounded-[12px] border border-brand-200 p-3" data-testid="payment-row">
            <span className="flex flex-wrap items-center justify-between gap-2">
              <span className="grid">
                <span className="font-semibold">
                  {rupees(p.amount_paise)}, {p.doctor_name}
                </span>
                <span className="text-[13px] text-muted">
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
                <label className="grid gap-1 text-[15px] font-semibold">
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
          <span className="truncate">{axs(lang, STATUS_NAME[k]) ?? axs(lang, MODE_NAME[k]) ?? k}</span>
          <span className="h-3 rounded-full bg-brand-100">
            <span className="block h-3 rounded-full bg-brand-600" style={{ width: `${((typeof v === "number" ? v : 2) / max) * 100}%`, opacity: typeof v === "number" ? 1 : 0.4 }} />
          </span>
          <span className="text-right font-semibold" data-testid="bar-value">{countText(v, lang)}</span>
        </li>
      ))}
    </ul>
  );
}

function AnalyticsView({ api, t, lang }: { api: AdminApi; t: string; lang: Lang }) {
  const [days, setDays] = useState(30);
  const [a, err] = useLoad<Analytics>(() => api.analytics(t, days), [t, days]);
  return (
    <Section
      title={ta(lang, "analytics")}
      icon="activity"
      testId="adm-analytics"
      right={
        <select className={`${input} w-auto`} value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label={ax(lang, "Period")} data-testid="analytics-days">
          {[7, 30, 90, 365].map((d) => (
            <option key={d} value={d}>
              Last {d} days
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
  return (
    <Section title={ta(lang, "audit")} icon="shield" testId="adm-audit">
      <form
        className="grid gap-2 sm:grid-cols-5"
        onSubmit={(e) => {
          e.preventDefault();
          setApplied({ ...f });
        }}
      >
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "What kind")}
          <select className={input} value={f.action ?? ""} onChange={(e) => setF({ ...f, action: e.target.value })} data-testid="audit-action">
            {AUDIT_KINDS.map(([k, l]) => (
              <option key={k || "any"} value={k}>{l}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "Outcome")}
          <select className={input} value={f.outcome ?? ""} onChange={(e) => setF({ ...f, outcome: e.target.value })} data-testid="audit-outcome">
            <option value="">{ax(lang, "Any")}</option>
            <option value="success">{ax(lang, "Done")}</option>
            <option value="denied">{ax(lang, "Refused")}</option>
          </select>
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "From")}
          <input type="date" className={input} value={f.from ?? ""} onChange={(e) => setF({ ...f, from: e.target.value })} />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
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
              setDl(ax(lang, "Downloaded {n} entries.", { n: csv.trim().split("\n").length - 1 }));
            } catch (e) {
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
                setChain(r.ok === null ? (r.note ?? "") : r.ok ? ax(lang, "The log has not been changed ({n} entries checked).", { n: r.rows }) : ax(lang, "The log may have been changed: {problems}", { problems: r.problems.join("; ") }));
              } catch (e) {
                setChain(errText(e));
              }
            }}
            data-testid="audit-chain"
          >
            {ax(lang, "Check the log has not been changed")}
          </button>
        ) : null}
      </div>
      {dl ? <p className="text-[15px]" data-testid="audit-dl">{dl}</p> : null}
      {chain ? <p className="text-[15px]" data-testid="audit-chain-result">{chain}</p> : null}
      {err ? <p className="text-danger" role="alert">{err}</p> : null}
      {rows && rows.length === 0 ? <p className="m-0 text-muted" data-testid="audit-empty">{ax(lang, "Nothing recorded yet for the dates you picked.")}</p> : null}
      <ul className="m-0 grid list-none gap-1 p-0 text-[15px]">
        {rows?.map((r) => (
          <li key={r.id} className="flex flex-wrap items-start justify-between gap-2 border-t border-brand-200 py-2" data-testid="audit-row">
            <span className="min-w-0">
              <span className="font-semibold">{r.actor_name ?? "MedBridge"}</span>
              {r.actor_roles ? <span className="text-muted"> ({r.actor_roles.split(",").map((x) => axs(lang, ROLE_NAME[x]) ?? "staff").join(", ")})</span> : null} {actionText(r.action)}
              {r.patient_id ? <span className="text-muted">{ax(lang, ", about one patient")}</span> : null}
              <span className="block text-[13px] text-muted">{fmtWhen(r.occurred_at)}</span>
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
  const { run, dialog, banner } = useAction(api, reload, lang);
  const [pid, setPid] = useState("");
  const [reason, setReason] = useState("");
  const okPid = UUID_RE.test(pid.trim());
  const okReason = reason.trim().length >= 20;
  const step = !okPid ? 0 : !okReason ? 1 : 2;
  const ending = (id: string) => id.slice(-4);
  return (
    <Section title={ta(lang, "breakGlass")} icon="alert" testId="adm-breakglass">
      <p className="m-0 flex items-center text-[15px]">{ax(lang, "Urgent access to one patient's records, for at most 60 minutes, only after a second platform admin approves. Every record opened is recorded, and the patient is told after another admin reviews the session.")}<HelpTip text={tip(lang, "emergencyAccess")} lang={lang} /></p>
      {banner}
      {err ? <p className="m-0 text-danger" role="alert">{err}</p> : null}
      <form
        className="grid gap-3 rounded-[12px] border-2 border-[#8a5a00] bg-[#fffaf0] p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await api.requestBreakGlass(t, pid.trim(), reason.trim());
            setPid("");
            setReason("");
          }, ax(lang, "Request sent. A second platform admin must approve it before anyone can open the records."));
        }}
        data-testid="bg-form"
      >
        <h3 className="m-0 text-[17px] font-semibold">{ax(lang, "Ask for emergency access")}</h3>
        <Steps steps={[ax(lang, "Which patient"), ax(lang, "Why it is urgent"), ax(lang, "Send for approval")]} current={step} testId="bg-steps" />
        <label className="grid gap-1 text-[15px] font-semibold">
          <span className="flex items-center">{ax(lang, "1. Patient's record number")}<HelpTip text={tip(lang, "recordNumber")} lang={lang} /></span>
          <input className={input} required value={pid} onChange={(e) => setPid(e.target.value)} autoComplete="off" spellCheck={false} data-testid="bg-patient" />
          {pid && !okPid ? <span className="text-[14px] font-normal text-danger" data-testid="bg-patient-help">{ax(lang, "That does not look like a record number. It has 32 letters and numbers in five groups.")}</span> : null}
        </label>
        {okPid ? (
          <label className="grid gap-1 text-[15px] font-semibold">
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
      </form>
      <h3 className="m-0 text-[17px] font-semibold">{ax(lang, "Requests and sessions")}</h3>
      {bs && bs.length === 0 ? <p className="m-0 text-muted" data-testid="bg-empty">{ax(lang, "No emergency requests or sessions to review.")}</p> : null}
      <ul className="m-0 grid list-none gap-2 p-0">
        {bs?.map((b) => (
          <li key={b.id} className="grid gap-1 rounded-[12px] border border-brand-200 p-3" data-testid="bg-row">
            <span className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                {ax(lang, "{name} asked for one patient's records (record ending {ending})", { name: b.requester_name, ending: ending(b.patient_id) })}
              </span>
              <Chip tone={statusTone(b.state)} testId="bg-state">{axs(lang, STATUS_NAME[b.state]) ?? b.state}</Chip>
            </span>
            <span className="text-[14px] text-muted">
              {ax(lang, "Reason: \"{reason}\". Asked {when}.", { reason: b.reason, when: fmtWhen(b.created_at) })} {b.approver_name ? ax(lang, "Approved by {name}.", { name: b.approver_name }) : ""} {b.reads === 1 ? ax(lang, "1 record view recorded.") : ax(lang, "{n} record views recorded.", { n: b.reads })}
            </span>
            <span className="flex flex-wrap gap-2">
              {b.state === "awaiting_approval" && !b.mine ? (
                <button type="button" className={bPrimary} onClick={() => run(() => api.approveBreakGlass(t, b.id), ax(lang, "Approved for 60 minutes."))} data-testid="bg-approve">
                  {ax(lang, "Approve as second admin")}
                </button>
              ) : null}
              {b.state === "awaiting_approval" && b.mine ? <span className="text-[14px] text-muted">{ax(lang, "Waiting for another platform admin. You cannot approve your own request.")}</span> : null}
              {b.state === "active" ? (
                <button type="button" className={bQuiet} onClick={() => run(() => api.endBreakGlass(t, b.id), ax(lang, "Session ended."))} data-testid="bg-end">
                  {ax(lang, "End now")}
                </button>
              ) : null}
              {b.state === "ended" && !b.mine ? (
                <button type="button" className={bSecondary} onClick={() => run(() => api.reviewBreakGlass(t, b.id), ax(lang, "Reviewed. The patient can see this on their Privacy page."))} data-testid="bg-review">
                  {ax(lang, "Review and tell the patient")}
                </button>
              ) : null}
              {b.state === "ended" && b.mine ? <span className="text-[14px] text-muted">{ax(lang, "Another platform admin must review this session.")}</span> : null}
            </span>
          </li>
        ))}
      </ul>
      {dialog}
    </Section>
  );
}

// ---------------------------------------------------------------- platform settings (was feature flags)
const show = (v: unknown, lang: Lang = "en") => (v === null || v === undefined ? ax(lang, "Default") : typeof v === "boolean" ? (v ? ax(lang, "On") : ax(lang, "Off")) : (SERVICE_NAME[String(v)] ?? String(v)));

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
        {fl?.items.map((f) => (
          <FlagRow lang={lang} key={f.key} f={f} editable={Boolean(fl.editable)} onSet={(v) => run(() => api.setFlag(t, f.key, v), `${axs(lang, FEATURE_NAME[f.key]) ?? f.key} changed.`)} onClear={() => run(() => api.clearFlag(t, f.key), `${axs(lang, FEATURE_NAME[f.key]) ?? f.key} is back to its default.`)} />
        ))}
      </ul>
      <p className="m-0 text-[14px] text-muted">{ax(lang, "Live payments, messages and document seals can be chosen only on the main site. Every change asks for your authenticator code and is recorded in the activity log. The small grey names are for the MedBridge team.")}</p>
      <h3 className="m-0 text-[17px] font-semibold">{ax(lang, "Requests from clinics")}</h3>
      {reqs && reqs.length === 0 ? <p className="m-0 text-muted" data-testid="freq-empty">{ax(lang, "No clinic has asked for a change.")}</p> : null}
      <ul className="m-0 grid list-none gap-2 p-0">
        {reqs?.map((r) => (
          <li key={r.id} className="rounded-[12px] border border-brand-200 p-3 text-[15px]" data-testid="freq-row">
            <span className="font-semibold">{r.tenant_name}</span> {ax(lang, "{clinic} asks to turn {wanted} {feature}.", { clinic: "", wanted: axs(lang, String(r.wanted)), feature: axs(lang, FEATURE_NAME[r.key]) ?? r.key }).trim()} <span className="text-muted">{fmtWhen(r.requested_at)}</span>
            {r.note ? <span className="block text-muted">Note: "{r.note}"</span> : null}
          </li>
        ))}
      </ul>
      {dialog}
    </Section>
  );
}

function FlagRow({ f, editable, onSet, onClear, lang = "en" }: { f: Flag; editable: boolean; onSet: (v: boolean | string) => void; onClear: () => void; lang?: Lang }) {
  const opts = flagOptions(f);
  const [v, setV] = useState(String(f.effective ?? ""));
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-brand-200 p-3" data-testid="flag-row">
      <span className="grid min-w-0">
        <span className="font-semibold">{axs(lang, FEATURE_NAME[f.key]) ?? f.description}</span>
        <span className="break-words text-[13px] text-muted" data-tech="1">{f.key}: {f.description}</span>
      </span>
      <span className="flex flex-wrap items-center gap-2">
        <Chip testId="flag-effective">{show(f.effective, lang)}</Chip>
        {editable ? (
          opts ? (
            <>
              <select className={`${input} w-auto`} value={v} onChange={(e) => setV(e.target.value)} aria-label={`${axs(lang, FEATURE_NAME[f.key]) ?? f.key}: choose`} data-testid="flag-select">
                {opts.map((o) => (
                  <option key={o} value={o}>
                    {SERVICE_NAME[o] ?? o}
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
    <Section title={ta(lang, "features")} icon="sparkle" testId="plan-features" right={canRequest ? <button type="button" className={bSecondary} onClick={() => setOpen((o) => !o)} aria-expanded={open} data-testid="freq-open">{ta(lang, "requestChange")}</button> : null}>
      {banner}
      <ul className="m-0 grid list-none gap-1 p-0 text-[15px]">
        {sub?.features.map((f) => (
          <li key={f.key} className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-100 py-1" data-testid="plan-feature-row">
            <span>{axs(lang, FEATURE_NAME[f.key]) ?? ax(lang, "Feature")}</span>
            <Chip tone={f.enabled ? "ok" : "muted"}>{f.enabled ? (f.limit === null ? ax(lang, "Included") : ax(lang, "Up to {n}", { n: f.limit })) : ax(lang, "Not included")}</Chip>
          </li>
        ))}
        {settings.map((f) => (
          <li key={f.key} className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-100 py-1" data-testid="plan-setting-row">
            <span>{axs(lang, FEATURE_NAME[f.key]) ?? ax(lang, "Setting")}</span>
            <Chip tone={f.effective === true ? "ok" : "muted"} testId="plan-setting-state">{f.effective === true ? "On" : "Off"}</Chip>
          </li>
        ))}
      </ul>
      {open ? (
        <form
          className="grid gap-2 rounded-[12px] border border-brand-200 bg-brand-100/40 p-3 sm:grid-cols-2"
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
          <label className="grid gap-1 text-[15px] font-semibold">
            {ax(lang, "Feature")}
            <select className={input} value={key} onChange={(e) => setKey(e.target.value)} data-testid="freq-key">
              {REQUESTABLE.map((k) => <option key={k} value={k}>{axs(lang, FEATURE_NAME[k])}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-[15px] font-semibold">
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

// ---------------------------------------------------------------- organisations
function OrganisationsView({ api, t, lang }: { api: AdminApi; t: string; lang: Lang }) {
  const [ts, err, reload] = useLoad<TenantRow[]>(() => api.tenants(t), [t]);
  const { run, dialog, banner } = useAction(api, reload, lang);
  const [x, setX] = useState({ kind: "clinic" as "clinic" | "organisation" | "independent_doctor", name: "", slug: "", parent_id: "" });
  const [runsIt, setRunsIt] = useState<"" | "yes" | "no">("");
  const groups = (ts ?? []).filter((g) => g.kind === "organisation");
  return (
    <Section title={ta(lang, "organisations")} icon="book" testId="adm-orgs">
      {banner}
      {err ? <p className="text-danger" role="alert">{err}</p> : null}
      <ul className="grid gap-2">
        {ts?.map((o) => (
          <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-brand-200 p-3" data-testid="org-row">
            <span className="flex min-w-0 items-center gap-3">
              <Avatar name={o.name} />
              <span className="grid min-w-0">
                <span className="font-semibold">{o.name}</span>
                <span className="text-[14px] text-muted">
                  {axs(lang, KIND_NAME[o.kind]) ?? ax(lang, "Organisation")}
                  {o.parent_name ? `, part of ${o.parent_name}` : ""}. {o.plan ? (axs(lang, PLAN_NAME[o.plan]) ?? ax(lang, "Plan set")) : ax(lang, "No plan yet")}. {o.members} {o.members === 1 ? "person" : "people"}, {o.doctors} doctor{o.doctors === 1 ? "" : "s"}.
                </span>
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-2">
              {o.is_synthetic ? <Chip tone="muted">{ax(lang, "Test data")}</Chip> : null}
              <Chip tone={statusTone(o.status)}>{axs(lang, STATUS_NAME[o.status]) ?? o.status}</Chip>
              <button type="button" className={bQuiet} onClick={() => run(() => api.setTenantStatus(t, o.id, o.status === "active" ? "suspended" : "active"), o.status === "active" ? `${o.name} is paused. Its staff cannot sign in to it.` : `${o.name} is active again.`)} data-testid="org-status">
                {o.status === "active" ? ax(lang, "Pause") : ax(lang, "Start again")}
              </button>
            </span>
          </li>
        ))}
      </ul>
      <form
        className="grid gap-2 rounded-[12px] border border-brand-200 p-3 sm:grid-cols-4"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await api.createTenant(t, { kind: x.kind, name: x.name, slug: x.slug, parent_id: x.kind === "clinic" && x.parent_id ? x.parent_id : null });
            setX({ ...x, name: "", slug: "" });
          }, x.kind === "independent_doctor" ? ax(lang, "Practice created with a free pilot plan. {help}", { help: pick(runsIt === "yes" ? SOLO_TEXT.yesHelp : SOLO_TEXT.noHelp, lang) }) : ax(lang, "Organisation created with a free pilot plan."));
        }}
        data-testid="org-form"
      >
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "Kind")}
          <select className={input} value={x.kind} onChange={(e) => setX({ ...x, kind: e.target.value as typeof x.kind })} data-testid="org-kind">
            <option value="clinic">{ax(lang, "Clinic")}</option>
            <option value="organisation">{ax(lang, "Group of clinics")}</option>
            <option value="independent_doctor">{ax(lang, "Solo doctor practice")}</option>
          </select>
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "Name")}
          <input className={input} required value={x.name} onChange={(e) => setX({ ...x, name: e.target.value })} data-testid="org-name" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          {ax(lang, "Short web name")}
          <input className={input} required value={x.slug} onChange={(e) => setX({ ...x, slug: e.target.value.toLowerCase() })} placeholder="my-clinic" data-testid="org-slug" />
        </label>
        {x.kind === "clinic" ? (
          <label className="grid gap-1 text-[15px] font-semibold">
            {ax(lang, "Part of group")}
            <select className={input} value={x.parent_id} onChange={(e) => setX({ ...x, parent_id: e.target.value })}>
              <option value="">{ax(lang, "None")}</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span />
        )}
        {x.kind === "independent_doctor" ? (
          <fieldset className="grid gap-1 sm:col-span-4" data-testid="org-solo">
            <legend className="text-[15px] font-semibold">{pick(SOLO_TEXT.question, lang)}</legend>
            <label className="flex min-h-11 items-center gap-2"><input type="radio" name="solo" checked={runsIt === "yes"} onChange={() => setRunsIt("yes")} data-testid="org-solo-yes" /> {pick(SOLO_TEXT.yes, lang)}</label>
            <label className="flex min-h-11 items-center gap-2"><input type="radio" name="solo" checked={runsIt === "no"} onChange={() => setRunsIt("no")} data-testid="org-solo-no" /> {pick(SOLO_TEXT.no, lang)}</label>
            {runsIt ? <p className="m-0 text-[14px] text-muted" data-testid="org-solo-help">{pick(runsIt === "yes" ? SOLO_TEXT.yesHelp : SOLO_TEXT.noHelp, lang)}</p> : null}
          </fieldset>
        ) : null}
        <button type="submit" className={`${bPrimary} sm:col-span-4`} disabled={x.kind === "independent_doctor" && !runsIt} data-testid="org-create">
          {ax(lang, "Create organisation")}
        </button>
      </form>
      {dialog}
    </Section>
  );
}

// ---------------------------------------------------------------- invitee view
export function MyInvitations({ api, onAccepted, lang = "en" }: { api: AdminApi; onAccepted: () => void; lang?: Lang }) {
  const [items, setItems] = useState<Awaited<ReturnType<AdminApi["myInvitations"]>> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api.myInvitations().then(setItems, () => setItems([]));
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
              api.acceptInvitation(i.id).then(onAccepted, (e) => setErr(errText(e)))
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
      return <DoctorsView api={api} t={tenant} lang={lang} roles={roles} platform={platform} />;
    case "schedules":
      return <SchedulesView api={api} t={tenant} lang={lang} />;
    case "billing":
      return <BillingView api={api} t={tenant} lang={lang} roles={roles} />;
    case "analytics":
      return <AnalyticsView api={api} t={tenant} lang={lang} />;
    case "audit":
      return <AuditView api={api} t={tenant} lang={lang} roles={roles} />;
    case "breakglass":
      return <EmergencyAccessView api={api} t={tenant} lang={lang} />;
    case "flags":
      return <FlagsView api={api} t={tenant} lang={lang} />;
    case "organisations":
      return <OrganisationsView api={api} t={tenant} lang={lang} />;
    default:
      return null;
  }
}
