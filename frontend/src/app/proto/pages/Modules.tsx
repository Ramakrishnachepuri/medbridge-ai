// Module hubs for v2: My Medicines, My Care Journey, Health Passport, Lab Intelligence, Family
// Connect and Voice Assistant. Each maps the working v1.1 features into the new module and
// adds the simulated v2 parts, labelled.
import { useState } from "react";
import { displayAge } from "../../data/validate";
import { ASK_LABEL, PRODUCT_NAME } from "../../lib/brandName";
import { href, navigate } from "../../lib/router";
import { useApp, useAsync } from "../../state";
import { btnPrimary, btnQuiet, btnSecondary, FlagPill, fmtDate, inputCls, Notice } from "../../ui/kit";
import { VoiceInput } from "../../ui/voice";
import { CITIES, doctorById, fmtIn, IST, slotInstant } from "../doctors";
import { doctorRoute, setAskPrefill } from "../prefill";
import { update, useProto, type Appt } from "../store";
import { Badge, Card, SafetyNote, LinkTile, ProtoTitle, SectionHead } from "../ui";
import { LanguageSelector } from "../../ui/Layout";

function NeedPerson() {
  return (
    <Card>
      <p className="text-[16px]">Add a person first.</p>
      <a className={`${btnPrimary} mt-3`} href={href("/family/new")}>Add a person</a>
    </Card>
  );
}

/** Today at HH:MM in IST, shown in another zone. */
const istTime = (hhmm: string, tz: string) => {
  const d = new Intl.DateTimeFormat("en-CA", { timeZone: IST, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  return fmtIn(slotInstant(d, hhmm), tz, false);
};

export function MyMedicines() {
  const { active, db } = useApp();
  const s = useProto();
  const meds = useAsync(async () => (active ? db.listMedicines(active.id) : []), [active?.id, db]);
  if (!active) return <NeedPerson />;
  const list = meds.data ?? [];
  const reminders = list.filter((m) => m.schedule && m.schedule.times.length);
  return (
    <div>
      <ProtoTitle testId="my-medicines-page" title="My Medicines" sub={`Prescriptions and reminders for ${active.name}.`} badges={["functional", "simulated"]} />
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <LinkTile to="/medicines" title="Medicine assistant" desc="Add medicines, look up what they are for, read a prescription photo, export a calendar." badge="functional" testId="open-med-assistant" />
        <LinkTile to="/consult" title="Get a prescription" desc="Book a consultation (prototype); the signed prescription creates reminders here." badge="simulated" testId="meds-consult" />
      </div>
      <Card className="mb-4" testId="reminder-list">
        <SectionHead title="Reminders" badge="simulated" />
        <p className="mb-2 text-[15px] text-muted">Times as the doctor wrote them (India time), with your time zone ({s.viewerTz}). Reminder notifications are simulated in the prototype.</p>
        {!reminders.length ? <p className="text-[16px] text-muted" data-testid="no-reminders">No reminders yet. A signed e-prescription adds them automatically.</p> : null}
        <ul className="grid gap-2">
          {reminders.map((m) => (
            <li key={m.id} className="rounded-[12px] border border-line p-3" data-testid="reminder-item" data-source={m.source}>
              <p className="flex flex-wrap items-center gap-2 text-[16px] font-semibold">{m.name} {m.strength} {m.source === "prescription" ? <Badge kind="simulated" label="From e-prescription" /> : null}</p>
              <p className="text-[14px] text-muted">{m.schedule!.instructions} · {fmtDate(m.schedule!.startDate, "en")} to {fmtDate(m.schedule!.endDate, "en")}</p>
              <ul className="mt-1 flex flex-wrap gap-2">
                {m.schedule!.times.map((t) => (
                  <li key={t} className="rounded-full bg-accent-soft px-3 py-1 text-[14px] font-semibold text-accent">{t} IST · {istTime(t, s.viewerTz)}</li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </Card>
      <Card testId="my-med-list">
        <SectionHead title="All medicines" badge="functional" action={<a className={btnQuiet} href={href("/medicines")}>Open</a>} />
        {!list.length ? <p className="text-[16px] text-muted">No medicines saved.</p> : null}
        <ul className="grid gap-1">{list.map((m) => <li key={m.id} className="text-[16px]">{m.name} {m.strength}</li>)}</ul>
      </Card>
      <SafetyNote />
    </div>
  );
}

const STEPS: { key: string; label: string; done: (a: Appt) => boolean }[] = [
  { key: "booked", label: "Booked", done: () => true },
  { key: "paid", label: "Paid (test)", done: (a) => a.status !== "pending_payment" },
  { key: "consult", label: "Consulted", done: (a) => a.status === "completed" || a.status === "rx_sent" },
  { key: "rx", label: "Prescription", done: (a) => a.status === "rx_sent" },
];

export function CareJourney() {
  const { active } = useApp();
  const s = useProto();
  if (!active) return <NeedPerson />;
  const mine = s.appts.filter((a) => a.profileId === active.id && a.status !== "cancelled");
  return (
    <div>
      <ProtoTitle testId="care-journey-page" title="My Care Journey" sub={`Care plan and progress for ${active.name}.`} badges={["functional", "simulated"]} />
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <LinkTile to="/timeline" title="Health over time" desc="Your lab values charted across reports." badge="functional" testId="journey-timeline" />
        <LinkTile to="/doctor" title="Prepare for a doctor visit" desc="Questions to ask and a summary to print or share." badge="functional" testId="journey-doctor" />
      </div>
      <Card testId="care-plan">
        <SectionHead title="Care plan" badge="simulated" action={<a className={btnSecondary} href={href("/consult")}>Book a consultation</a>} />
        {!mine.length ? <p className="text-[16px] text-muted">No consultations yet. Book one to start a care plan.</p> : null}
        <ol className="grid gap-3">
          {mine.map((a) => {
            const d = doctorById(a.doctorId)!;
            const rx = s.rxs.find((r) => r.apptId === a.id);
            const followed = s.appts.some((x) => x.followUpOf === a.id);
            const steps = [...STEPS.map((st) => ({ label: st.label, done: st.done(a) })), { label: "Reminders", done: !!rx?.remindersCreated }, { label: "Follow-up", done: followed }];
            return (
              <li key={a.id} className="rounded-[12px] border border-line p-3" data-testid="journey-item">
                <p className="text-[16px] font-semibold">{[d.name, d.specialty].filter(Boolean).join(" · ")}{a.followUpOf ? " · follow-up" : ""}</p>
                <p className="text-[14px] text-muted">{fmtIn(slotInstant(a.date, a.time), IST)}</p>
                <ol className="mt-2 flex flex-wrap gap-2">
                  {steps.map((st) => (
                    <li key={st.label} className={`rounded-full border px-3 py-1 text-[13px] font-semibold ${st.done ? "border-accent bg-accent text-white" : "border-line text-muted"}`} data-done={st.done}>{st.done ? "✓ " : ""}{st.label}</li>
                  ))}
                </ol>
                <a className="mt-2 inline-flex min-h-11 items-center text-[15px] font-semibold text-accent underline" href={href(`/consult/visit/${a.id}`)}>Open</a>
              </li>
            );
          })}
        </ol>
      </Card>
    </div>
  );
}

export function Passport() {
  const { active, db } = useApp();
  const s = useProto();
  const data = useAsync(async () => (active ? { reports: await db.listReports(active.id), meds: await db.listMedicines(active.id) } : null), [active?.id, db]);
  if (!active) return <NeedPerson />;
  const age = displayAge(active);
  const reports = data.data?.reports ?? [];
  const latest = [...reports].sort((a, b) => b.date.localeCompare(a.date))[0];
  const rxs = s.rxs.filter((r) => r.profileId === active.id);
  return (
    <div>
      <ProtoTitle testId="passport-page" title="Health Passport" sub="A summary of the medical history saved on this device." badges={["functional", "simulated"]} />
      <Card className="mb-4" testId="passport-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[22px] font-semibold">{active.name}</p>
            <p className="text-[15px] text-muted">{active.relationship}{age !== null ? ` · ${age} years` : ""}{active.sex ? ` · ${active.sex}` : ""}</p>
          </div>
          <Badge kind="functional" />
        </div>
        <dl className="mt-3 grid gap-2 text-[16px] sm:grid-cols-3">
          <div><dt className="text-[13px] font-semibold uppercase text-muted">Conditions</dt><dd>{active.conditions || "None recorded"}</dd></div>
          <div><dt className="text-[13px] font-semibold uppercase text-muted">Reports</dt><dd data-testid="passport-reports">{reports.length}</dd></div>
          <div><dt className="text-[13px] font-semibold uppercase text-muted">Medicines</dt><dd>{data.data?.meds.length ?? 0}</dd></div>
        </dl>
        <div className="mt-3 flex flex-wrap gap-2">
          <a className={btnQuiet} href={href(`/family/${encodeURIComponent(active.id)}/edit`)}>Edit details</a>
          <a className={btnQuiet} href={href("/data")} data-testid="passport-export">Export or back up</a>
        </div>
      </Card>
      {latest ? (
        <Card className="mb-4">
          <SectionHead title={`Latest report · ${fmtDate(latest.date, "en")}`} badge="functional" action={<a className={btnQuiet} href={href(`/reports/${encodeURIComponent(latest.id)}`)}>Open</a>} />
          <ul className="grid gap-2">
            {latest.results.slice(0, 6).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 text-[16px]"><span>{r.name}: {r.valueText} {r.unit}</span><FlagPill flag={r.flag} unreadable={r.unreadable} /></li>
            ))}
          </ul>
        </Card>
      ) : null}
      <Card>
        <SectionHead title="Prescriptions from doctors" badge="simulated" />
        {!rxs.length ? <p className="text-[16px] text-muted">None yet.</p> : null}
        <ul className="grid gap-2">{rxs.map((r) => <li key={r.id} className="text-[16px]" data-testid="passport-rx">{doctorById(r.doctorId)!.name}: {r.meds.map((m) => m.name).join(", ")} {r.unlocked ? <a className="font-semibold text-accent underline" href={href(`/rx/${r.id}?t=${r.token}`)}>View</a> : "(open from your inbox)"}</li>)}</ul>
      </Card>
    </div>
  );
}

export function Labs() {
  const { active, db } = useApp();
  const reports = useAsync(async () => (active ? db.listReports(active.id) : []), [active?.id, db]);
  if (!active) return <NeedPerson />;
  const list = [...(reports.data ?? [])].sort((a, b) => b.date.localeCompare(a.date));
  return (
    <div>
      <ProtoTitle testId="labs-page" title="Lab Intelligence" sub={`Understand ${active.name}'s lab reports in plain words. Reading happens on this device.`} badges={["functional"]} />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <LinkTile to="/reports/new?method=pdf" title="Add a PDF" desc="Text or scanned PDF" badge="functional" testId="labs-pdf" />
        <LinkTile to="/reports/new?method=image" title="Add a photo" desc="Photo of a printed report (OCR)" badge="functional" testId="labs-photo" />
        <LinkTile to="/reports/new?method=manual" title="Type values" desc="Enter results by hand" badge="functional" testId="labs-manual" />
      </div>
      <Card>
        <SectionHead title="Saved reports" badge="functional" action={<a className={btnQuiet} href={href("/timeline")} data-testid="labs-trends">See trends</a>} />
        {!list.length ? <p className="text-[16px] text-muted">No reports yet.</p> : null}
        <ul className="grid gap-2" data-testid="labs-reports">
          {list.map((r) => {
            const out = r.results.filter((x) => x.flag === "high" || x.flag === "low").length;
            return (
              <li key={r.id}>
                <a href={href(`/reports/${encodeURIComponent(r.id)}`)} className="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-[12px] border border-line p-3 hover:border-accent" data-testid="labs-report">
                  <span className="text-[16px] font-semibold">{fmtDate(r.date, "en")} · {r.lab || "Report"}</span>
                  <span className="text-[14px] text-muted">{r.results.length} tests · {out} outside range</span>
                </a>
              </li>
            );
          })}
        </ul>
      </Card>
      <SafetyNote />
    </div>
  );
}

export function FamilyConnect() {
  const { profiles, active, setActive } = useApp();
  const s = useProto();
  return (
    <div>
      <ProtoTitle testId="family-connect-page" title="Family Connect" sub="Manage healthcare for everyone in the family from one place." badges={["functional", "simulated"]} />
      <Card className="mb-4">
        <SectionHead title="People" badge="functional" action={<a className={btnSecondary} href={href("/family/new")} data-testid="fc-add">Add a person</a>} />
        <ul className="grid gap-2 sm:grid-cols-2">
          {profiles.map((p) => (
            <li key={p.id} className={`rounded-[12px] border p-3 ${active?.id === p.id ? "border-accent bg-accent-soft" : "border-line"}`} data-testid="fc-person">
              <p className="text-[16px] font-semibold">{p.name}</p>
              <p className="text-[14px] text-muted">{p.relationship}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {active?.id !== p.id ? <button type="button" className={btnQuiet} onClick={() => setActive(p.id)} data-testid="fc-select">Switch to</button> : <span className="text-[14px] font-semibold text-accent">Selected</span>}
                <label className="inline-flex min-h-11 items-center gap-2 text-[14px]">
                  <span>Lives in</span>
                  <select className="min-h-11 rounded-[10px] border border-ink/30 bg-white px-2" value={s.parentsInIndia[p.id] ?? ""} onChange={(e) => update((x) => ({ ...x, parentsInIndia: { ...x.parentsInIndia, [p.id]: e.target.value } }))} data-testid="fc-city">
                    <option value="">Not set</option>
                    {CITIES.map((c) => <option key={c} value={c}>{c}, India</option>)}
                  </select>
                </label>
              </div>
            </li>
          ))}
        </ul>
        <a className={`${btnQuiet} mt-3`} href={href("/family")}>Edit or remove people</a>
      </Card>
      <div className="grid gap-3 sm:grid-cols-2">
        <LinkTile to="/dashboard/family" title="Family dashboard" desc="Appointments and updates across the family" badge="simulated" testId="fc-dashboard" />
        <LinkTile to="/global" title="MedBridge Global" desc="Care for parents in India from abroad" badge="simulated" testId="fc-global" />
      </div>
    </div>
  );
}

export function Voice() {
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const go = (to: "ask" | "doctor") => {
    const q = text.trim();
    if (!q) return setErr("Say or type something first.");
    const doc = to === "doctor" ? doctorRoute(q) : null;
    if (doc) return navigate(doc);
    // no listed doctor matches: open Ask with the words prefilled (not sent)
    setAskPrefill(q);
    navigate("/ask");
  };
  return (
    <div>
      <ProtoTitle testId="voice-page" title="Voice Assistant" sub={`Speak in English, Telugu or Hindi. Your words become a question for ${PRODUCT_NAME} or a doctor search.`} badges={["functional"]} />
      <Card>
        <p className="mb-2 text-[15px] font-semibold">Language</p>
        <LanguageSelector />
        <div className="mt-4">
          <VoiceInput onText={(t) => (setText(t), setErr(null))} />
        </div>
        <label className="mt-4 block">
          <span className="mb-1 block text-[15px] font-semibold">Your words (you can also type)</span>
          <textarea className={`${inputCls} min-h-[90px] py-2`} value={text} onChange={(e) => setText(e.target.value)} data-testid="voice-text" />
        </label>
        {err ? <Notice kind="error">{err}</Notice> : null}
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={btnPrimary} onClick={() => go("ask")} data-testid="voice-ask">{ASK_LABEL}</button>
          <button type="button" className={btnSecondary} onClick={() => go("doctor")} data-testid="voice-find">Find a doctor</button>
        </div>
        <p className="mt-3 text-[14px] text-muted">Speech recognition uses your browser (in Chrome, audio goes to Google for recognition). Where the browser has none, type instead.</p>
      </Card>
    </div>
  );
}
