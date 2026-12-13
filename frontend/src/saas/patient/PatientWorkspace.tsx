// M5 Patient and Family workspace screens: home, records and reports, bookings (directory, times,
// booking, cancelling and rebooking), Ask MedBridge (privacy guard first), sharing (family, caregivers,
// doctors with access), consents and access history with emergency notices. The family side shows only
// what each patient shares. The database functions (0014) make the final decision; these screens only
// show what they return. Synthetic data only.
import { useCallback, useEffect, useState } from "react";
import { Avatar } from "../admin/AdminWorkspace";
import { bDanger, bPrimary, bQuiet, bSecondary, card, chipAi, input } from "../clinical/brand";
import { Icon, type IconName } from "../clinical/Icon";
import { ApiError } from "../types";
import { ACTION_TEXT, MODE_TEXT, SCOPE_TEXT, STATUS_TEXT, tp } from "./i18n";
import { istText, localText, newBookingKey, rupeesOf } from "./logic";
import { type AccessEvent, type Appointment, type AskAnswer, type ConsentRow, type Directory, type DirectoryDoctor, type FamilyLink, type Grant, type Lang, type PatientApi, type PatientHome, type PatientTab, type Person, type Records, type ReportValueIn, SHARE_SCOPES, type Slot } from "./types";


const errText = (e: unknown) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : "Something went wrong. Please try again.");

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

function Chip({ children, tone = "brand", testId }: { children: React.ReactNode; tone?: "brand" | "ok" | "warn" | "muted"; testId?: string }) {
  const cls = { brand: "border-brand-500 bg-brand-100 text-brand-600", ok: "border-[#2f6f4f] bg-[#eaf5ef] text-[#245a3f]", warn: "border-[#8a5a00] bg-[#fff4df] text-[#6b4600]", muted: "border-ink/20 bg-white text-muted" }[tone];
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[13px] font-semibold ${cls}`} data-testid={testId}>
      {children}
    </span>
  );
}

function Scopes({ items }: { items: string[] }) {
  return (
    <span className="flex flex-wrap gap-1">
      {items.map((s) => (
        <Chip key={s} testId="pa-scope">{SCOPE_TEXT[s] ?? s}</Chip>
      ))}
    </span>
  );
}

/** India time first, then the viewer's own clock when it differs (family abroad). */
function When({ iso, testId }: { iso: string; testId?: string }) {
  const here = localText(iso);
  return (
    <span className="grid" data-testid={testId}>
      <span>{istText(iso)} India time</span>
      {here ? <span className="text-[14px] text-muted" data-testid="pa-local-time">Your time: {here}</span> : null}
    </span>
  );
}

function useAction(after: () => void) {
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const run = useCallback(
    async (f: () => Promise<unknown>, done?: string) => {
      setErr(null);
      setOk(null);
      try {
        await f();
        if (done) setOk(done);
        after();
        return true;
      } catch (e) {
        setErr(errText(e));
        return false;
      }
    },
    [after],
  );
  const banner = (
    <>
      {err ? <p className="rounded-[10px] bg-danger-soft p-2 text-[15px] text-danger" role="alert" data-testid="pa-error">{err}</p> : null}
      {ok ? <p className="rounded-[10px] bg-[#eaf5ef] p-2 text-[15px] text-[#245a3f]" role="status" data-testid="pa-ok">{ok}</p> : null}
    </>
  );
  return { run, banner };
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

function Loading({ err }: { err: string | null }) {
  return err ? <p className={`${card} text-danger`} role="alert" data-testid="pa-error">{err}</p> : <p className={card}>Loading.</p>;
}

// ---------------------------------------------------------------- home
export function PatientHomeView({ api, pid, lang, onNav }: { api: PatientApi; pid: string; lang: Lang; onNav: (t: PatientTab) => void }) {
  const [h, err] = useLoad<PatientHome>(() => api.home(pid), [api, pid]);
  if (!h) return <Loading err={err} />;
  const tile = (k: string, label: string, value: number | null, tab: PatientTab, icon: IconName) => (
    <button type="button" className="grid gap-1 rounded-[14px] border border-brand-200 bg-brand-50 p-3 text-left hover:border-brand-600" onClick={() => onNav(tab)} data-testid={`pa-tile-${k}`}>
      <span className="flex items-center gap-1 text-[15px] font-semibold text-brand-600"><Icon name={icon} size={18} /> {label}</span>
      <span className="text-[22px] font-bold text-ink">{value ?? 0}</span>
    </button>
  );
  return (
    <div className="grid gap-4" data-testid="pa-home">
      <section className={`${card} flex flex-wrap items-center gap-3`}>
        <Avatar name={h.name ?? "Patient"} size={48} />
        <span className="grid">
          <span className="text-[20px] font-bold text-brand-600" data-testid="pa-name">{h.name}</span>
          <span className="text-[15px] text-muted">Your health, your family, one bridge. You decide who sees what.</span>
        </span>
      </section>
      <Section title={tp(lang, "nextVisit")} icon="calendar" testId="pa-next">
        {h.next_appointment ? (
          <div className="flex flex-wrap items-center gap-3">
            <Avatar name={h.next_appointment.doctor_name} />
            <span className="grid gap-1">
              <span className="font-semibold">{h.next_appointment.doctor_name}, {h.next_appointment.clinic}</span>
              <When iso={h.next_appointment.starts_at} />
              <span className="text-[14px]">{MODE_TEXT[h.next_appointment.mode] ?? h.next_appointment.mode}, {STATUS_TEXT[h.next_appointment.status] ?? h.next_appointment.status}</span>
            </span>
          </div>
        ) : (
          <p>No visit booked. <button type="button" className="font-semibold text-brand-600 underline" onClick={() => onNav("bookings")} data-testid="pa-home-book">{tp(lang, "findDoctor")}</button></p>
        )}
      </Section>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {tile("reports", tp(lang, "reports"), h.reports, "records", "clipboard")}
        {tile("medicines", tp(lang, "medicines"), h.medicines, "records", "pill")}
        {tile("family", tp(lang, "familyTitle"), h.family_links, "sharing", "users")}
        {tile("doctors", "Doctors with access", h.doctors_with_access, "sharing", "stethoscope")}
        {tile("consents", tp(lang, "consents"), h.active_consents, "consents", "check")}
        {tile("emergency", "Emergency reviews", h.emergency_notices, "history", "alert")}
      </div>
      {!h.in_india ? <p className="rounded-[10px] bg-[#fff4df] p-2 text-[15px] text-[#6b4600]" data-testid="pa-not-in-india">Online consults are only for patients who are in India at the time of the consult.</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------- records and reports
const FLAG_TEXT: Record<string, string> = { high: "High", low: "Low", normal: "In range", unknown: "No range" };

function NotShared({ what, testId }: { what: string; testId: string }) {
  return <p className="rounded-[10px] bg-brand-50 p-2 text-[15px] text-muted" data-testid={testId}>{what}: not shared with you. Ask them to share it if you need it.</p>;
}

const blankValue = (): ReportValueIn => ({ name: "", value_text: "", unit: "", ref_low: null, ref_high: null, unreadable: false });

export function RecordsView({ api, pid, lang, family = false, canAddReport = true, canAddMedicine = true }: { api: PatientApi; pid: string; lang: Lang; family?: boolean; canAddReport?: boolean; canAddMedicine?: boolean }) {
  const [r, err, reload] = useLoad<Records>(() => api.records(pid), [api, pid]);
  const { run, banner } = useAction(reload);
  const [date, setDate] = useState("");
  const [lab, setLab] = useState("");
  const [vals, setVals] = useState<ReportValueIn[]>([blankValue()]);
  const [med, setMed] = useState({ name: "", schedule: "" });
  if (!r) return <Loading err={err} />;
  const setV = (i: number, p: Partial<ReportValueIn>) => setVals(vals.map((v, j) => (j === i ? { ...v, ...p } : v)));
  const num = (s: string) => (s.trim() === "" ? null : Number(s));
  return (
    <div className="grid gap-4" data-testid="pa-records">
      {banner}
      <Section title={tp(lang, "reports")} icon="clipboard" testId="pa-reports">
        {r.reports === null ? (
          <NotShared what={tp(lang, "reports")} testId="pa-reports-not-shared" />
        ) : r.reports.length === 0 ? (
          <p>No reports yet.</p>
        ) : (
          <ul className="grid gap-3">
            {r.reports.map((rep) => (
              <li key={rep.id} className="grid gap-2 rounded-[12px] border border-brand-200 p-3" data-testid="pa-report">
                <span className="flex flex-wrap items-center gap-2 font-semibold">
                  {new Date(rep.report_date + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                  {rep.lab_name ? `, ${rep.lab_name}` : ""}
                  <Chip tone="muted">{rep.label === "patient_entered" ? "Typed in and confirmed by the person" : "Read on the phone and confirmed"}</Chip>
                </span>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[420px] text-left text-[15px]">
                    <thead><tr className="text-muted"><th className="py-1 pr-2">Test</th><th className="pr-2">Value</th><th className="pr-2">Range on the report</th><th>Result</th></tr></thead>
                    <tbody>
                      {rep.values.map((v, i) => (
                        <tr key={i} className="border-t border-brand-100" data-testid="pa-value">
                          <td className="py-1 pr-2">{v.name}</td>
                          <td className="pr-2">{v.unreadable ? <Chip tone="warn">Unreadable, not guessed</Chip> : `${v.value_text} ${v.unit}`}</td>
                          <td className="pr-2">{v.ref_low !== null || v.ref_high !== null ? `${v.ref_low ?? ""} to ${v.ref_high ?? ""} ${v.unit}` : v.ref_text ?? "Not on the report"}</td>
                          <td data-testid="pa-flag"><Chip tone={v.flag === "high" || v.flag === "low" ? "warn" : v.flag === "normal" ? "ok" : "muted"}>{v.unreadable ? "Unreadable" : FLAG_TEXT[v.flag]}</Chip></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </li>
            ))}
          </ul>
        )}
        {r.reports !== null && canAddReport ? (
          <details className="rounded-[12px] border border-brand-200 p-3" data-testid="pa-add-report">
            <summary className="cursor-pointer font-semibold text-brand-600">{tp(lang, "addReport")}</summary>
            <p className="my-2 text-[14px] text-muted">Type the values exactly as printed. If a value cannot be read, tick Unreadable: it is never guessed. Reading a PDF or photo happens on your phone in Health tools; only the values you confirm are saved here.</p>
            <div className="grid gap-2 md:grid-cols-2">
              <label className="grid gap-1 text-[15px]">Date on the report<input type="date" className={input} value={date} onChange={(e) => setDate(e.target.value)} data-testid="rep-date" /></label>
              <label className="grid gap-1 text-[15px]">Lab name (optional)<input className={input} value={lab} onChange={(e) => setLab(e.target.value)} data-testid="rep-lab" /></label>
            </div>
            {vals.map((v, i) => (
              <div key={i} className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-6" data-testid="rep-row">
                <input aria-label="Test name" placeholder="Test name" className={`${input} col-span-2`} value={v.name} onChange={(e) => setV(i, { name: e.target.value })} data-testid="rep-name" />
                <input aria-label="Value" placeholder="Value" className={input} value={v.value_text} disabled={v.unreadable} onChange={(e) => setV(i, { value_text: e.target.value })} data-testid="rep-value" />
                <input aria-label="Unit" placeholder="Unit" className={input} value={v.unit} onChange={(e) => setV(i, { unit: e.target.value })} data-testid="rep-unit" />
                <input aria-label="Range low" placeholder="Low" inputMode="decimal" className={input} value={v.ref_low ?? ""} onChange={(e) => setV(i, { ref_low: num(e.target.value) })} data-testid="rep-low" />
                <input aria-label="Range high" placeholder="High" inputMode="decimal" className={input} value={v.ref_high ?? ""} onChange={(e) => setV(i, { ref_high: num(e.target.value) })} data-testid="rep-high" />
                <label className="col-span-2 flex items-center gap-2 text-[15px] md:col-span-6"><input type="checkbox" checked={v.unreadable} onChange={(e) => setV(i, { unreadable: e.target.checked, value_text: "" })} data-testid="rep-unreadable" /> Unreadable on the report</label>
              </div>
            ))}
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={bQuiet} onClick={() => setVals([...vals, blankValue()])} data-testid="rep-add-row">Add another value</button>
              <button
                type="button"
                className={bPrimary}
                data-testid="rep-save"
                onClick={async () => {
                  if (await run(() => api.addReport(pid, { report_date: date, lab_name: lab, values: vals }), "Report saved. Every value is as you confirmed it.")) {
                    setVals([blankValue()]);
                    setLab("");
                  }
                }}
              >
                {tp(lang, "save")}
              </button>
            </div>
          </details>
        ) : null}
      </Section>
      <Section title={tp(lang, "medicines")} icon="pill" testId="pa-medicines">
        {r.medicines === null ? (
          <NotShared what={tp(lang, "medicines")} testId="pa-medicines-not-shared" />
        ) : r.medicines.length === 0 ? (
          <p>No medicines yet.</p>
        ) : (
          <ul className="grid gap-1 text-[15px]">
            {r.medicines.map((m) => (
              <li key={m.id} data-testid="pa-medicine"><span className="font-semibold">{m.name_as_written}</span>: {m.schedule_text} <span className="text-muted">(as written)</span></li>
            ))}
          </ul>
        )}
        {r.medicines !== null && canAddMedicine ? (
          <div className="grid gap-2 md:grid-cols-[1fr_1fr_auto]">
            <input aria-label="Medicine name" placeholder="Medicine name as on the strip" className={input} value={med.name} onChange={(e) => setMed({ ...med, name: e.target.value })} data-testid="med-name" />
            <input aria-label="When to take it" placeholder="When to take it, as written" className={input} value={med.schedule} onChange={(e) => setMed({ ...med, schedule: e.target.value })} data-testid="med-schedule" />
            <button type="button" className={bSecondary} data-testid="med-save" onClick={async () => (await run(() => api.addMedicine(pid, med.name, med.schedule), "Medicine added.")) && setMed({ name: "", schedule: "" })}>
              {tp(lang, "addMedicine")}
            </button>
          </div>
        ) : null}
      </Section>
      <Section title={tp(lang, "prescriptions")} icon="note" testId="pa-rx">
        {r.prescriptions === null ? (
          <NotShared what={tp(lang, "prescriptions")} testId="pa-rx-not-shared" />
        ) : r.prescriptions.length === 0 ? (
          <p>No signed prescriptions yet. Only prescriptions a doctor has signed appear here, never drafts.</p>
        ) : (
          <ul className="grid gap-1 text-[15px]">
            {r.prescriptions.map((x) => (
              <li key={x.id} data-testid="pa-rx-row">Signed by {x.doctor_name}, Reg {x.registration}, {istText(x.signed_at)} India time, {x.items} item{x.items === 1 ? "" : "s"}</li>
            ))}
          </ul>
        )}
        {family ? null : <p className="text-[14px] text-muted">The full prescription and its PDF are in Health Passport and My Care Journey.</p>}
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------- bookings
function ApptRow({ a, onCancel, onRebook }: { a: Appointment; onCancel?: () => void; onRebook?: () => void }) {
  const tone = a.status === "confirmed" || a.status === "completed" ? "ok" : a.status.startsWith("cancelled") || a.status === "no_show" ? "warn" : "brand";
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 rounded-[12px] border border-brand-200 p-3" data-testid="pa-appt">
      <span className="flex items-start gap-3">
        <Avatar name={a.doctor_name} />
        <span className="grid gap-1 text-[15px]">
          <span className="font-semibold">{a.doctor_name}, {a.clinic ?? a.organisation}</span>
          <When iso={a.starts_at} />
          <span>{MODE_TEXT[a.mode] ?? a.mode}{a.fee_paise ? `, fee ${rupeesOf(a.fee_paise)} (not collected in this test environment)` : ""}{a.booked_by === "family" ? ", booked by family" : a.booked_by === "patient" ? ", booked by the patient" : ""}{a.rebooked_from ? ", rebooked" : ""}</span>
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-2">
        <Chip tone={tone} testId="pa-appt-status">{STATUS_TEXT[a.status] ?? a.status}</Chip>
        {a.can_cancel && onCancel ? <button type="button" className={bDanger} onClick={onCancel} data-testid="pa-appt-cancel">Cancel visit</button> : null}
        {a.can_rebook && onRebook ? <button type="button" className={bSecondary} onClick={onRebook} data-testid="pa-appt-rebook">{a.status === "cancelled_by_clinic" ? "Rebook" : "Change time"}</button> : null}
      </span>
    </li>
  );
}

function SlotPicker({ api, doctor, onPick }: { api: PatientApi; doctor: string; onPick: (s: Slot) => void }) {
  const [slots, err] = useLoad<Slot[]>(() => api.slots(doctor, 14), [api, doctor]);
  if (!slots) return <Loading err={err} />;
  if (!slots.length) return <p data-testid="pa-no-slots">No open times in the next two weeks.</p>;
  return (
    <div className="flex flex-wrap gap-2" data-testid="pa-slots">
      {slots.slice(0, 18).map((s) => (
        <button key={s.id} type="button" className={bQuiet} onClick={() => onPick(s)} data-testid="pa-slot">
          {istText(s.starts_at)}, {MODE_TEXT[s.mode] ?? s.mode}
        </button>
      ))}
    </div>
  );
}

function BookForm({ api, pid, lang, slot, doctorName, rebookOf, family, onDone, onClose }: { api: PatientApi; pid: string; lang: Lang; slot: Slot; doctorName: string; rebookOf?: string; family?: boolean; onDone: (msg: string) => void; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [consent, setConsent] = useState(false);
  const [shareR, setShareR] = useState(true);
  const [shareM, setShareM] = useState(true);
  const [key] = useState(newBookingKey);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="grid gap-2 rounded-[12px] border-2 border-brand-600 p-3" data-testid="pa-book-form">
      <p className="font-semibold">{doctorName}</p>
      <When iso={slot.starts_at} testId="pa-book-when" />
      <p className="text-[15px]">{MODE_TEXT[slot.mode] ?? slot.mode}{slot.clinic ? `, ${slot.clinic}, ${slot.city}` : ""}{slot.fee_paise ? `, fee ${rupeesOf(slot.fee_paise)}. Billing is not active: nothing is charged here.` : ""}</p>
      <label className="grid gap-1 text-[15px]">Reason for the visit (optional, only the doctor sees it)<input className={input} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="pa-book-reason" /></label>
      <label className="flex items-center gap-2 text-[15px]"><input type="checkbox" checked={shareR} onChange={(e) => setShareR(e.target.checked)} data-testid="pa-book-share-reports" /> Let this doctor see the reports until 3 days after the visit</label>
      <label className="flex items-center gap-2 text-[15px]"><input type="checkbox" checked={shareM} onChange={(e) => setShareM(e.target.checked)} data-testid="pa-book-share-medicines" /> Let this doctor see the medicines until 3 days after the visit</label>
      <label className="flex items-start gap-2 rounded-[10px] bg-brand-50 p-2 text-[15px]">
        <input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} data-testid="pa-book-consent" />
        <span>{family ? "I am booking for a family member with their permission. " : ""}I agree to consult this doctor online. The doctor sees only what is ticked above, and only for the time shown. The doctor decides on care; the AI assistant does not. This is a test environment with synthetic data only.</span>
      </label>
      {err ? <p className="rounded-[10px] bg-danger-soft p-2 text-[15px] text-danger" role="alert" data-testid="pa-error">{err}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={bPrimary}
          disabled={busy}
          data-testid="pa-book-submit"
          onClick={async () => {
            setErr(null);
            setBusy(true);
            const b = { slot_id: slot.id, consent, language: lang, reason, share_reports: shareR, share_medicines: shareM };
            try {
              const a = rebookOf ? await api.rebook(rebookOf, b, key) : await api.book(pid, b, key);
              onDone(`${rebookOf ? "Rebooked" : "Booked"}: ${a.doctor_name}, ${istText(a.starts_at)} India time.`);
            } catch (e) {
              setErr(errText(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {rebookOf ? tp(lang, "rebook") : tp(lang, "book")}
        </button>
        <button type="button" className={bQuiet} onClick={onClose} data-testid="pa-book-close">Back</button>
      </div>
    </div>
  );
}

function DoctorCard({ d, onTimes }: { d: DirectoryDoctor; onTimes: () => void }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 rounded-[12px] border border-brand-200 p-3" data-testid="pa-doctor">
      <span className="flex items-start gap-3">
        <Avatar name={d.display_name} size={44} />
        <span className="grid gap-1 text-[15px]">
          <span className="font-semibold text-brand-600" data-testid="pa-doctor-name">{d.display_name}</span>
          <span>{d.specialties.join(", ")}{d.cities.length ? `, ${d.cities.join(", ")}` : ""}, {d.organisation}</span>
          <span>Languages: {d.languages.map((l) => ({ en: "English", te: "Telugu", hi: "Hindi" })[l] ?? l).join(", ")}</span>
          <span>Reg: {d.council} {d.registration_number}</span>
          <span className="flex flex-wrap gap-1">
            <Chip tone="ok" testId="pa-doctor-label">{d.synthetic ? "Verified synthetic test doctor" : "Verified by RSPRS AI"}</Chip>
          </span>
          {d.next_slot ? <span className="text-[14px] text-muted">Next open time: {istText(d.next_slot)} India time</span> : <span className="text-[14px] text-muted">No open times right now</span>}
        </span>
      </span>
      <button type="button" className={bSecondary} onClick={onTimes} data-testid="pa-doctor-times">See times</button>
    </li>
  );
}

export function BookingsView({ api, pid, lang, family = false, canBook = true, showVisits = true }: { api: PatientApi; pid: string; lang: Lang; family?: boolean; canBook?: boolean; showVisits?: boolean }) {
  const [appts, aErr, reloadA] = useLoad<Appointment[] | null>(() => (showVisits ? api.appointments(pid) : Promise.resolve(null)), [api, pid, showVisits]);
  const [spec, setSpec] = useState("");
  const [lng, setLng] = useState("");
  const [dir, dErr] = useLoad<Directory>(() => api.directory(spec, lng), [api, spec, lng]);
  const [open, setOpen] = useState<{ doctorId: string; doctorName: string; rebookOf?: string } | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const { run, banner } = useAction(reloadA);
  const [ok, setOk] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const specialties = [...new Set((dir?.items ?? []).flatMap((d) => d.specialties))].sort();
  const picker = open ? (
    <div className="grid gap-2" data-testid="pa-picker">
      <p className="font-semibold">{open.rebookOf ? "Pick a new time with" : "Open times with"} {open.doctorName}</p>
      {slot ? (
        <BookForm api={api} pid={pid} lang={lang} slot={slot} doctorName={open.doctorName} rebookOf={open.rebookOf} family={family} onClose={() => setSlot(null)} onDone={(m) => (setOk(m), setOpen(null), setSlot(null), reloadA())} />
      ) : (
        <SlotPicker api={api} doctor={open.doctorId} onPick={setSlot} />
      )}
    </div>
  ) : null;
  return (
    <div className="grid gap-4" data-testid="pa-bookings">
      {banner}
      {ok ? <p className="rounded-[10px] bg-[#eaf5ef] p-2 text-[15px] text-[#245a3f]" role="status" data-testid="pa-ok">{ok}</p> : null}
      {showVisits ? (
        <Section title={tp(lang, "myVisits")} icon="calendar" testId="pa-visits">
          {!appts ? (
            <Loading err={aErr} />
          ) : appts.length === 0 ? (
            <p>No visits yet.</p>
          ) : (
            <ul className="grid gap-2">
              {appts.map((a) => (
                <ApptRow key={a.id} a={a} onCancel={canBook ? () => setConfirm(a.id) : undefined} onRebook={canBook ? () => (setOk(null), setSlot(null), setOpen({ doctorId: a.doctor_id, doctorName: a.doctor_name, rebookOf: a.id })) : undefined} />
              ))}
            </ul>
          )}
          {confirm ? (
            <div className="flex flex-wrap items-center gap-2 rounded-[10px] bg-danger-soft p-2" role="alertdialog" aria-label="Cancel this visit?" data-testid="pa-cancel-confirm">
              <span>Cancel this visit? The time opens for others and the doctor's access ends.</span>
              <button type="button" className={bDanger} data-testid="pa-cancel-yes" onClick={async () => (setOk(null), await run(() => api.cancel(confirm), "Visit cancelled. The doctor's access to the records has ended."), setConfirm(null))}>Yes, cancel</button>
              <button type="button" className={bQuiet} onClick={() => setConfirm(null)} data-testid="pa-cancel-no">Keep it</button>
            </div>
          ) : null}
          {open?.rebookOf ? picker : null}
        </Section>
      ) : null}
      {canBook ? (
        <Section title={tp(lang, "findDoctor")} icon="search" testId="pa-directory">
          <div className="flex flex-wrap gap-2">
            <select aria-label="Specialty" className={`${input} w-auto`} value={spec} onChange={(e) => setSpec(e.target.value)} data-testid="dir-specialty">
              <option value="">All specialties</option>
              {specialties.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select aria-label="Language" className={`${input} w-auto`} value={lng} onChange={(e) => setLng(e.target.value)} data-testid="dir-language">
              <option value="">Any language</option>
              <option value="en">English</option>
              <option value="te">Telugu</option>
              <option value="hi">Hindi</option>
            </select>
          </div>
          {dir?.synthetic_only ? <p className="text-[14px] text-muted" data-testid="dir-synthetic-note">Test environment: only verified synthetic test doctors can be booked. Synthetic data only, no real consultation takes place.</p> : null}
          {!dir ? (
            <Loading err={dErr} />
          ) : (
            <ul className="grid gap-2">
              {dir.items.map((d) => (
                <DoctorCard key={d.id} d={d} onTimes={() => (setOk(null), setSlot(null), setOpen({ doctorId: d.id, doctorName: d.display_name }))} />
              ))}
              {dir.items.length === 0 ? <p data-testid="dir-empty">No verified doctors match. Try another filter.</p> : null}
            </ul>
          )}
          {open && !open.rebookOf ? picker : null}
          {dir?.drafts.length ? (
            <div className="grid gap-2" data-testid="dir-drafts">
              <h3 className="text-[16px] font-semibold">Draft profiles (cannot be booked)</h3>
              <ul className="grid gap-2 md:grid-cols-2">
                {dir.drafts.map((d) => (
                  <li key={d.id} className="flex items-start gap-3 rounded-[12px] border border-dashed border-brand-300 p-3" data-testid="dir-draft">
                    <Avatar name={d.name} />
                    <span className="grid gap-1 text-[15px]">
                      <span className="font-semibold">{d.name}</span>
                      <span>{d.qualifications}{d.specialty ? `, ${d.specialty}` : ""}</span>
                      <Chip tone="warn" testId="dir-draft-label">{d.label_text}</Chip>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Section>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- Ask MedBridge
export function AskView({ api, lang }: { api: PatientApi; lang: Lang }) {
  const [q, setQ] = useState("");
  const [a, setA] = useState<AskAnswer | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Section title={tp(lang, "ask")} icon="sparkle" testId="pa-ask">
      <p className="text-[15px]">Educational only, not medical advice. Emergency? Call 108 or 112.</p>
      <p className="rounded-[10px] bg-brand-50 p-2 text-[14px]" data-testid="pa-ask-privacy">Your privacy comes first: a question with your own values, name or phone number is never sent to any AI. Ask general questions here; ask your doctor about your own results.</p>
      <form
        className="grid gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setErr(null);
          setBusy(true);
          try {
            setA(await api.ask(q, lang));
          } catch (x) {
            setErr(errText(x));
          } finally {
            setBusy(false);
          }
        }}
      >
        <textarea aria-label="Your question" className={`${input} min-h-24 py-2`} maxLength={500} value={q} onChange={(e) => setQ(e.target.value)} placeholder="For example: What is HbA1c and why is it tested?" data-testid="pa-ask-input" />
        <button type="submit" className={`${bPrimary} justify-self-start`} disabled={busy || q.trim().length < 2} data-testid="pa-ask-submit">{tp(lang, "askButton")}</button>
      </form>
      {err ? <p className="rounded-[10px] bg-danger-soft p-2 text-[15px] text-danger" role="alert" data-testid="pa-error">{err}</p> : null}
      {a ? (
        <div className={`grid gap-2 rounded-[12px] p-3 ${a.kind === "emergency" ? "border-2 border-danger bg-danger-soft" : "border border-brand-200"}`} data-testid="pa-ask-answer" data-kind={a.kind}>
          <span className="flex flex-wrap gap-1">
            {a.ai_used ? <span className={chipAi} data-testid="pa-ask-ai-chip">AI, not reviewed by a doctor</span> : <Chip tone="ok" testId="pa-ask-noai">{a.private ? "Kept private, no AI used" : "No AI used"}</Chip>}
            {a.language_note ? <Chip tone="muted">{a.language_note}</Chip> : null}
          </span>
          <p className="whitespace-pre-line text-[16px]" data-testid="pa-ask-text">{a.answer}</p>
          {a.citations.length ? (
            <ol className="grid gap-1 text-[14px]" data-testid="pa-ask-citations">
              {a.citations.map((c) => (
                <li key={c.n}>[{c.n}] <a className="text-brand-600 underline" href={c.url} target="_blank" rel="noreferrer">{c.title}, {c.section}</a> (MedlinePlus)</li>
              ))}
            </ol>
          ) : null}
        </div>
      ) : null}
    </Section>
  );
}

// ---------------------------------------------------------------- sharing: family, caregivers, doctors
function ScopePicker({ value, onChange, testId }: { value: string[]; onChange: (v: string[]) => void; testId: string }) {
  return (
    <span className="flex flex-wrap gap-x-4 gap-y-1" data-testid={testId}>
      {SHARE_SCOPES.map((s) => (
        <label key={s} className="flex min-h-11 items-center gap-2 text-[15px]">
          <input type="checkbox" checked={value.includes(s)} onChange={(e) => onChange(e.target.checked ? [...value, s] : value.filter((x) => x !== s))} data-testid={`scope-${s}`} />
          {SCOPE_TEXT[s]}
        </label>
      ))}
    </span>
  );
}

function LinkRow({ l, onSave, onRemove }: { l: FamilyLink; onSave: (s: string[]) => void; onRemove: () => void }) {
  const [sc, setSc] = useState<string[]>(l.scopes);
  return (
    <li className="grid gap-2 rounded-[12px] border border-brand-200 p-3" data-testid="pa-link">
      <span className="flex flex-wrap items-center gap-2">
        <Avatar name={l.member_name} />
        <span className="font-semibold">{l.member_name}</span>
        <span className="text-[15px] text-muted">{l.relationship}{l.is_nri ? ", lives abroad" : ""}</span>
        <Chip tone={l.status === "active" ? "ok" : "brand"} testId="pa-link-status">{l.status === "active" ? "Active" : "Invited, waiting for them to accept"}</Chip>
      </span>
      <ScopePicker value={sc} onChange={setSc} testId="pa-link-scopes" />
      <span className="flex flex-wrap gap-2">
        <button type="button" className={bSecondary} onClick={() => onSave(sc)} data-testid="pa-link-save">Save what they see</button>
        <button type="button" className={bDanger} onClick={onRemove} data-testid="pa-link-remove">Remove</button>
      </span>
    </li>
  );
}

export function SharingView({ api, pid, lang }: { api: PatientApi; pid: string; lang: Lang }) {
  const [links, lErr, reloadL] = useLoad<FamilyLink[]>(() => api.familyLinks(pid), [api, pid]);
  const [grants, gErr, reloadG] = useLoad<Grant[]>(() => api.grants(pid), [api, pid]);
  const reload = useCallback(() => (reloadL(), reloadG()), [reloadL, reloadG]);
  const { run, banner } = useAction(reload);
  const [email, setEmail] = useState("");
  const [rel, setRel] = useState("");
  const [sc, setSc] = useState<string[]>(["view_summary"]);
  const [nri, setNri] = useState(false);
  const [agree, setAgree] = useState(false);
  return (
    <div className="grid gap-4" data-testid="pa-sharing">
      {banner}
      <Section title={tp(lang, "familyTitle")} icon="users" testId="pa-family">
        <p className="text-[15px]">They see only what you tick, and the change works straight away. You can remove anyone at any time.</p>
        {!links ? <Loading err={lErr} /> : links.filter((l) => l.status !== "revoked").length === 0 ? <p>You are not sharing with anyone yet.</p> : (
          <ul className="grid gap-2">
            {links.filter((l) => l.status !== "revoked").map((l) => (
              <LinkRow key={`${l.id}-${l.scopes.join()}`} l={l} onSave={(s) => run(() => api.setScopes(l.id, s), "Saved. They now see only what you ticked.")} onRemove={() => run(() => api.revokeLink(l.id), "Removed. They can no longer see your records.")} />
            ))}
          </ul>
        )}
        <details className="rounded-[12px] border border-brand-200 p-3" data-testid="pa-invite">
          <summary className="cursor-pointer font-semibold text-brand-600">Invite a family member or caregiver</summary>
          <div className="mt-2 grid gap-2 md:grid-cols-2">
            <label className="grid gap-1 text-[15px]">Their email (they need a MedBridge account)<input type="email" className={input} value={email} onChange={(e) => setEmail(e.target.value)} data-testid="inv-email" /></label>
            <label className="grid gap-1 text-[15px]">How they are related to you<input className={input} value={rel} onChange={(e) => setRel(e.target.value)} placeholder="daughter, son, caregiver" data-testid="inv-rel" /></label>
          </div>
          <ScopePicker value={sc} onChange={setSc} testId="inv-scopes" />
          <label className="flex min-h-11 items-center gap-2 text-[15px]"><input type="checkbox" checked={nri} onChange={(e) => setNri(e.target.checked)} data-testid="inv-nri" /> They live outside India</label>
          <label className="flex items-start gap-2 rounded-[10px] bg-brand-50 p-2 text-[15px]"><input type="checkbox" className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} data-testid="inv-consent" /> <span>I allow this person to see or do only the things I ticked. I can change or remove this at any time, and I can see in Access history when they looked.</span></label>
          <button
            type="button"
            className={`${bPrimary} mt-2`}
            disabled={!agree}
            data-testid="inv-send"
            onClick={async () => {
              if (await run(() => api.invite(pid, email, rel, sc, nri, lang), `Invitation sent to ${email}. They see nothing until they accept.`)) {
                setEmail("");
                setRel("");
                setAgree(false);
              }
            }}
          >
            {tp(lang, "invite")}
          </button>
        </details>
      </Section>
      <Section title={tp(lang, "doctorsTitle")} icon="stethoscope" testId="pa-grants">
        {!grants ? <Loading err={gErr} /> : grants.length === 0 ? <p>No doctor can see your records right now.</p> : (
          <ul className="grid gap-2">
            {grants.map((g) => (
              <li key={g.id} className="flex flex-wrap items-start justify-between gap-2 rounded-[12px] border border-brand-200 p-3" data-testid="pa-grant">
                <span className="flex items-start gap-3">
                  <Avatar name={g.doctor_name} />
                  <span className="grid gap-1 text-[15px]">
                    <span className="font-semibold">{g.doctor_name}, {g.tenant_name}</span>
                    <span>{g.state === "active" ? `Until ${istText(g.valid_until)} India time` : g.state === "revoked" ? "You stopped this access" : g.state === "upcoming" ? `From ${istText(g.valid_from)} India time` : "Ended"}</span>
                    <Scopes items={g.scopes} />
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <Chip tone={g.state === "active" ? "ok" : "muted"} testId="pa-grant-state">{{ active: "Active", upcoming: "Starts later", ended: "Ended", revoked: "Stopped" }[g.state]}</Chip>
                  {g.state === "active" || g.state === "upcoming" ? <button type="button" className={bDanger} onClick={() => run(() => api.revokeGrant(g.id), "Access stopped. The doctor can no longer open your records.")} data-testid="pa-grant-revoke">{tp(lang, "revoke")}</button> : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------- consents
const PURPOSE: Record<string, string> = {
  health_record_storage: "Keeping your health records",
  family_sharing: "Sharing with a family member",
  telemedicine_consult: "Consulting a doctor online",
  consult_recording: "Recording a consultation",
};

export function ConsentsView({ api, pid, lang }: { api: PatientApi; pid: string; lang: Lang }) {
  const [items, err, reload] = useLoad<ConsentRow[]>(() => api.consents(pid), [api, pid]);
  const { run, banner } = useAction(reload);
  const [confirm, setConfirm] = useState<ConsentRow | null>(null);
  if (!items) return <Loading err={err} />;
  const storeLive = items.some((c) => c.purpose === "health_record_storage" && !c.withdrawn_at);
  return (
    <Section title={tp(lang, "consents")} icon="check" testId="pa-consents">
      {banner}
      <p className="text-[15px]">Withdrawing works straight away: anyone who relied on that consent loses access.</p>
      {!storeLive ? (
        <div className="flex flex-wrap items-center gap-2 rounded-[10px] bg-[#fff4df] p-2" data-testid="pa-consent-give-box">
          <span>We are not keeping your health records for you right now.</span>
          <button type="button" className={bPrimary} onClick={() => run(() => api.giveConsent(pid, "health_record_storage", lang), "Thank you. Consent recorded with the notice in your language.")} data-testid="pa-consent-give">{tp(lang, "give")}</button>
        </div>
      ) : null}
      <ul className="grid gap-2">
        {items.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-brand-200 p-3" data-testid="pa-consent">
            <span className="grid gap-1 text-[15px]">
              <span className="font-semibold">{c.title ?? PURPOSE[c.purpose] ?? c.purpose}</span>
              <span className="text-muted">{c.tenant_name}, notice {c.notice_version} ({c.language.toUpperCase()}), given {new Date(c.given_at).toLocaleDateString("en-IN")}{c.given_by_me ? "" : " by a family member"}{c.used_by ? `, used by ${c.used_by}` : ""}</span>
              {c.scopes.length ? <Scopes items={c.scopes} /> : null}
            </span>
            {c.withdrawn_at ? <Chip tone="muted" testId="pa-consent-withdrawn">Withdrawn</Chip> : <button type="button" className={bQuiet} onClick={() => setConfirm(c)} data-testid="pa-consent-withdraw">{tp(lang, "withdraw")}</button>}
          </li>
        ))}
      </ul>
      {confirm ? (
        <div className="flex flex-wrap items-center gap-2 rounded-[10px] bg-danger-soft p-2" role="alertdialog" aria-label="Withdraw this consent?" data-testid="pa-withdraw-confirm">
          <span>Withdraw "{confirm.title ?? PURPOSE[confirm.purpose]}"?{confirm.used_by ? " Access that depends on it ends now." : ""}</span>
          <button type="button" className={bDanger} data-testid="pa-withdraw-yes" onClick={async () => (await run(() => api.withdrawConsent(confirm.id), "Consent withdrawn."), setConfirm(null))}>Yes, withdraw</button>
          <button type="button" className={bQuiet} onClick={() => setConfirm(null)} data-testid="pa-withdraw-no">Keep it</button>
        </div>
      ) : null}
    </Section>
  );
}

// ---------------------------------------------------------------- access history
const ROLE_WORD: Record<string, string> = { front_desk: "Front desk", tenant_admin: "Clinic admin", doctor_assistant: "Doctor's assistant", billing_admin: "Billing admin", doctor: "Doctor" };
function who(e: AccessEvent): string {
  if (e.actor_kind === "doctor") return `${e.actor_name}, ${e.organisation}`;
  if (e.actor_kind === "family") return `Your ${e.relationship ?? "family member"}`;
  if (e.actor_kind === "emergency") return "RSPRS AI platform admin (emergency review)";
  if (e.actor_kind === "platform") return "RSPRS AI platform team";
  if (e.actor_kind === "system") return "MedBridge";
  const r = (e.roles ?? "").split(",").map((x) => ROLE_WORD[x]).filter(Boolean)[0] ?? "Clinic staff";
  return `${r}, ${e.organisation}`;
}

export function HistoryView({ api, pid, lang }: { api: PatientApi; pid: string; lang: Lang }) {
  const [h, err] = useLoad(() => api.accessHistory(pid), [api, pid]);
  if (!h) return <Loading err={err} />;
  return (
    <div className="grid gap-4" data-testid="pa-history">
      <Section title={tp(lang, "emergencyTitle")} icon="alert" testId="pa-emergency">
        {h.emergency.length === 0 ? (
          <p data-testid="pa-emergency-none">There has been no emergency access to your records.</p>
        ) : (
          <ul className="grid gap-2">
            {h.emergency.map((b) => (
              <li key={b.id} className="grid gap-1 rounded-[12px] border-2 border-[#8a5a00] bg-[#fff4df] p-3 text-[15px]" data-testid="pa-emergency-row">
                <span className="font-semibold">On {istText(b.approved_at)} India time, an RSPRS AI platform admin opened your records for an emergency review, approved by a second admin.</span>
                <span>Reason given: {b.reason}</span>
                <span>{b.reads} record view{b.reads === 1 ? "" : "s"} were recorded. Access ended {istText(b.expires_at)} India time.</span>
                <Chip tone={b.state === "reviewed" ? "ok" : "warn"} testId="pa-emergency-state">{b.state === "reviewed" ? "Reviewed afterwards by another admin" : b.state === "active" ? "Access open now (at most 60 minutes)" : "Ended, review pending"}</Chip>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title={tp(lang, "history")} icon="timeline" testId="pa-events">
        {h.events.length === 0 ? (
          <p>No one else has opened your records yet.</p>
        ) : (
          <ul className="grid gap-1 text-[15px]">
            {h.events.slice(0, 80).map((e) => (
              <li key={e.id} className={`rounded-[8px] px-2 py-1 ${e.actor_kind === "emergency" ? "bg-[#fff4df]" : ""}`} data-testid="pa-event" data-kind={e.actor_kind}>
                {istText(e.occurred_at)}: {ACTION_TEXT[e.action] ?? e.action}, by {who(e)}{e.outcome === "denied" ? " (refused)" : ""}
              </li>
            ))}
          </ul>
        )}
        <p className="text-[14px] text-muted">Your own actions are not listed. Only you can see this page.</p>
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------- family workspace
function PersonPanel({ api, p, lang }: { api: PatientApi; p: Person; lang: Lang }) {
  const [view, setView] = useState<"summary" | "book">("summary");
  const has = (s: string) => p.scopes.includes(s);
  return (
    <div className="grid gap-3" data-testid="fam-person">
      <p className="rounded-[10px] bg-brand-50 p-2 text-[15px]" data-testid="fam-access">Your access, set by them: {p.scopes.map((s) => SCOPE_TEXT[s] ?? s).join(", ")}.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={view === "summary" ? bPrimary : bQuiet} onClick={() => setView("summary")} data-testid="fam-view-summary">What they share</button>
        {has("book_appointments") ? <button type="button" className={view === "book" ? bPrimary : bQuiet} onClick={() => setView("book")} data-testid="fam-view-book">Book a doctor for them</button> : null}
      </div>
      {view === "summary" ? (
        <RecordsView api={api} pid={p.patient_id} lang={lang} family canAddReport={has("manage_records")} canAddMedicine={has("manage_medicines")} />
      ) : (
        <BookingsView api={api} pid={p.patient_id} lang={lang} family canBook showVisits={has("view_appointments")} />
      )}
      {!has("view_appointments") && view === "summary" ? <NotShared what="Visits" testId="fam-visits-not-shared" /> : null}
    </div>
  );
}

export function FamilyPeopleView({ api, lang, careButton, below }: { api: PatientApi; lang: Lang; careButton?: (p: Person) => React.ReactNode; below?: (p: Person) => React.ReactNode }) {
  const [people, err, reload] = useLoad<Person[]>(() => api.people(), [api]);
  const { run, banner } = useAction(reload);
  const [openId, setOpenId] = useState<string | null>(null);
  if (!people) return <Loading err={err} />;
  return (
    <Section title={tp(lang, "people")} icon="users" testId="ws-family-home">
      {banner}
      {people.length === 0 ? (
        <p>No one has shared their records with you yet.</p>
      ) : (
        <ul className="grid gap-3">
          {people.map((p) => (
            <li key={p.id} className="grid gap-2 rounded-[12px] border border-brand-200 p-3" data-testid="family-row">
              <span className="flex flex-wrap items-center gap-2">
                <Avatar name={p.name ?? p.relationship} />
                <span className="grid">
                  <span className="font-semibold" data-testid="fam-name">{p.name ?? (p.status === "invited" ? "Someone invited you" : "Name not shared")}</span>
                  <span className="text-[15px]">{p.relationship[0].toUpperCase() + p.relationship.slice(1)}{p.is_nri ? " (you live abroad)" : ""}</span>
                </span>
                <Chip tone={p.status === "active" ? "ok" : "brand"} testId="fam-status">{p.status === "active" ? "Active" : "Invitation"}</Chip>
              </span>
              <Scopes items={p.scopes} />
              {p.next_appointment ? (
                <span className="text-[15px]" data-testid="fam-next">{tp(lang, "nextVisit")}: {p.next_appointment.doctor_name}, <When iso={p.next_appointment.starts_at} /></span>
              ) : null}
              <span className="flex flex-wrap gap-2">
                {p.status === "invited" ? (
                  <>
                    <button type="button" className={bPrimary} onClick={() => run(() => api.accept(p.id), "Accepted. You now see only what they chose to share.")} data-testid="fam-accept">{tp(lang, "accept")}</button>
                    <button type="button" className={bQuiet} onClick={() => run(() => api.revokeLink(p.id), "Declined.")} data-testid="fam-decline">{tp(lang, "decline")}</button>
                  </>
                ) : (
                  <>
                    <button type="button" className={bSecondary} onClick={() => setOpenId(openId === p.id ? null : p.id)} data-testid="fam-open">{openId === p.id ? "Close" : "Open"}</button>
                    {careButton?.(p)}
                    <button type="button" className={bQuiet} onClick={() => run(() => api.revokeLink(p.id), "You stopped helping. You no longer see their records.")} data-testid="fam-leave">{tp(lang, "leave")}</button>
                  </>
                )}
              </span>
              {p.status === "active" ? below?.(p) : null}
              {openId === p.id && p.status === "active" ? <PersonPanel api={api} p={p} lang={lang} /> : null}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
