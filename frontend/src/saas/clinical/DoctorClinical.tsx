// M2 doctor building blocks, used by the M7 doctor workspace (DoctorWorkspace.tsx): step-up dialog,
// patients and chart, scribe recorder, SOAP editor, problems/vitals/attachments, prescription panel
// (telemedicine list rules, safety checks, approval, demo PDF), medical reference and checking a
// printed prescription. Every rule is enforced by the database; these screens only show what it allows.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BackHeader, Button, DsIcon, InitialsAvatar, Segmented } from "../ds";
import { revealPageTop } from "../ui/reveal";
import { dv, type DvKey } from "./visitText";
import { authErrorText } from "../auth/authErrors";
import { dx, dxs } from "./drText";
import { bDanger, bPrimary, bQuiet, bSecondary, card, chipAi, input } from "./brand";
import { type Lang, tr } from "./i18n";
import { Icon, type IconName } from "./Icon";
import { canRecordAudio, sha256hex, VITAL_LABEL } from "./logic";
import { ageOf, fmtDay, LANG_WORD, MODE_WORD } from "../shell/format";
import { errText, SEX_WORD, SOURCE_WORD, STATUS_WORD } from "./words";
import { tip } from "../shell/i18n";
import { CanSee, HelpTip } from "../shell/parts";
const AREA_WORD = { reports: "Reports", medicines: "Medicines and allergies", notes: "Notes", prescriptions: "Prescriptions" } as const;
import { parseQrPayload, qrPayload } from "./pdf";
import { downloadRxPdf, RxCheckCodeLine, RxNotifyChip, RxStateNote } from "./RxDocs";
import { fetchCheckCode } from "./rxPdf";
import { rt, type RxKey, WITHDRAW_REASONS, type WithdrawReason } from "./rxText";
import { fetchVerify, type PublicVerify, verifyCodeOfText } from "./verifyApi";
import { PendButton, type PendKey, pt, Spinner, usePending } from "./pending";
import { ApiError } from "../types";
import { VoiceSummaries } from "./VoiceSummaries";
import type { AskResult, Check, ClinicalApi, DoctorPatient, Med, PatientRecord, Rx, Soap } from "./types";


export function SimBadge({ on, lang = "en" }: { on: boolean | undefined; lang?: Lang }) {
  return on ? <span className="inline-flex items-center rounded-full border-2 border-danger bg-white px-2 py-0.5 text-[14px] font-bold uppercase text-danger" data-testid="sim-badge">{dx(lang, "Simulated")}</span> : null;
}

export function AiItemEdit({ dose, freq, onSave, disabled, lang = "en" }: { dose: string; freq: string; onSave: (d: string, f: string) => void; disabled: boolean; lang?: Lang }) {
  const [d, setD] = useState(dose);
  const [f, setF] = useState(freq);
  const changed = d !== dose || f !== freq;
  return (
    <span className="flex w-full flex-wrap items-end gap-2" data-testid="rx-item-edit">
      <label className="grid gap-1 text-[14px] font-semibold">{dx(lang, "Dose")}<input className={input} value={d} onChange={(e) => setD(e.target.value)} data-testid="rx-item-dose" /></label>
      <label className="grid gap-1 text-[14px] font-semibold">{dx(lang, "How often")}<input className={input} value={f} onChange={(e) => setF(e.target.value)} /></label>
      <button type="button" className={bQuiet} disabled={disabled || !changed} onClick={() => onSave(d, f)} data-testid="rx-item-save">{dx(lang, "Save my edit and mark reviewed")}</button>
      <span className="text-[14px] text-muted">{dx(lang, "A simulated AI suggestion must be edited by you before it can be signed.")}</span>
    </span>
  );
}

export function StepUpDialog({ api, onDone, onCancel, lang = "en" }: { api: Pick<ClinicalApi, "stepUp" | "stepUpHint"> & Partial<Pick<ClinicalApi, "stepUpEmail">>; onDone: () => void; onCancel: () => void; lang?: Lang }) {
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  // pilot email code sign-in: an emailed code is offered (and comes first) while the server says so
  const [emailOn, setEmailOn] = useState(false);
  const [mode, setMode] = useState<"app" | "email">("app");
  const [sent, setSent] = useState(false);
  const hint = api.stepUpHint();
  // read once per popup: the http APIs hand out a new object on every read, and an effect keyed on a new object
  // re-ran each render and put the popup back on the emailed code after "Use my authenticator app instead"
  const [email] = useState(() => api.stepUpEmail);
  useEffect(() => {
    let live = true;
    email?.available().then(
      (on) => live && on && (setEmailOn(true), setMode("email")),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [email]);
  const sendCode = async () => {
    if (!email || checking) return;
    setChecking(true);
    setErr(null);
    try {
      await email.send();
      setSent(true);
    } catch (x) {
      setErr(authErrorText(lang, x));
    } finally {
      setChecking(false);
    }
  };
  const byEmail = emailOn && mode === "email";
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="stepup-title" className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" data-testid="stepup-dialog">
      <form
        className={`${card} grid w-full max-w-sm gap-3`}
        onSubmit={async (e) => {
          e.preventDefault();
          if (checking) return;
          if (byEmail && !sent) return void sendCode();
          setChecking(true);
          setErr(null);
          try {
            if (byEmail && email) await email.verify(code);
            else await api.stepUp(code);
            onDone();
          } catch (x) {
            setErr(byEmail ? authErrorText(lang, x) : errText(x));
          } finally {
            setChecking(false);
          }
        }}
      >
        <h2 id="stepup-title" className="flex items-center gap-2 text-[18px] font-semibold text-brand-600"><Icon name="shield" /> {dx(lang, "Confirm it is you")}</h2>
        <p className="text-[15px]">{byEmail ? dx(lang, "We can email a 6-digit code to you. The code works for 10 minutes, and this check lasts 5 minutes.") : dx(lang, "This step needs your authenticator code again (valid for 5 minutes).")}</p>
        {hint ? <p className="rounded-[10px] bg-brand-100 p-2 text-[14px]" data-testid="stepup-hint">{hint}</p> : null}
        {byEmail && sent ? <p className="text-[15px]" role="status" data-testid="stepup-email-sent">{dx(lang, "We sent a code to your email.")}</p> : null}
        {!byEmail || sent ? (
          <label className="grid gap-1 text-[15px] font-semibold">
            {byEmail ? dx(lang, "Code from your email") : dx(lang, "Authenticator code")}
            <input className={input} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} data-testid="stepup-code" />
          </label>
        ) : null}
        {err ? <p className="text-[15px] text-danger" role="alert">{err}</p> : null}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={bPrimary} disabled={checking} aria-busy={checking || undefined} data-testid={byEmail && !sent ? "stepup-email-send" : "stepup-submit"}>
            {checking ? <span className="inline-flex items-center gap-2"><Spinner />{pt(lang, "codeCheck")}</span> : byEmail && !sent ? dx(lang, "Email me a code") : dx(lang, "Confirm")}
          </button>
          <button type="button" className={bQuiet} onClick={onCancel}>{dx(lang, "Cancel")}</button>
        </div>
        {byEmail && sent ? (
          <button type="button" className={`${bQuiet} justify-self-start`} disabled={checking} onClick={() => void sendCode()} data-testid="stepup-email-resend">{dx(lang, "Send a new code")}</button>
        ) : null}
        {emailOn ? (
          <button type="button" className={`${bQuiet} justify-self-start`} onClick={() => (setMode(byEmail ? "app" : "email"), setErr(null), setCode(""))} data-testid="stepup-switch">
            {byEmail ? dx(lang, "Use my authenticator app instead") : dx(lang, "Email me a code instead")}
          </button>
        ) : null}
      </form>
    </div>
  );
}

export function Kpi({ label, value, icon, testId }: { label: string; value: number | string; icon: IconName; testId: string }) {
  return (
    <div className={`${card} flex items-center gap-3`} data-testid={testId}>
      <span className="inline-flex h-11 w-11 items-center justify-center rounded-[12px] bg-brand-100 text-brand-600"><Icon name={icon} /></span>
      <span className="flex flex-col">
        <span className="text-[14px] font-semibold text-muted">{label}</span>
        <span className="text-[24px] font-bold leading-tight text-ink">{value}</span>
      </span>
    </div>
  );
}

export function SoapEditor({ value, onChange, readOnly, busy = false, lang = "en" }: { value: Soap; onChange: (s: Soap) => void; readOnly: boolean; busy?: boolean; lang?: Lang }) {
  // M10 Phase 2b (d-visit-3-note): the SOAP parts in plain words (Symptoms, Findings, Assessment, Plan)
  const rows: [keyof Soap, DvKey][] = [["subjective", "symptoms"], ["objective", "findings"], ["assessment", "assessment"], ["plan", "plan"]];
  return (
    <div className="grid gap-3">
      {rows.map(([k, label]) => (
        <label key={k} className="grid gap-1.5 text-[14px] font-semibold text-[#38363a]">
          {dv(lang, label)}
          <textarea className="min-h-24 rounded-[12px] border border-[#cdc6c9] bg-white px-3.5 py-2.5 text-[16px] font-normal text-ink focus:border-[#800020] focus:outline-none focus:ring-1 focus:ring-[#800020]" readOnly={readOnly || busy} aria-busy={busy || undefined} value={String(value[k] ?? "")} onChange={(e) => onChange({ ...value, [k]: e.target.value })} data-testid={`soap-${k}`} />
        </label>
      ))}
    </div>
  );
}

export function PatientsView({ api, tenant, pid, setPid, onConsult, lang = "en" }: { api: ClinicalApi; tenant: string; pid: string | null; setPid: (p: string | null) => void; onConsult: (eid: string) => void; lang?: Lang }) {
  const [q, setQ] = useState("");
  const [list, setList] = useState<DoctorPatient[]>([]);
  const [rec, setRec] = useState<PatientRecord | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [mode, setMode] = useState("video");
  const [starting, setStarting] = useState(false);
  const startRef = useRef(false);
  // M10 Phase 2b (d-patients): All, or only the patients with a follow-up due (from the doctor's dashboard)
  const [only, setOnly] = useState<"all" | "due">("all");
  const [due, setDue] = useState<Set<string>>(new Set());
  useEffect(() => {
    const t = setTimeout(() => api.patients(tenant, q).then(setList, (e) => setErr(errText(e))), 150);
    return () => clearTimeout(t);
  }, [api, tenant, q]);
  useEffect(() => {
    api.dashboard(tenant).then((d) => setDue(new Set(d.follow_ups.map((f) => f.patient_id))), () => setDue(new Set()));
  }, [api, tenant]);
  const load = useCallback(() => {
    setRec(null);
    if (pid) api.record(tenant, pid).then(setRec, (e) => setErr(errText(e)));
  }, [api, tenant, pid]);
  useEffect(load, [load]);
  // a chart opened from the list (or Today) starts at its top, focus on its heading (FUNC-05 rule)
  const opened = useRef(false);
  useLayoutEffect(() => {
    if (pid && opened.current) revealPageTop("chart-title");
    opened.current = true;
  }, [pid]);
  const appt = list.find((p) => p.patient_id === pid)?.next_appointment;
  const shown = only === "due" ? list.filter((p) => due.has(p.patient_id)) : list;
  const shareWords = (p: DoctorPatient) => [p.scopes.some((x) => x.includes("report")) ? dv(lang, "reportsWord") : null, p.scopes.some((x) => x.includes("medic")) ? dv(lang, "medicinesWord") : null].filter(Boolean).join(", ");
  if (!pid)
    return (
      <section className="grid gap-3" data-testid="pt-list">
        <label className="flex min-h-12 items-center gap-2 rounded-[12px] border border-[#cdc6c9] bg-white px-3.5 focus-within:border-[#800020] focus-within:ring-1 focus-within:ring-[#800020]">
          <DsIcon name="search" size={20} className="text-[#5f6166]" />
          <span className="sr-only">{dx(lang, "Search patients")}</span>
          <input className="min-h-11 w-full bg-transparent text-[16px] outline-none" placeholder={dx(lang, "Search by name")} value={q} onChange={(e) => setQ(e.target.value)} data-testid="pt-search" />
        </label>
        <Segmented label={dv(lang, "filterAll")} value={only} onChange={setOnly} options={[{ id: "all", label: dv(lang, "filterAll"), testId: "pt-filter-all" }, { id: "due", label: dv(lang, "filterDue"), testId: "pt-filter-due" }]} />
        {err ? <p role="alert" className="m-0 text-[15px] text-danger">{err}</p> : null}
        <ul className="m-0 grid list-none gap-2.5 p-0">
          {shown.map((p) => (
            <li key={p.patient_id} className="min-w-0">
              <button type="button" onClick={() => setPid(p.patient_id)} className="flex min-h-12 w-full min-w-0 items-center gap-3 rounded-[12px] border border-[#e4dfe1] bg-white px-3.5 py-[13px] text-left hover:border-[#800020] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#800020]" data-testid="pt-row">
                <InitialsAvatar name={p.name} light />
                <span className="grid min-w-0 flex-1"><span className="text-[16px] font-semibold">{p.name}</span><span className="text-[14px] text-[#5f6166]">{[p.dob ? String(ageOf(p.dob) ?? "") : "", dv(lang, "accessUntil", { list: shareWords(p) || dv(lang, "nothingShared"), date: fmtDay(p.valid_until) }), due.has(p.patient_id) ? dv(lang, "filterDue") : ""].filter(Boolean).join(" · ")}</span></span>
                <DsIcon name="chevr" size={22} className="text-[#5f6166]" />
              </button>
            </li>
          ))}
          {!shown.length ? <li className="text-[15px] text-muted" data-testid="pt-empty">{only === "due" && list.length ? dv(lang, "noneDue") : q ? dx(lang, "No patient with that name has shared records with you.") : dx(lang, "No patients yet. When a patient books with you or shares their records, they appear here.")}</li> : null}
        </ul>
      </section>
    );
  return (
    <div className="grid gap-4">
      <BackHeader id="chart-title" title={dv(lang, "chartTitle")} onBack={() => setPid(null)} lang={lang} testId="chart-back-header" />
      <section className="grid content-start gap-3">
        {err ? <p role="alert">{err}</p> : null}
        {!rec ? <p className={card} data-testid="pt-pick">{dx(lang, "Opening.")}</p> : (
          <>
            <div className={`${card} flex flex-wrap items-center gap-3`} data-testid="chart-header">
              <InitialsAvatar name={rec.patient.name} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-[18px] font-semibold">{rec.patient.name}</span>
                <span className="text-[14px] text-muted">{rec.patient.dob ? dx(lang, "Born {date} ({age} years)", { date: fmtDay(rec.patient.dob), age: ageOf(rec.patient.dob) ?? "" }) : dx(lang, "Date of birth not shared")}{rec.patient.sex ? `, ${dxs(lang, SEX_WORD[rec.patient.sex] ?? rec.patient.sex)}` : ""}{dx(lang, ", speaks {language}", { language: dxs(lang, LANG_WORD[rec.patient.language] ?? rec.patient.language) })}</span>
              </span>
              <label className="flex items-center gap-1 text-[14px]">{dx(lang, "Mode")}
                <select className="min-h-11 rounded-[10px] border border-brand-200 px-2" value={mode} onChange={(e) => setMode(e.target.value)} data-testid="consult-mode">
                  <option value="video">{dx(lang, "Video")}</option><option value="audio">{dx(lang, "Audio")}</option><option value="text">{dx(lang, "Text")}</option><option value="in_person">{dx(lang, "In person")}</option>
                </select>
              </label>
              <Button testId="start-consult" busy={starting} onClick={async () => {
                if (startRef.current) return; // UAT fix: a double press opens one visit
                startRef.current = true;
                setStarting(true);
                try {
                  onConsult(await api.openEncounter(tenant, rec.patient.id, mode, appt?.id ?? null));
                } catch (e) { setErr(errText(e)); } finally { startRef.current = false; setStarting(false); }
              }}>{starting ? pt(lang, "wait") : dv(lang, "startVisit")}</Button>
            </div>
            <div className={`${card} flex flex-wrap items-center gap-2`} data-testid="chart-access">
              <CanSee items={(["reports", "medicines", "notes", "prescriptions"] as const).filter((a) => rec.areas[a]).map((a) => dx(lang, AREA_WORD[a]))} notShared={(["reports", "medicines", "notes", "prescriptions"] as const).filter((a) => !rec.areas[a]).map((a) => dx(lang, AREA_WORD[a]))} />
              {list.find((p) => p.patient_id === pid) ? <span className="flex items-center text-[14px] text-muted">{dx(lang, "Access until {date}", { date: fmtDay(list.find((p) => p.patient_id === pid)!.valid_until) })}<HelpTip text={tip("en", "accessUntil")} /></span> : null}
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <section className={card} data-testid="chart-problems"><h3 className="mb-1 font-semibold">{dx(lang, "Problems")}</h3>{rec.problems.length ? <ul className="text-[15px]">{rec.problems.map((p) => <li key={p.id}>{p.description}{p.code ? ` (${p.code})` : ""}, {dxs(lang, STATUS_WORD[p.status]) ?? p.status}</li>)}</ul> : <p className="text-[15px] text-muted">{dx(lang, "None recorded.")}</p>}</section>
              <section className={card} data-testid="chart-vitals"><h3 className="mb-1 font-semibold">{dx(lang, "Vitals")}</h3>{rec.vitals.length ? <ul className="text-[15px]">{rec.vitals.slice(0, 6).map((v) => <li key={v.id}>{VITAL_LABEL[v.kind] ?? dx(lang, "Reading")}: {v.value} ({dxs(lang, SOURCE_WORD[v.source]) ?? "recorded"}, {fmtDay(v.measured_at)})</li>)}</ul> : <p className="text-[15px] text-muted">{dx(lang, "None recorded.")}</p>}</section>
              <section className={card} data-testid="chart-medicines"><h3 className="mb-1 font-semibold">{dx(lang, "Medicines and allergies")}</h3>{rec.areas.medicines ? <ul className="text-[15px]">{rec.medicines?.map((m) => <li key={m.id}>{m.name_as_written}</li>)}{rec.allergies?.map((a) => <li key={a.id} className="font-semibold text-danger">{dx(lang, "Allergy: {x}", { x: a.substance })}</li>)}</ul> : <p className="text-[15px] text-muted" data-testid="chart-no-medicines">{dx(lang, "Not shared with you.")}</p>}</section>
              <section className={card} data-testid="chart-reports"><h3 className="mb-1 font-semibold">{dx(lang, "Reports")}</h3>{rec.areas.reports ? <ul className="text-[15px]">{rec.reports?.map((r) => <li key={r.id}>{fmtDay(r.report_date)}, {r.lab_name ?? dx(lang, "Report")}</li>)}</ul> : <p className="text-[15px] text-muted">{dx(lang, "Not shared with you.")}</p>}</section>
            </div>
            {rec.areas.reports ? <VoiceSummaries api={api} tenant={tenant} pid={pid} lang={lang} /> : null}
            <section className={card} data-testid="chart-history">
              <h3 className="mb-2 font-semibold">{dx(lang, "Consultation history")}</h3>
              <ul className="grid gap-2 text-[15px]">
                {rec.encounters.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{fmtDay(e.started_at)}</span> {e.doctor_name}, {dxs(lang, MODE_WORD[e.mode_used]) ?? e.mode_used}, {dxs(lang, STATUS_WORD[e.status]) ?? e.status}{e.follow_up ? ", follow-up" : ""}
                    {e.mine && e.status === "open" ? <button type="button" className={bQuiet} onClick={() => onConsult(e.id)} data-testid="chart-continue">{dx(lang, "Continue")}</button> : null}
                  </li>
                ))}
                {rec.notes.filter((n) => n.status === "signed" || n.status === "amended").map((n) => (
                  <li key={n.id} className="rounded-[10px] bg-brand-50 p-2"><span className="font-semibold">{dx(lang, "Note, version {n}", { n: n.version })}</span>: {n.label}. {n.body.assessment ?? ""}</li>
                ))}
              </ul>
            </section>
          </>
        )}
      </section>
    </div>
  );
}

export function Recorder({ onStopped, lang = "en" }: { onStopped: (seconds: number) => void; lang?: Lang }) {
  const [state, setState] = useState<"idle" | "rec" | "unsupported">(() => (canRecordAudio() ? "idle" : "unsupported"));
  const [secs, setSecs] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const started = useRef(0);
  useEffect(() => {
    if (state !== "rec") return;
    const t = setInterval(() => setSecs(Math.round((Date.now() - started.current) / 1000)), 500);
    return () => clearInterval(t);
  }, [state]);
  if (state === "unsupported") return <p className="text-[14px] text-muted" data-testid="rec-unsupported">{dx(lang, "Microphone recording is not available in this browser. Use a practice conversation below.")}</p>;
  const mm = `${String(Math.floor(secs / 60)).padStart(2, "0")}:${String(secs % 60).padStart(2, "0")}`;
  return state === "rec" ? (
    <div className="flex flex-wrap items-center gap-3" data-testid="rec-live">
      <span className="flex items-center gap-2 font-semibold text-danger"><span className="h-3 w-3 rounded-full bg-danger" aria-hidden="true" /> {dx(lang, "Recording (with consent)")}</span>
      <span className="rounded-[8px] bg-brand-100 px-2 py-1 font-mono text-[16px]" aria-live="off">{mm}</span>
      <button type="button" className={bDanger} data-testid="rec-stop" onClick={() => {
        rec.current?.stop();
        rec.current?.stream.getTracks().forEach((t) => t.stop());
        rec.current = null; // the recorded audio is never kept or uploaded in this build
        setState("idle");
        onStopped(secs);
      }}><Icon name="stop" size={18} /> {dx(lang, "Stop")}</button>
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
    }}><Icon name="mic" size={18} /> {dx(lang, "Record with microphone")}</button>
  );
}

export function EntriesPanel({ api, tenant, eid, rec, onChange, onError, lang = "en" }: { api: ClinicalApi; tenant: string; eid: string; rec: PatientRecord | null; onChange: () => Promise<void>; onError: (s: string) => void; lang?: Lang }) {
  const [problem, setProblem] = useState("");
  const [kind, setKind] = useState("bp_systolic");
  const [value, setValue] = useState("");
  const [report, setReport] = useState("");
  const { pending, start, end } = usePending();
  const [saved, setSaved] = useState<string | null>(null);
  const act = async (key: string, f: () => Promise<void>) => {
    if (!start(key)) return; // UAT fix: a second press while the first is saving is ignored
    setSaved(null);
    try {
      await f();
      await onChange();
      setSaved(key);
    } catch (e) {
      onError(errText(e));
    } finally {
      end();
    }
  };
  return (
    // QA-M9-04 (M9): columns follow the panel's OWN width (container query), not the screen's. With
    // md:grid-cols-3 an iPad-size screen split this narrow panel in three, the vital and report forms
    // spilled past the right edge, a mobile browser zoomed the page out to fit, and the spill covered the
    // consultation's Next button. min-w-0 keeps every form, select and input inside its column.
    <div className="@container min-w-0">
    <section className={`${card} grid gap-3 @lg:grid-cols-2 @3xl:grid-cols-3`} data-testid="entries-panel">
      <form className="grid min-w-0 gap-1" onSubmit={(e) => (e.preventDefault(), act("problem", async () => { await api.addProblem(tenant, eid, problem, ""); setProblem(""); }))}>
        <label className="text-[14px] font-semibold" htmlFor="pb">{dx(lang, "Add a problem")}</label>
        <input id="pb" className={input} value={problem} readOnly={pending !== null} aria-busy={pending !== null || undefined} onChange={(e) => setProblem(e.target.value)} data-testid="problem-input" />
        <PendButton type="submit" k="problem" pending={pending} lang={lang} className={bQuiet} disabled={problem.trim().length < 2} testId="problem-add">{dx(lang, "Add problem")}</PendButton>
        {saved === "problem" ? <p role="status" className="m-0 text-[14px] text-brand-600" data-testid="entry-saved">{pt(lang, "entrySaved")}</p> : null}
      </form>
      <form className="grid min-w-0 gap-1" onSubmit={(e) => (e.preventDefault(), act("vital", async () => { await api.addVital(tenant, eid, kind, Number(value)); setValue(""); }))}>
        <span className="text-[14px] font-semibold">{dx(lang, "Record a vital")}</span>
        <span className="flex min-w-0 gap-1">
          <select aria-label={dx(lang, "Vital")} className="min-h-11 min-w-0 flex-1 rounded-[10px] border border-ink/35 px-1" value={kind} disabled={pending !== null} onChange={(e) => setKind(e.target.value)} data-testid="vital-kind">
            {Object.entries(VITAL_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <input aria-label={dx(lang, "Value")} className={`${input} min-w-0 flex-1`} inputMode="decimal" value={value} readOnly={pending !== null} aria-busy={pending !== null || undefined} onChange={(e) => setValue(e.target.value)} data-testid="vital-value" />
        </span>
        <PendButton type="submit" k="vital" pending={pending} lang={lang} className={bQuiet} disabled={!value} testId="vital-save">{dx(lang, "Save vital")}</PendButton>
        {saved === "vital" ? <p role="status" className="m-0 text-[14px] text-brand-600" data-testid="entry-saved">{pt(lang, "entrySaved")}</p> : null}
      </form>
      <form className="grid min-w-0 gap-1" onSubmit={(e) => (e.preventDefault(), act("attach", async () => { await api.attach(tenant, eid, report, ""); setReport(""); }))}>
        <label className="text-[14px] font-semibold" htmlFor="att">{dx(lang, "Attach a shared report")}</label>
        <select id="att" className="min-h-11 w-full min-w-0 rounded-[10px] border border-ink/35 px-1" value={report} disabled={pending !== null} onChange={(e) => setReport(e.target.value)} data-testid="attach-report">
          <option value="">{dx(lang, "Choose a report")}</option>
          {rec?.reports?.map((r) => <option key={r.id} value={r.id}>{fmtDay(r.report_date)}, {r.lab_name ?? dx(lang, "Report")}</option>)}
        </select>
        <PendButton type="submit" k="attach" pending={pending} lang={lang} className={bQuiet} disabled={!report} testId="attach-save">{dx(lang, "Attach")}</PendButton>
        <p className="m-0 text-[14px] text-muted [overflow-wrap:anywhere]" data-testid="attach-count">{dx(lang, "{n} attached to this consultation", { n: rec?.attachments.filter((a) => a.encounter_id === eid).length ?? 0 })}</p>
      </form>
    </section>
    </div>
  );
}

/**
 * CI #222 (UAT fix integration): the safety checks shown and the doctor's "I have reviewed these checks" tick,
 * for one prescription. The visit keeps it (DoctorWorkspace), so leaving the Prescribe step and coming back,
 * or a reload of the record, never drops a tick; a newer prescription starts unticked.
 */
export type RxReview = { rid: string; checks: Check[]; ack: boolean };

export function RxPanel({ api, tenant, eid, rec, open, run, pending = null, lang, review: reviewKept, onReview }: { api: ClinicalApi; tenant: string; eid: string; rec: PatientRecord | null; open: boolean; run: (f: () => Promise<void | (() => void)>, key?: string, ok?: PendKey) => Promise<void>; pending?: string | null; lang: Lang; review?: RxReview | null; onReview?: (r: RxReview | null) => void }) {
  const [rx, setRx] = useState<Rx | null>(null);
  const [cat, setCat] = useState<Med[]>([]);
  const [med, setMed] = useState("");
  const [dose, setDose] = useState("1 tablet");
  const [freq, setFreq] = useState("Twice a day after food");
  const [days, setDays] = useState("5");
  const [diag, setDiag] = useState("");
  const [ownReview, setOwnReview] = useState<RxReview | null>(null);
  const review = onReview ? (reviewKept ?? null) : ownReview;
  const setReview = onReview ?? setOwnReview;
  // CI #222: while any visit action is still on its way (its result and the record reload not back yet),
  // the fields and the tick box of this panel take no input and say so; before, a press in that moment
  // could be lost as the result line arrived and moved the page, and typing could be overwritten by the
  // answer (the medicine list is cleared and the diagnosis refreshed when an add or save comes back).
  const busy = pending !== null;
  useEffect(() => {
    api.catalog(tenant).then(setCat, () => setCat([]));
  }, [api, tenant]);
  // M10 final (0043): a visit can hold a signed prescription and its newer version; the panel works on the newest.
  const forVisit = rec?.prescriptions.filter((r) => r.encounter_id === eid && r.status !== "discarded") ?? [];
  const existing = forVisit.find((r) => !forVisit.some((o) => o.supersedes_id === r.id)) ?? null;
  const cur = rx && (rx.id === existing?.id || (rx.supersedes_id && rx.supersedes_id === existing?.id)) ? rx : (existing ?? rx);
  const [withdrawing, setWithdrawing] = useState(false);
  const [reason, setReason] = useState<WithdrawReason | "">("");
  const [reasonErr, setReasonErr] = useState(false);
  // Tracker 20 (M9): copy the saved diagnosis into the input during render, never from a useEffect.
  // A passive effect runs after paint, so on a slow device a doctor could type before it ran and lose the
  // text. A new prescription always loads its own diagnosis; a refresh of the same prescription updates the
  // input only while the doctor has no unsaved typing in it.
  const [diagSrc, setDiagSrc] = useState<{ id: string | null; diagnosis: string }>({ id: null, diagnosis: "" });
  const [diagDirty, setDiagDirty] = useState(false);
  const srcId = cur?.id ?? null;
  const srcDiag = cur?.diagnosis ?? "";
  if (diagSrc.id !== srcId || diagSrc.diagnosis !== srcDiag) {
    const newRx = diagSrc.id !== srcId;
    setDiagSrc({ id: srcId, diagnosis: srcDiag });
    if (newRx || !diagDirty || srcDiag === diag) {
      setDiag(srcDiag);
      setDiagDirty(false);
    }
  }
  const editDiag = (v: string) => {
    setDiag(v);
    setDiagDirty(true);
  };
  const checks = review && cur && review.rid === cur.id ? review.checks : null;
  const ack = checks !== null && review !== null && review.ack;
  const setAck = (v: boolean) => {
    if (review) setReview({ ...review, ack: v });
  };
  // Running the checks again keeps the tick only when they found the same things for the same prescription.
  const refreshChecks = async (r: Rx) => {
    const c = await api.checks(tenant, r.id);
    const same = review !== null && review.rid === r.id && JSON.stringify(review.checks) === JSON.stringify(c);
    return () => setReview({ rid: r.id, checks: c, ack: same && review.ack });
  };
  const draftish = cur && (cur.status === "draft" || cur.status === "ai_draft");
  // CI #243 (Firefox, docfix.spec.ts:157): the signed prescription block was drawn first and its check code
  // line one round trip later (GET /verification), above the buttons, so Issue demo PDF, Withdraw, Replace
  // and the visit's Back and Next moved down while a press could be going down on them; the press ended
  // beside the button and nothing happened. The block now draws once, with its check code: signing fetches
  // the code with the signature and both land in one render; a signed prescription opened later waits for
  // its code (Please wait) before its buttons are drawn.
  const signedish = cur !== null && (cur.status === "signed" || cur.status === "issued");
  const [codeOf, setCodeOf] = useState<{ rid: string; code: string | null } | null>(null);
  const needCode = signedish && !!api.rxVerification && codeOf?.rid !== cur.id;
  const codeRid = needCode ? cur.id : null;
  useEffect(() => {
    if (!codeRid) return;
    let live = true;
    void fetchCheckCode(api, tenant, codeRid).then((code) => live && setCodeOf({ rid: codeRid, code }));
    return () => {
      live = false;
    };
  }, [api, tenant, codeRid]);
  const code = codeOf && cur && codeOf.rid === cur.id ? codeOf.code : null;
  // One PDF generator for doctor and patient (rxPdf.ts): the QR carries the public check code when the server serves it.
  const pdf = async (r: Rx, issue: boolean) => {
    const bytes = await downloadRxPdf(api, tenant, r, rec?.patient.name ?? "Patient");
    if (!issue) return undefined;
    const done = await api.issueRx(tenant, r.id, await sha256hex(bytes), bytes.length);
    return () => setRx(done);
  };
  return (
    <section className={card} data-testid="rx-panel">
      <h3 className="mb-2 flex flex-wrap items-center gap-2 text-[17px] font-semibold"><Icon name="pill" /> {dx(lang, "Prescription")} {cur ? <span className={chipAi} data-testid="rx-label">{cur.label}</span> : null} <SimBadge lang={lang} on={cur?.is_simulated} /></h3>
      {!cur ? (
        <div className="flex flex-wrap gap-2">
          <PendButton type="button" className={bSecondary} disabled={!open} k="rx-ai" pending={pending} lang={lang} testId="rx-ai" onClick={() => void run(async () => { const r = await api.aiRx(tenant, eid); return () => setRx(r); }, "rx-ai", "rxSaved")}><Icon name="sparkle" size={18} /> {dx(lang, "Draft from consultation")}</PendButton>
          <PendButton type="button" className={bQuiet} disabled={!open} k="rx-new" pending={pending} lang={lang} testId="rx-new" onClick={() => void run(async () => { const r = await api.createRx(tenant, eid, ""); return () => setRx(r); }, "rx-new", "rxSaved")}>{dx(lang, "New prescription")}</PendButton>
        </div>
      ) : (
        <div className="grid gap-3">
          {cur.supersedes_id && draftish ? <p className="rounded-[10px] bg-brand-50 p-2 text-[15px]" data-testid="rx-replace-draft">{rt(lang, "replaceDraft")}</p> : null}
          {cur.skipped?.length ? <p className="text-[14px] text-danger" data-testid="rx-skipped">{dx(lang, "Not added: {list}", { list: cur.skipped.map((s) => `${s.medicine} (${s.reason})`).join("; ") })}</p> : null}
          {cur.status === "ai_draft" ? <PendButton type="button" className={bPrimary} k="rx-review" pending={pending} lang={lang} testId="rx-review" onClick={() => void run(async () => { const r = await api.reviewRx(tenant, cur.id); return () => setRx(r); }, "rx-review", "rxSaved")}>{dx(lang, "Start reviewing this AI draft")}</PendButton> : null}
          {draftish ? (
            <label className="grid gap-1 text-[14px] font-semibold">{dx(lang, "Diagnosis or provisional diagnosis")}
              <span className="flex gap-2"><input className={input} value={diag} readOnly={busy} aria-busy={busy || undefined} onChange={(e) => editDiag(e.target.value)} data-testid="rx-diagnosis" /><PendButton k="rx-diag" pending={pending} lang={lang} className={bQuiet} disabled={cur.status !== "draft"} onClick={() => void run(async () => { const r = await api.updateRx(tenant, cur.id, diag, cur.advice); return () => (setDiagDirty(false), setRx(r)); }, "rx-diag", "rxSaved")} testId="rx-diagnosis-save">{dx(lang, "Save")}</PendButton></span>
            </label>
          ) : <p className="text-[15px]"><span className="font-semibold">{dx(lang, "Diagnosis:")}</span> {cur.diagnosis}</p>}
          <ul className="grid gap-2" data-testid="rx-items">
            {cur.items.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-2 rounded-[10px] border border-brand-200 p-2 text-[15px]" data-testid="rx-item">
                <span className="flex-1"><span className="font-semibold">{i.name_as_written} {i.strength ?? ""}</span>, {i.dose_text}, {i.frequency_text}{i.duration_days ? dx(lang, ", {n} days", { n: i.duration_days }) : ""} <span className="text-[14px] text-muted">{dx(lang, "Telemedicine list {x}", { x: i.tm_list_at_issue })}{i.provenance !== "human" ? dx(lang, ", AI suggested") : ""}</span></span>
                {i.provenance === "ai" && cur.status === "draft" ? (
                  <AiItemEdit lang={lang} dose={i.dose_text} freq={i.frequency_text} disabled={pending !== null} onSave={(d, f) => void run(async () => { const r = await api.reviewItem(tenant, cur.id, i.id, { dose: d, frequency: f }); return () => setRx(r); }, `rx-item-${i.id}`, "rxSaved")} />
                ) : i.doctor_reviewed ? <span className="flex items-center gap-1 text-[14px] font-semibold text-brand-600"><Icon name="check" size={16} /> {dx(lang, "Reviewed")}{i.provenance === "ai_edited" ? dx(lang, " (edited by you)") : ""}</span> : <PendButton k={`rx-item-${i.id}`} pending={pending} lang={lang} className={bQuiet} disabled={cur.status !== "draft"} testId="rx-item-review" onClick={() => void run(async () => { const r = await api.reviewItem(tenant, cur.id, i.id); return () => setRx(r); }, `rx-item-${i.id}`, "rxSaved")}>{dx(lang, "Mark reviewed")}</PendButton>}
              </li>
            ))}
          </ul>
          {cur.status === "draft" ? (
            <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => (e.preventDefault(), void run(async () => { const r = await api.addItem(tenant, cur.id, { medicine_id: med, dose, frequency: freq, days: days ? Number(days) : null }); return () => (setRx(r), setMed("")); }, "rx-add", "rxSaved"))}>
              <label className="grid gap-1 text-[14px] font-semibold">{dx(lang, "Medicine (synthetic catalogue)")}
                <select className="min-h-11 rounded-[10px] border border-ink/35 px-1 font-normal" value={med} disabled={busy} aria-busy={busy || undefined} onChange={(e) => setMed(e.target.value)} data-testid="rx-med">
                  <option value="">{dx(lang, "Choose")}</option>
                  {cat.map((m) => <option key={m.id} value={m.id}>{m.generic_name} {m.default_strength ?? ""} {dx(lang, "(List {x})", { x: m.tm_list })}</option>)}
                </select>
              </label>
              <label className="grid gap-1 text-[14px] font-semibold">{dx(lang, "Dose")}<input className={input} value={dose} readOnly={busy} onChange={(e) => setDose(e.target.value)} /></label>
              <label className="grid gap-1 text-[14px] font-semibold">{dx(lang, "How often")}<input className={input} value={freq} readOnly={busy} onChange={(e) => setFreq(e.target.value)} /></label>
              <label className="grid w-24 gap-1 text-[14px] font-semibold">{dx(lang, "Days")}<input className={input} inputMode="numeric" value={days} readOnly={busy} onChange={(e) => setDays(e.target.value)} /></label>
              <PendButton type="submit" k="rx-add" pending={pending} lang={lang} className={bQuiet} disabled={!med} testId="rx-add" waitLabel={pt(lang, "adding")}>{dx(lang, "Add")}</PendButton>
            </form>
          ) : null}
          {cur.status === "draft" ? (
            <div className="grid gap-2 rounded-[10px] bg-brand-50 p-2" data-testid="rx-checks">
              <PendButton type="button" className={bQuiet} k="rx-checks" pending={pending} lang={lang} testId="rx-run-checks" onClick={() => void run(async () => refreshChecks(cur), "rx-checks", "rxChecked")}><Icon name="alert" size={18} /> {dx(lang, "Run safety checks")}</PendButton>
              {checks ? (checks.length ? (
                <ul className="grid gap-1 text-[15px]">{checks.map((c, i) => <li key={i} data-testid="rx-check"><span className="font-semibold">{c.kind === "data_gap" ? dx(lang, "Check incomplete") : c.kind[0].toUpperCase() + c.kind.slice(1)}:</span> {c.message} {c.source_url ? <a className="text-brand-600 underline" href={c.source_url} target="_blank" rel="noreferrer">{dx(lang, "Source")}</a> : null}</li>)}</ul>
              ) : <p className="text-[15px]" data-testid="rx-checks-clear">{dx(lang, "No allergy, interaction or duplicate found in the data shared with you.")}</p>) : null}
              {checks?.length ? <label className="flex flex-wrap items-start gap-2 text-[15px]"><input type="checkbox" className="mt-1 h-5 w-5 disabled:opacity-50" checked={ack} disabled={busy} aria-busy={busy || undefined} onChange={(e) => setAck(e.target.checked)} data-testid="rx-ack" /> {dx(lang, "I have reviewed these checks.")}{busy ? <span className="inline-flex items-center gap-1 text-[14px] text-muted" role="status" data-testid="rx-ack-wait"><Spinner /> {pt(lang, "wait")}</span> : null}</label> : null}
              <PendButton k="rx-approve" pending={pending} lang={lang} className={bPrimary} testId="rx-approve" onClick={() => void run(async () => {
                // UAT fix: the diagnosis is saved and the code freshness read together; a stale code asks at once
                const [, st] = await Promise.all([diag !== cur.diagnosis ? api.updateRx(tenant, cur.id, diag, cur.advice) : null, api.stepUpStatus ? api.stepUpStatus(tenant).catch(() => null) : null]);
                if (st && st.seconds_left < 20) throw new ApiError(403, "step_up_required", "");
                const r = await api.approveRx(tenant, cur.id, ack);
                const c = api.rxVerification ? await fetchCheckCode(api, tenant, r.id) : null;
                return () => (setCodeOf({ rid: r.id, code: c }), setRx(r));
              }, "rx-approve", "rxSigned")}>{dx(lang, "Approve and sign")}</PendButton>
            </div>
          ) : null}
          {signedish && needCode ? <p className="inline-flex items-center gap-2 text-[15px] text-muted" role="status" data-testid="rx-signed-wait"><Spinner /> {pt(lang, "wait")}</p> : null}
          {signedish && !needCode ? (
            <div className="grid gap-2 rounded-[10px] border-2 border-dashed border-brand-500 p-3" data-testid="rx-signed">
              <p className="font-bold text-brand-600">{tr(lang, "demoRx")}</p>
              <RxCheckCodeLine code={code} lang={lang} />
              <p className="break-all text-[14px]">{api.rxVerification ? rt(lang, "recordCode") : dx(lang, "Code printed under the QR code:")} <code data-testid="rx-qr-text">{qrPayload(cur)}</code></p>
              <div className="flex flex-wrap gap-2">
                {cur.status === "signed" ? <PendButton k="rx-issue" pending={pending} lang={lang} className={bPrimary} testId="rx-issue" onClick={() => void run(async () => pdf(cur, true), "rx-issue", "rxPdf")}><Icon name="download" size={18} /> {dx(lang, "Issue demo PDF")}</PendButton> : <PendButton k="rx-pdf" pending={pending} lang={lang} className={bQuiet} testId="rx-pdf" onClick={() => void run(async () => pdf(cur, false), "rx-pdf", "rxPdf")}><Icon name="download" size={18} /> {dx(lang, "Download demo PDF again")}</PendButton>}
              </div>
              <RxNotifyChip api={api} tenant={tenant} rid={cur.id} lang={lang} />
              {cur.status === "issued" ? <p className="text-[14px]" data-testid="rx-issued">{dx(lang, "Issued (demo only). MedBridge keeps only a fingerprint of the PDF to check it later; the file itself is not uploaded.")}</p> : null}
              {api.withdrawRx && api.replaceRx ? (
                withdrawing ? (
                  <fieldset className="grid gap-2 rounded-[10px] border border-brand-300 p-3" data-testid="rx-withdraw-form">
                    <legend className="px-1 text-[15px] font-semibold">{rt(lang, "withdraw")}</legend>
                    <p className="text-[15px]">{rt(lang, "withdrawLead")}</p>
                    {WITHDRAW_REASONS.map((k) => (
                      <label key={k} className="flex min-h-11 items-center gap-2 text-[15px]">
                        <input type="radio" name="rx-withdraw-reason" className="h-5 w-5" value={k} checked={reason === k} onChange={() => { setReason(k); setReasonErr(false); }} data-testid={`rx-reason-${k}`} />
                        {rt(lang, `reason_${k}`)}
                      </label>
                    ))}
                    {reasonErr ? <p role="alert" className="text-[14px] text-danger" data-testid="rx-reason-err">{rt(lang, "withdrawPick")}</p> : null}
                    <div className="flex flex-wrap gap-2">
                      <PendButton k="rx-withdraw" pending={pending} lang={lang} className={bPrimary} testId="rx-withdraw-confirm" onClick={() => (reason ? void run(async () => { const r = await api.withdrawRx!(tenant, cur.id, reason); return () => (setRx(r), setWithdrawing(false), setReason("")); }, "rx-withdraw", "rxWithdrawn") : setReasonErr(true))}>{rt(lang, "withdrawConfirm")}</PendButton>
                      <button type="button" className={bQuiet} data-testid="rx-withdraw-cancel" onClick={() => { setWithdrawing(false); setReason(""); setReasonErr(false); }}>{rt(lang, "cancel")}</button>
                    </div>
                  </fieldset>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <PendButton k="rx-replace" pending={pending} lang={lang} className={bQuiet} testId="rx-replace" onClick={() => void run(async () => { const r = await api.replaceRx!(tenant, cur.id); return () => setRx(r); }, "rx-replace", "rxReplaceOpen")}><Icon name="note" size={18} /> {rt(lang, "replace")}</PendButton>
                    <button type="button" className={bQuiet} data-testid="rx-withdraw" onClick={() => setWithdrawing(true)}>{rt(lang, "withdraw")}</button>
                  </div>
                )
              ) : null}
            </div>
          ) : null}
          {cur.status === "revoked" || cur.status === "superseded" ? (
            <div className="grid gap-1 rounded-[10px] border-2 border-dashed border-brand-500 p-3" data-testid="rx-ended">
              <RxStateNote status={cur.status} reason={cur.withdraw_reason} lang={lang} />
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}

export function AssistantView({ api, tenant, lang }: { api: ClinicalApi; tenant: string; lang: Lang }) {
  const [q, setQ] = useState("");
  const [a, setA] = useState<AskResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <section className={`${card} grid gap-3`} data-testid="assistant">
      <p className="text-[15px]">{dx(lang, "Answers come only from the MedlinePlus reference pages saved in MedBridge, with citations. If they do not cover it, it says so.")} {tr(lang, "notSubstitute")}</p>
      <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); setErr(null); try { setA(await api.ask(tenant, q)); } catch (x) { setErr(errText(x)); } }}>
        <label className="sr-only" htmlFor="ask">{dx(lang, "Question")}</label>
        <input id="ask" className={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={dx(lang, "For example: what does a high HbA1c mean?")} data-testid="ask-input" />
        <button type="submit" className={bPrimary} disabled={q.trim().length < 3} data-testid="ask-submit">{dx(lang, "Ask")}</button>
      </form>
      {err ? <p role="alert">{err}</p> : null}
      {a ? (
        <div className="grid gap-2" data-testid="ask-answer">
          <span className={chipAi}>{tr(lang, "aiDraft")}</span>
          <p className="whitespace-pre-line text-[16px]">{a.answer}</p>
          {a.citations.length ? <ol className="list-decimal pl-5 text-[14px]" data-testid="ask-citations">{a.citations.map((c) => <li key={c.n}><a className="text-brand-600 underline" href={c.url} target="_blank" rel="noreferrer">{c.title}: {c.section}</a></li>)}</ol> : null}
          <p className="text-[14px] text-muted">{a.disclaimer}</p>
        </div>
      ) : null}
    </section>
  );
}

const VERIFY_HEAD: Record<PublicVerify["result"], RxKey> = { valid: "valid", invalid: "invalid", withdrawn: "vWithdrawn", replaced: "vReplaced" };
export function VerifyView({ api, tenant, lang = "en", base = (import.meta.env.VITE_API_BASE as string | undefined) ?? "" }: { api: ClinicalApi; tenant: string; lang?: Lang; base?: string }) {
  const [s, setS] = useState("");
  const [res, setRes] = useState<string | null>(null);
  return (
    <section className={`${card} grid gap-2`} data-testid="verify">
      <p className="text-[15px]">{dx(lang, "Type or paste the code printed under the QR code of a MedBridge prescription. We check that a doctor signed it in MedBridge and that nobody changed it since.")}</p>
      <form className="flex gap-2" onSubmit={async (e) => {
        e.preventDefault();
        const p = parseQrPayload(s);
        const code = p ? null : verifyCodeOfText(s);
        if (code) {
          // the new QR address or check code (M10 RX): the same public check the QR opens
          const v = await fetchVerify(base, code);
          return setRes(v === "off" ? rt(lang, "verifyOff") : v === "error" ? rt(lang, "verifyError") : rt(lang, VERIFY_HEAD[v.result]));
        }
        if (!p) return setRes(dx(lang, "This is not a MedBridge demo prescription code."));
        setRes((await api.verifyRx(tenant, p.id, p.hash)) ? dx(lang, "Matches a signed demo prescription. Demo only, never valid for dispensing.") : dx(lang, "Does not match. The prescription was changed or does not exist."));
      }}>
        <label className="sr-only" htmlFor="vq">{dx(lang, "Code printed on the prescription")}</label>
        <input id="vq" className={input} value={s} onChange={(e) => setS(e.target.value)} data-testid="verify-input" />
        <button type="submit" className={bPrimary} data-testid="verify-submit">{dx(lang, "Check")}</button>
      </form>
      {res ? <p className="font-semibold" data-testid="verify-result">{res}</p> : null}
    </section>
  );
}
