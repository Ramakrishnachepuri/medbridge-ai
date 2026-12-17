// M7 Doctor workspace (M7-IA-SPEC.md section 2): Today, Appointments, Patients, Consultations (a
// five-step guided visit with the AI Medical Scribe), AI Medical Scribe, Clinical notes,
// Prescriptions, Follow-ups and Documents, plus the Medical reference panel from the top bar. Built
// from the M2 blocks (DoctorClinical.tsx); every rule (consent before recording, step-up before signing,
// telemedicine list rules, safety checks, what the patient shared) is still enforced by the database.
// Lists that need a patient's record are opened one patient at a time, on purpose: every record read
// is recorded in that patient's access history.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { reveal, REVEAL_MARGIN, useReveal } from "../ui/reveal";
import { dx, dxs } from "./drText";
import { ApiError } from "../types";
import { type Lang, tip, ts } from "../shell/i18n";
import { dayKey, fmtDay, fmtTime, fmtWhen, MODE_WORD } from "../shell/format";
import { ShellIcon } from "../shell/icons";
import { EmptyState, HelpTip, Steps } from "../shell/parts";
import { Initials } from "../shell/WorkspaceShell";
import { td } from "../shell/dashText";
import { tu } from "../shell/ui2Text";
import { Card, ModeChip, StatCard } from "../shell/ui";
import { bPrimary, bQuiet, bSecondary, bDanger, card, chipAi } from "./brand";
import { AssistantView, EntriesPanel, PatientsView, Recorder, RxPanel, SimBadge, SoapEditor, StepUpDialog, VerifyView } from "./DoctorClinical";
import { tr } from "./i18n";
import { errText } from "./words";
import { SCRIPTS } from "./logic";
import { buildRxPdf } from "./pdf";
import type { ClinicalApi, Dashboard, DoctorPatient, Note, PatientRecord, Soap, Transcript } from "./types";
import { CLINIC_TZ, daysFromToday } from "../shell/zone";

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

function Tile({ label, value, icon, testId, onClick, help, lang }: { label: string; value: number | string; icon: Parameters<typeof ShellIcon>[0]["name"]; testId: string; onClick: () => void; help?: string; lang: Lang }) {
  return <StatCard label={label} value={value} icon={icon} testId={testId} onClick={onClick} help={help} lang={lang} />;
}

// ---------------------------------------------------------------- Today
function TodayView({ api, tenant, lang, onTab, openChart, startFor, empty }: { api: ClinicalApi; tenant: string; lang: Lang; doctorName: string; onTab: (t: DoctorTab) => void; openChart: (pid: string) => void; startFor: (p: DoctorPatient) => void; empty: string }) {
  const { d, pts, err } = useDoctorData(api, tenant);
  const [now] = useState(() => Date.now());
  if (err) return <p role="alert" className={card}>{err}</p>;
  if (!d || !pts) return <p className={card}>{tr(lang, "loadingDay")}</p>;
  const name = (id: string) => pts.find((p) => p.patient_id === id)?.name ?? "A patient";
  const coming = pts.filter((p) => p.next_appointment && new Date(p.next_appointment.starts_at).getTime() > now - 3600_000).sort((a, b) => a.next_appointment!.starts_at.localeCompare(b.next_appointment!.starts_at));
  const next = coming[0];
  const pending = pendingOf(d);
  // Today shows follow-ups due in the next 14 days (as before M7); the Follow-ups tab shows all of them
  const soon = dayKey(new Date(now + 14 * 86_400_000));
  const dueSoon = d.follow_ups.filter((f) => f.due_on <= soon);
  const nothing = !coming.length && !pending.length && !dueSoon.length;
  const modeLabel = (m: string) => (m === "in_person" || m === "in_clinic" ? td(lang, "inClinic") : m === "video" ? td(lang, "video") : dxs(lang, MODE_WORD[m]) ?? m);
  const quick: [string, Parameters<typeof ShellIcon>[0]["name"], DoctorTab, string][] = [
    [td(lang, "newConsult"), "stethoscope", "consultations", "consultations"],
    [td(lang, "notes"), "note", "notes", "notes"],
    [td(lang, "prescriptions"), "pill", "prescriptions", "prescriptions"],
    [td(lang, "followUps"), "timeline", "followups", "followups"],
  ];
  return (
    <div className="grid gap-5" data-testid="dr-today">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Tile label={tr(lang, "todays")} value={d.todays_appointments} icon="calendar" testId="kpi-today" onClick={() => onTab("appointments")} lang={lang} />
        <Tile label={tr(lang, "pending")} value={pendingCount(d)} icon="note" testId="kpi-pending" onClick={() => onTab("notes")} help={tip(lang, "notesToSign")} lang={lang} />
        <Tile label={tr(lang, "followUpsSoon")} value={d.follow_ups_due} icon="timeline" testId="kpi-followups" onClick={() => onTab("followups")} help={tip(lang, "followUpsDue")} lang={lang} />
        <Tile label={tr(lang, "consults7")} value={d.consultations_7d} icon="stethoscope" testId="kpi-consults" onClick={() => onTab("consultations")} lang={lang} />
      </div>
      {nothing ? <EmptyState icon="dashboard" text={empty} testId="dr-today-empty" /> : null}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card title={td(lang, "todaysSchedule")} icon="calendar" testId="dr-schedule" action={<button type="button" className={bQuiet} onClick={() => onTab("appointments")} data-testid="dr-schedule-all">{td(lang, "viewAll")}</button>}>
          {next ? (
            <section className="grid gap-2 rounded-[14px] border-2 border-brand-600 bg-brand-50 p-3" data-testid="dash-patient">
              <h3 className="m-0 flex items-center gap-2 text-[16px] font-bold text-brand-600"><ShellIcon name="clock" size={18} /> {tr(lang, "nextUp")}</h3>
              {/* M9 UI-2: the name and time keep at least 14rem; below the two-column layout (820 px iPad, phones) the
                  buttons always sit under them. M9 final: the full-width card at 820 px had room for both on one line
                  after the UI-2 grid change, so the wrap is now set by screen size, not by how wide the text renders. */}
              <div className="flex flex-wrap items-center gap-3" data-testid="dr-next-row">
                <Initials name={next.name} size={44} />
                <span className="grid min-w-0 flex-1 basis-[14rem]" data-testid="dr-next-text">
                  <span className="text-[18px] font-semibold">{next.name}</span>
                  <span className="text-[15px] text-muted">{fmtWhen(next.next_appointment!.starts_at)}, {dxs(lang, MODE_WORD[next.next_appointment!.mode]) ?? next.next_appointment!.mode}, {kindWord(next.next_appointment!.kind)}</span>
                </span>
                <span className="flex flex-wrap gap-2 max-lg:basis-full">
                  <button type="button" className={bQuiet} onClick={() => openChart(next.patient_id)} data-testid="dr-next-chart">{tr(lang, "openChart")}</button>
                  <button type="button" className={bPrimary} onClick={() => startFor(next)} data-testid="dr-next-start"><ShellIcon name="stethoscope" size={18} /> {tr(lang, "startConsult")}</button>
                </span>
              </div>
            </section>
          ) : (
            <p className="m-0 text-[15px] text-muted" data-testid="dr-schedule-empty">{td(lang, "scheduleEmpty")}</p>
          )}
          {coming.length ? (
            // M9 UI-2 (mockup "Today's Schedule"): every visit coming up as a table (time, patient, visit,
            // in clinic or video) when the card is wide enough, and as stacked cards on a phone. One list
            // in the page either way (ARIA table roles), so nothing is read twice.
            <div className="@container" data-testid="dr-coming">
              <div role="table" aria-label={tu(lang, "schedTable")} className="grid" data-testid="dr-sched-table">
                <div role="row" className="hidden gap-3 border-b border-brand-200 px-2 pb-2 text-[13px] font-semibold text-muted @xl:grid @xl:grid-cols-[6.5rem_minmax(0,1fr)_7rem_7.5rem_auto]">
                  <span role="columnheader">{td(lang, "time")}</span><span role="columnheader">{td(lang, "patient")}</span><span role="columnheader">{td(lang, "visit")}</span><span role="columnheader">{td(lang, "mode")}</span><span role="columnheader"><span className="sr-only">{tr(lang, "openChart")}</span></span>
                </div>
                {coming.map((p, i) => (
                  <div key={p.patient_id} role="row" className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-[14px] border border-brand-200 bg-white p-3 @xl:mt-0 @xl:grid-cols-[6.5rem_minmax(0,1fr)_7rem_7.5rem_auto] @xl:rounded-none @xl:border-0 @xl:border-b @xl:border-brand-100 @xl:px-2 @xl:py-2.5 @xl:last:border-0" data-testid="dr-sched-row">
                    <span role="cell" className="grid justify-items-start text-[15px] font-semibold text-ink">{fmtTime(p.next_appointment!.starts_at)}<span className="block text-[13px] font-normal text-muted">{fmtDay(p.next_appointment!.starts_at)}</span>{i === 0 ? <span className="mt-1 rounded-full bg-brand-600 px-2 py-0.5 text-[12px] font-bold text-white" data-testid="dr-sched-next">{tu(lang, "nextChip")}</span> : null}</span>
                    <span role="cell" className="flex min-w-0 items-center gap-2 @max-xl:order-first @max-xl:col-span-2"><Initials name={p.name} size={30} /><span className="min-w-0 font-semibold leading-snug [overflow-wrap:anywhere]">{p.name}</span></span>
                    <span role="cell" className="text-[14px] text-muted">{kindWord(p.next_appointment!.kind)}</span>
                    <span role="cell"><ModeChip mode={p.next_appointment!.mode} label={modeLabel(p.next_appointment!.mode)} /></span>
                    <span role="cell" className="@max-xl:col-span-2"><button type="button" className={`${bQuiet} !min-h-11 !px-3 !text-[15px]`} onClick={() => openChart(p.patient_id)} data-testid="dr-sched-open">{tr(lang, "openChart")}</button></span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </Card>
        <div className="grid content-start gap-5">
          <Card testId="dr-scribe-card">
            <div className="flex items-start gap-3">
              <span className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-[0_10px_20px_-10px_rgba(128,0,32,0.9)]"><ShellIcon name="mic" size={26} /></span>
              <span className="grid gap-1">
                <h2 className="m-0 text-[18px] font-bold text-brand-600">{td(lang, "scribeTitle")}</h2>
                <p className="m-0 text-[14px] text-muted">{td(lang, "scribeLine")}</p>
              </span>
            </div>
            <button type="button" className={`${bPrimary} justify-self-start`} onClick={() => onTab("scribe")} data-testid="dr-scribe-open"><ShellIcon name="mic" size={18} /> {td(lang, "scribeOpen")}</button>
          </Card>
          <Card title={td(lang, "quickActions")} icon="dashboard" testId="dr-quick">
            <div className="grid grid-cols-2 gap-2">
              {quick.map(([label, icon, t, id]) => (
                <button key={id} type="button" onClick={() => onTab(t)} className="flex min-h-[72px] flex-col items-center justify-center gap-1 rounded-[14px] border border-brand-200 bg-white p-2 text-[14px] font-semibold text-ink hover:border-brand-600 hover:text-brand-600" data-testid={`dr-quick-${id}`}>
                  <ShellIcon name={icon} size={22} className="text-brand-600" />
                  {label}
                </button>
              ))}
            </div>
          </Card>
        </div>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card testId="dr-attention">
          <h2 className="m-0 flex items-center gap-2 text-[17px] font-bold text-brand-600"><ShellIcon name="note" /> {tr(lang, "notesWaiting")}</h2>
          {pending.length ? (
            <ul className="m-0 grid list-none gap-1 p-0 text-[15px]">
              {pending.map((n) => (
                <li key={n.id} className="flex flex-wrap items-center justify-between gap-2" data-testid="dr-pending-row">
                  <span>{name(n.patient_id)}: {n.status === "ai_draft" ? tr(lang, "aiDraftCheck") : tr(lang, "yourDraftFinish")}</span>
                  <button type="button" className={bQuiet} onClick={() => onTab("notes")}>{tr(lang, "openNotes")}</button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 text-[15px] text-muted">{tr(lang, "noNotesWaiting")}</p>
          )}
        </Card>
        <Card testId="dash-followups">
          <h2 className="m-0 flex items-center gap-2 text-[17px] font-bold text-brand-600"><ShellIcon name="timeline" /> {tr(lang, "followUps")}</h2>
          {dueSoon.length ? (
            <ul className="m-0 grid list-none gap-1 p-0 text-[15px]">
              {dueSoon.map((f) => (
                <li key={f.id}>{fmtDay(f.due_on)}: {f.title} ({name(f.patient_id)})</li>
              ))}
            </ul>
          ) : (
            <p className="m-0 text-[15px] text-muted">{tr(lang, "nothingDue14")}</p>
          )}
        </Card>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Appointments
function AppointmentsView({ api, tenant, lang, openChart, startFor, empty }: { api: ClinicalApi; tenant: string; lang: Lang; openChart: (pid: string) => void; startFor: (p: DoctorPatient) => void; empty: string }) {
  const { pts, err } = useDoctorData(api, tenant);
  const [now] = useState(() => Date.now());
  if (err) return <p role="alert" className={card}>{err}</p>;
  if (!pts) return <p className={card}>{tr(lang, "loadingAppts")}</p>;
  const list = pts.filter((p) => p.next_appointment).sort((a, b) => a.next_appointment!.starts_at.localeCompare(b.next_appointment!.starts_at));
  if (!list.length) return <EmptyState icon="calendar" text={empty} testId="dr-appts-empty" />;
  const today = dayKey(new Date(now));
  const tomorrow = dayKey(new Date(now + 86_400_000));
  const group = (iso: string) => (dayKey(iso) === today ? "Today" : dayKey(iso) === tomorrow ? "Tomorrow" : dayKey(iso) < today ? "Earlier" : "Later");
  const GROUP_KEY = { Today: "apptToday", Tomorrow: "tomorrow", Later: "later", Earlier: "earlier" } as const;
  const groups = (["Today", "Tomorrow", "Later", "Earlier"] as const).map((g) => [g, list.filter((p) => group(p.next_appointment!.starts_at) === g)] as const).filter(([, l]) => l.length);
  return (
    <div className="grid gap-4" data-testid="dr-appointments">
      {groups.map(([g, l]) => (
        <section key={g} className={card}>
          <h2 className="mb-2 mt-0 text-[17px] font-semibold">{tr(lang, GROUP_KEY[g])}</h2>
          <ul className="m-0 grid list-none gap-2 p-0">
            {l.map((p) => (
              <li key={p.patient_id} className="flex flex-wrap items-center gap-3 rounded-[12px] border border-brand-200 p-3" data-testid="appt-row" data-appt-id={p.next_appointment!.id}>
                <span className="inline-flex min-w-20 items-center justify-center rounded-[10px] bg-brand-100 px-2 py-2 text-[16px] font-bold text-brand-600">{fmtTime(p.next_appointment!.starts_at)}</span>
                <span className="grid min-w-0 flex-1">
                  <span className="font-semibold">{p.name}</span>
                  <span className="text-[14px] text-muted">{fmtDay(p.next_appointment!.starts_at)}, {dxs(lang, MODE_WORD[p.next_appointment!.mode]) ?? p.next_appointment!.mode}, {kindWord(p.next_appointment!.kind)}</span>
                </span>
                <span className="flex flex-wrap gap-2">
                  <button type="button" className={bQuiet} onClick={() => openChart(p.patient_id)} data-testid="appt-open">{tr(lang, "openPatient")}</button>
                  <button type="button" className={bPrimary} onClick={() => startFor(p)} data-testid="appt-start"><ShellIcon name="stethoscope" size={18} /> {tr(lang, "startConsult")}</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="m-0 text-[14px] text-muted">{tr(lang, "timesIndia")}</p>
    </div>
  );
}

// ---------------------------------------------------------------- Consultation, five steps
const LOCKED = ["signed", "amended", "discarded"];
const STEP_KEYS = ["stepPatient", "stepListen", "stepReview", "stepRx", "stepFinish"] as const;

function ConsultationFlow({ api, tenant, lang, pid, eid, onPick, onDone }: { api: ClinicalApi; tenant: string; lang: Lang; pid: string; eid: string; onPick: () => void; onDone: () => void }) {
  const [rec, setRec] = useState<PatientRecord | null>(null);
  const [step, setStep] = useState(0);
  const stepNames = STEP_KEYS.map((k) => tr(lang, k));
  const [consented, setConsented] = useState(false);
  const [notice, setNotice] = useState<{ title: string; body: string; ai_written: boolean } | null>(null);
  const [said, setSaid] = useState(false);
  const [script, setScript] = useState(SCRIPTS[0].id);
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [soap, setSoap] = useState<Soap>({ subjective: "", objective: "", assessment: "", plan: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const [stepUp, setStepUp] = useState<null | (() => Promise<void>)>(null);
  const [fuDays, setFuDays] = useState("90");
  const [fuTitle, setFuTitle] = useState("Follow-up consultation");
  const [finished, setFinished] = useState(false);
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
  const msgRef = useReveal<HTMLParagraphElement>(msg);
  const run = async (f: () => Promise<void>) => {
    setMsg(null);
    try {
      await f();
      await reload();
    } catch (e) {
      if (e instanceof ApiError && e.code === "step_up_required") setStepUp(() => f);
      else setMsg(errText(e));
    }
  };
  if (!rec) return <p className={card}>{dx(lang, "Opening the consultation.")}</p>;
  if (!enc) return <EmptyState icon="stethoscope" text={dx(lang, "This consultation could not be found. Pick the patient again.")} action={dx(lang, "Go to patients")} onAction={onPick} />;
  const open = enc.status === "open";
  const current = note ?? rec.notes.find((n) => n.encounter_id === eid && n.status !== "discarded" && n.status !== "amended") ?? null;
  // A note's care plan can change only before it is signed (0004 care_plan_guard), so the follow-up
  // form sits with the note in step 3 and stays in step 5 only while the note is unsigned.
  const canPlan = Boolean(current && !LOCKED.includes(current.status) && open);
  const fuForm = current ? (
            <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => (e.preventDefault(), run(async () => { const due = daysFromToday(CLINIC_TZ, Number(fuDays)); await api.addCarePlan(tenant, eid, current.id, "follow_up", fuTitle, due); }))} data-testid="fu-form">
              <label className="grid gap-1 text-[14px] font-semibold">{dx(lang, "Ask the patient to come back in")}
                <select className="min-h-11 rounded-[10px] border border-ink/35 px-2 font-normal" value={fuDays} onChange={(e) => setFuDays(e.target.value)} data-testid="fu-days">
                  <option value="7">{dx(lang, "1 week")}</option><option value="14">{dx(lang, "2 weeks")}</option><option value="30">{dx(lang, "1 month")}</option><option value="90">{dx(lang, "3 months")}</option><option value="180">{dx(lang, "6 months")}</option>
                </select>
              </label>
              <label className="grid min-w-56 flex-1 gap-1 text-[14px] font-semibold">{dx(lang, "What for")}
                <input className="min-h-11 rounded-[10px] border border-ink/35 px-3 font-normal" value={fuTitle} maxLength={120} onChange={(e) => setFuTitle(e.target.value)} data-testid="fu-title" />
              </label>
              <button type="submit" className={bSecondary} disabled={fuTitle.trim().length < 3} data-testid="fu-add">{dx(lang, "Add follow-up")}</button>
            </form>
  ) : null;
  const fuFollow = rec.care_plan.filter((c) => c.kind === "follow_up");
  const fuList = fuFollow.length ? (
    <ul className="m-0 grid list-none gap-1 p-0 text-[15px]" data-testid="fu-list">
      {fuFollow.map((c) => <li key={c.id}>{c.title}{c.due_on ? `, by ${fmtDay(c.due_on)}` : ""}</li>)}
    </ul>
  ) : null;
  const nav = (
    <div className="flex flex-wrap items-center justify-between gap-2" data-testid="consult-nav">
      <button type="button" className={bQuiet} disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))} data-testid="consult-back"><ShellIcon name="arrowLeft" size={18} /> {tr(lang, "back")}</button>
      <span className="text-[14px] font-semibold text-muted" data-testid="consult-step-label">{tr(lang, "stepOf").replace("{n}", String(step + 1))}: {stepNames[step]}</span>
      {step < 4 ? (
        <button type="button" className={bSecondary} onClick={() => setStep((s) => Math.min(4, s + 1))} data-testid="consult-next">{step === 3 && !rec.prescriptions.some((r) => r.encounter_id === eid) ? tr(lang, "skipRx") : step === 0 && !consented ? tr(lang, "skipRec") : tr(lang, "next")} <ShellIcon name="arrowRight" size={18} /></button>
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
      {stepUp ? <StepUpDialog lang={lang} api={api} onCancel={() => setStepUp(null)} onDone={() => { const f = stepUp; setStepUp(null); void run(f); }} /> : null}
      <div className={`${card} flex flex-wrap items-center gap-3`} data-testid="consult-header">
        <Initials name={rec.patient.name} size={44} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-[18px] font-semibold">{rec.patient.name}</span>
          <span className="text-[14px] text-muted">{dxs(lang, MODE_WORD[enc.mode_used]) ?? enc.mode_used}, {enc.follow_up ? "follow-up consultation" : "first consultation"}, {open ? "in progress" : "finished"}</span>
        </span>
      </div>
      <div ref={stepsRef} tabIndex={-1} className={`outline-none ${REVEAL_MARGIN}`}><Steps steps={stepNames} current={step} onPick={setStep} testId="consult-steps" /></div>
      {msg ? <p ref={msgRef} tabIndex={-1} role="alert" className={`m-0 rounded-[10px] border border-danger bg-danger-soft p-2 text-[15px] outline-none ${REVEAL_MARGIN}`} data-testid="consult-error">{msg}</p> : null}

      {step === 0 ? (
        <section className={`${card} grid gap-3`} data-testid="consult-step-1">
          <h2 className="m-0 flex items-center gap-2 text-[18px] font-semibold"><ShellIcon name="shield" /> {dx(lang, "Ask the patient before you record")}</h2>
          {!consented ? (
            <div className="grid gap-2" data-testid="scribe-consent">
              <p className="m-0 text-[15px]">{dx(lang, "Read this to the patient. Record only if they clearly say yes. You can also skip recording and write the note yourself.")}</p>
              {notice ? <div className="rounded-[10px] bg-brand-50 p-3 text-[15px]"><p className="m-0 font-semibold">{notice.title}</p><p className="m-0">{notice.body}</p>{notice.ai_written ? <p className="m-0 mt-1 text-[13px] text-muted">{dx(lang, "AI-written, not medically or legally reviewed. The English notice is the reference.")}</p> : null}</div> : null}
              <label className="flex items-start gap-2 text-[15px]"><input type="checkbox" className="mt-1 h-5 w-5" checked={said} onChange={(e) => setSaid(e.target.checked)} data-testid="scribe-consent-check" /> {dx(lang, "I read this to the patient and they clearly said yes to recording.")}</label>
              <button type="button" disabled={!said || !open} className={`${bPrimary} justify-self-start`} data-testid="scribe-consent-save" onClick={() => run(async () => { await api.recordingConsent(tenant, eid, lang); setConsented(true); setStep(1); })}>{dx(lang, "Save the patient's yes")}</button>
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
              <Recorder lang={lang} onStopped={(s) => run(async () => { setTranscript(await api.transcript(tenant, eid, script, "browser_audio_mock", s)); })} />
              <div className="flex flex-wrap items-end gap-2">
                <label className="grid gap-1 text-[14px] font-semibold">{dx(lang, "Practice conversation (demo, no microphone)")}
                  <select className="min-h-11 rounded-[10px] border border-brand-200 px-2 font-normal" value={script} onChange={(e) => setScript(e.target.value)} data-testid="scribe-script">
                    {SCRIPTS.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
                  </select>
                </label>
                <button type="button" className={bSecondary} data-testid="scribe-transcribe" onClick={() => run(async () => { setTranscript(await api.transcript(tenant, eid, script, "mock_script", 0)); })}>{dx(lang, "Write out the conversation")}</button>
                <button type="button" className={bDanger} data-testid="scribe-withdraw" onClick={() => run(async () => { await api.withdrawRecording(tenant, eid); setConsented(false); setSaid(false); setTranscript(null); setNote(null); setStep(0); })}>{dx(lang, "Patient changed their mind: stop and delete")}</button>
              </div>
              {transcript ? <TranscriptBox lang={lang} t={transcript} /> : null}
              <button type="button" className={`${bPrimary} justify-self-start`} disabled={!transcript && !open} data-testid="scribe-draft" onClick={() => run(async () => { const n = await api.noteDraft(tenant, eid); setNote(n); setSoap(n.body as Soap); setStep(2); })}><ShellIcon name="note" size={18} /> {dx(lang, "Draft the note")}</button>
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
                <SoapEditor lang={lang} value={note ? soap : (current.body as Soap)} readOnly={current.status === "signed"} onChange={(s) => (setNote(current), setSoap(s))} />
                {current.status === "signed" ? (
                  <p className="m-0 text-[14px] font-semibold text-brand-600" data-testid="note-signed">{dx(lang, "Signed and locked. Any change needs an amendment.")}</p>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className={bQuiet} data-testid="note-save" onClick={() => run(async () => { const n = await api.saveNote(tenant, current.id, soap); setNote(n); setSoap(n.body as Soap); })}>{dx(lang, "Save edits")}</button>
                    <button type="button" className={bPrimary} data-testid="note-approve" onClick={() => run(async () => { if (note) await api.saveNote(tenant, current.id, soap); const n = await api.approveNote(tenant, current.id); setNote(n); })}>{tr(lang, "reviewApprove")}</button>
                    <HelpTip text={tip(lang, "stepUp")} lang={lang} />
                  </div>
                )}
                {current.care_plan_suggestions?.length && current.status !== "signed" ? (
                  <div className="rounded-[10px] bg-brand-50 p-2 text-[15px]" data-testid="careplan-suggest">
                    <p className="m-0 font-semibold">{dx(lang, "Suggested care plan (AI draft)")}</p>
                    {current.care_plan_suggestions.map((c) => (
                      <p key={c.title} className="m-0 flex flex-wrap items-center gap-2">{c.title}
                        <button type="button" className={bQuiet} onClick={() => run(async () => { const due = c.due_days ? daysFromToday(CLINIC_TZ, c.due_days) : null; await api.addCarePlan(tenant, eid, current.id, c.kind, c.title, due); })}>{dx(lang, "Add")}</button>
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
                <button type="button" className={`${bQuiet} justify-self-start`} disabled={!open} data-testid="note-manual" onClick={() => run(async () => { const n = await api.manualNote(tenant, eid, { subjective: "", objective: "", assessment: "", plan: "" }); setNote(n); setSoap(n.body as Soap); })}>{dx(lang, "Write a note")}</button>
              </div>
            )}
            <p className="m-0 mt-1 text-[13px] text-muted">{dx(lang, "Every AI output is a draft until you sign it.")} {tr(lang, "notSubstitute")}</p>
          </section>
          <div className="grid min-w-0 content-start gap-4">
            {transcript ? <TranscriptBox lang={lang} t={transcript} /> : null}
            {open ? <EntriesPanel lang={lang} api={api} tenant={tenant} eid={eid} rec={rec} onChange={reload} onError={setMsg} /> : null}
          </div>
        </div>
      ) : null}

      {step === 3 ? <RxPanel api={api} tenant={tenant} eid={eid} rec={rec} open={open} run={run} lang={lang} /> : null}

      {step === 4 ? (
        <section className={`${card} grid gap-3`} data-testid="consult-step-5">
          <h2 className="m-0 flex items-center gap-2 text-[18px] font-semibold"><ShellIcon name="timeline" /> {dx(lang, "Follow-up and finish")}</h2>
          {canPlan ? fuForm : current && LOCKED.includes(current.status) ? <p className="m-0 text-[15px] text-muted" data-testid="fu-locked">{dx(lang, "The note is signed, so its care plan is locked. Follow-ups are added in step 3, before you sign.")}</p> : <p className="m-0 text-[15px] text-muted">{dx(lang, "Write the note in step 3, then add a follow-up there before you sign it.")}</p>}
          {fuList}
          {open ? (
            <button type="button" className={`${bPrimary} justify-self-start`} data-testid="close-consult" onClick={() => run(async () => { await api.closeEncounter(tenant, eid); setFinished(true); })}><ShellIcon name="check" size={18} /> {dx(lang, "Finish consultation")}</button>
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
      <p className="m-0 mb-1 flex items-center gap-2 text-[13px] text-muted"><SimBadge lang={lang} on={t.is_simulated} /> {t.label}</p>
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
  useEffect(() => {
    setRec(null);
    setRErr(null);
    if (open) api.record(tenant, open).then(setRec, (e) => setRErr(errText(e)));
  }, [api, tenant, open]);
  if (err) return <p role="alert" className={card}>{err}</p>;
  if (!pts) return <p className={card}>{dx(lang, "Loading.")}</p>;
  if (!pts.length) return <EmptyState icon="users" text={empty} testId={`${testId}-empty`} />;
  return (
    <ul className="m-0 grid list-none gap-2 p-0" data-testid={testId}>
      {pts.map((p) => (
        <li key={p.patient_id} className={`${card} grid gap-2`} data-testid={`${testId}-row`}>
          <button type="button" className="flex min-h-11 items-center gap-3 text-left" aria-expanded={open === p.patient_id} onClick={() => setOpen(open === p.patient_id ? null : p.patient_id)} data-testid={`${testId}-open`}>
            <Initials name={p.name} />
            <span className="flex-1 font-semibold">{title(p)}</span>
            <ShellIcon name={open === p.patient_id ? "check" : "arrowRight"} size={18} className="text-brand-600" />
          </button>
          {open === p.patient_id ? (rErr ? <p role="alert" className="m-0">{rErr}</p> : rec ? render(rec, p) : <p className="m-0">{dx(lang, "Opening.")}</p>) : null}
        </li>
      ))}
    </ul>
  );
}

function NotesView({ api, tenant, lang, empty, openConsult }: { api: ClinicalApi; tenant: string; lang: Lang; empty: string; openConsult: (pid: string, eid: string) => void }) {
  const { d, pts } = useDoctorData(api, tenant);
  const [filter, setFilter] = useState<"waiting" | "signed">("waiting");
  const pending = pendingOf(d);
  const name = (id: string) => pts?.find((p) => p.patient_id === id)?.name ?? "A patient";
  const openPending = async (pid: string, nid: string) => {
    const r = await api.record(tenant, pid);
    const n = r.notes.find((x) => x.id === nid);
    if (n) openConsult(pid, n.encounter_id);
  };
  return (
    <div className="grid gap-3" data-testid="dr-notes">
      <div className="flex flex-wrap gap-2" role="group" aria-label={dx(lang, "Show")}>
        <button type="button" aria-pressed={filter === "waiting"} className={filter === "waiting" ? bPrimary : bQuiet} onClick={() => setFilter("waiting")} data-testid="notes-filter-waiting">{dx(lang, "Waiting for your signature ({n})", { n: pending.length })}</button>
        <button type="button" aria-pressed={filter === "signed"} className={filter === "signed" ? bPrimary : bQuiet} onClick={() => setFilter("signed")} data-testid="notes-filter-signed">{dx(lang, "Signed notes")}</button>
      </div>
      {filter === "waiting" ? (
        pending.length ? (
          <ul className="m-0 grid list-none gap-2 p-0">
            {pending.map((n) => (
              <li key={n.id} className={`${card} flex flex-wrap items-center gap-3`} data-testid="notes-waiting-row">
                <Initials name={name(n.patient_id)} />
                <span className="grid flex-1"><span className="font-semibold">{name(n.patient_id)}</span><span className="text-[14px] text-muted">{n.status === "ai_draft" ? dx(lang, "AI draft, written by the AI Medical Scribe") : dx(lang, "Your draft")}</span></span>
                {n.status === "ai_draft" ? <HelpTip text={tip(lang, "aiDraft")} lang={lang} /> : null}
                <button type="button" className={bPrimary} onClick={() => void openPending(n.patient_id, n.id)} data-testid="notes-open">{dx(lang, "Check and sign")}</button>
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
              {signed.map((n) => <li key={n.id} className="rounded-[10px] bg-brand-50 p-2" data-testid="notes-signed-row"><span className="font-semibold">{n.signed_at ? fmtDay(n.signed_at) : ""}{dx(lang, ", version {n}", { n: n.version })}</span> <span className={chipAi}>{n.label}</span><p className="m-0 mt-1">{n.body.assessment}</p></li>)}
            </ul>
          ) : <p className="m-0 text-muted">{dx(lang, "No signed notes yet.")}</p>;
        }} />
      )}
    </div>
  );
}

function downloadRx(r: PatientRecord["prescriptions"][number], name: string) {
  const bytes = buildRxPdf(r, name, new Date(r.signed_at ?? Date.now()));
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `MedBridge-demo-prescription-${r.id.slice(0, 8)}.pdf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function PrescriptionsView({ api, tenant, empty, lang = "en" }: { api: ClinicalApi; tenant: string; empty: string; lang?: Lang }) {
  return (
    <div className="grid gap-4" data-testid="dr-prescriptions">
      <div className="grid gap-2" data-testid="dr-check-rx">
        <h2 className="m-0 flex items-center gap-2 text-[18px] font-semibold text-brand-600"><ShellIcon name="shield" /> {dx(lang, "Check a printed prescription")}</h2>
        <VerifyView lang={lang} api={api} tenant={tenant} />
      </div>
      <h2 className="m-0 text-[18px] font-semibold">{dx(lang, "Prescriptions by patient")}</h2>
      <PerPatient lang={lang} api={api} tenant={tenant} testId="rx-patient" empty={empty} title={(p) => dx(lang, "Prescriptions for {name}", { name: p.name })} render={(rec, p) =>
        rec.prescriptions.length ? (
          <ul className="m-0 grid list-none gap-2 p-0 text-[15px]">
            {rec.prescriptions.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-brand-200 p-2" data-testid="rx-list-row">
                <span className="grid"><span className="font-semibold">{r.items.map((i) => i.name_as_written).join(", ") || dx(lang, "No medicines yet")}</span><span className="text-[14px] text-muted">{r.signed_at ? dx(lang, "Signed {date}", { date: fmtDay(r.signed_at) }) : dx(lang, "Not signed yet")}, {r.items.length === 1 ? dx(lang, "1 medicine") : dx(lang, "{n} medicines", { n: r.items.length })}</span></span>
                {r.status === "signed" || r.status === "issued" ? <button type="button" className={bQuiet} onClick={() => downloadRx(r, p.name)} data-testid="rx-list-pdf"><ShellIcon name="download" size={16} /> {dx(lang, "Download PDF (demo)")}</button> : <span className="text-[14px] text-muted">{dx(lang, "Draft")}</span>}
              </li>
            ))}
          </ul>
        ) : <p className="m-0 text-muted">{dx(lang, "No prescriptions for this patient yet.")}</p>
      } />
    </div>
  );
}

function FollowUpsView({ api, tenant, empty, lang = "en" }: { api: ClinicalApi; tenant: string; empty: string; lang?: Lang }) {
  const { d, pts, err, reload } = useDoctorData(api, tenant);
  const [msg, setMsg] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  if (err) return <p role="alert" className={card}>{err}</p>;
  if (!d || !pts) return <p className={card}>{dx(lang, "Loading follow-ups.")}</p>;
  const name = (id: string) => pts.find((p) => p.patient_id === id)?.name ?? "A patient";
  const today = dayKey(new Date(now));
  const week = dayKey(new Date(now + 7 * 86_400_000));
  const g = (due: string) => (due < today ? "Overdue" : due <= week ? "This week" : "Later");
  if (!d.follow_ups.length) return <EmptyState icon="timeline" text={empty} testId="fu-empty" />;
  return (
    <div className="grid gap-4" data-testid="dr-followups">
      {msg ? <p role="status" className="m-0 rounded-[10px] bg-brand-100 p-2">{msg}</p> : null}
      {(["Overdue", "This week", "Later"] as const).map((k) => {
        const items = d.follow_ups.filter((f) => g(f.due_on) === k);
        return items.length ? (
          <section key={k} className={card}>
            <h2 className="mb-2 mt-0 text-[17px] font-semibold">{dx(lang, k)}</h2>
            <ul className="m-0 grid list-none gap-2 p-0">
              {items.map((f) => (
                <li key={f.id} className="flex flex-wrap items-center gap-3" data-testid="fu-row">
                  <Initials name={name(f.patient_id)} />
                  <span className="grid flex-1"><span className="font-semibold">{name(f.patient_id)}</span><span className="text-[14px] text-muted">{f.title}, by {fmtDay(f.due_on)}</span></span>
                  <button type="button" className={bQuiet} onClick={async () => { try { await api.carePlanStatus(tenant, f.id, "done"); setMsg(dx(lang, "Marked as done.")); reload(); } catch (e) { setMsg(errText(e)); } }} data-testid="fu-done">{dx(lang, "Mark done")}</button>
                </li>
              ))}
            </ul>
          </section>
        ) : null;
      })}
      <p className="m-0 text-[14px] text-muted">{dx(lang, "Follow-ups planned for the next 14 days at this clinic.")}</p>
    </div>
  );
}

function DocumentsView({ api, tenant, empty, lang = "en" }: { api: ClinicalApi; tenant: string; empty: string; lang?: Lang }) {
  return (
    <PerPatient lang={lang} api={api} tenant={tenant} testId="docs-patient" empty={empty} title={(p) => dx(lang, "Reports from {name}", { name: p.name })} render={(rec) => {
      if (!rec.areas.reports) return <p className="m-0 text-muted" data-testid="docs-not-shared">{dx(lang, "This patient has not shared reports with you.")}</p>;
      return rec.reports?.length ? (
        <ul className="m-0 grid list-none gap-1 p-0 text-[15px]">
          {rec.reports.map((r) => <li key={r.id} data-testid="docs-row">{fmtDay(r.report_date)}, {r.lab_name ?? dx(lang, "Report")}{rec.attachments.some((a) => a.report_id === r.id) ? ", attached to a consultation" : ""}</li>)}
        </ul>
      ) : <p className="m-0 text-muted">{dx(lang, "No reports yet.")}</p>;
    }} />
  );
}

function ScribeView({ api, tenant, lang, onTab }: { api: ClinicalApi; tenant: string; lang: Lang; onTab: (t: DoctorTab) => void }) {
  const { d } = useDoctorData(api, tenant);
  const drafts = pendingOf(d).filter((n) => n.status === "ai_draft").length;
  return (
    <div className="grid gap-4" data-testid="dr-scribe">
      <section className={`${card} grid gap-2`}>
        <h2 className="m-0 text-[18px] font-semibold">{dx(lang, "How it works")}</h2>
        <ul className="m-0 grid gap-1 pl-5 text-[15px]">
          <li>{dx(lang, "It asks the patient's permission first, in their language. Without a clear yes, nothing is recorded.")}</li>
          <li>{dx(lang, "Audio is never kept. Only the written conversation is used to draft the note.")}</li>
          <li>{dx(lang, "You check and change every word. Nothing reaches the patient until you sign it.")}</li>
        </ul>
        <p className="m-0 text-[14px] text-muted">{dx(lang, "If the scribe is not part of your clinic's plan, step 2 of a consultation says so. Ask your clinic admin.")}</p>
      </section>
      <div className="grid gap-3 sm:grid-cols-2">
        <Tile label={dx(lang, "AI drafts waiting for your review")} value={drafts} icon="note" testId="scribe-drafts" onClick={() => onTab("notes")} help={tip(lang, "aiDraft")} lang={lang} />
        <Tile label={dx(lang, "Recordings in progress")} value={d?.scribe_active ?? 0} icon="mic" testId="kpi-scribe" onClick={() => onTab("consultations")} lang={lang} />
      </div>
      <button type="button" className={`${bPrimary} justify-self-start`} onClick={() => onTab("appointments")} data-testid="scribe-start">{dx(lang, "Start from an appointment")}</button>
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

export function DoctorWorkspace({ api, tenant, lang, tab, setTab, doctorName, emptyFor }: { api: ClinicalApi; tenant: string; lang: Lang; tab: DoctorTab; setTab: (t: DoctorTab) => void; doctorName: string; emptyFor: (t: DoctorTab) => string }) {
  const [pid, setPid] = useState<string | null>(null);
  const [eid, setEid] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const openChart = useCallback((p: string) => (setPid(p), setTab("patients")), [setTab]);
  const openConsult = useCallback((p: string, e: string) => (setPid(p), setEid(e), setTab("consultations")), [setTab]);
  const startFor = useCallback(
    async (p: DoctorPatient) => {
      setErr(null);
      try {
        openConsult(p.patient_id, await api.openEncounter(tenant, p.patient_id, p.next_appointment?.mode ?? "video", p.next_appointment?.id ?? null));
      } catch (e) {
        setErr(errText(e));
      }
    },
    [api, tenant, openConsult],
  );
  const key = useMemo(() => `${tenant}`, [tenant]);
  return (
    <div className="grid gap-4" data-testid="doctor-clinical" key={key}>
      {err ? <p role="alert" className="m-0 rounded-[10px] border border-danger bg-danger-soft p-2" data-testid="dr-error">{err}</p> : null}
      {tab === "today" ? <TodayView api={api} tenant={tenant} lang={lang} doctorName={doctorName} onTab={setTab} openChart={openChart} startFor={startFor} empty={emptyFor("today")} /> : null}
      {tab === "appointments" ? <AppointmentsView api={api} tenant={tenant} lang={lang} openChart={openChart} startFor={startFor} empty={emptyFor("appointments")} /> : null}
      {tab === "patients" ? <PatientsView lang={lang} api={api} tenant={tenant} pid={pid} setPid={setPid} onConsult={(e) => (setEid(e), setTab("consultations"))} /> : null}
      {tab === "consultations" ? (pid && eid ? <ConsultationFlow key={eid} api={api} tenant={tenant} lang={lang} pid={pid} eid={eid} onPick={() => setTab("patients")} onDone={() => (setEid(null), setTab("today"))} /> : <EmptyState icon="stethoscope" text={emptyFor("consultations")} action={dx(lang, "Go to appointments")} onAction={() => setTab("appointments")} testId="consult-empty" />) : null}
      {tab === "scribe" ? <ScribeView api={api} tenant={tenant} lang={lang} onTab={setTab} /> : null}
      {tab === "notes" ? <NotesView api={api} tenant={tenant} lang={lang} empty={emptyFor("notes")} openConsult={openConsult} /> : null}
      {tab === "prescriptions" ? <PrescriptionsView lang={lang} api={api} tenant={tenant} empty={emptyFor("prescriptions")} /> : null}
      {tab === "followups" ? <FollowUpsView lang={lang} api={api} tenant={tenant} empty={emptyFor("followups")} /> : null}
      {tab === "documents" ? <DocumentsView lang={lang} api={api} tenant={tenant} empty={emptyFor("documents")} /> : null}
    </div>
  );
}
