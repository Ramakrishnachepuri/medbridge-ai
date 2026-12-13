// M2 Doctor workspace: dashboard, patients, consultation (AI Medical Scribe with consent, SOAP
// draft review and approval with step-up, problems, vitals, attachments, care plan), prescriptions
// (TPG gating, checks, approval, demo PDF), Ask MedBridge (cited reference answers) and verify.
// Every rule is enforced by the database; this screen only shows what it allows.
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../types";
import { bDanger, bPrimary, bQuiet, bSecondary, card, chipAi, input } from "./brand";
import { type Lang, tr } from "./i18n";
import { BrandMark, Icon, type IconName, Initials } from "./Icon";
import { SCRIPTS, sha256hex, VITAL_LABEL } from "./logic";
import { buildRxPdf, parseQrPayload, qrPayload } from "./pdf";
import type { AskResult, Check, ClinicalApi, Dashboard, DoctorPatient, Med, Note, PatientRecord, Rx, Soap, Transcript } from "./types";

type View = "dashboard" | "patients" | "consultation" | "assistant" | "verify";
const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));

export function SimBadge({ on }: { on: boolean | undefined }) {
  return on ? <span className="inline-flex items-center rounded-full border-2 border-danger bg-white px-2 py-0.5 text-[13px] font-bold uppercase text-danger" data-testid="sim-badge">Simulated</span> : null;
}

function AiItemEdit({ dose, freq, onSave, disabled }: { dose: string; freq: string; onSave: (d: string, f: string) => void; disabled: boolean }) {
  const [d, setD] = useState(dose);
  const [f, setF] = useState(freq);
  const changed = d !== dose || f !== freq;
  return (
    <span className="flex w-full flex-wrap items-end gap-2" data-testid="rx-item-edit">
      <label className="grid gap-1 text-[13px] font-semibold">Dose<input className={input} value={d} onChange={(e) => setD(e.target.value)} data-testid="rx-item-dose" /></label>
      <label className="grid gap-1 text-[13px] font-semibold">How often<input className={input} value={f} onChange={(e) => setF(e.target.value)} /></label>
      <button type="button" className={bQuiet} disabled={disabled || !changed} onClick={() => onSave(d, f)} data-testid="rx-item-save">Save my edit and mark reviewed</button>
      <span className="text-[13px] text-muted">A simulated AI suggestion must be edited by you before it can be signed.</span>
    </span>
  );
}

export function StepUpDialog({ api, onDone, onCancel }: { api: Pick<ClinicalApi, "stepUp" | "stepUpHint">; onDone: () => void; onCancel: () => void }) {
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const hint = api.stepUpHint();
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="stepup-title" className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" data-testid="stepup-dialog">
      <form
        className={`${card} grid w-full max-w-sm gap-3`}
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api.stepUp(code);
            onDone();
          } catch (x) {
            setErr(errText(x));
          }
        }}
      >
        <h2 id="stepup-title" className="flex items-center gap-2 text-[18px] font-semibold text-brand-600"><Icon name="shield" /> Confirm it is you</h2>
        <p className="text-[15px]">This step needs your authenticator code again (valid for 5 minutes).</p>
        {hint ? <p className="rounded-[10px] bg-brand-100 p-2 text-[14px]" data-testid="stepup-hint">{hint}</p> : null}
        <label className="grid gap-1 text-[15px] font-semibold">
          Authenticator code
          <input className={input} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} data-testid="stepup-code" />
        </label>
        {err ? <p className="text-[15px] text-danger" role="alert">{err}</p> : null}
        <div className="flex gap-2">
          <button type="submit" className={bPrimary} data-testid="stepup-submit">Confirm</button>
          <button type="button" className={bQuiet} onClick={onCancel}>Cancel</button>
        </div>
      </form>
    </div>
  );
}

function Kpi({ label, value, icon, testId }: { label: string; value: number | string; icon: IconName; testId: string }) {
  return (
    <div className={`${card} flex items-center gap-3`} data-testid={testId}>
      <span className="inline-flex h-11 w-11 items-center justify-center rounded-[12px] bg-brand-100 text-brand-600"><Icon name={icon} /></span>
      <span className="flex flex-col">
        <span className="text-[13px] font-semibold text-muted">{label}</span>
        <span className="text-[24px] font-bold leading-tight text-ink">{value}</span>
      </span>
    </div>
  );
}

function SoapEditor({ value, onChange, readOnly }: { value: Soap; onChange: (s: Soap) => void; readOnly: boolean }) {
  const rows: [keyof Soap, string][] = [["subjective", "S  Subjective"], ["objective", "O  Objective"], ["assessment", "A  Assessment"], ["plan", "P  Plan"]];
  return (
    <div className="grid gap-2">
      {rows.map(([k, label]) => (
        <label key={k} className="grid gap-1 text-[14px] font-semibold text-brand-600">
          {label}
          <textarea className="min-h-16 rounded-[10px] border border-ink/30 p-2 text-[15px] font-normal text-ink" readOnly={readOnly} value={String(value[k] ?? "")} onChange={(e) => onChange({ ...value, [k]: e.target.value })} data-testid={`soap-${k}`} />
        </label>
      ))}
    </div>
  );
}

export function DoctorClinical({ api, tenant, doctorName }: { api: ClinicalApi; tenant: string; doctorName: string }) {
  const [view, setView] = useState<View>("dashboard");
  const [lang, setLang] = useState<Lang>("en");
  const [pid, setPid] = useState<string | null>(null);
  const [eid, setEid] = useState<string | null>(null);
  const go = (v: View) => setView(v);
  const nav: [View, IconName, string][] = [
    ["dashboard", "dashboard", tr(lang, "dashboard")],
    ["patients", "users", tr(lang, "patients")],
    ["consultation", "stethoscope", tr(lang, "consultation")],
    ["assistant", "sparkle", tr(lang, "assistant")],
    ["verify", "qr", tr(lang, "verify")],
  ];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] overflow-hidden rounded-[18px] border border-brand-200 bg-brand-50 md:grid-cols-[230px_minmax(0,1fr)]" data-testid="doctor-clinical">
      <aside className="min-w-0 bg-brand-600 p-3 text-white">
        <div className="mb-3 px-2 py-1"><BrandMark inverted /></div>
        <nav aria-label="Doctor workspace" className="flex gap-1 overflow-x-auto md:flex-col">
          {nav.map(([v, icon, label]) => (
            <button key={v} type="button" onClick={() => go(v)} aria-current={view === v ? "page" : undefined} className={`flex min-h-11 shrink-0 items-center gap-2 rounded-[10px] px-3 text-left text-[15px] font-semibold ${view === v ? "bg-white text-brand-600" : "text-white hover:bg-brand-700"}`} data-testid={`dc-nav-${v}`}>
              <Icon name={icon} size={18} /> {label}
            </button>
          ))}
        </nav>
        <p className="mt-4 hidden px-2 text-[12px] text-white/80 md:block">Secure by Design. Synthetic data only.</p>
      </aside>
      <main className="grid min-w-0 content-start gap-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[22px] font-bold text-ink">{nav.find((n) => n[0] === view)?.[2]}</h2>
          <span className="flex items-center gap-2">
            <label className="flex items-center gap-1 text-[14px]">
              <span className="sr-only">Language</span>
              <select className="min-h-11 rounded-[10px] border border-brand-200 bg-white px-2" value={lang} onChange={(e) => setLang(e.target.value as Lang)} data-testid="dc-lang">
                <option value="en">English</option>
                <option value="te">తెలుగు</option>
                <option value="hi">हिंदी</option>
              </select>
            </label>
            <Initials name={doctorName} />
          </span>
        </div>
        {lang !== "en" ? <p className="text-[13px] text-muted" data-testid="dc-lang-note">{tr(lang, "langNote")}</p> : null}
        {view === "dashboard" ? <DashboardView api={api} tenant={tenant} lang={lang} onOpen={(p) => (setPid(p), go("patients"))} /> : null}
        {view === "patients" ? <PatientsView api={api} tenant={tenant} pid={pid} setPid={setPid} onConsult={(e) => (setEid(e), go("consultation"))} /> : null}
        {view === "consultation" ? <ConsultationView api={api} tenant={tenant} lang={lang} pid={pid} eid={eid} onPick={() => go("patients")} /> : null}
        {view === "assistant" ? <AssistantView api={api} tenant={tenant} lang={lang} /> : null}
        {view === "verify" ? <VerifyView api={api} tenant={tenant} /> : null}
      </main>
    </div>
  );
}

function DashboardView({ api, tenant, lang, onOpen }: { api: ClinicalApi; tenant: string; lang: Lang; onOpen: (pid: string) => void }) {
  const [d, setD] = useState<Dashboard | null>(null);
  const [pts, setPts] = useState<DoctorPatient[]>([]);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    Promise.all([api.dashboard(tenant), api.patients(tenant)]).then(([a, b]) => (setD(a), setPts(b)), (e) => setErr(errText(e)));
  }, [api, tenant]);
  if (err) return <p role="alert">{err}</p>;
  if (!d) return <p>Loading the dashboard.</p>;
  const pending = Array.isArray(d.pending_notes) ? d.pending_notes.length : d.pending_notes;
  const name = (id: string) => pts.find((p) => p.patient_id === id)?.name ?? "Patient";
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label={tr(lang, "todays")} value={d.todays_appointments} icon="calendar" testId="kpi-today" />
        <Kpi label={tr(lang, "consults7")} value={d.consultations_7d} icon="stethoscope" testId="kpi-consults" />
        <Kpi label={tr(lang, "pending")} value={pending} icon="note" testId="kpi-pending" />
        <Kpi label={tr(lang, "scribeActive")} value={d.scribe_active} icon="mic" testId="kpi-scribe" />
        <Kpi label={tr(lang, "followUps")} value={d.follow_ups_due} icon="calendar" testId="kpi-followups" />
      </div>
      <section className={card}>
        <h3 className="mb-2 text-[17px] font-semibold">My patients today</h3>
        {pts.length ? (
          <ul className="grid gap-2">
            {pts.map((p) => (
              <li key={p.patient_id} className="flex flex-wrap items-center gap-3" data-testid="dash-patient">
                <Initials name={p.name} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-semibold">{p.name}</span>
                  <span className="text-[14px] text-muted">{p.next_appointment ? `${new Date(p.next_appointment.starts_at).toLocaleString("en-IN")}, ${p.next_appointment.mode}, ${p.next_appointment.kind === "follow_up" ? "follow-up" : "first consult"}` : "No appointment today"}</span>
                </span>
                <button type="button" className={bSecondary} onClick={() => onOpen(p.patient_id)}>Open chart</button>
              </li>
            ))}
          </ul>
        ) : (
          <p>No patients have shared access with you in this organisation.</p>
        )}
      </section>
      <section className={card} data-testid="dash-followups">
        <h3 className="mb-2 text-[17px] font-semibold">{tr(lang, "followUps")}</h3>
        {d.follow_ups.length ? (
          <ul className="grid gap-1 text-[15px]">
            {d.follow_ups.map((f) => (
              <li key={f.id}>{f.due_on}: {f.title} ({name(f.patient_id)})</li>
            ))}
          </ul>
        ) : (
          <p className="text-[15px] text-muted">Nothing due in the next 14 days.</p>
        )}
      </section>
    </div>
  );
}

function PatientsView({ api, tenant, pid, setPid, onConsult }: { api: ClinicalApi; tenant: string; pid: string | null; setPid: (p: string) => void; onConsult: (eid: string) => void }) {
  const [q, setQ] = useState("");
  const [list, setList] = useState<DoctorPatient[]>([]);
  const [rec, setRec] = useState<PatientRecord | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [mode, setMode] = useState("video");
  useEffect(() => {
    const t = setTimeout(() => api.patients(tenant, q).then(setList, (e) => setErr(errText(e))), 150);
    return () => clearTimeout(t);
  }, [api, tenant, q]);
  const load = useCallback(() => {
    if (pid) api.record(tenant, pid).then(setRec, (e) => setErr(errText(e)));
  }, [api, tenant, pid]);
  useEffect(load, [load]);
  const appt = list.find((p) => p.patient_id === pid)?.next_appointment;
  return (
    <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
      <section className={card}>
        <label className="flex items-center gap-2 rounded-[10px] border border-brand-200 px-2">
          <Icon name="search" size={18} />
          <span className="sr-only">Search patients</span>
          <input className="min-h-11 w-full bg-transparent outline-none" placeholder="Search by name" value={q} onChange={(e) => setQ(e.target.value)} data-testid="pt-search" />
        </label>
        <ul className="mt-2 grid gap-1">
          {list.map((p) => (
            <li key={p.patient_id}>
              <button type="button" onClick={() => setPid(p.patient_id)} aria-current={p.patient_id === pid ? "true" : undefined} className={`flex min-h-12 w-full items-center gap-2 rounded-[10px] px-2 text-left ${p.patient_id === pid ? "bg-brand-100" : "hover:bg-brand-50"}`} data-testid="pt-row">
                <Initials name={p.name} /> <span className="font-semibold">{p.name}</span>
              </button>
            </li>
          ))}
          {!list.length ? <li className="text-[15px] text-muted">Only patients who shared access with you appear here.</li> : null}
        </ul>
      </section>
      <section className="grid content-start gap-3">
        {err ? <p role="alert">{err}</p> : null}
        {!rec ? <p className={card}>Pick a patient to see their chart.</p> : (
          <>
            <div className={`${card} flex flex-wrap items-center gap-3`} data-testid="chart-header">
              <Initials name={rec.patient.name} />
              <span className="flex flex-1 flex-col">
                <span className="text-[18px] font-semibold">{rec.patient.name}</span>
                <span className="text-[14px] text-muted">Born {rec.patient.dob ?? "unknown"}, {rec.patient.sex ?? ""}, prefers {rec.patient.language}</span>
              </span>
              <label className="flex items-center gap-1 text-[14px]">Mode
                <select className="min-h-11 rounded-[10px] border border-brand-200 px-2" value={mode} onChange={(e) => setMode(e.target.value)} data-testid="consult-mode">
                  <option value="video">Video</option><option value="audio">Audio</option><option value="text">Text</option><option value="in_person">In person</option>
                </select>
              </label>
              <button type="button" className={bPrimary} data-testid="start-consult" onClick={async () => {
                try {
                  onConsult(await api.openEncounter(tenant, rec.patient.id, mode, appt?.id ?? null));
                } catch (e) { setErr(errText(e)); }
              }}><Icon name="stethoscope" size={18} /> Start consultation</button>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <section className={card} data-testid="chart-problems"><h3 className="mb-1 font-semibold">Problems</h3>{rec.problems.length ? <ul className="text-[15px]">{rec.problems.map((p) => <li key={p.id}>{p.description}{p.code ? ` (${p.code})` : ""}, {p.status}</li>)}</ul> : <p className="text-[15px] text-muted">None recorded.</p>}</section>
              <section className={card} data-testid="chart-vitals"><h3 className="mb-1 font-semibold">Vitals</h3>{rec.vitals.length ? <ul className="text-[15px]">{rec.vitals.slice(0, 6).map((v) => <li key={v.id}>{VITAL_LABEL[v.kind] ?? v.kind}: {v.value} ({v.source.replace("_", " ")}, {new Date(v.measured_at).toLocaleDateString("en-IN")})</li>)}</ul> : <p className="text-[15px] text-muted">None recorded.</p>}</section>
              <section className={card} data-testid="chart-medicines"><h3 className="mb-1 font-semibold">Medicines and allergies</h3>{rec.areas.medicines ? <ul className="text-[15px]">{rec.medicines?.map((m) => <li key={m.id}>{m.name_as_written}</li>)}{rec.allergies?.map((a) => <li key={a.id} className="font-semibold text-danger">Allergy: {a.substance}</li>)}</ul> : <p className="text-[15px] text-muted" data-testid="chart-no-medicines">Not shared with you.</p>}</section>
              <section className={card} data-testid="chart-reports"><h3 className="mb-1 font-semibold">Reports</h3>{rec.areas.reports ? <ul className="text-[15px]">{rec.reports?.map((r) => <li key={r.id}>{r.report_date}, {r.lab_name ?? "Report"}</li>)}</ul> : <p className="text-[15px] text-muted">Not shared with you.</p>}</section>
            </div>
            <section className={card} data-testid="chart-history">
              <h3 className="mb-2 font-semibold">Consultation history</h3>
              <ul className="grid gap-2 text-[15px]">
                {rec.encounters.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{new Date(e.started_at).toLocaleDateString("en-IN")}</span> {e.doctor_name}, {e.mode_used}, {e.status}{e.follow_up ? ", follow-up" : ""}
                    {e.mine && e.status === "open" ? <button type="button" className={bQuiet} onClick={() => onConsult(e.id)}>Continue</button> : null}
                  </li>
                ))}
                {rec.notes.filter((n) => n.status === "signed" || n.status === "amended").map((n) => (
                  <li key={n.id} className="rounded-[10px] bg-brand-50 p-2"><span className="font-semibold">Note v{n.version}</span>: {n.label}. {n.body.assessment ?? ""}</li>
                ))}
              </ul>
            </section>
          </>
        )}
      </section>
    </div>
  );
}

function Recorder({ onStopped }: { onStopped: (seconds: number) => void }) {
  const [state, setState] = useState<"idle" | "rec" | "unsupported">(typeof navigator !== "undefined" && navigator.mediaDevices && "MediaRecorder" in window ? "idle" : "unsupported");
  const [secs, setSecs] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const started = useRef(0);
  useEffect(() => {
    if (state !== "rec") return;
    const t = setInterval(() => setSecs(Math.round((Date.now() - started.current) / 1000)), 500);
    return () => clearInterval(t);
  }, [state]);
  if (state === "unsupported") return <p className="text-[14px] text-muted">Microphone recording is not available in this browser. Use a scripted consultation.</p>;
  const mm = `${String(Math.floor(secs / 60)).padStart(2, "0")}:${String(secs % 60).padStart(2, "0")}`;
  return state === "rec" ? (
    <div className="flex flex-wrap items-center gap-3" data-testid="rec-live">
      <span className="flex items-center gap-2 font-semibold text-danger"><span className="h-3 w-3 rounded-full bg-danger" aria-hidden="true" /> Recording (with consent)</span>
      <span className="rounded-[8px] bg-brand-100 px-2 py-1 font-mono text-[16px]" aria-live="off">{mm}</span>
      <button type="button" className={bDanger} onClick={() => {
        rec.current?.stop();
        rec.current?.stream.getTracks().forEach((t) => t.stop());
        rec.current = null; // the recorded audio is never kept or uploaded in this build
        setState("idle");
        onStopped(secs);
      }}><Icon name="stop" size={18} /> Stop</button>
    </div>
  ) : (
    <button type="button" className={bSecondary} data-testid="rec-start" onClick={async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const r = new MediaRecorder(stream);
        r.ondataavailable = () => undefined; // chunks are dropped: no raw audio is kept
        r.start(1000);
        rec.current = r;
        started.current = Date.now();
        setSecs(0);
        setState("rec");
      } catch {
        setState("unsupported");
      }
    }}><Icon name="mic" size={18} /> Record with microphone</button>
  );
}

function ConsultationView({ api, tenant, lang, pid, eid, onPick }: { api: ClinicalApi; tenant: string; lang: Lang; pid: string | null; eid: string | null; onPick: () => void }) {
  const [rec, setRec] = useState<PatientRecord | null>(null);
  const [consented, setConsented] = useState(false);
  const [notice, setNotice] = useState<{ title: string; body: string; ai_written: boolean } | null>(null);
  const [said, setSaid] = useState(false);
  const [script, setScript] = useState(SCRIPTS[0].id);
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [soap, setSoap] = useState<Soap>({ subjective: "", objective: "", assessment: "", plan: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const [stepUp, setStepUp] = useState<null | (() => Promise<void>)>(null);
  const reload = useCallback(async () => {
    if (pid) setRec(await api.record(tenant, pid));
  }, [api, tenant, pid]);
  useEffect(() => {
    void reload();
  }, [reload]);
  useEffect(() => {
    api.recordingNotice(lang).then(setNotice, () => setNotice(null));
  }, [api, lang]);
  const enc = rec?.encounters.find((e) => e.id === eid);
  useEffect(() => setConsented(Boolean(enc?.recording_consent)), [enc?.recording_consent]);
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
  if (!eid || !enc) return <div className={card}><p>No consultation is open. Pick a patient and start one.</p><button type="button" className={`${bSecondary} mt-2`} onClick={onPick}>Go to patients</button></div>;
  const open = enc.status === "open";
  const current = note ?? rec?.notes.find((n) => n.encounter_id === eid && n.status !== "discarded" && n.status !== "amended") ?? null;
  return (
    <div className="grid gap-4">
      {stepUp ? <StepUpDialog api={api} onCancel={() => setStepUp(null)} onDone={() => { const f = stepUp; setStepUp(null); void run(f); }} /> : null}
      <div className={`${card} flex flex-wrap items-center gap-2`} data-testid="consult-header">
        <Initials name={rec?.patient.name ?? ""} />
        <span className="flex flex-1 flex-col"><span className="font-semibold">{rec?.patient.name}</span><span className="text-[14px] text-muted">{enc.mode_used}, {enc.follow_up ? "follow-up (TPG)" : "first consultation (TPG)"}, {enc.status}</span></span>
        {open ? <button type="button" className={bQuiet} data-testid="close-consult" onClick={() => run(async () => { await api.closeEncounter(tenant, eid); })}>Close consultation</button> : null}
      </div>
      {msg ? <p role="alert" className="rounded-[10px] border border-danger bg-danger-soft p-2 text-[15px]" data-testid="consult-error">{msg}</p> : null}
      <div className="grid gap-4 xl:grid-cols-2">
        <section className={card} data-testid="scribe-panel">
          <h3 className="mb-2 flex items-center gap-2 text-[17px] font-semibold"><Icon name="mic" /> {tr(lang, "scribe")}</h3>
          {!consented ? (
            <div className="grid gap-2" data-testid="scribe-consent">
              {notice ? <div className="rounded-[10px] bg-brand-50 p-3 text-[15px]"><p className="font-semibold">{notice.title}</p><p>{notice.body}</p>{notice.ai_written ? <p className="mt-1 text-[13px] text-muted">AI-written, not medically or legally reviewed. The English notice is the reference.</p> : null}</div> : null}
              <label className="flex items-start gap-2 text-[15px]"><input type="checkbox" className="mt-1 h-5 w-5" checked={said} onChange={(e) => setSaid(e.target.checked)} data-testid="scribe-consent-check" /> I read this to the patient and they clearly said yes to recording.</label>
              <button type="button" disabled={!said || !open} className={bPrimary} data-testid="scribe-consent-save" onClick={() => run(async () => { await api.recordingConsent(tenant, eid, lang); setConsented(true); })}>Record consent</button>
            </div>
          ) : (
            <div className="grid gap-3">
              <p className="flex items-center gap-2 text-[15px] font-semibold text-brand-600" data-testid="scribe-consent-on"><Icon name="shield" size={18} /> Patient consented to recording. Audio is never kept.</p>
              <Recorder onStopped={(s) => run(async () => { setTranscript(await api.transcript(tenant, eid, script, "browser_audio_mock", s)); })} />
              <div className="flex flex-wrap items-end gap-2">
                <label className="grid gap-1 text-[14px] font-semibold">Scripted consultation (mock transcription)
                  <select className="min-h-11 rounded-[10px] border border-brand-200 px-2 font-normal" value={script} onChange={(e) => setScript(e.target.value)} data-testid="scribe-script">
                    {SCRIPTS.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
                  </select>
                </label>
                <button type="button" className={bSecondary} data-testid="scribe-transcribe" onClick={() => run(async () => { setTranscript(await api.transcript(tenant, eid, script, "mock_script", 0)); })}>Transcribe</button>
                <button type="button" className={bDanger} data-testid="scribe-withdraw" onClick={() => run(async () => { await api.withdrawRecording(tenant, eid); setConsented(false); setSaid(false); setTranscript(null); setNote(null); })}>Stop and delete</button>
              </div>
              {transcript ? (
                <div className="max-h-56 overflow-auto rounded-[10px] bg-brand-50 p-2 text-[15px]" data-testid="scribe-transcript">
                  <p className="mb-1 flex items-center gap-2 text-[13px] text-muted"><SimBadge on={transcript.is_simulated} /> {transcript.label}</p>
                  {transcript.segments.map((s, i) => <p key={i}><span className="font-semibold">{s.speaker === "doctor" ? "Doctor" : "Patient"}:</span> {s.text}</p>)}
                </div>
              ) : null}
              <button type="button" className={bPrimary} disabled={!transcript && !open} data-testid="scribe-draft" onClick={() => run(async () => { const n = await api.noteDraft(tenant, eid); setNote(n); setSoap(n.body as Soap); })}><Icon name="sparkle" size={18} /> Draft SOAP note</button>
            </div>
          )}
        </section>
        <section className={card} data-testid="note-panel">
          <h3 className="mb-2 flex flex-wrap items-center gap-2 text-[17px] font-semibold"><Icon name="note" /> SOAP note {current ? <span className={chipAi} data-testid="note-label">{current.label}</span> : null} <SimBadge on={current?.is_simulated} /></h3>
          {current ? (
            <div className="grid gap-2">
              <SoapEditor value={note ? soap : (current.body as Soap)} readOnly={current.status === "signed"} onChange={(s) => (setNote(current), setSoap(s))} />
              {current.status === "signed" ? (
                <p className="text-[14px]" data-testid="note-signed">Signed. Hash {current.signature_ref?.slice(0, 16)}... Locked; changes need an amendment.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={bQuiet} data-testid="note-save" onClick={() => run(async () => { const n = await api.saveNote(tenant, current.id, soap); setNote(n); setSoap(n.body as Soap); })}>Save edits</button>
                  <button type="button" className={bPrimary} data-testid="note-approve" onClick={() => run(async () => { if (note) await api.saveNote(tenant, current.id, soap); const n = await api.approveNote(tenant, current.id); setNote(n); })}>{tr(lang, "reviewApprove")}</button>
                </div>
              )}
              {current.care_plan_suggestions?.length && current.status !== "signed" ? (
                <div className="rounded-[10px] bg-brand-50 p-2 text-[15px]" data-testid="careplan-suggest">
                  <p className="font-semibold">Suggested care plan (AI draft)</p>
                  {current.care_plan_suggestions.map((c) => (
                    <p key={c.title} className="flex flex-wrap items-center gap-2">{c.title}
                      <button type="button" className={bQuiet} onClick={() => run(async () => { const due = c.due_days ? new Date(Date.now() + c.due_days * 864e5).toISOString().slice(0, 10) : null; await api.addCarePlan(tenant, eid, current.id, c.kind, c.title, due); })}>Add</button>
                    </p>
                  ))}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="grid gap-2">
              <p className="text-[15px] text-muted">Draft with the AI Medical Scribe, or write the note yourself.</p>
              <button type="button" className={bQuiet} disabled={!open} data-testid="note-manual" onClick={() => run(async () => { const n = await api.manualNote(tenant, eid, { subjective: "", objective: "", assessment: "", plan: "" }); setNote(n); setSoap(n.body as Soap); })}>Write a note</button>
            </div>
          )}
          <p className="mt-2 text-[13px] text-muted">Every AI output is a draft until you sign it. {tr(lang, "notSubstitute")}</p>
        </section>
      </div>
      {open ? <EntriesPanel api={api} tenant={tenant} eid={eid} rec={rec} onChange={reload} onError={setMsg} /> : null}
      <RxPanel api={api} tenant={tenant} eid={eid} rec={rec} open={open} run={run} lang={lang} />
    </div>
  );
}

function EntriesPanel({ api, tenant, eid, rec, onChange, onError }: { api: ClinicalApi; tenant: string; eid: string; rec: PatientRecord | null; onChange: () => Promise<void>; onError: (s: string) => void }) {
  const [problem, setProblem] = useState("");
  const [kind, setKind] = useState("bp_systolic");
  const [value, setValue] = useState("");
  const [report, setReport] = useState("");
  const act = async (f: () => Promise<void>) => {
    try {
      await f();
      await onChange();
    } catch (e) {
      onError(errText(e));
    }
  };
  return (
    <section className={`${card} grid gap-3 md:grid-cols-3`} data-testid="entries-panel">
      <form className="grid gap-1" onSubmit={(e) => (e.preventDefault(), act(async () => { await api.addProblem(tenant, eid, problem, ""); setProblem(""); }))}>
        <label className="text-[14px] font-semibold" htmlFor="pb">Add a problem</label>
        <input id="pb" className={input} value={problem} onChange={(e) => setProblem(e.target.value)} data-testid="problem-input" />
        <button type="submit" className={bQuiet} disabled={problem.trim().length < 2}>Add problem</button>
      </form>
      <form className="grid gap-1" onSubmit={(e) => (e.preventDefault(), act(async () => { await api.addVital(tenant, eid, kind, Number(value)); setValue(""); }))}>
        <span className="text-[14px] font-semibold">Record a vital</span>
        <span className="flex gap-1">
          <select aria-label="Vital" className="min-h-11 rounded-[10px] border border-ink/35 px-1" value={kind} onChange={(e) => setKind(e.target.value)} data-testid="vital-kind">
            {Object.entries(VITAL_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <input aria-label="Value" className={input} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} data-testid="vital-value" />
        </span>
        <button type="submit" className={bQuiet} disabled={!value}>Save vital</button>
      </form>
      <form className="grid gap-1" onSubmit={(e) => (e.preventDefault(), act(async () => { await api.attach(tenant, eid, report, ""); setReport(""); }))}>
        <label className="text-[14px] font-semibold" htmlFor="att">Attach a shared report</label>
        <select id="att" className="min-h-11 rounded-[10px] border border-ink/35 px-1" value={report} onChange={(e) => setReport(e.target.value)} data-testid="attach-report">
          <option value="">Choose a report</option>
          {rec?.reports?.map((r) => <option key={r.id} value={r.id}>{r.report_date}, {r.lab_name ?? "Report"}</option>)}
        </select>
        <button type="submit" className={bQuiet} disabled={!report}>Attach</button>
        <p className="text-[13px] text-muted" data-testid="attach-count">{rec?.attachments.filter((a) => a.encounter_id === eid).length ?? 0} attached to this consultation</p>
      </form>
    </section>
  );
}

function RxPanel({ api, tenant, eid, rec, open, run, lang }: { api: ClinicalApi; tenant: string; eid: string; rec: PatientRecord | null; open: boolean; run: (f: () => Promise<void>) => Promise<void>; lang: Lang }) {
  const [rx, setRx] = useState<Rx | null>(null);
  const [cat, setCat] = useState<Med[]>([]);
  const [med, setMed] = useState("");
  const [dose, setDose] = useState("1 tablet");
  const [freq, setFreq] = useState("Twice a day after food");
  const [days, setDays] = useState("5");
  const [diag, setDiag] = useState("");
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [ack, setAck] = useState(false);
  useEffect(() => {
    api.catalog(tenant).then(setCat, () => setCat([]));
  }, [api, tenant]);
  const existing = rec?.prescriptions.find((r) => r.encounter_id === eid && r.status !== "discarded") ?? null;
  const cur = rx && rx.id === existing?.id ? rx : (existing ?? rx);
  useEffect(() => setDiag(cur?.diagnosis ?? ""), [cur?.id, cur?.diagnosis]);
  const refreshChecks = async (r: Rx) => setChecks(await api.checks(tenant, r.id));
  const draftish = cur && (cur.status === "draft" || cur.status === "ai_draft");
  const pdf = async (r: Rx, issue: boolean) => {
    const bytes = buildRxPdf(r, rec?.patient.name ?? "Patient", new Date());
    if (issue) setRx(await api.issueRx(tenant, r.id, await sha256hex(bytes), bytes.length));
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `MedBridge-demo-prescription-${r.id.slice(0, 8)}.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  return (
    <section className={card} data-testid="rx-panel">
      <h3 className="mb-2 flex flex-wrap items-center gap-2 text-[17px] font-semibold"><Icon name="pill" /> Prescription {cur ? <span className={chipAi} data-testid="rx-label">{cur.label}</span> : null} <SimBadge on={cur?.is_simulated} /></h3>
      {!cur ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={bSecondary} disabled={!open} data-testid="rx-ai" onClick={() => run(async () => setRx(await api.aiRx(tenant, eid)))}><Icon name="sparkle" size={18} /> Draft from consultation</button>
          <button type="button" className={bQuiet} disabled={!open} data-testid="rx-new" onClick={() => run(async () => setRx(await api.createRx(tenant, eid, "")))}>New prescription</button>
        </div>
      ) : (
        <div className="grid gap-3">
          {cur.skipped?.length ? <p className="text-[14px] text-danger" data-testid="rx-skipped">Not added: {cur.skipped.map((s) => `${s.medicine} (${s.reason})`).join("; ")}</p> : null}
          {cur.status === "ai_draft" ? <button type="button" className={bPrimary} data-testid="rx-review" onClick={() => run(async () => setRx(await api.reviewRx(tenant, cur.id)))}>Start reviewing this AI draft</button> : null}
          {draftish ? (
            <label className="grid gap-1 text-[14px] font-semibold">Diagnosis or provisional diagnosis
              <span className="flex gap-2"><input className={input} value={diag} onChange={(e) => setDiag(e.target.value)} data-testid="rx-diagnosis" /><button type="button" className={bQuiet} disabled={cur.status !== "draft"} onClick={() => run(async () => setRx(await api.updateRx(tenant, cur.id, diag, cur.advice)))} data-testid="rx-diagnosis-save">Save</button></span>
            </label>
          ) : <p className="text-[15px]"><span className="font-semibold">Diagnosis:</span> {cur.diagnosis}</p>}
          <ul className="grid gap-2" data-testid="rx-items">
            {cur.items.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-2 rounded-[10px] border border-brand-200 p-2 text-[15px]" data-testid="rx-item">
                <span className="flex-1"><span className="font-semibold">{i.name_as_written} {i.strength ?? ""}</span>, {i.dose_text}, {i.frequency_text}{i.duration_days ? `, ${i.duration_days} days` : ""} <span className="text-[13px] text-muted">List {i.tm_list_at_issue}{i.provenance !== "human" ? ", AI suggested" : ""}</span></span>
                {i.provenance === "ai" && cur.status === "draft" ? (
                  <AiItemEdit dose={i.dose_text} freq={i.frequency_text} disabled={false} onSave={(d, f) => run(async () => setRx(await api.reviewItem(tenant, cur.id, i.id, { dose: d, frequency: f })))} />
                ) : i.doctor_reviewed ? <span className="flex items-center gap-1 text-[14px] font-semibold text-brand-600"><Icon name="check" size={16} /> Reviewed{i.provenance === "ai_edited" ? " (edited by you)" : ""}</span> : <button type="button" className={bQuiet} disabled={cur.status !== "draft"} data-testid="rx-item-review" onClick={() => run(async () => setRx(await api.reviewItem(tenant, cur.id, i.id)))}>Mark reviewed</button>}
              </li>
            ))}
          </ul>
          {cur.status === "draft" ? (
            <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => (e.preventDefault(), run(async () => { const r = await api.addItem(tenant, cur.id, { medicine_id: med, dose, frequency: freq, days: days ? Number(days) : null }); setRx(r); setMed(""); }))}>
              <label className="grid gap-1 text-[14px] font-semibold">Medicine (synthetic catalogue)
                <select className="min-h-11 rounded-[10px] border border-ink/35 px-1 font-normal" value={med} onChange={(e) => setMed(e.target.value)} data-testid="rx-med">
                  <option value="">Choose</option>
                  {cat.map((m) => <option key={m.id} value={m.id}>{m.generic_name} {m.default_strength ?? ""} (List {m.tm_list})</option>)}
                </select>
              </label>
              <label className="grid gap-1 text-[14px] font-semibold">Dose<input className={input} value={dose} onChange={(e) => setDose(e.target.value)} /></label>
              <label className="grid gap-1 text-[14px] font-semibold">How often<input className={input} value={freq} onChange={(e) => setFreq(e.target.value)} /></label>
              <label className="grid w-24 gap-1 text-[14px] font-semibold">Days<input className={input} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></label>
              <button type="submit" className={bQuiet} disabled={!med} data-testid="rx-add">Add</button>
            </form>
          ) : null}
          {cur.status === "draft" ? (
            <div className="grid gap-2 rounded-[10px] bg-brand-50 p-2" data-testid="rx-checks">
              <button type="button" className={bQuiet} data-testid="rx-run-checks" onClick={() => run(async () => refreshChecks(cur))}><Icon name="alert" size={18} /> Run safety checks</button>
              {checks ? (checks.length ? (
                <ul className="grid gap-1 text-[15px]">{checks.map((c, i) => <li key={i} data-testid="rx-check"><span className="font-semibold">{c.kind === "data_gap" ? "Check incomplete" : c.kind[0].toUpperCase() + c.kind.slice(1)}:</span> {c.message} {c.source_url ? <a className="text-brand-600 underline" href={c.source_url} target="_blank" rel="noreferrer">Source</a> : null}</li>)}</ul>
              ) : <p className="text-[15px]" data-testid="rx-checks-clear">No allergy, interaction or duplicate found in the data shared with you.</p>) : null}
              {checks?.length ? <label className="flex items-start gap-2 text-[15px]"><input type="checkbox" className="mt-1 h-5 w-5" checked={ack} onChange={(e) => setAck(e.target.checked)} data-testid="rx-ack" /> I have reviewed these checks.</label> : null}
              <button type="button" className={bPrimary} data-testid="rx-approve" onClick={() => run(async () => { if (diag !== cur.diagnosis) await api.updateRx(tenant, cur.id, diag, cur.advice); setRx(await api.approveRx(tenant, cur.id, ack)); })}>Approve and sign</button>
            </div>
          ) : null}
          {cur.status === "signed" || cur.status === "issued" ? (
            <div className="grid gap-2 rounded-[10px] border-2 border-dashed border-brand-500 p-3" data-testid="rx-signed">
              <p className="font-bold text-brand-600">{tr(lang, "demoRx")}</p>
              <p className="break-all text-[13px]">QR text: <code data-testid="rx-qr-text">{qrPayload(cur)}</code></p>
              <div className="flex flex-wrap gap-2">
                {cur.status === "signed" ? <button type="button" className={bPrimary} data-testid="rx-issue" onClick={() => run(async () => pdf(cur, true))}><Icon name="download" size={18} /> Issue demo PDF</button> : <button type="button" className={bQuiet} data-testid="rx-pdf" onClick={() => pdf(cur, false)}><Icon name="download" size={18} /> Download demo PDF again</button>}
              </div>
              {cur.status === "issued" ? <p className="text-[14px]" data-testid="rx-issued">Issued (demo only). Only the PDF's SHA-256 is stored; the file is not uploaded.</p> : null}
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}

function AssistantView({ api, tenant, lang }: { api: ClinicalApi; tenant: string; lang: Lang }) {
  const [q, setQ] = useState("");
  const [a, setA] = useState<AskResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <section className={`${card} grid gap-3`} data-testid="assistant">
      <p className="text-[15px]">Answers come only from the MedlinePlus reference pages saved in MedBridge, with citations. If they do not cover it, it says so. {tr(lang, "notSubstitute")}</p>
      <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); setErr(null); try { setA(await api.ask(tenant, q)); } catch (x) { setErr(errText(x)); } }}>
        <label className="sr-only" htmlFor="ask">Question</label>
        <input id="ask" className={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="For example: what does a high HbA1c mean?" data-testid="ask-input" />
        <button type="submit" className={bPrimary} disabled={q.trim().length < 3} data-testid="ask-submit">Ask</button>
      </form>
      {err ? <p role="alert">{err}</p> : null}
      {a ? (
        <div className="grid gap-2" data-testid="ask-answer">
          <span className={chipAi}>{tr(lang, "aiDraft")}</span>
          <p className="whitespace-pre-line text-[16px]">{a.answer}</p>
          {a.citations.length ? <ol className="list-decimal pl-5 text-[14px]" data-testid="ask-citations">{a.citations.map((c) => <li key={c.n}><a className="text-brand-600 underline" href={c.url} target="_blank" rel="noreferrer">{c.title}: {c.section}</a></li>)}</ol> : null}
          <p className="text-[13px] text-muted">{a.disclaimer} Retrieval: {a.retrieval === "faiss" ? "vector index (FAISS)" : "keyword search (offline fallback)"}.</p>
        </div>
      ) : null}
    </section>
  );
}

function VerifyView({ api, tenant }: { api: ClinicalApi; tenant: string }) {
  const [s, setS] = useState("");
  const [res, setRes] = useState<string | null>(null);
  return (
    <section className={`${card} grid gap-2`} data-testid="verify">
      <p className="text-[15px]">Paste the QR text from a MedBridge demo prescription to check its signature hash.</p>
      <form className="flex gap-2" onSubmit={async (e) => {
        e.preventDefault();
        const p = parseQrPayload(s);
        if (!p) return setRes("This is not a MedBridge demo prescription code.");
        setRes((await api.verifyRx(tenant, p.id, p.hash)) ? "Matches a signed demo prescription. Demo only, never valid for dispensing." : "Does not match. The prescription was changed or does not exist.");
      }}>
        <label className="sr-only" htmlFor="vq">QR text</label>
        <input id="vq" className={input} value={s} onChange={(e) => setS(e.target.value)} data-testid="verify-input" />
        <button type="submit" className={bPrimary} data-testid="verify-submit">Check</button>
      </form>
      {res ? <p className="font-semibold" data-testid="verify-result">{res}</p> : null}
    </section>
  );
}
