// M7 Doctor workspace (M7-IA-SPEC.md section 2): Today, Appointments, Patients, Consultations (a
// five-step guided visit with the AI Medical Scribe), AI Medical Scribe, Clinical notes,
// Prescriptions, Follow-ups and Documents, plus the Medical reference panel from the top bar. Built
// from the M2 blocks (DoctorClinical.tsx); every rule (consent before recording, step-up before signing,
// telemedicine list rules, safety checks, what the patient shared) is still enforced by the database.
// Lists that need a patient's record are opened one patient at a time, on purpose: every record read
// is recorded in that patient's access history.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ResultLine, reveal, REVEAL_MARGIN } from "../ui/reveal";
import { PendButton, type PendKey, pt, usePending } from "./pending";
import { dx, dxs } from "./drText";
import { ApiError } from "../types";
import { type Lang, tip, ts } from "../shell/i18n";
import { dayKey, fmtDay, fmtTime, fmtWhen, MODE_WORD } from "../shell/format";
import { ShellIcon } from "../shell/icons";
import { EmptyState, HelpTip } from "../shell/parts";
import { BackHeader, Button, Checkbox, Chip, DsIcon, ErrorState, InitialsAvatar, LoadingState, Note as DsNote, Row, SectionHeader, Segmented } from "../ds";
import { dv, modeWord, sharedLine } from "./visitText";
import { td } from "../shell/dashText";
import { tu } from "../shell/ui2Text";
import { bPrimary, bQuiet, bSecondary, card, chipAi } from "./brand";
import { AssistantView, EntriesPanel, PatientsView, Recorder, RxPanel, type RxReview, SimBadge, SoapEditor, StepUpDialog, VerifyView } from "./DoctorClinical";
import { tr } from "./i18n";
import { errText } from "./words";
import { RxListPdfButton, RxNotifyChip } from "./RxDocs";
import { RowGuard } from "./RowGuard";
import { CalendarReconnectNotice } from "../auth/AccountExtras";
import { amendBodyOf, canAmend, currentNoteOf, openAmendmentOf, SCRIPTS } from "./logic";
import type { ClinicalApi, Dashboard, DoctorPatient, JoinInfo, MyHours, Note, PatientRecord, Soap, Transcript } from "./types";
import { CLINIC_TZ, daysFromToday } from "../shell/zone";
import { SharedFiles } from "./SharedFiles";

export type DoctorTab = "today" | "appointments" | "patients" | "consultations" | "scribe" | "notes" | "prescriptions" | "followups" | "documents";

function useDoctorData(api: ClinicalApi, tenant: string) {
  const [d, setD] = useState<Dashboard | null>(null);
  const [pts, setPts] = useState<DoctorPatient[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    Promise.all([api.dashboard(tenant), api.patients(tenant)]).then(
      ([a, b]) => live && (setD(a), setPts(b)),
      (e) => live && setErr(errText(e)),
    );
    return () => {
      live = false;
    };
  }, [api, tenant, n]);
  return { d, pts, err, reload: () => setN((x) => x + 1) };
}

const kindWord = (k: string) => (k === "follow_up" ? "follow-up" : "first visit");
const pendingOf = (d: Dashboard | null) => (d ? (Array.isArray(d.pending_notes) ? d.pending_notes : []) : []);
const pendingCount = (d: Dashboard | null) => (d ? (Array.isArray(d.pending_notes) ? d.pending_notes.length : d.pending_notes) : 0);

// ---------------------------------------------------------------- Today (mockup d-today)
/** A number on Today that opens where it counts (the mockup's .kpi, as a button). */
function KpiButton({ value, label, testId, onClick }: { value: number | string; label: string; testId: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="min-h-[76px] rounded-[12px] border border-[#e4dfe1] bg-white px-3.5 py-3 text-left hover:border-[#800020] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#800020]" data-testid={testId}>
      <b className="block text-[26px] leading-tight text-[#800020]">{value}</b>
      <span className="text-[14px] text-[#5f6166]">{label}</span>
    </button>
  );
}

function TodayView({ api, tenant, lang, onTab, openChart, startFor, empty }: { api: ClinicalApi; tenant: string; lang: Lang; doctorName: string; onTab: (t: DoctorTab) => void; openChart: (pid: string) => void; startFor: (p: DoctorPatient) => void; empty: string }) {
  const { d, pts, err } = useDoctorData(api, tenant);
  const [now] = useState(() => Date.now());
  if (err) return <p role="alert" className={card}>{err}</p>;
  if (!d || !pts) return <LoadingState text={tr(lang, "loadingDay")} lang={lang} />;
  const name = (id: string) => pts.find((p) => p.patient_id === id)?.name ?? "A patient";
  // M10 final (gap 5): a visit already done today (seen, did not come) leaves Next up and Later and is
  // listed under Done today; older answers without `today` keep the list as before.
  const DONE = new Set(["completed", "no_show"]);
  const doneToday = (d.today ?? []).filter((v) => DONE.has(v.status));
  const doneIds = new Set(doneToday.map((v) => v.id));
  const coming = pts.filter((p) => p.next_appointment && !DONE.has(p.next_appointment.status ?? "") && !doneIds.has(p.next_appointment.id) && new Date(p.next_appointment.starts_at).getTime() > now - 3600_000).sort((a, b) => a.next_appointment!.starts_at.localeCompare(b.next_appointment!.starts_at));
  const next = coming[0];
  const later = coming.slice(1);
  const pending = pendingOf(d);
  // Today shows follow-ups due in the next 14 days (as before M7); Patients > Follow-ups shows all of them
  const soon = dayKey(new Date(now + 14 * 86_400_000));
  const dueSoon = d.follow_ups.filter((f) => f.due_on <= soon);
  const nothing = !coming.length && !pending.length && !dueSoon.length && !doneToday.length;
  const today = dayKey(new Date(now));
  const when = (iso: string) => (dayKey(iso) === today ? fmtTime(iso) : `${fmtDay(iso)}, ${fmtTime(iso)}`);
  return (
    <div className="grid gap-5" data-testid="dr-today">
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-start">
        <div className="grid min-w-0 gap-5">
          <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
            <KpiButton value={d.todays_appointments} label={dv(lang, "visitsToday")} testId="kpi-today" onClick={() => onTab("appointments")} />
            <KpiButton value={pendingCount(d)} label={dv(lang, "notesToSign")} testId="kpi-pending" onClick={() => onTab("notes")} />
            <KpiButton value={d.follow_ups_due} label={dv(lang, "followDue")} testId="kpi-followups" onClick={() => onTab("followups")} />
            <KpiButton value={d.consultations_7d} label={dv(lang, "consults7")} testId="kpi-consults" onClick={() => onTab("appointments")} />
          </div>
          <section aria-labelledby="dr-next-h" data-testid="dash-patient">
            <h2 id="dr-next-h" className="m-0 mb-2.5 text-[18px] font-bold">{tr(lang, "nextUp")}</h2>
            {next ? (
              <div className="flex flex-wrap items-center gap-3 rounded-[12px] border border-[#e4dfe1] bg-white px-3.5 py-[13px]" data-testid="dr-next-row">
                <InitialsAvatar name={next.name} />
                <span className="grid min-w-0 flex-1 basis-[14rem]" data-testid="dr-next-text">
                  <span className="text-[16px] font-semibold leading-snug">{next.name} · {when(next.next_appointment!.starts_at)}</span>
                  <span className="text-[14px] text-[#5f6166]">{modeWord(lang, next.next_appointment!.mode)} · {sharedLine(lang, next.scopes)}</span>
                </span>
                <span className="flex flex-wrap gap-2 max-lg:basis-full">
                  <Button kind="secondary" small onClick={() => openChart(next.patient_id)} testId="dr-next-chart">{tr(lang, "openChart")}</Button>
                  <Button small onClick={() => startFor(next)} testId="dr-next-start">{dv(lang, "startVisit")}</Button>
                </span>
              </div>
            ) : (
              <p className="m-0 rounded-[12px] border border-dashed border-[#e4dfe1] px-3.5 py-3 text-[15px] text-[#5f6166]" data-testid="dr-schedule-empty">{td(lang, "scheduleEmpty")}</p>
            )}
          </section>
        </div>
        <section aria-labelledby="dr-needs-h" className="grid min-w-0 gap-2.5" data-testid="dr-attention">
          <h2 id="dr-needs-h" className="m-0 text-[18px] font-bold">{dv(lang, "needsYou")}</h2>
          {pending.length ? <Row icon="note" title={pending.length === 1 ? dv(lang, "notesWaiting1") : dv(lang, "notesWaitingN", { n: pending.length })} onClick={() => onTab("notes")} testId="dr-pending-row" /> : null}
          <div className="grid gap-2.5" data-testid="dash-followups">
            {dueSoon.map((f) => <Row key={f.id} icon="calendar" title={dv(lang, "dueFor", { name: name(f.patient_id) })} sub={dv(lang, "dueBy", { title: f.title, date: fmtDay(f.due_on) })} onClick={() => onTab("followups")} testId="dr-due-row" />)}
          </div>
          {!pending.length && !dueSoon.length ? <p className="m-0 text-[15px] text-[#5f6166]" data-testid="dr-needs-none">{dv(lang, "nothingNeeds")}</p> : null}
        </section>
      </div>
      {nothing ? <EmptyState icon="calendar" text={empty} testId="dr-today-empty" /> : null}
      {later.length ? (
        <section aria-labelledby="dr-later-h" data-testid="dr-coming">
          <h2 id="dr-later-h" className="m-0 mb-2.5 text-[18px] font-bold">{dv(lang, "laterToday")}</h2>
          <ul className="m-0 grid list-none gap-2.5 p-0" data-testid="dr-sched-table" aria-labelledby="dr-later-h">
            {later.map((p) => (
              <li key={p.patient_id} className="min-w-0" data-testid="dr-sched-row">
                <Row lead={<InitialsAvatar name={p.name} light />} title={`${when(p.next_appointment!.starts_at)} · ${p.name}`} sub={`${modeWord(lang, p.next_appointment!.mode)} · ${kindWord(p.next_appointment!.kind)}`} onClick={() => openChart(p.patient_id)} testId="dr-sched-open" />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {doneToday.length ? (
        <section aria-labelledby="dr-done-h" data-testid="dr-done">
          <h2 id="dr-done-h" className="m-0 mb-2.5 text-[18px] font-bold">{dv(lang, "doneToday", { n: doneToday.length })}</h2>
          <ul className="m-0 grid list-none gap-2.5 p-0" aria-labelledby="dr-done-h">
            {doneToday.map((v) => {
              const known = pts.some((p) => p.patient_id === v.patient_id);
              return (
                <li key={v.id} className="min-w-0" data-testid="dr-done-row" data-appt-id={v.id}>
                  <Row lead={<InitialsAvatar name={name(v.patient_id)} light />} title={`${when(v.starts_at)} · ${name(v.patient_id)}`} sub={`${modeWord(lang, v.mode)} · ${dv(lang, v.status === "no_show" ? "visitNoShow" : "visitSeen")}`} onClick={known ? () => openChart(v.patient_id) : undefined} testId="dr-done-open" />
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- Schedule > Appointments (mockup d-appointments)
const DAYS_SHOWN = 7;
function AppointmentsView({ api, tenant, lang, openChart, startFor, empty }: { api: ClinicalApi; tenant: string; lang: Lang; openChart: (pid: string) => void; startFor: (p: DoctorPatient) => void; empty: string }) {
  const { pts, err } = useDoctorData(api, tenant);
  const [now] = useState(() => Date.now());
  const days = useMemo(() => Array.from({ length: DAYS_SHOWN }, (_, i) => dayKey(new Date(now + i * 86_400_000))), [now]);
  const [pick, setPick] = useState<string | null>(null);
  if (err) return <p role="alert" className={card}>{err}</p>;
  if (!pts) return <LoadingState text={tr(lang, "loadingAppts")} lang={lang} />;
  const list = pts.filter((p) => p.next_appointment).sort((a, b) => a.next_appointment!.starts_at.localeCompare(b.next_appointment!.starts_at));
  if (!list.length) return <div className="grid gap-4" data-testid="dr-appointments"><EmptyState icon="calendar" text={empty} testId="dr-appts-empty" /><p className="m-0 text-[14px] text-[#5f6166]" data-testid="dr-hours-note">{dv(lang, "hoursNote")}</p></div>;
  const on = (k: string) => list.filter((p) => dayKey(p.next_appointment!.starts_at) === k);
  // The day pressed, else today when it has visits, else every visit (so nothing booked is ever hidden)
  const day = pick ?? (on(days[0]).length ? days[0] : "all");
  const shown = day === "all" ? list : on(day);
  const dayLabel = (k: string) => new Intl.DateTimeFormat(lang === "en" ? "en-GB" : lang === "te" ? "te-IN" : "hi-IN", { weekday: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${k}T12:00:00Z`));
  return (
    <div className="grid gap-3" data-testid="dr-appointments">
      <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label={tu(lang, "schedTable")} data-testid="dr-days">
        {days.map((k) => (
          <Chip key={k} on={day === k} onClick={() => setPick(k)} testId={`dr-day-${k}`}>
            {dayLabel(k)}{on(k).length ? <span className="ml-1 text-[14px] opacity-80">({on(k).length})</span> : null}
          </Chip>
        ))}
        <Chip on={day === "all"} onClick={() => setPick("all")} testId="dr-day-all">{dv(lang, "allDays")}</Chip>
      </div>
      {shown.length ? (
        <ul className="m-0 grid list-none gap-2.5 p-0" aria-live="polite">
          {shown.map((p) => (
            <li key={p.patient_id} className="flex min-w-0 flex-wrap items-center gap-3 rounded-[12px] border border-[#e4dfe1] bg-white px-3.5 py-[13px]" data-testid="appt-row" data-appt-id={p.next_appointment!.id}>
              <InitialsAvatar name={p.name} light />
              <span className="grid min-w-0 flex-1 basis-[12rem]">
                <span className="text-[16px] font-semibold leading-snug">{day === "all" ? `${fmtDay(p.next_appointment!.starts_at)}, ` : ""}{fmtTime(p.next_appointment!.starts_at)} · {p.name}</span>
                <span className="text-[14px] text-[#5f6166]">{modeWord(lang, p.next_appointment!.mode)} · {dxs(lang, MODE_WORD[p.next_appointment!.mode]) ?? p.next_appointment!.mode}, {kindWord(p.next_appointment!.kind)}</span>
              </span>
              <span className="flex flex-wrap gap-2">
                <Button kind="secondary" small onClick={() => openChart(p.patient_id)} testId="appt-open">{dv(lang, "chart")}</Button>
                <Button small onClick={() => startFor(p)} testId="appt-start">{dv(lang, "start")}</Button>
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="m-0 rounded-[12px] border border-dashed border-[#e4dfe1] px-3.5 py-3 text-[15px] text-[#5f6166]" data-testid="dr-day-empty">{dv(lang, "noVisitsDay")}</p>}
      <p className="m-0 text-[14px] text-[#5f6166]">{tr(lang, "timesIndia")}</p>
      <p className="m-0 text-[14px] text-[#5f6166]" data-testid="dr-hours-note">{dv(lang, "hoursNote")}</p>
    </div>
  );
}

// ---------------------------------------------------------------- Schedule > My hours (mockup d-availability)
const WEEKDAY_NAME = (lang: Lang, d: number) => new Intl.DateTimeFormat(lang === "en" ? "en-GB" : lang === "te" ? "te-IN" : "hi-IN", { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, d))); // 2024-01-01 was a Monday
/** M10 final (gap 6): the doctor's own weekly hours, days off ahead and open times at this clinic, read
 * only (the clinic admin sets them in Schedules). Each part is drawn from what the server sent, so an older
 * or partial answer shows what it has and never stops the screen. */
function MyHoursView({ api, tenant, lang }: { api: ClinicalApi; tenant: string; lang: Lang }) {
  const [h, setH] = useState<MyHours | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    setErr(null);
    api.myHours(tenant).then((x) => live && setH(x), (e) => live && setErr(errText(e)));
    return () => {
      live = false;
    };
  }, [api, tenant, n]);
  if (err) return <ErrorState text={err} onRetry={() => setN((x) => x + 1)} lang={lang} testId="dr-hours-error" />;
  if (!h) return <LoadingState text={dv(lang, "loadingHours")} lang={lang} />;
  const weekly = Array.isArray(h.weekly) ? h.weekly.filter((w) => w && typeof w.weekday === "number") : [];
  const off = Array.isArray(h.days_off) ? h.days_off.filter((o) => o && typeof o.on_date === "string") : [];
  const num = (v: unknown) => (typeof v === "number" ? v : 0);
  return (
    <div className="grid gap-4" data-testid="dr-my-hours">
      {h.paused_at ? <DsNote icon="alert" testId="dr-hours-paused">{dv(lang, "pausedNote", { day: fmtDay(h.paused_at) })}</DsNote> : null}
      <section aria-labelledby="dr-weekly-h" className="grid gap-2.5">
        <SectionHeader title={dv(lang, "weeklyHours")} id="dr-weekly-h" />
        {weekly.length ? (
          <ul className="m-0 grid list-none gap-2.5 p-0" data-testid="dr-weekly">
            {weekly.map((w) => (
              <li key={w.id} data-testid="dr-weekly-row">
                <Row icon="clock" title={`${WEEKDAY_NAME(lang, w.weekday)}${w.clinic_name ? ` · ${w.clinic_name}` : ""}`} sub={`${dv(lang, "slotEvery", { start: w.start_local, end: w.end_local, n: w.slot_minutes })}${Array.isArray(w.modes) && w.modes.length ? ` · ${w.modes.map((m) => modeWord(lang, m)).join(", ")}` : ""}${w.active === false ? ` · ${dv(lang, "hoursOff")}` : ""}`} end={null} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0 rounded-[12px] border border-dashed border-[#e4dfe1] px-3.5 py-3 text-[15px] text-[#5f6166]" data-testid="dr-weekly-empty">{dv(lang, "noWeekly")}</p>
        )}
      </section>
      <section aria-labelledby="dr-off-h" className="grid gap-2.5">
        <SectionHeader title={dv(lang, "daysOff")} id="dr-off-h" />
        {off.length ? (
          <ul className="m-0 grid list-none gap-2.5 p-0" data-testid="dr-days-off">
            {off.map((o) => (
              <li key={o.id} data-testid="dr-day-off">
                <Row icon="calendar" title={fmtDay(o.on_date)} sub={`${o.reason}${o.whole_clinic ? ` · ${dv(lang, "wholeClinic")}` : ""}`} end={null} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0 text-[15px] text-[#5f6166]" data-testid="dr-days-off-none">{dv(lang, "noDaysOff")}</p>
        )}
      </section>
      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-[12px] border border-[#e4dfe1] bg-white px-3.5 py-3" data-testid="dr-open-times"><b className="block text-[26px] leading-tight text-[#800020]">{num(h.open_times)}</b><span className="text-[14px] text-[#5f6166]">{dv(lang, "openTimes")}</span></div>
        <div className="rounded-[12px] border border-[#e4dfe1] bg-white px-3.5 py-3" data-testid="dr-booked-times"><b className="block text-[26px] leading-tight text-[#800020]">{num(h.booked_times)}</b><span className="text-[14px] text-[#5f6166]">{dv(lang, "bookedTimes")}</span></div>
      </div>
      <p className="m-0 text-[15px]" data-testid="dr-next-open">{h.next_open ? dv(lang, "nextOpen", { when: `${fmtDay(h.next_open)}, ${fmtTime(h.next_open)}` }) : dv(lang, "noOpen")}</p>
      <p className="m-0 text-[14px] text-[#5f6166]">{tr(lang, "timesIndia")}</p>
      <p className="m-0 text-[14px] text-[#5f6166]" data-testid="dr-hours-note">{dv(lang, "hoursNote")}</p>
    </div>
  );
}

/** Schedule > [Appointments | My hours] (NAVIGATION-MAP.md, doctor Schedule). */
function ScheduleView(props: { api: ClinicalApi; tenant: string; lang: Lang; openChart: (pid: string) => void; startFor: (p: DoctorPatient) => void; empty: string }) {
  const [view, setView] = useState<"appts" | "hours">("appts");
  return (
    <div className="grid gap-1">
      <Segmented label={dv(props.lang, "schedHours")} value={view} onChange={setView} testId="dr-sched-switch" options={[{ id: "appts", label: dv(props.lang, "schedAppts"), testId: "dr-sched-appts" }, { id: "hours", label: dv(props.lang, "schedHours"), testId: "dr-sched-hours" }]} />
      {view === "appts" ? <AppointmentsView {...props} /> : <MyHoursView api={props.api} tenant={props.tenant} lang={props.lang} />}
    </div>
  );
}

// ---------------------------------------------------------------- Consultation, five steps
const LOCKED = ["signed", "amended", "discarded"];
const STEP_KEYS = ["stepPatient", "stepListen", "stepReview", "stepRx", "stepFinish"] as const;

/** The five visit steps as the mockup's numbered circles (d-visit-1 to 5); every step can be opened. */
function VisitSteps({ steps, current, onPick }: { steps: string[]; current: number; onPick: (i: number) => void }) {
  return (
    <ol className="m-0 grid list-none gap-1 p-0" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }} aria-label={`Step ${current + 1} of ${steps.length}`} data-testid="consult-steps">
      {steps.map((s, i) => (
        <li key={s} className="min-w-0">
          <button type="button" onClick={() => onPick(i)} aria-current={i === current ? "step" : undefined} className="flex min-h-11 w-full flex-col items-center gap-1 rounded-[10px] px-0.5 py-1 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#800020]" data-testid={`consult-steps-${i + 1}`}>
            <span className={`inline-grid h-8 w-8 place-items-center rounded-full border text-[14px] font-bold ${i === current ? "border-[#800020] bg-[#800020] text-white" : i < current ? "border-[#f8edf0] bg-[#f8edf0] text-[#800020]" : "border-[#cfc8ca] bg-white text-[#5f6166]"}`}>{i + 1}</span>
            <span className={`block max-w-full text-[14px] leading-tight break-words hyphens-auto ${i === current ? "font-bold text-[#800020]" : "text-[#5f6166]"}`}>{s}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}

/** Join video for an online visit, only when the server has a link and it is open now (flags off: native, no link). */
function JoinVideo({ api, tenant, apptId, lang }: { api: ClinicalApi; tenant: string; apptId: string | null; lang: Lang }) {
  const [j, setJ] = useState<JoinInfo | null>(null);
  useEffect(() => {
    if (!apptId || !api.join) return;
    let live = true;
    api.join(tenant, apptId).then((x) => live && setJ(x), () => live && setJ(null));
    return () => {
      live = false;
    };
  }, [api, tenant, apptId]);
  if (!j || j.mode !== "video" || j.provider === "native") return null;
  if (j.can_join_now && j.join_url) return <a className="inline-flex min-h-11 items-center gap-2 rounded-[12px] border-[1.5px] border-[#800020] bg-[#800020] px-4 text-[15px] font-semibold text-white hover:bg-[#62001a]" href={j.join_url} target="_blank" rel="noopener noreferrer" data-testid="consult-join"><DsIcon name="video" size={20} /> {dv(lang, "joinVideo")}</a>;
  return j.link_status === "ready" ? <span className="text-[14px] text-[#5f6166]" data-testid="consult-join-later">{dv(lang, "joinOpens", { t: fmtWhen(j.opens_at) })}</span> : null;
}

function ConsultationFlow({ api, tenant, lang, pid, eid, apptId, startStep = 0, onPick, onDone, onBack }: { api: ClinicalApi; tenant: string; lang: Lang; pid: string; eid: string; apptId: string | null; startStep?: number; onPick: () => void; onDone: () => void; onBack: () => void }) {
  const [rec, setRec] = useState<PatientRecord | null>(null);
  const [step, setStep] = useState(startStep);
  const stepNames = STEP_KEYS.map((k) => tr(lang, k));
  const [consented, setConsented] = useState(false);
  const [notice, setNotice] = useState<{ title: string; body: string; ai_written: boolean } | null>(null);
  const [said, setSaid] = useState(false);
  const [tickErr, setTickErr] = useState(false); // validate on press: the message sits at the tick box
  const [script, setScript] = useState(SCRIPTS[0].id);
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [soap, setSoap] = useState<Soap>({ subjective: "", objective: "", assessment: "", plan: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const [stepUp, setStepUp] = useState<null | (() => Promise<void>)>(null);
  const dupRef = useRef(false); // the server answered "already there" (duplicate) to the last add
  const [fuDays, setFuDays] = useState("90");
  const [fuTitle, setFuTitle] = useState("Follow-up consultation");
  const [finished, setFinished] = useState(false);
  const [scribeOff, setScribeOff] = useState(false);
  const [rxReview, setRxReview] = useState<RxReview | null>(null); // CI #222: kept across steps and reloads
  const reload = useCallback(async () => {
    setRec(await api.record(tenant, pid));
  }, [api, tenant, pid]);
  useEffect(() => {
    void reload();
  }, [reload]);
  useEffect(() => {
    api.recordingNotice(lang).then(setNotice, () => setNotice(null));
  }, [api, lang]);
  const enc = rec?.encounters.find((e) => e.id === eid);
  useEffect(() => setConsented(Boolean(enc?.recording_consent)), [enc?.recording_consent]);
  // M10 Phase 1 (FUNC-27): a new step opens at its top (the Next and Back buttons sit at the foot of the
  // step before), and an error is brought into view next to the step being worked on.
  const stepsRef = useRef<HTMLDivElement>(null);
  const firstStep = useRef(true);
  useEffect(() => {
    if (firstStep.current) {
      firstStep.current = false;
      return;
    }
    reveal(stepsRef.current, { block: "start" });
  }, [step]);
  // UAT fix 2026-12-19 (owner items 1, 2, 6): one action at a time, shown at once on its button, then a
  // result line next to the steps (revealed, so a result that lands off screen is scrolled to and read out).
  const { pending, start, end } = usePending();
  const [ok, setOk] = useState<string | null>(null);
  const [seq, setSeq] = useState(0);
  // CI #236 (Firefox, d860364): an action's own result (the signed note, the opened draft, the new prescription)
  // used to be shown as soon as its call answered, and the result line one record reload later. The line then
  // appeared and was revealed under the doctor's next press (Next went to the page, not the button, and the
  // visit stayed on step 3). f now hands back what it shows (apply); it, the reloaded record (which also
  // carries the result: a note opened from Notes is read from it) and the result line are set in one tick, so
  // they land in one render and nothing moves after the result is on screen.
  const run = async (f: () => Promise<void | (() => void)>, key = "action", okKey?: PendKey | (() => string | null), failKey?: PendKey) => {
    if (!start(key)) return;
    setMsg(null);
    setOk(null);
    try {
      const apply = await f();
      let fresh: PatientRecord | null = null;
      try {
        fresh = await api.record(tenant, pid);
      } finally {
        if (fresh) setRec(fresh);
        if (apply) apply();
      }
      const said = typeof okKey === "function" ? okKey() : okKey ? pt(lang, okKey, { time: fmtTime(new Date().toISOString()) }) : null;
      if (said) {
        setOk(said);
        setSeq((n) => n + 1);
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === "step_up_required") setStepUp(() => () => run(f, key, okKey, failKey));
      else if (e instanceof ApiError && e.code === "ai_pilot_off") {
        // M15: AI is off for real accounts during the pilot (nothing sent to any AI service)
        setScribeOff(true);
        setMsg(pt(lang, "aiPilotOff"));
        setSeq((n) => n + 1);
      } else if (e instanceof ApiError && e.code === "ai_unavailable") {
        // UAT fix (owner item 4): the scribe is off on this site (review has no simulation and no real
        // provider): say so in plain words and offer the way on, never a raw server line
        setScribeOff(true);
        setMsg(pt(lang, "scribeOff"));
        setSeq((n) => n + 1);
      } else {
        setMsg(failKey ? pt(lang, failKey, { reason: errText(e) }) : errText(e));
        setSeq((n) => n + 1);
      }
    } finally {
      end();
    }
  };
  const busy = (k: string) => ({ busy: pending === k, disabled: pending !== null && pending !== k });
  const waitFor = (k: string, label: React.ReactNode, wait?: string) => (pending === k ? wait ?? pt(lang, "wait") : label);
  if (!rec) return <LoadingState text={dx(lang, "Opening the consultation.")} lang={lang} />;
  if (!enc) return <EmptyState icon="stethoscope" text={dx(lang, "This consultation could not be found. Pick the patient again.")} action={dx(lang, "Go to patients")} onAction={onPick} />;
  const open = enc.status === "open";
  // M10 G7: the newest live version, so an amendment draft opens after a reload or from Notes
  const current = note ?? currentNoteOf(rec.notes, eid);
  const amends = current?.supersedes_id ? rec.notes.find((n) => n.id === current.supersedes_id) ?? null : null;
  const amend = (signed: Note) => void run(async () => { const n = openAmendmentOf(rec.notes, signed.id) ?? (await api.amendNote(tenant, signed.id, amendBodyOf(signed.body))); return () => (setNote(n), setSoap(amendBodyOf(n.body))); }, "amend", "amendOpened");
  const addPlan = (kind: string, title: string, due: string | null, key: string) =>
    void run(async () => { dupRef.current = Boolean(await api.addCarePlan(tenant, eid, current!.id, kind, title, due)); }, key, () => pt(lang, dupRef.current ? "already" : "added"));
  // Sign note (owner item 1): the button shows "Signing" at once. The draft is saved and the freshness of the
  // last authenticator check is read at the same time, so a stale check opens "Confirm it is you" after one
  // round trip, not after a save and a refused signature one after the other (two round trips on Render).
  const signNote = (id: string) =>
    void run(async () => {
      const [, st] = await Promise.all([note ? api.saveNote(tenant, id, soap) : null, api.stepUpStatus ? api.stepUpStatus(tenant).catch(() => null) : null]);
      if (st && st.seconds_left < 20) throw new ApiError(403, "step_up_required", "");
      const n = await api.approveNote(tenant, id);
      return () => setNote(n);
    }, "sign", "signed");
  // A note's care plan can change only before it is signed (0004 care_plan_guard), so the follow-up
  // form sits with the note in step 3 and stays in step 5 only while the note is unsigned.
  const canPlan = Boolean(current && !LOCKED.includes(current.status) && open);
  const fuForm = current ? (
            <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => (e.preventDefault(), addPlan("follow_up", fuTitle, daysFromToday(CLINIC_TZ, Number(fuDays)), "fu-add"))} data-testid="fu-form">
              <label className="grid gap-1 text-[14px] font-semibold">{dv(lang, "comeBackIn")}
                <select className="min-h-11 rounded-[10px] border border-ink/35 px-2 font-normal" value={fuDays} onChange={(e) => setFuDays(e.target.value)} data-testid="fu-days">
                  <option value="7">{dx(lang, "1 week")}</option><option value="14">{dx(lang, "2 weeks")}</option><option value="30">{dx(lang, "1 month")}</option><option value="90">{dx(lang, "3 months")}</option><option value="180">{dx(lang, "6 months")}</option>
                </select>
              </label>
              <label className="grid min-w-56 flex-1 gap-1 text-[14px] font-semibold">{dv(lang, "reason")}
                <input className="min-h-11 rounded-[10px] border border-ink/35 px-3 font-normal" value={fuTitle} maxLength={120} onChange={(e) => setFuTitle(e.target.value)} data-testid="fu-title" />
              </label>
              <Button type="submit" kind="secondary" className="max-w-full py-2" disabled={fuTitle.trim().length < 3 || (pending !== null && pending !== "fu-add")} busy={pending === "fu-add"} testId="fu-add">{waitFor("fu-add", dv(lang, "addToPlan", { name: rec.patient.name }), pt(lang, "adding"))}</Button>
            </form>
  ) : null;
  // UAT fix: this visit's follow-ups only (the record holds every visit's care plan)
  const fuFollow = rec.care_plan.filter((c) => c.kind === "follow_up" && (!c.encounter_id || c.encounter_id === eid));
  // UAT fix (owner item 1): a follow-up added by mistake is removed here while the note is unsigned.
  const fuList = fuFollow.length ? (
    <div className="grid gap-1">
      <ul className="m-0 grid list-none gap-1 p-0 text-[15px]" data-testid="fu-list">
        {fuFollow.map((c) => (
          <li key={c.id} className="flex min-w-0 flex-wrap items-center gap-2" data-testid="fu-item">
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{c.title}{c.due_on ? `, by ${fmtDay(c.due_on)}` : ""}</span>
            {canPlan && api.removeCarePlan ? <PendButton k={`fu-rm-${c.id}`} pending={pending} lang={lang} className={bQuiet} testId="fu-remove" onClick={() => void run(async () => { await api.removeCarePlan!(tenant, c.id); }, `fu-rm-${c.id}`, "removed")}><span aria-hidden="true">{pt(lang, "remove")}</span><span className="sr-only">{pt(lang, "removeOne", { title: c.title })}</span></PendButton> : null}
          </li>
        ))}
      </ul>
      {canPlan ? <p className="m-0 text-[14px] text-muted" data-testid="fu-remove-note">{pt(lang, "lockedNote")}</p> : null}
    </div>
  ) : null;
  // M16 UAT-05: Back and Next are off while a visit action runs. The action clears the result line at once, so the
  // page moves up and a second tap of a double tap could land on Next ("Skip, no prescription needed") and leave the step.
  const nav = (
    <div className="flex flex-wrap items-center justify-between gap-2" data-testid="consult-nav">
      <Button kind="plain" small disabled={step === 0 || pending !== null} onClick={() => setStep((s) => Math.max(0, s - 1))} testId="consult-back">{tr(lang, "back")}</Button>
      <span className="text-[14px] font-semibold text-muted" data-testid="consult-step-label">{tr(lang, "stepOf").replace("{n}", String(step + 1))}: {stepNames[step]}</span>
      {step < 4 ? (
        <Button kind="secondary" small disabled={pending !== null} onClick={() => setStep((s) => Math.min(4, s + 1))} testId="consult-next">{step === 3 && !rec.prescriptions.some((r) => r.encounter_id === eid) ? tr(lang, "skipRx") : step === 0 && !consented ? tr(lang, "skipRec") : tr(lang, "next")}</Button>
      ) : <span />}
    </div>
  );
  if (finished)
    return (
      <section className={`${card} grid gap-3`} data-testid="consult-finished">
        <h2 className="m-0 flex items-center gap-2 text-[20px] font-semibold text-brand-600"><ShellIcon name="check" /> {dx(lang, "Consultation finished")}</h2>
        <p className="m-0 text-[16px]">{dx(lang, "The patient can now see the signed note and prescription in their health records.")}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={bPrimary} onClick={onDone} data-testid="consult-done">{dx(lang, "Back to today")}</button>
        </div>
      </section>
    );
  return (
    <div className="grid gap-4" data-testid="consult-flow">
      {stepUp ? <StepUpDialog lang={lang} api={api} onCancel={() => setStepUp(null)} onDone={() => { const f = stepUp; setStepUp(null); void f(); }} /> : null}
      <div className="grid gap-1" data-testid="consult-header">
        <BackHeader id="consult-title" title={dv(lang, "visitOf", { name: rec.patient.name })} onBack={onBack} lang={lang} testId="consult-back-header" action={<JoinVideo api={api} tenant={tenant} apptId={apptId} lang={lang} />} />
        <span className="-mt-2 flex items-center gap-2 text-[14px] text-[#5f6166]"><InitialsAvatar name={rec.patient.name} size={28} light />{modeWord(lang, enc.mode_used)} · {dxs(lang, MODE_WORD[enc.mode_used]) ?? enc.mode_used}, {enc.follow_up ? "follow-up consultation" : "first consultation"}, {open ? "in progress" : "finished"}</span>
      </div>
      <div ref={stepsRef} tabIndex={-1} className={`outline-none ${REVEAL_MARGIN}`}><VisitSteps steps={stepNames} current={step} onPick={setStep} /></div>
      <ResultLine ok={ok} err={msg} seq={seq} okId="consult-ok" errId="consult-error" className="border border-current" />

      {step === 0 ? (
        <section className={`${card} grid gap-3`} data-testid="consult-step-1">
          <h2 className="m-0 text-[18px] font-bold">{stepNames[0]}</h2>
          {!consented ? (
            <div className="grid gap-3" data-testid="scribe-consent">
              <DsNote icon="mic">{dv(lang, "permAsk", { name: rec.patient.name })}</DsNote>
              {notice ? <div className="rounded-[12px] border border-[#e4dfe1] p-3 text-[15px]"><p className="m-0 font-semibold">{notice.title}</p><p className="m-0">{notice.body}</p>{notice.ai_written ? <p className="m-0 mt-1 text-[14px] text-muted">{dx(lang, "AI-written, not medically or legally reviewed. The English notice is the reference.")}</p> : null}</div> : null}
              <div>
                <Checkbox checked={said} onChange={(v) => (setSaid(v), setTickErr(false))} testId="scribe-consent-check" sub={dx(lang, "I read this to the patient and they clearly said yes to recording.")}>{dv(lang, "permAgreed", { name: rec.patient.name })}</Checkbox>
                {tickErr ? <p className="m-0 ml-8 text-[14px] font-semibold text-[#a3262a]" role="alert" data-testid="scribe-consent-error">{dv(lang, "permNeedTick", { name: rec.patient.name })}</p> : null}
              </div>
              <div className="flex flex-wrap gap-2.5 [&>*]:min-w-[11rem] [&>*]:flex-1 md:[&>*]:flex-none">
                <Button icon="mic" disabled={!open || busy("consent").disabled} busy={busy("consent").busy} testId="scribe-consent-save" onClick={() => (said ? void run(async () => { await api.recordingConsent(tenant, eid, lang); return () => (setConsented(true), setStep(1)); }, "consent", "consentSaved") : setTickErr(true))}>{waitFor("consent", dv(lang, "startListening"))}</Button>
                <Button kind="secondary" onClick={() => setStep(2)} testId="scribe-skip">{dv(lang, "writeWithout")}</Button>
              </div>
            </div>
          ) : (
            <p className="m-0 flex items-center gap-2 text-[15px] font-semibold text-brand-600"><ShellIcon name="check" size={18} /> {dx(lang, "The patient said yes to recording. Audio is never kept.")}</p>
          )}
        </section>
      ) : null}

      {step === 1 ? (
        <section className={`${card} grid gap-3`} data-testid="scribe-panel">
          <h2 className="m-0 flex items-center gap-2 text-[18px] font-semibold"><ShellIcon name="mic" /> {tr(lang, "scribe")}</h2>
          {!consented ? (
            <div className="grid gap-2">
              <p className="m-0 text-[15px]">{dx(lang, "Recording needs the patient's yes first (step 1). Or skip to step 3 and write the note yourself.")}</p>
              <button type="button" className={`${bQuiet} justify-self-start`} onClick={() => setStep(0)}>{dx(lang, "Go to step 1")}</button>
            </div>
          ) : (
            <div className="grid gap-3">
              <p className="m-0 flex items-center gap-2 text-[15px] font-semibold text-brand-600" data-testid="scribe-consent-on"><ShellIcon name="shield" size={18} /> {dx(lang, "The patient said yes to recording. Audio is never kept.")}</p>
              <Recorder lang={lang} onStopped={(s) => run(async () => { const t = await api.transcript(tenant, eid, script, "browser_audio_mock", s); return () => setTranscript(t); }, "transcribe", "transcriptReady")} />
              <div className="flex flex-wrap items-end gap-2">
                <label className="grid gap-1 text-[14px] font-semibold">{dx(lang, "Practice conversation (demo, no microphone)")}
                  <select className="min-h-11 rounded-[10px] border border-brand-200 px-2 font-normal" value={script} onChange={(e) => setScript(e.target.value)} data-testid="scribe-script">
                    {SCRIPTS.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
                  </select>
                </label>
                <PendButton k="transcribe" pending={pending} lang={lang} className={bSecondary} testId="scribe-transcribe" onClick={() => void run(async () => { const t = await api.transcript(tenant, eid, script, "mock_script", 0); return () => setTranscript(t); }, "transcribe", "transcriptReady")}>{dx(lang, "Write out the conversation")}</PendButton>
              </div>
              {transcript ? <div className="grid gap-1.5"><h3 className="m-0 text-[16px] font-bold">{dv(lang, "whatSaid")}</h3><TranscriptBox lang={lang} t={transcript} /></div> : null}
              {scribeOff && !transcript ? <Button kind="secondary" icon="edit" className="justify-self-start" testId="scribe-off-write" onClick={() => (setMsg(null), setStep(2))}>{pt(lang, "writeMyself")}</Button> : null}
              <div className="flex flex-wrap gap-2.5 [&>*]:min-w-[11rem] [&>*]:flex-1 md:[&>*]:flex-none">
                <Button disabled={(!transcript && (!open || scribeOff)) || busy("draft").disabled} busy={busy("draft").busy} testId="scribe-draft" onClick={() => void run(async () => { const n = await api.noteDraft(tenant, eid); return () => (setNote(n), setSoap(n.body as Soap), setStep(2)); }, "draft", "draftReady")}>{waitFor("draft", dv(lang, "stopDraft"))}</Button>
                <Button kind="secondary" className="border-[#a3262a] text-[#a3262a]" {...busy("withdraw-rec")} testId="scribe-withdraw" onClick={() => void run(async () => { await api.withdrawRecording(tenant, eid); return () => (setConsented(false), setSaid(false), setTranscript(null), setNote(null), setStep(0)); }, "withdraw-rec", "recordingStopped")}>{waitFor("withdraw-rec", dv(lang, "patientStop"))}</Button>
              </div>
            </div>
          )}
        </section>
      ) : null}

      {step === 2 ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <section className={`${card} grid min-w-0 gap-2`} data-testid="note-panel">
            <h2 className="m-0 flex flex-wrap items-center gap-2 text-[18px] font-semibold"><ShellIcon name="note" /> Note (SOAP) {current ? <span className={chipAi} data-testid="note-label">{current.label}</span> : null} <SimBadge lang={lang} on={current?.is_simulated} /> {current && current.status !== "signed" ? <HelpTip text={tip(lang, "aiDraft")} lang={lang} /> : null}</h2>
            {current ? (
              <div className="grid gap-2">
                {current.status === "ai_draft" ? <DsNote icon="sparkle" testId="note-ai-check">{dv(lang, "aiDraftCheck")}</DsNote> : null}
                <SoapEditor lang={lang} value={note ? soap : (current.body as Soap)} readOnly={current.status === "signed"} busy={pending !== null} onChange={(s) => (setNote(current), setSoap(s))} />
                {current.supersedes_id && current.status !== "signed" ? <DsNote icon="edit" testId="note-amend-draft">{dx(lang, "This is an amendment to signed version {n}. Change what is needed, then sign it. The signed version stays on record and is marked as replaced.", { n: amends?.version ?? current.version - 1 })}</DsNote> : null}
                {current.status === "signed" ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="m-0 text-[14px] font-semibold text-brand-600" data-testid="note-signed">{dx(lang, "Signed and locked. Any change needs an amendment.")}</p>
                    {canAmend(current) ? <Button kind="secondary" icon="edit" {...busy("amend")} testId="note-amend" onClick={() => amend(current)}>{waitFor("amend", dx(lang, "Amend this note"))}</Button> : null}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button kind="secondary" {...busy("save")} testId="note-save" onClick={() => void run(async () => { const n = await api.saveNote(tenant, current.id, soap); return () => (setNote(n), setSoap(n.body as Soap)); }, "save", "saved", "notSaved")}>{waitFor("save", dv(lang, "saveDraft"), pt(lang, "saving"))}</Button>
                    <Button icon="edit" {...busy("sign")} testId="note-approve" onClick={() => signNote(current.id)}>{waitFor("sign", dv(lang, "signNote"), pt(lang, "signing"))}</Button>
                    <HelpTip text={tip(lang, "stepUp")} lang={lang} />
                  </div>
                )}
                {current.care_plan_suggestions?.length && current.status !== "signed" ? (
                  <div className="rounded-[10px] bg-brand-50 p-2 text-[15px]" data-testid="careplan-suggest">
                    <p className="m-0 font-semibold">{dx(lang, "Suggested care plan (AI draft)")}</p>
                    {current.care_plan_suggestions.map((c) => (
                      <p key={c.title} className="m-0 flex flex-wrap items-center gap-2">{c.title}
                        <PendButton k={`sug-${c.title}`} pending={pending} lang={lang} className={bQuiet} testId="careplan-suggest-add" waitLabel={pt(lang, "adding")} onClick={() => addPlan(c.kind, c.title, c.due_days ? daysFromToday(CLINIC_TZ, c.due_days) : null, `sug-${c.title}`)}>{dx(lang, "Add")}</PendButton>
                      </p>
                    ))}
                  </div>
                ) : null}
                {canPlan ? (
                  <div className="grid gap-2 rounded-[10px] border border-brand-200 p-2" data-testid="fu-before-sign">
                    <p className="m-0 text-[15px] font-semibold">{dx(lang, "Follow-up (optional). Add it before you sign: a signed note's care plan is locked.")}</p>
                    {fuForm}
                    {fuList}
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="grid gap-2">
                <p className="m-0 text-[15px] text-muted">{dx(lang, "Draft with the AI Medical Scribe in step 2, or write the note yourself.")}</p>
                <PendButton k="manual" pending={pending} lang={lang} className={`${bQuiet} justify-self-start`} disabled={!open} testId="note-manual" onClick={() => void run(async () => { const n = await api.manualNote(tenant, eid, { subjective: "", objective: "", assessment: "", plan: "" }); return () => (setNote(n), setSoap(n.body as Soap)); }, "manual", "noteOpened")}>{dx(lang, "Write a note")}</PendButton>
              </div>
            )}
            <p className="m-0 mt-1 text-[14px] text-muted">{dx(lang, "Every AI output is a draft until you sign it.")} {tr(lang, "notSubstitute")}</p>
          </section>
          <div className="grid min-w-0 content-start gap-4">
            {transcript ? <TranscriptBox lang={lang} t={transcript} /> : null}
            {open ? <EntriesPanel lang={lang} api={api} tenant={tenant} eid={eid} rec={rec} onChange={reload} onError={setMsg} /> : null}
          </div>
        </div>
      ) : null}

      {step === 3 ? <RxPanel api={api} tenant={tenant} eid={eid} rec={rec} open={open} run={run} pending={pending} lang={lang} review={rxReview} onReview={setRxReview} /> : null}

      {step === 4 ? (
        <section className={`${card} grid gap-3`} data-testid="consult-step-5">
          <h2 className="m-0 flex items-center gap-2 text-[18px] font-semibold"><ShellIcon name="timeline" /> {dx(lang, "Follow-up and finish")}</h2>
          {canPlan ? fuForm : current && LOCKED.includes(current.status) ? <p className="m-0 text-[15px] text-muted" data-testid="fu-locked">{dx(lang, "The note is signed, so its care plan is locked. Follow-ups are added in step 3, before you sign.")}</p> : <p className="m-0 text-[15px] text-muted">{dx(lang, "Write the note in step 3, then add a follow-up there before you sign it.")}</p>}
          {fuList}
          {open ? (
            <Button icon="check" className="justify-self-start" {...busy("finish")} testId="close-consult" onClick={() => void run(async () => { await api.closeEncounter(tenant, eid); return () => setFinished(true); }, "finish")}>{waitFor("finish", dv(lang, "finishVisit"), pt(lang, "finishing"))}</Button>
          ) : <p className="m-0 text-[15px] font-semibold" data-testid="consult-closed">{dx(lang, "This consultation is finished.")}</p>}
        </section>
      ) : null}
      {nav}
    </div>
  );
}

function TranscriptBox({ t, lang = "en" }: { t: Transcript; lang?: Lang }) {
  return (
    <div className="max-h-56 overflow-auto rounded-[10px] bg-brand-50 p-2 text-[15px]" data-testid="scribe-transcript">
      <p className="m-0 mb-1 flex items-center gap-2 text-[14px] text-muted"><SimBadge lang={lang} on={t.is_simulated} /> {t.label}</p>
      {t.segments.map((s, i) => <p key={i} className="m-0"><span className="font-semibold">{s.speaker === "doctor" ? dx(lang, "Doctor") : dx(lang, "Patient")}:</span> {s.text}</p>)}
    </div>
  );
}

// ---------------------------------------------------------------- per-patient lists (one record at a time)
function PerPatient({ api, tenant, title, testId, render, empty, lang = "en" }: { api: ClinicalApi; tenant: string; title: (p: DoctorPatient) => string; testId: string; render: (rec: PatientRecord, p: DoctorPatient) => React.ReactNode; empty: string; lang?: Lang }) {
  const { pts, err } = useDoctorData(api, tenant);
  const [open, setOpen] = useState<string | null>(null);
  const [rec, setRec] = useState<PatientRecord | null>(null);
  const [rErr, setRErr] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    setRec(null);
    setRErr(null);
    if (open) api.record(tenant, open).then(setRec, (e) => setRErr(errText(e)));
  }, [api, tenant, open, tries]);
  if (err) return <p role="alert" className={card}>{err}</p>;
  if (!pts) return <p className={card}>{dx(lang, "Loading.")}</p>;
  if (!pts.length) return <EmptyState icon="users" text={empty} testId={`${testId}-empty`} />;
  return (
    <ul className="m-0 grid list-none gap-2 p-0" data-testid={testId}>
      {pts.map((p) => (
        <li key={p.patient_id} className="grid gap-2 rounded-[12px] border border-[#e4dfe1] bg-white px-3.5 py-2" data-testid={`${testId}-row`}>
          <button type="button" className="flex min-h-11 items-center gap-3 text-left" aria-expanded={open === p.patient_id} onClick={() => setOpen(open === p.patient_id ? null : p.patient_id)} data-testid={`${testId}-open`}>
            <InitialsAvatar name={p.name || "?"} light />
            <span className="flex-1 text-[16px] font-semibold">{title(p.name ? p : { ...p, name: dx(lang, "Name not available") })}</span>
            <DsIcon name={open === p.patient_id ? "chevd" : "chevr"} size={22} className="text-[#5f6166]" />
          </button>
          {open === p.patient_id ? (
            rErr ? (
              <ErrorState text={`${dx(lang, "This patient's record could not be opened.")} ${rErr}`} lang={lang} onRetry={() => setTries((n) => n + 1)} testId={`${testId}-error`} />
            ) : rec ? (
              <>
                {rec.unavailable?.length ? <p className="m-0 text-[14px] text-muted" data-testid={`${testId}-partial`}>{dx(lang, "Some parts of this record could not be opened. The rest is shown.")}</p> : null}
                {render(rec, p)}
              </>
            ) : <p className="m-0">{dx(lang, "Opening.")}</p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function NotesView({ api, tenant, lang, empty, openConsult }: { api: ClinicalApi; tenant: string; lang: Lang; empty: string; openConsult: (pid: string, eid: string, appt?: string | null, step?: number) => void }) {
  const { d, pts } = useDoctorData(api, tenant);
  const [filter, setFilter] = useState<"waiting" | "signed">("waiting");
  const [msg, setMsg] = useState<string | null>(null);
  const amending = usePending(); // UAT fix: Amend pressed twice opens one amendment
  const pending = pendingOf(d);
  const name = (id: string) => pts?.find((p) => p.patient_id === id)?.name || "A patient";
  const openPending = async (pid: string, nid: string) => {
    const r = await api.record(tenant, pid);
    const n = r.notes.find((x) => x.id === nid);
    if (n) openConsult(pid, n.encounter_id);
  };
  return (
    <div className="grid gap-3" data-testid="dr-notes">
      {msg ? <p role="alert" className="m-0 rounded-[10px] border border-danger bg-danger-soft p-2 text-[15px]" data-testid="notes-error">{msg}</p> : null}
      <Segmented label={dx(lang, "Show")} value={filter} onChange={setFilter} options={[{ id: "waiting", label: dv(lang, "waiting", { n: pending.length }), testId: "notes-filter-waiting" }, { id: "signed", label: dv(lang, "signed"), testId: "notes-filter-signed" }]} />
      {filter === "waiting" ? (
        pending.length ? (
          <ul className="m-0 grid list-none gap-2 p-0">
            {pending.map((n) => (
              <li key={n.id} className="flex min-w-0 flex-wrap items-center gap-3 rounded-[12px] border border-[#e4dfe1] bg-white px-3.5 py-[13px]" data-testid="notes-waiting-row">
                <InitialsAvatar name={name(n.patient_id)} light />
                <span className="grid min-w-0 flex-1"><span className="text-[16px] font-semibold">{name(n.patient_id)}</span><span className="text-[14px] text-[#5f6166]">{n.status === "ai_draft" ? dv(lang, "draftScribe") : dv(lang, "draftTyped")}</span></span>
                {n.status === "ai_draft" ? <HelpTip text={tip(lang, "aiDraft")} lang={lang} /> : null}
                <Button kind="secondary" small onClick={() => void openPending(n.patient_id, n.id)} testId="notes-open">{dv(lang, "open")}</Button>
              </li>
            ))}
          </ul>
        ) : <EmptyState icon="note" text={dx(lang, "No notes are waiting for your signature.")} testId="notes-waiting-empty" />
      ) : (
        <PerPatient lang={lang} api={api} tenant={tenant} testId="notes-patient" empty={empty} title={(p) => dx(lang, "Signed notes for {name}", { name: p.name })} render={(rec) => {
          const signed = rec.notes.filter((n) => n.status === "signed" || n.status === "amended");
          if (!rec.areas.notes && !signed.length) return <p className="m-0 text-muted">{dx(lang, "This patient has not shared notes with you.")}</p>;
          return signed.length ? (
            <ul className="m-0 grid list-none gap-2 p-0 text-[15px]">
              {signed.map((n) => (
                  <RowGuard key={n.id} lang={lang} testId="notes-signed-unshown">
                  {() => { const pending = openAmendmentOf(rec.notes, n.id); return (
                  <li className="grid gap-1 rounded-[10px] bg-brand-50 p-2" data-testid="notes-signed-row" data-status={n.status} data-unreadable={n.unreadable ? "1" : undefined}>
                    <span className="flex flex-wrap items-center gap-2"><span className="font-semibold">{n.signed_at ? fmtDay(n.signed_at) : ""}{dx(lang, ", version {n}", { n: n.version })}</span> <span className={chipAi}>{n.status === "amended" ? dx(lang, "Replaced by a newer version") : n.label}</span></span>
                    {n.unreadable ? <p className="m-0 text-muted" data-testid="notes-signed-unreadable">{dx(lang, "This note could not be opened. It stays on record. Please tell the MedBridge team.")}</p> : <p className="m-0">{n.body.assessment}</p>}
                    {canAmend(n) ? (
                      <span><Button kind="secondary" small icon="edit" testId="notes-amend" busy={amending.pending === n.id} disabled={amending.pending !== null && amending.pending !== n.id} onClick={() => void (async () => { if (!amending.start(n.id)) return; setMsg(null); try { if (!pending) await api.amendNote(tenant, n.id, amendBodyOf(n.body)); openConsult(n.patient_id, n.encounter_id, null, 2); } catch (e) { setMsg(errText(e)); } finally { amending.end(); } })()}>{amending.pending === n.id ? pt(lang, "wait") : pending ? dx(lang, "Open the amendment") : dx(lang, "Amend")}</Button></span>
                    ) : null}
                  </li>
                  ); }}
                  </RowGuard>
              ))}
            </ul>
          ) : <p className="m-0 text-muted">{dx(lang, "No signed notes yet.")}</p>;
        }} />
      )}
    </div>
  );
}

function PrescriptionsView({ api, tenant, empty, lang = "en" }: { api: ClinicalApi; tenant: string; empty: string; lang?: Lang }) {
  return (
    <div className="grid gap-4" data-testid="dr-prescriptions">
      <h2 className="m-0 text-[18px] font-bold">{dx(lang, "Prescriptions by patient")}</h2>
      <PerPatient lang={lang} api={api} tenant={tenant} testId="rx-patient" empty={empty} title={(p) => dx(lang, "Prescriptions for {name}", { name: p.name })} render={(rec, p) =>
        rec.prescriptions.length ? (
          <ul className="m-0 grid list-none gap-2 p-0 text-[15px]">
            {rec.prescriptions.map((r) => (
              <RowGuard key={r.id} lang={lang} testId="rx-list-unshown">
              {() => (
              <li className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-brand-200 p-2" data-testid="rx-list-row" data-unreadable={r.unreadable ? "1" : undefined}>
                <span className="grid"><span className="font-semibold">{r.items.map((i) => i.name_as_written).join(", ") || dx(lang, "No medicines yet")}</span><span className="text-[14px] text-muted">{r.signed_at ? dx(lang, "Signed {date}", { date: fmtDay(r.signed_at) }) : dx(lang, "Not signed yet")}, {r.items.length === 1 ? dx(lang, "1 medicine") : dx(lang, "{n} medicines", { n: r.items.length })}</span></span>
                {r.status === "signed" || r.status === "issued" ? <span className="basis-full"><RxNotifyChip api={api} tenant={tenant} rid={r.id} lang={lang} /></span> : null}
                {r.unreadable ? <span className="text-[14px] text-muted" data-testid="rx-list-unreadable">{dx(lang, "Part of this prescription could not be opened, so its PDF is not offered. Please tell the MedBridge team.")}</span> : r.status === "signed" || r.status === "issued" ? <RxListPdfButton api={api} tenant={tenant} rx={r} name={p.name} label={dx(lang, "Download PDF (demo)")} lang={lang} /> : <span className="text-[14px] text-muted">{dx(lang, "Draft")}</span>}
              </li>
              )}
              </RowGuard>
            ))}
          </ul>
        ) : <p className="m-0 text-muted">{dx(lang, "No prescriptions for this patient yet.")}</p>
      } />
      <section className="grid gap-2 rounded-[14px] border border-[#e4dfe1] bg-white p-4" data-testid="dr-check-rx">
        <h2 className="m-0 text-[18px] font-bold">{dx(lang, "Check a printed prescription")}</h2>
        <VerifyView lang={lang} api={api} tenant={tenant} />
      </section>
    </div>
  );
}

function FollowUpsView({ api, tenant, empty, lang = "en" }: { api: ClinicalApi; tenant: string; empty: string; lang?: Lang }) {
  const { d, pts, err, reload } = useDoctorData(api, tenant);
  const [msg, setMsg] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const marking = usePending(); // UAT fix: Mark done pressed twice sends once
  if (err) return <ErrorState text={err} lang={lang} testId="fu-error" />;
  if (!d || !pts) return <LoadingState text={dx(lang, "Loading follow-ups.")} lang={lang} />;
  const name = (id: string) => pts.find((p) => p.patient_id === id)?.name ?? "A patient";
  const today = dayKey(new Date(now));
  const week = dayKey(new Date(now + 7 * 86_400_000));
  const g = (due: string) => (due < today ? "Overdue" : due <= week ? "This week" : "Later");
  if (!d.follow_ups.length) return <EmptyState icon="timeline" text={empty} testId="fu-empty" />;
  return (
    <div className="grid gap-1" data-testid="dr-followups">
      {msg ? <div role="status" className="mb-2"><DsNote icon="checkc">{msg}</DsNote></div> : null}
      {(["Overdue", "This week", "Later"] as const).map((k) => {
        const items = d.follow_ups.filter((f) => g(f.due_on) === k);
        return items.length ? (
          <section key={k} aria-label={dx(lang, k)}>
            <SectionHeader title={dx(lang, k)} />
            <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
              {items.map((f) => (
                <li key={f.id}>
                  <Row
                    lead={<InitialsAvatar name={name(f.patient_id)} light />}
                    title={name(f.patient_id)}
                    sub={`${f.title}, by ${fmtDay(f.due_on)}`}
                    end={<Button kind="secondary" small icon="check" busy={marking.pending === f.id} disabled={marking.pending !== null && marking.pending !== f.id} onClick={async () => { if (!marking.start(f.id)) return; try { await api.carePlanStatus(tenant, f.id, "done"); setMsg(dx(lang, "Marked as done.")); reload(); } catch (e) { setMsg(errText(e)); } finally { marking.end(); } }} testId="fu-done">{marking.pending === f.id ? pt(lang, "wait") : dx(lang, "Mark done")}</Button>}
                    testId="fu-row"
                  />
                </li>
              ))}
            </ul>
          </section>
        ) : null;
      })}
      <p className="m-0 mt-4 text-[14px] text-[#5f6166]">{dx(lang, "Follow-ups planned for the next 14 days at this clinic.")}</p>
    </div>
  );
}

function DocumentsView({ api, tenant, empty, lang = "en" }: { api: ClinicalApi; tenant: string; empty: string; lang?: Lang }) {
  return (
    <>
    {/* wire-ux (2.13): library files patients shared with this doctor (only when the library is served) */}
    <SharedFiles api={api} tenant={tenant} lang={lang} />
    <PerPatient lang={lang} api={api} tenant={tenant} testId="docs-patient" empty={empty} title={(p) => dx(lang, "Reports from {name}", { name: p.name })} render={(rec) => {
      if (!rec.areas.reports) return <p className="m-0 pb-2 text-[15px] text-[#5f6166]" data-testid="docs-not-shared">{dx(lang, "This patient has not shared reports with you.")}</p>;
      return rec.reports?.length ? (
        <ul className="m-0 grid list-none gap-2 p-0 pb-2">
          {rec.reports.map((r) => (
            <li key={r.id} className="flex min-w-0 items-center gap-3 rounded-[10px] bg-[#faf3f5] px-3 py-2.5" data-testid="docs-row">
              <span className="text-[#800020]"><DsIcon name="flask" size={22} /></span>
              <span className="grid min-w-0 flex-1">
                <span className="text-[15px] font-semibold">{r.lab_name ?? dx(lang, "Report")}</span>
                <span className="text-[14px] text-[#5f6166]">{fmtDay(r.report_date)}{rec.attachments.some((a) => a.report_id === r.id) ? ", attached to a consultation" : ""}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="m-0 pb-2 text-[15px] text-[#5f6166]">{dx(lang, "No reports yet.")}</p>;
    }} />
    </>
  );
}

function ScribeView({ api, tenant, lang, onTab }: { api: ClinicalApi; tenant: string; lang: Lang; onTab: (t: DoctorTab) => void }) {
  const { d } = useDoctorData(api, tenant);
  const drafts = pendingOf(d).filter((n) => n.status === "ai_draft").length;
  return (
    <div className="grid gap-4" data-testid="dr-scribe">
      <div className="grid grid-cols-2 gap-2.5">
        <KpiButton value={drafts} label={dx(lang, "AI drafts waiting for your review")} testId="scribe-drafts" onClick={() => onTab("notes")} />
        <KpiButton value={d?.scribe_active ?? 0} label={dx(lang, "Recordings in progress")} testId="kpi-scribe" onClick={() => onTab("consultations")} />
      </div>
      <section className="grid gap-2 rounded-[14px] border border-[#e4dfe1] bg-white p-4">
        <h2 className="m-0 flex items-center gap-2 text-[18px] font-bold"><span className="text-[#800020]"><DsIcon name="mic" size={22} /></span>{dx(lang, "How it works")}<HelpTip text={tip(lang, "aiDraft")} lang={lang} /></h2>
        <ul className="m-0 grid gap-1.5 pl-5 text-[15px]">
          <li>{dx(lang, "It asks the patient's permission first, in their language. Without a clear yes, nothing is recorded.")}</li>
          <li>{dx(lang, "Audio is never kept. Only the written conversation is used to draft the note.")}</li>
          <li>{dx(lang, "You check and change every word. Nothing reaches the patient until you sign it.")}</li>
        </ul>
      </section>
      <DsNote>{dx(lang, "If the scribe is not part of your clinic's plan, step 2 of a consultation says so. Ask your clinic admin.")}</DsNote>
      <Button className="justify-self-start" icon="calendar" onClick={() => onTab("appointments")} testId="scribe-start">{dx(lang, "Start from an appointment")}</Button>
    </div>
  );
}

/** Medical reference: the cited reference search, opened from the top bar on any doctor screen. */
export function MedicalReference({ api, tenant, lang, onClose }: { api: ClinicalApi; tenant: string; lang: Lang; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose} data-testid="medref-overlay">
      <div role="dialog" aria-modal="true" aria-labelledby="medref-title" className="flex h-full w-full max-w-[560px] flex-col gap-3 overflow-y-auto bg-brand-50 p-4" onClick={(e) => e.stopPropagation()} data-testid="medref-panel">
        <div className="flex items-center justify-between gap-2">
          <h2 id="medref-title" className="m-0 flex items-center gap-2 text-[20px] font-bold text-brand-600"><ShellIcon name="book" /> {ts(lang, "medRef")}</h2>
          <button type="button" className={bQuiet} onClick={onClose} data-testid="medref-close">{ts(lang, "close")}</button>
        </div>
        <p className="m-0 text-[15px] text-muted">{ts(lang, "medRefPurpose")}</p>
        <AssistantView api={api} tenant={tenant} lang={lang} />
      </div>
    </div>
  );
}

export function DoctorWorkspace({ api, tenant, lang, tab, setTab, doctorName, emptyFor, onChart }: { api: ClinicalApi; tenant: string; lang: Lang; tab: DoctorTab; setTab: (t: DoctorTab) => void; doctorName: string; emptyFor: (t: DoctorTab) => string; onChart?: (open: boolean) => void }) {
  const [pid, setPid] = useState<string | null>(null);
  // M10 Phase 2b (d-chart): while a chart is open its back header "Patient chart" is the page heading. Leaving
  // Patients for another page closes the chart, so coming back shows the list and its level-2 switch again
  // (the patient stays picked for a visit in progress).
  const [chart, setChart] = useState(false);
  useEffect(() => {
    if (tab !== "patients") setChart(false);
  }, [tab]);
  const chartOpen = tab === "patients" && chart && pid !== null;
  useEffect(() => onChart?.(chartOpen), [onChart, chartOpen]);
  const [eid, setEid] = useState<string | null>(null);
  const [apptId, setApptId] = useState<string | null>(null); // the appointment a visit was started from (Join video)
  const [startStep, setStartStep] = useState(0); // M10 G7: Notes > Amend opens the visit at its note step
  const [err, setErr] = useState<string | null>(null);
  const openChart = useCallback((p: string) => (setPid(p), setChart(true), setTab("patients")), [setTab]);
  const openConsult = useCallback((p: string, e: string, appt: string | null = null, step = 0) => (setPid(p), setEid(e), setApptId(appt), setStartStep(step), setTab("consultations")), [setTab]);
  const starting = useRef(false); // UAT fix: Start visit pressed twice opens one visit
  const startFor = useCallback(
    async (p: DoctorPatient) => {
      if (starting.current) return;
      starting.current = true;
      setErr(null);
      try {
        openConsult(p.patient_id, await api.openEncounter(tenant, p.patient_id, p.next_appointment?.mode ?? "video", p.next_appointment?.id ?? null), p.next_appointment?.id ?? null);
      } catch (e) {
        setErr(errText(e));
      } finally {
        starting.current = false;
      }
    },
    [api, tenant, openConsult],
  );
  const key = useMemo(() => `${tenant}`, [tenant]);
  return (
    <div className="grid gap-4" data-testid="doctor-clinical" key={key}>
      {err ? <p role="alert" className="m-0 rounded-[10px] border border-danger bg-danger-soft p-2" data-testid="dr-error">{err}</p> : null}
      {tab === "today" ? <CalendarReconnectNotice lang={lang} tenantId={tenant} /> : null}
      {tab === "today" ? <TodayView api={api} tenant={tenant} lang={lang} doctorName={doctorName} onTab={setTab} openChart={openChart} startFor={startFor} empty={emptyFor("today")} /> : null}
      {tab === "appointments" ? <ScheduleView api={api} tenant={tenant} lang={lang} openChart={openChart} startFor={startFor} empty={emptyFor("appointments")} /> : null}
      {tab === "patients" ? <PatientsView lang={lang} api={api} tenant={tenant} pid={chart ? pid : null} setPid={(p) => { if (p) setPid(p); setChart(p !== null); }} onConsult={(e) => (setEid(e), setApptId(null), setTab("consultations"))} /> : null}
      {tab === "consultations" ? (pid && eid ? <ConsultationFlow key={eid} api={api} tenant={tenant} lang={lang} pid={pid} eid={eid} apptId={apptId} startStep={startStep} onPick={() => setTab("patients")} onDone={() => (setEid(null), setTab("today"))} onBack={() => setTab("appointments")} /> : <EmptyState icon="stethoscope" text={emptyFor("consultations")} action={dx(lang, "Go to appointments")} onAction={() => setTab("appointments")} testId="consult-empty" />) : null}
      {tab === "scribe" ? <ScribeView api={api} tenant={tenant} lang={lang} onTab={setTab} /> : null}
      {tab === "notes" ? <NotesView api={api} tenant={tenant} lang={lang} empty={emptyFor("notes")} openConsult={openConsult} /> : null}
      {tab === "prescriptions" ? <PrescriptionsView lang={lang} api={api} tenant={tenant} empty={emptyFor("prescriptions")} /> : null}
      {tab === "followups" ? <FollowUpsView lang={lang} api={api} tenant={tenant} empty={emptyFor("followups")} /> : null}
      {tab === "documents" ? <DocumentsView lang={lang} api={api} tenant={tenant} empty={emptyFor("documents")} /> : null}
    </div>
  );
}
