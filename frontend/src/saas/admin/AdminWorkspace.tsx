// M4 Clinic and Admin workspace screens: overview, front desk queue, members and invitations, clinics,
// doctor verification, schedules, plan and refunds, analytics, audit log, break-glass, feature flags and
// organisations. Every screen shows only what the caller's role allows; the database functions make
// the final decision (db/migrations/0013_clinic_admin_workspace.sql). No patient names anywhere here.
import { useCallback, useEffect, useState } from "react";
import { bDanger, bPrimary, bQuiet, bSecondary, card, input } from "../clinical/brand";
import { StepUpDialog } from "../clinical/DoctorClinical";
import { Icon, type IconName } from "../clinical/Icon";
import { ApiError } from "../types";
import { CHECK_NAME, type Lang, MODE_NAME, ROLE_NAME, STATUS_NAME, ta, WEEKDAY } from "./i18n";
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
const countText = (c: Count | undefined) => (c === undefined ? "0" : String(c));

/** Runs an action; asks for a fresh authenticator code when the server says so, then retries. */
function useAction(api: AdminApi, after: () => void) {
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [retry, setRetry] = useState<null | { f: () => Promise<unknown>; done?: string }>(null);
  const run = useCallback(
    async (f: () => Promise<unknown>, done?: string) => {
      setErr(null);
      setOk(null);
      try {
        await f();
        if (done) setOk(done);
        after();
      } catch (e) {
        if (e instanceof ApiError && e.code === "step_up_required") setRetry({ f, done });
        else setErr(errText(e));
      }
    },
    [after],
  );
  const dialog = retry ? (
    <StepUpDialog
      api={api}
      onCancel={() => setRetry(null)}
      onDone={() => {
        const r = retry;
        setRetry(null);
        void run(r.f, r.done ?? "Done.");
      }}
    />
  ) : null;
  const banner = (
    <>
      {err ? (
        <p className="rounded-[10px] bg-danger-soft p-2 text-[15px] text-danger" role="alert" data-testid="adm-error">
          {err}
        </p>
      ) : null}
      {ok ? (
        <p className="rounded-[10px] bg-[#eaf5ef] p-2 text-[15px] text-[#245a3f]" role="status" data-testid="adm-ok">
          {ok}
        </p>
      ) : null}
    </>
  );
  return { run, dialog, banner };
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
export function AdminOverview({ o, lang }: { o: Overview; lang: Lang }) {
  const k = (label: string, value: number | string | null, icon: IconName, id: string) =>
    value === null ? null : (
      <div className="flex items-center gap-3 rounded-[14px] border border-brand-200 bg-white p-3" data-testid={`kpi-${id}`}>
        <span className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-brand-100 text-brand-600">
          <Icon name={icon} />
        </span>
        <span className="grid leading-tight">
          <span className="text-[22px] font-semibold text-ink">{value}</span>
          <span className="text-[14px] text-muted">{label}</span>
        </span>
      </div>
    );
  return (
    <Section title={`${ta(lang, "overview")}: ${o.tenant.name}`} icon="dashboard" testId="adm-overview" right={o.tenant.is_synthetic ? <Chip tone="muted">Synthetic data</Chip> : null}>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {k("Active staff", o.members, "users", "members")}
        {k("Open invitations", o.open_invites, "bell", "invites")}
        {o.platform ? null : k("Clinics", o.clinics, "clipboard", "clinics")}
        {k("Verified doctors", o.doctors.verified ?? 0, "stethoscope", "doctors-verified")}
        {k("Doctors under review", (o.doctors.under_review ?? 0) + (o.doctors.applied ?? 0), "shield", "doctors-review")}
        {o.platform ? null : k("Appointments today", o.appointments_today, "calendar", "today")}
        {o.platform ? null : k("Checked in today", o.checked_in_today, "check", "checked-in")}
        {o.platform ? k("Organisations", o.tenants, "book", "tenants") : null}
        {o.platform ? k("Break-glass waiting", o.break_glass_waiting, "alert", "bg-waiting") : null}
        {o.platform ? k("Break-glass to review", o.break_glass_to_review, "alert", "bg-review") : null}
      </div>
      <p className="text-[14px] text-muted">{ta(lang, "noPatientData")}</p>
    </Section>
  );
}

// ---------------------------------------------------------------- front desk
function FrontDesk({ api, t, lang }: { api: AdminApi; t: string; lang: Lang }) {
  const [day, setDay] = useState(todayIst());
  const [q, err, reload] = useLoad<Queue>(() => api.queue(t, day), [t, day]);
  const { run, dialog, banner } = useAction(api, reload);
  const [confirming, setConfirming] = useState<string | null>(null);
  return (
    <Section
      title={ta(lang, "frontDesk")}
      icon="calendar"
      testId="adm-queue"
      right={
        <label className="flex items-center gap-2 text-[15px]">
          Day (India time)
          <input type="date" className={`${input} w-auto`} value={day} onChange={(e) => setDay(e.target.value)} data-testid="queue-day" />
        </label>
      }
    >
      {banner}
      {err ? <p className="text-danger" role="alert">{err}</p> : null}
      {q && q.items.length === 0 ? <p data-testid="queue-empty">No appointments on this day.</p> : null}
      <ul className="grid gap-2">
        {q?.items.map((a) => (
          <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-brand-200 p-3" data-testid="queue-row">
            <span className="flex min-w-0 items-center gap-3">
              <span className="flex h-12 min-w-14 items-center justify-center rounded-[10px] bg-brand-100 px-2 text-[17px] font-semibold text-brand-600" data-testid="queue-token">
                {a.token ?? "--"}
              </span>
              <span className="grid min-w-0">
                <span className="font-semibold">
                  {timeIst(a.starts_at)}, {a.doctor_name}
                </span>
                <span className="text-[14px] text-muted">
                  {MODE_NAME[a.mode] ?? a.mode}, {a.kind === "follow_up" ? "follow-up" : "first visit"}
                </span>
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-2">
              <Chip tone={statusTone(a.status)} testId="queue-status">{STATUS_NAME[a.status] ?? a.status}</Chip>
              {a.can_check_in ? (
                <button type="button" className={bPrimary} onClick={() => run(() => api.checkIn(t, a.id), "Checked in. Please give the token to the patient.")} data-testid="queue-checkin">
                  {ta(lang, "checkIn")}
                </button>
              ) : null}
              {a.can_no_show ? (
                <button type="button" className={bQuiet} onClick={() => run(() => api.setAppointmentStatus(t, a.id, "no_show"), "Marked as no-show.")} data-testid="queue-noshow">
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
                  <span className="text-[14px]">The doctor's access for this appointment ends now, and the time opens again for booking.</span>
                  <button type="button" className={bDanger} onClick={() => (setConfirming(null), run(() => api.setAppointmentStatus(t, a.id, "cancelled_by_clinic"), "Cancelled. The doctor's access for this appointment has ended."))} data-testid="queue-cancel-yes">
                    Yes, cancel
                  </button>
                  <button type="button" className={bQuiet} onClick={() => setConfirming(null)}>
                    Keep
                  </button>
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-[14px] text-muted">{ta(lang, "noPatientData")} The token is for calling patients in order.</p>
      {dialog}
    </Section>
  );
}

// ---------------------------------------------------------------- members
function MembersView({ api, t, lang, platform }: { api: AdminApi; t: string; lang: Lang; platform: boolean }) {
  const [m, err, reload] = useLoad<Members>(() => api.members(t), [t]);
  const { run, dialog, banner } = useAction(api, reload);
  const roles = platform ? PLATFORM_INVITE_ROLES : INVITE_ROLES;
  const [email, setEmail] = useState("");
  const [role, setRole] = useState(roles[0]);
  return (
    <Section title={ta(lang, "members")} icon="users" testId="adm-members">
      {banner}
      {err ? <p className="text-danger" role="alert">{err}</p> : null}
      <form
        className="grid gap-2 rounded-[12px] border border-brand-200 bg-brand-100/40 p-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await api.invite(t, email, role);
            setEmail("");
          }, `Invitation sent to ${email}. They accept it after signing in with that email.`);
        }}
      >
        <label className="grid gap-1 text-[15px] font-semibold">
          Email
          <input className={input} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.test" data-testid="invite-email" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          Role
          <select className={input} value={role} onChange={(e) => setRole(e.target.value)} data-testid="invite-role">
            {roles.map((r) => (
              <option key={r} value={r}>
                {ROLE_NAME[r] ?? r}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={`${bPrimary} self-end`} data-testid="invite-send">
          {ta(lang, "invite")}
        </button>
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
              <Chip>{ROLE_NAME[x.role] ?? x.role}</Chip>
              <Chip tone={x.mfa_on ? "ok" : "warn"}>{x.mfa_on ? "Authenticator on" : "Authenticator not set up"}</Chip>
              <Chip tone={statusTone(x.status)}>{STATUS_NAME[x.status] ?? x.status}</Chip>
              {!x.is_me ? (
                x.status === "active" ? (
                  <button type="button" className={bQuiet} onClick={() => run(() => api.setMemberStatus(t, x.membership_id, "suspended"), `${x.display_name} is suspended and has no access now.`)} data-testid="member-suspend">
                    {ta(lang, "suspend")}
                  </button>
                ) : (
                  <button type="button" className={bQuiet} onClick={() => run(() => api.setMemberStatus(t, x.membership_id, "active"), `${x.display_name} is active again.`)} data-testid="member-reactivate">
                    {ta(lang, "reactivate")}
                  </button>
                )
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      {m?.invitations.length ? (
        <>
          <h3 className="text-[16px] font-semibold">Invitations</h3>
          <ul className="grid gap-2">
            {m.invitations.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-dashed border-brand-200 p-3" data-testid="invite-row">
                <span className="grid">
                  <span className="font-semibold">{i.email}</span>
                  <span className="text-[14px] text-muted">
                    {ROLE_NAME[i.role] ?? i.role}, open until {new Date(i.expires_at).toLocaleDateString("en-IN")}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <Chip tone={statusTone(i.status)}>{STATUS_NAME[i.status] ?? i.status}</Chip>
                  {i.status === "invited" ? (
                    <button type="button" className={bQuiet} onClick={() => run(() => api.revokeInvite(t, i.id), "Invitation withdrawn.")} data-testid="invite-revoke">
                      Withdraw
                    </button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <p className="text-[14px] text-muted">Doctors, front desk and admins must set up an authenticator app before they can open their workspace. You cannot change your own access.</p>
      {dialog}
    </Section>
  );
}

// ---------------------------------------------------------------- clinics
function ClinicsView({ api, t, lang, canEdit }: { api: AdminApi; t: string; lang: Lang; canEdit: boolean }) {
  const [cs, err, reload] = useLoad<Clinic[]>(() => api.clinics(t), [t]);
  const { run, dialog, banner } = useAction(api, reload);
  const [edit, setEdit] = useState<Clinic | null>(null);
  return (
    <Section title={ta(lang, "clinics")} icon="clipboard" testId="adm-clinics" right={canEdit ? <button type="button" className={bSecondary} onClick={() => setEdit({ id: "", name: "", city: "", state_code: "", timezone: "Asia/Kolkata", status: "active", opening_hours: {}, default_fee_paise: null, modes: ["video"], front_desk_phone: null, token_prefix: "A", doctors: [] })} data-testid="clinic-new">Add clinic</button> : null}>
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
                  Edit
                </button>
              ) : null}
            </span>
            <span className="text-[14px] text-muted">
              Fee {rupees(c.default_fee_paise)}. {c.modes.map((m) => MODE_NAME[m] ?? m).join(", ")}. Token prefix {c.token_prefix}. Doctors: {c.doctors.map((d) => d.name).join(", ") || "none yet"}.
            </span>
            <span className="text-[14px] text-muted">
              Hours:{" "}
              {Object.keys(c.opening_hours).length
                ? Object.entries(c.opening_hours)
                    .sort()
                    .map(([d, [a, b]]) => `${WEEKDAY[Number(d)]} ${a} to ${b}`)
                    .join(", ")
                : "not set"}
            </span>
          </li>
        ))}
      </ul>
      {edit ? (
        <ClinicForm
          c={edit}
          onCancel={() => setEdit(null)}
          onSave={(x) =>
            run(async () => {
              await api.saveClinic(t, x, edit.id || undefined);
              setEdit(null);
            }, "Clinic saved.")
          }
        />
      ) : null}
      {dialog}
    </Section>
  );
}

function ClinicForm({ c, onSave, onCancel }: { c: Clinic; onSave: (x: Omit<Clinic, "id" | "status" | "doctors">) => void; onCancel: () => void }) {
  const [x, setX] = useState({ ...c, fee: c.default_fee_paise === null ? "" : String(c.default_fee_paise / 100) });
  const day = (d: number) => x.opening_hours[String(d)];
  const setDay = (d: number, v: [string, string] | null) => {
    const h = { ...x.opening_hours };
    if (v) h[String(d)] = v;
    else delete h[String(d)];
    setX({ ...x, opening_hours: h });
  };
  return (
    <form
      className="grid gap-2 rounded-[12px] border-2 border-brand-200 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ name: x.name, city: x.city, state_code: x.state_code.toUpperCase(), timezone: "Asia/Kolkata", opening_hours: x.opening_hours, default_fee_paise: x.fee === "" ? null : Math.round(Number(x.fee) * 100), modes: x.modes, front_desk_phone: x.front_desk_phone || null, token_prefix: x.token_prefix.toUpperCase() });
      }}
      data-testid="clinic-form"
    >
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="grid gap-1 text-[15px] font-semibold">
          Name
          <input className={input} required value={x.name} onChange={(e) => setX({ ...x, name: e.target.value })} data-testid="clinic-name" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          City
          <input className={input} required value={x.city} onChange={(e) => setX({ ...x, city: e.target.value })} data-testid="clinic-city" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          State code
          <input className={input} required maxLength={2} value={x.state_code} onChange={(e) => setX({ ...x, state_code: e.target.value })} placeholder="TG" data-testid="clinic-state" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          Consultation fee (₹)
          <input className={input} inputMode="decimal" value={x.fee} onChange={(e) => setX({ ...x, fee: e.target.value })} data-testid="clinic-fee" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          Token prefix
          <input className={input} maxLength={3} value={x.token_prefix} onChange={(e) => setX({ ...x, token_prefix: e.target.value })} data-testid="clinic-token" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          Front desk phone
          <input className={input} value={x.front_desk_phone ?? ""} onChange={(e) => setX({ ...x, front_desk_phone: e.target.value })} placeholder="+91..." />
        </label>
      </div>
      <fieldset className="flex flex-wrap gap-3 text-[15px]">
        <legend className="font-semibold">Consultation modes</legend>
        {Object.entries(MODE_NAME).map(([m, label]) => (
          <label key={m} className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={x.modes.includes(m)} onChange={(e) => setX({ ...x, modes: e.target.checked ? [...x.modes, m] : x.modes.filter((y) => y !== m) })} />
            {label}
          </label>
        ))}
      </fieldset>
      <fieldset className="grid gap-1 text-[15px]">
        <legend className="font-semibold">Opening hours (India time)</legend>
        {[1, 2, 3, 4, 5, 6, 7].map((d) => (
          <div key={d} className="flex flex-wrap items-center gap-2">
            <label className="flex min-h-11 w-24 items-center gap-2">
              <input type="checkbox" checked={Boolean(day(d))} onChange={(e) => setDay(d, e.target.checked ? ["09:00", "17:00"] : null)} />
              {WEEKDAY[d]}
            </label>
            {day(d) ? (
              <>
                <input type="time" className={`${input} w-auto`} value={day(d)![0]} onChange={(e) => setDay(d, [e.target.value, day(d)![1]])} aria-label={`${WEEKDAY[d]} opens`} />
                <span>to</span>
                <input type="time" className={`${input} w-auto`} value={day(d)![1]} onChange={(e) => setDay(d, [day(d)![0], e.target.value])} aria-label={`${WEEKDAY[d]} closes`} />
              </>
            ) : (
              <span className="text-muted">Closed</span>
            )}
          </div>
        ))}
      </fieldset>
      <div className="flex gap-2">
        <button type="submit" className={bPrimary} data-testid="clinic-save">
          Save
        </button>
        <button type="button" className={bQuiet} onClick={onCancel}>
          Cancel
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
  const { run, dialog, banner } = useAction(api, reload);
  const isAdmin = roles.includes("tenant_admin");
  return (
    <Section title={ta(lang, "doctors")} icon="stethoscope" testId="adm-doctors">
      <div className="flex flex-wrap gap-1" role="group" aria-label="Filter by status">
        {["", "applied", "under_review", "verified", "suspended", "rejected"].map((s) => (
          <button key={s || "all"} type="button" aria-pressed={status === s} className={`min-h-11 rounded-full border px-3 text-[14px] font-semibold ${status === s ? "border-brand-600 bg-brand-600 text-white" : "border-brand-200 bg-white"}`} onClick={() => setStatus(s)} data-testid={`doc-filter-${s || "all"}`}>
            {s ? STATUS_NAME[s] : "All"}
          </button>
        ))}
      </div>
      {banner}
      {err ? <p className="text-danger" role="alert">{err}</p> : null}
      {ds && ds.length === 0 ? <p>No doctors with this status.</p> : null}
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
                    {d.council && d.registration_number ? `${d.council} ${d.registration_number}` : "Registration not added yet"}
                    {d.specialties.length ? `. ${d.specialties.join(", ")}` : ""}
                  </span>
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-2">
                <Chip tone={statusTone(d.status)} testId="doctor-status">{STATUS_NAME[d.status] ?? d.status}</Chip>
                <Chip tone="muted" testId="doctor-checks">
                  Checks {d.checks_passed} of {d.checks_required}
                </Chip>
                {platform || isAdmin ? (
                  <button type="button" className={bQuiet} onClick={() => setOpen(open === d.id ? null : d.id)} data-testid="doctor-open">
                    {open === d.id ? "Close" : platform ? "Review" : "Open"}
                  </button>
                ) : null}
              </span>
            </span>
            {open === d.id ? (
              platform ? (
                <VerifyPanel api={api} t={t} d={d} run={run} />
              ) : (
                <ProfilePanel d={d} run={run} api={api} t={t} lang={lang} />
              )
            ) : null}
          </li>
        ))}
      </ul>
      <p className="text-[14px] text-muted">A doctor sees patients only after two different RSPRS AI platform admins have checked and verified the registration. Registration facts are never filled in for a doctor.</p>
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
        void run(() => api.saveDoctorProfile(t, d.id, locked ? { specialties } : { council, registration_number: reg, specialties }), "Doctor details saved.");
      }}
      data-testid="doctor-profile"
    >
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="grid gap-1 text-[15px] font-semibold">
          Medical council
          <input className={input} value={council} disabled={locked} onChange={(e) => setCouncil(e.target.value)} data-testid="doctor-council" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          Registration number
          <input className={input} value={reg} disabled={locked} onChange={(e) => setReg(e.target.value)} data-testid="doctor-reg" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          Specialties (comma separated)
          <input className={input} value={spec} onChange={(e) => setSpec(e.target.value)} data-testid="doctor-spec" />
        </label>
      </div>
      {d.is_synthetic ? <p className="text-[14px] text-muted">Synthetic organisation: the council is SYNTH and the number is made up. Never enter a real doctor's registration here.</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={bPrimary} data-testid="doctor-save">
          {ta(lang, "save")}
        </button>
        {d.status === "applied" ? (
          <button type="button" className={bSecondary} onClick={() => run(() => api.submitDoctor(t, d.id), "Sent to RSPRS AI for verification.")} data-testid="doctor-submit">
            {ta(lang, "sendReview")}
          </button>
        ) : null}
      </div>
    </form>
  );
}

function VerifyPanel({ api, t, d, run }: { api: AdminApi; t: string; d: Doctor; run: Run }) {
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
              <span>{CHECK_NAME[k] ?? k}</span>
              <span className="flex flex-wrap items-center gap-2">
                {x ? <Chip tone={x.result === "pass" ? "ok" : "warn"}>{x.result}</Chip> : <Chip tone="muted">pending</Chip>}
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
          void act(() => api.recordCheck(t, d.id, kind, result, url || null, note || null), "Check recorded.");
        }}
      >
        <label className="grid gap-1 text-[15px] font-semibold">
          Check
          <select className={input} value={kind} onChange={(e) => setKind(e.target.value)} data-testid="check-kind">
            {CHECK_KINDS.map((k) => (
              <option key={k} value={k}>
                {CHECK_NAME[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          Result
          <select className={input} value={result} onChange={(e) => setResult(e.target.value)} data-testid="check-result">
            <option value="pass">Pass</option>
            <option value="fail">Fail</option>
            <option value="mismatch">Does not match</option>
          </select>
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          Source link (https)
          <input className={input} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" data-testid="check-url" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          Note
          <input className={input} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} data-testid="check-note" />
        </label>
        <button type="submit" className={`${bSecondary} sm:col-span-2`} data-testid="check-save">
          Record check
        </button>
      </form>
      <div className="flex flex-wrap items-center gap-2">
        {d.status === "under_review" ? (
          <button type="button" className={bPrimary} disabled={!c?.checks.length} onClick={() => act(() => api.verifyDoctor(t, d.id), "Doctor verified.")} data-testid="doctor-verify">
            <Icon name="shield" /> Verify as second reviewer
          </button>
        ) : null}
        <input className={`${input} w-auto min-w-64 flex-1`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (needed to suspend or reject)" data-testid="doctor-reason" />
        {d.status === "verified" ? (
          <button type="button" className={bDanger} onClick={() => act(() => api.setDoctorStatus(t, d.id, "suspended", reason), "Doctor suspended.")} data-testid="doctor-suspend">
            Suspend
          </button>
        ) : null}
        {["applied", "under_review"].includes(d.status) ? (
          <button type="button" className={bDanger} onClick={() => act(() => api.setDoctorStatus(t, d.id, "rejected", reason), "Application rejected.")} data-testid="doctor-reject">
            Reject
          </button>
        ) : null}
      </div>
      <p className="text-[14px] text-muted">Whoever recorded a check cannot also be its second reviewer. Verifying, suspending and rejecting ask for your authenticator code again.</p>
    </div>
  );
}

// ---------------------------------------------------------------- schedules
function SchedulesView({ api, t, lang }: { api: AdminApi; t: string; lang: Lang }) {
  const [s, err, reload] = useLoad<Schedules>(() => api.schedules(t), [t]);
  const { run, dialog, banner } = useAction(api, reload);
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
          <select className={`${input} w-auto`} value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} aria-label="Weeks ahead" data-testid="sched-weeks">
            {[1, 2, 4, 8].map((w) => (
              <option key={w} value={w}>
                {w} week{w > 1 ? "s" : ""}
              </option>
            ))}
          </select>
          <button type="button" className={bPrimary} onClick={() => run(async () => {
            const r = await api.generateSlots(t, weeks);
            if (r.skipped_doctors.length) throw new Error(`${r.created} new slots. Not opened for ${r.skipped_doctors.join(", ")}: not verified yet.`);
            return r;
          }, "New slots are open for booking.")} data-testid="sched-generate">
            {ta(lang, "generate")}
          </button>
        </span>
      }
    >
      {banner}
      {err ? <p className="text-danger" role="alert">{err}</p> : null}
      <p className="text-[15px]" data-testid="sched-open-slots">
        {s?.open_slots ?? 0} open slots ahead.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-[15px]">
          <thead>
            <tr className="text-muted">
              <th className="py-1">Doctor</th>
              <th>Day</th>
              <th>Time (India)</th>
              <th>Slot</th>
              <th>Modes</th>
              <th>Fee</th>
            </tr>
          </thead>
          <tbody>
            {s?.schedules.map((x) => (
              <tr key={x.id} className="border-t border-brand-200" data-testid="sched-row">
                <td className="py-2">
                  {x.doctor_name} {x.doctor_status !== "verified" ? <Chip tone="warn">{STATUS_NAME[x.doctor_status]}</Chip> : null}
                </td>
                <td>{WEEKDAY[x.weekday]}</td>
                <td>
                  {x.start_local} to {x.end_local}
                </td>
                <td>{x.slot_minutes} min</td>
                <td>{x.modes.map((m) => MODE_NAME[m] ?? m).join(", ")}</td>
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
          void run(() => api.saveSchedule(t, { doctor_id: f.doctor_id || doctors[0]?.id || "", clinic_id: null, weekday: f.weekday, start_local: f.start_local, end_local: f.end_local, slot_minutes: f.slot_minutes, modes: f.modes, fee_paise: f.fee === "" ? null : Math.round(Number(f.fee) * 100), active: true }), "Session added.");
        }}
        data-testid="sched-form"
      >
        <label className="grid gap-1 text-[15px] font-semibold">
          Doctor
          <select className={input} value={f.doctor_id} onChange={(e) => setF({ ...f, doctor_id: e.target.value })} data-testid="sched-doctor">
            {doctors.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          Day
          <select className={input} value={f.weekday} onChange={(e) => setF({ ...f, weekday: Number(e.target.value) })} data-testid="sched-day">
            {[1, 2, 3, 4, 5, 6, 7].map((d) => (
              <option key={d} value={d}>
                {WEEKDAY[d]}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          From
          <input type="time" className={input} value={f.start_local} onChange={(e) => setF({ ...f, start_local: e.target.value })} data-testid="sched-start" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          To
          <input type="time" className={input} value={f.end_local} onChange={(e) => setF({ ...f, end_local: e.target.value })} data-testid="sched-end" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          Slot length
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
          Add video session
        </button>
      </form>
      <h3 className="text-[16px] font-semibold">Days off</h3>
      <ul className="grid gap-1">
        {s?.exceptions.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 text-[15px]" data-testid="dayoff-row">
            <span>
              {new Date(`${x.on_date}T00:00:00`).toLocaleDateString("en-IN")}, {x.doctor_name ?? "whole clinic"}: {x.reason}
            </span>
            <button type="button" className={bQuiet} onClick={() => run(() => api.removeDayOff(t, x.id), "Day off removed.")}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => api.addDayOff(t, off.on_date, off.reason, off.doctor_id || null), "Day off added. No new slots will open on that day.");
        }}
      >
        <label className="grid gap-1 text-[15px] font-semibold">
          Date
          <input type="date" className={input} required value={off.on_date} onChange={(e) => setOff({ ...off, on_date: e.target.value })} data-testid="dayoff-date" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          For
          <select className={input} value={off.doctor_id} onChange={(e) => setOff({ ...off, doctor_id: e.target.value })}>
            <option value="">Whole clinic</option>
            {doctors.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          Reason
          <input className={input} value={off.reason} maxLength={80} onChange={(e) => setOff({ ...off, reason: e.target.value })} />
        </label>
        <button type="submit" className={bQuiet} data-testid="dayoff-add">
          Add day off
        </button>
      </form>
      {dialog}
    </Section>
  );
}

// ---------------------------------------------------------------- billing
function BillingView({ api, t, lang, roles }: { api: AdminApi; t: string; lang: Lang; roles: string[] }) {
  const [sub] = useLoad<Subscription>(() => api.subscription(t), [t]);
  const [ps, err, reload] = useLoad<Payment[]>(() => api.payments(t), [t]);
  const { run, dialog, banner } = useAction(api, reload);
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
            <span className="text-[17px] font-semibold">Plan: {sub.plan_name ?? "None"}</span>
            {sub.status ? <Chip>{sub.status}</Chip> : null}
            <Chip tone="warn" testId="billing-inactive">Billing not active</Chip>
          </span>
          <ul className="flex flex-wrap gap-2 text-[14px]">
            {sub.features.map((f) => (
              <li key={f.key} className="rounded-[10px] bg-brand-100 px-2 py-1" data-testid="plan-feature">
                {f.key.replaceAll("_", " ")}: {f.enabled ? (f.limit === null ? "included" : `up to ${f.limit}`) : "not included"}
              </li>
            ))}
          </ul>
          <p className="text-[14px] text-muted">
            Doctor seats used: {sub.usage.doctor_seats}. {ta(lang, "billingOff")} Limits are placeholders for testing.
          </p>
        </div>
      ) : null}
      {banner}
      {err ? <p className="text-danger" role="alert">{err}</p> : null}
      <h3 className="text-[16px] font-semibold">Payments (provider references only)</h3>
      <ul className="grid gap-2">
        {ps?.map((p) => (
          <li key={p.id} className="grid gap-2 rounded-[12px] border border-brand-200 p-3" data-testid="payment-row">
            <span className="flex flex-wrap items-center justify-between gap-2">
              <span className="grid">
                <span className="font-semibold">
                  {rupees(p.amount_paise)}, {p.doctor_name}
                </span>
                <span className="break-all text-[13px] text-muted">
                  {p.provider_order_id} / {p.provider_payment_id}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-2">
                {p.test_mode ? <Chip tone="muted">Test mode</Chip> : null}
                <Chip tone={statusTone(p.status)} testId="payment-status">{STATUS_NAME[p.status] ?? p.status}</Chip>
                {p.refunded_paise ? <span className="text-[14px]">Refunded {rupees(p.refunded_paise)}</span> : null}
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
                  }, "Refund done in test mode.");
                }}
              >
                <label className="grid gap-1 text-[15px] font-semibold">
                  Amount (₹)
                  <input className={`${input} w-32`} inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="refund-amount" />
                </label>
                <label className="grid flex-1 gap-1 text-[15px] font-semibold">
                  Reason
                  <input className={input} required minLength={5} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="refund-reason" />
                </label>
                <button type="submit" className={bPrimary} data-testid="refund-submit">
                  Refund
                </button>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="text-[14px] text-muted">Card, UPI and bank details are never stored. Refunds ask for your authenticator code again and are sent once even if you press twice.</p>
      {dialog}
    </Section>
  );
}

// ---------------------------------------------------------------- analytics
function Bars({ data, testId }: { data: Record<string, Count>; testId: string }) {
  const entries = Object.entries(data);
  const max = Math.max(5, ...entries.map(([, v]) => (typeof v === "number" ? v : 4)));
  if (!entries.length) return <p className="text-[15px] text-muted">No data in this period.</p>;
  return (
    <ul className="grid gap-1" data-testid={testId}>
      {entries.map(([k, v]) => (
        <li key={k} className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_3rem] items-center gap-2 text-[15px]">
          <span className="truncate">{STATUS_NAME[k] ?? MODE_NAME[k] ?? k}</span>
          <span className="h-3 rounded-full bg-brand-100">
            <span className="block h-3 rounded-full bg-brand-600" style={{ width: `${((typeof v === "number" ? v : 2) / max) * 100}%`, opacity: typeof v === "number" ? 1 : 0.4 }} />
          </span>
          <span className="text-right font-semibold" data-testid="bar-value">{String(v)}</span>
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
        <select className={`${input} w-auto`} value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period" data-testid="analytics-days">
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
              <h3 className="text-[16px] font-semibold">Appointments</h3>
              <Bars data={a.appointments_by_status} testId="an-status" />
            </div>
            <div className="grid gap-2">
              <h3 className="text-[16px] font-semibold">Consultation mode</h3>
              <Bars data={a.appointments_by_mode} testId="an-mode" />
            </div>
          </div>
          <ul className="grid gap-1 text-[15px]" data-testid="an-ai">
            <li>Notes signed by doctors: {countText(a.notes_signed)}</li>
            <li>AI drafts signed after a doctor's review: {countText(a.ai_drafts_signed_after_review)}</li>
            <li>AI drafts discarded: {countText(a.ai_drafts_discarded)}</li>
            <li>Prescriptions signed: {countText(a.prescriptions_signed)}</li>
            <li>Scribe minutes: {a.scribe_minutes}</li>
            <li>Median minutes from consultation end to signed note: {a.median_minutes_to_signed_note ?? a.median_note}</li>
          </ul>
          <p className="text-[14px] text-muted" data-testid="an-suppression">
            {a.suppression}. Counts only: no names, no clinical text.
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
          Action starts with
          <input className={input} value={f.action ?? ""} onChange={(e) => setF({ ...f, action: e.target.value.trim() })} placeholder="member" data-testid="audit-action" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          Outcome
          <select className={input} value={f.outcome ?? ""} onChange={(e) => setF({ ...f, outcome: e.target.value })} data-testid="audit-outcome">
            <option value="">Any</option>
            <option value="success">Success</option>
            <option value="denied">Denied</option>
          </select>
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          From
          <input type="date" className={input} value={f.from ?? ""} onChange={(e) => setF({ ...f, from: e.target.value })} />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          To
          <input type="date" className={input} value={f.to ?? ""} onChange={(e) => setF({ ...f, to: e.target.value })} />
        </label>
        <button type="submit" className={`${bSecondary} self-end`} data-testid="audit-apply">
          Show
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
              a.download = "medbridge-audit.csv";
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 10_000);
              setDl(`Downloaded ${csv.trim().split("\n").length - 1} rows.`);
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
                setChain(r.ok === null ? (r.note ?? "") : r.ok ? `Audit chain intact (${r.rows} rows checked).` : `Audit chain problem: ${r.problems.join("; ")}`);
              } catch (e) {
                setChain(errText(e));
              }
            }}
            data-testid="audit-chain"
          >
            Check audit chain
          </button>
        ) : null}
      </div>
      {dl ? <p className="text-[15px]" data-testid="audit-dl">{dl}</p> : null}
      {chain ? <p className="text-[15px]" data-testid="audit-chain-result">{chain}</p> : null}
      {err ? <p className="text-danger" role="alert">{err}</p> : null}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-[14px]">
          <thead>
            <tr className="text-muted">
              <th className="py-1">When</th>
              <th>Who</th>
              <th>Action</th>
              <th>Record</th>
              <th>Outcome</th>
            </tr>
          </thead>
          <tbody>
            {rows?.map((r) => (
              <tr key={r.id} className="border-t border-brand-200 align-top" data-testid="audit-row">
                <td className="py-1 pr-2">{new Date(r.occurred_at).toLocaleString("en-IN")}</td>
                <td className="pr-2">
                  {r.actor_name ?? "System"}
                  <span className="block text-muted">{r.actor_roles ?? ""}</span>
                </td>
                <td className="pr-2 font-semibold">{r.action}</td>
                <td className="pr-2">
                  {r.entity_type}
                  {r.patient_id ? <span className="block text-muted">patient ...{r.patient_id.slice(-4)}</span> : null}
                </td>
                <td>
                  <Chip tone={r.outcome === "success" ? "ok" : "warn"}>{r.outcome}</Chip>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[14px] text-muted">The audit log cannot be changed or deleted by anyone. Opening and downloading it is recorded too.</p>
    </Section>
  );
}

// ---------------------------------------------------------------- break-glass
function BreakGlassView({ api, t, lang }: { api: AdminApi; t: string; lang: Lang }) {
  const [bs, err, reload] = useLoad<BreakGlass[]>(() => api.breakGlass(t), [t]);
  const { run, dialog, banner } = useAction(api, reload);
  const [pid, setPid] = useState("");
  const [reason, setReason] = useState("");
  return (
    <Section title={ta(lang, "breakGlass")} icon="alert" testId="adm-breakglass">
      <p className="text-[15px]">Emergency access to one patient's records, for at most 60 minutes, approved by a second platform admin. Every read is logged and the patient is told after a second admin reviews the session.</p>
      {banner}
      {err ? <p className="text-danger" role="alert">{err}</p> : null}
      <form
        className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await api.requestBreakGlass(t, pid, reason);
            setPid("");
            setReason("");
          }, "Request sent. A second platform admin must approve it.");
        }}
      >
        <label className="grid gap-1 text-[15px] font-semibold">
          Patient id
          <input className={input} required value={pid} onChange={(e) => setPid(e.target.value)} data-testid="bg-patient" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          Reason (at least 20 characters)
          <input className={input} required minLength={20} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="bg-reason" />
        </label>
        <button type="submit" className={`${bDanger} self-end`} data-testid="bg-request">
          Request
        </button>
      </form>
      <ul className="grid gap-2">
        {bs?.map((b) => (
          <li key={b.id} className="grid gap-1 rounded-[12px] border border-brand-200 p-3" data-testid="bg-row">
            <span className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                {b.requester_name} for patient ...{b.patient_id.slice(-4)}
              </span>
              <Chip tone={statusTone(b.state)} testId="bg-state">{STATUS_NAME[b.state] ?? b.state}</Chip>
            </span>
            <span className="text-[14px] text-muted">
              "{b.reason}". {b.approver_name ? `Approved by ${b.approver_name}.` : ""} {b.reads} audited events.
            </span>
            <span className="flex flex-wrap gap-2">
              {b.state === "awaiting_approval" && !b.mine ? (
                <button type="button" className={bPrimary} onClick={() => run(() => api.approveBreakGlass(t, b.id), "Approved for 60 minutes.")} data-testid="bg-approve">
                  Approve as second admin
                </button>
              ) : null}
              {b.state === "active" ? (
                <button type="button" className={bQuiet} onClick={() => run(() => api.endBreakGlass(t, b.id), "Session ended.")} data-testid="bg-end">
                  End now
                </button>
              ) : null}
              {b.state === "ended" && !b.mine ? (
                <button type="button" className={bSecondary} onClick={() => run(() => api.reviewBreakGlass(t, b.id), "Reviewed. The patient can see this in their Access history.")} data-testid="bg-review">
                  Review and tell the patient
                </button>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      {dialog}
    </Section>
  );
}

// ---------------------------------------------------------------- flags
const show = (v: unknown) => (v === null || v === undefined ? "default" : typeof v === "boolean" ? (v ? "On" : "Off") : String(v));

function FlagsView({ api, t, lang }: { api: AdminApi; t: string; lang: Lang }) {
  const [fl, err, reload] = useLoad<Flags>(() => api.flags(t), [t]);
  const { run, dialog, banner } = useAction(api, reload);
  return (
    <Section title={ta(lang, "flags")} icon="sparkle" testId="adm-flags" right={fl ? <Chip tone="muted">Environment: {fl.environment}</Chip> : null}>
      {banner}
      {err ? <p className="text-danger" role="alert">{err}</p> : null}
      {fl && !fl.editable ? <p className="text-[15px]" data-testid="flags-readonly">Read only. Only RSPRS AI platform admins change flags; ask them if your clinic needs a change.</p> : null}
      <ul className="grid gap-2">
        {fl?.items.map((f) => (
          <FlagRow key={f.key} f={f} editable={Boolean(fl.editable)} onSet={(v) => run(() => api.setFlag(t, f.key, v), `${f.key} changed.`)} onClear={() => run(() => api.clearFlag(t, f.key), `${f.key} is back to its default.`)} />
        ))}
      </ul>
      <p className="text-[14px] text-muted">Live payment, messaging and signature adapters can be chosen only in production. Every change asks for your authenticator code and is recorded in the audit log.</p>
      {dialog}
    </Section>
  );
}

function FlagRow({ f, editable, onSet, onClear }: { f: Flag; editable: boolean; onSet: (v: boolean | string) => void; onClear: () => void }) {
  const opts = flagOptions(f);
  const [v, setV] = useState(String(f.effective ?? ""));
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-brand-200 p-3" data-testid="flag-row">
      <span className="grid min-w-0">
        <span className="font-semibold">{f.key}</span>
        <span className="text-[14px] text-muted">{f.description}</span>
      </span>
      <span className="flex flex-wrap items-center gap-2">
        <Chip testId="flag-effective">{show(f.effective)}</Chip>
        {editable ? (
          opts ? (
            <>
              <select className={`${input} w-auto`} value={v} onChange={(e) => setV(e.target.value)} aria-label={`${f.key} value`} data-testid="flag-select">
                {opts.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
              <button type="button" className={bQuiet} onClick={() => onSet(v)} data-testid="flag-save">
                Set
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
            Use default
          </button>
        ) : null}
      </span>
    </li>
  );
}

// ---------------------------------------------------------------- organisations
function OrganisationsView({ api, t, lang }: { api: AdminApi; t: string; lang: Lang }) {
  const [ts, err, reload] = useLoad<TenantRow[]>(() => api.tenants(t), [t]);
  const { run, dialog, banner } = useAction(api, reload);
  const [x, setX] = useState({ kind: "clinic" as "clinic" | "organisation" | "independent_doctor", name: "", slug: "", parent_id: "" });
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
                  {o.kind.replace("_", " ")}
                  {o.parent_name ? `, part of ${o.parent_name}` : ""}. Plan {o.plan ?? "none"}. {o.members} members, {o.doctors} doctors.
                </span>
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-2">
              {o.is_synthetic ? <Chip tone="muted">Synthetic</Chip> : null}
              <Chip tone={statusTone(o.status)}>{STATUS_NAME[o.status] ?? o.status}</Chip>
              <button type="button" className={bQuiet} onClick={() => run(() => api.setTenantStatus(t, o.id, o.status === "active" ? "suspended" : "active"), o.status === "active" ? `${o.name} is suspended. Its staff cannot sign in to it.` : `${o.name} is active again.`)} data-testid="org-status">
                {o.status === "active" ? "Suspend" : "Reactivate"}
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
          }, "Organisation created with a free pilot plan.");
        }}
        data-testid="org-form"
      >
        <label className="grid gap-1 text-[15px] font-semibold">
          Kind
          <select className={input} value={x.kind} onChange={(e) => setX({ ...x, kind: e.target.value as typeof x.kind })} data-testid="org-kind">
            <option value="clinic">Clinic</option>
            <option value="organisation">Group of clinics</option>
            <option value="independent_doctor">Independent doctor</option>
          </select>
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          Name
          <input className={input} required value={x.name} onChange={(e) => setX({ ...x, name: e.target.value })} data-testid="org-name" />
        </label>
        <label className="grid gap-1 text-[15px] font-semibold">
          Short name
          <input className={input} required value={x.slug} onChange={(e) => setX({ ...x, slug: e.target.value.toLowerCase() })} placeholder="my-clinic" data-testid="org-slug" />
        </label>
        {x.kind === "clinic" ? (
          <label className="grid gap-1 text-[15px] font-semibold">
            Part of group
            <select className={input} value={x.parent_id} onChange={(e) => setX({ ...x, parent_id: e.target.value })}>
              <option value="">None</option>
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
        <button type="submit" className={`${bPrimary} sm:col-span-4`} data-testid="org-create">
          Create organisation
        </button>
      </form>
      {dialog}
    </Section>
  );
}

// ---------------------------------------------------------------- invitee view
export function MyInvitations({ api, onAccepted }: { api: AdminApi; onAccepted: () => void }) {
  const [items, setItems] = useState<Awaited<ReturnType<AdminApi["myInvitations"]>> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api.myInvitations().then(setItems, () => setItems([]));
  }, [api]);
  if (!items?.length) return null;
  return (
    <section className={`${card} grid gap-2`} data-testid="my-invitations">
      <h2 className="text-[18px] font-semibold text-brand-600">Invitations for you</h2>
      {err ? <p className="text-danger" role="alert">{err}</p> : null}
      {items.map((i) => (
        <div key={i.id} className="flex flex-wrap items-center justify-between gap-2" data-testid="my-invite-row">
          <span>
            {i.tenant_name} invited you as {ROLE_NAME[i.role] ?? i.role}.
          </span>
          <button
            type="button"
            className={bPrimary}
            onClick={() =>
              api.acceptInvitation(i.id).then(onAccepted, (e) => setErr(errText(e)))
            }
            data-testid="my-invite-accept"
          >
            Accept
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
      return <ClinicsView api={api} t={tenant} lang={lang} canEdit={roles.includes("tenant_admin")} />;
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
      return <BreakGlassView api={api} t={tenant} lang={lang} />;
    case "flags":
      return <FlagsView api={api} t={tenant} lang={lang} />;
    case "organisations":
      return <OrganisationsView api={api} t={tenant} lang={lang} />;
    default:
      return null;
  }
}
