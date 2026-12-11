// Role dashboards (prototype): Patient, Doctor, Family, Admin. The role is simulated (no sign-in).
import { useEffect, useRef, useState } from "react";
import { href, navigate } from "../../lib/router";
import { useApp } from "../../state";
import { displayAge } from "../../data/validate";
import { btnPrimary, btnQuiet, btnSecondary, Confirm, inputCls, Notice } from "../../ui/kit";
import { DOCTORS, doctorById, DRAFT_BADGE, fmtIn, IST, money, NOT_PROVIDED, slotInstant } from "../doctors";
import { audit, emailFor, isListed, ROLES, isVerified, resetProto, setApptStatus, signAndSend, update, useProto, type Appt, type Role, type RxMed } from "../store";
import { Badge, Card, Disclaimer, LinkTile, ProtoTitle, SectionHead } from "../ui";

export function RoleSwitcher({ role }: { role: Role }) {
  return (
    <nav aria-label="Dashboard role" className="mb-4 flex flex-wrap gap-1 rounded-[14px] border border-line bg-panel p-1" data-testid="role-switcher">
      {ROLES.map((r) => (
        <a key={r.id} href={href(`/dashboard/${r.id}`)} aria-current={role === r.id ? "page" : undefined} onClick={() => update((s) => ({ ...s, role: r.id }))} data-testid={`role-${r.id}`} className={`flex min-h-11 flex-1 items-center justify-center rounded-[10px] px-3 text-[15px] font-semibold ${role === r.id ? "bg-accent text-white" : "text-ink hover:bg-white"}`}>
          {r.label}
        </a>
      ))}
    </nav>
  );
}

const STATUS: Record<Appt["status"], string> = { pending_payment: "Awaiting payment", confirmed: "Confirmed", in_consult: "In consultation", completed: "Awaiting prescription", rx_sent: "Prescription sent", cancelled: "Cancelled" };
const when = (a: Appt, tz: string) => fmtIn(slotInstant(a.date, a.time), tz);

export function Dashboard({ role, params }: { role: string; params: Record<string, string> }) {
  const s = useProto();
  const r = (ROLES.some((x) => x.id === role) ? role : s.role) as Role;
  useEffect(() => {
    if (r !== s.role) update((x) => ({ ...x, role: r }));
  }, [r, s.role]);
  return (
    <div>
      <ProtoTitle testId="dashboard-page" title={`${ROLES.find((x) => x.id === r)!.label} dashboard`} sub="Switch role to see each side of the workflow. Roles are simulated; there is no sign-in in the prototype." badges={r === "patient" || r === "family" ? ["functional", "simulated"] : ["simulated"]} />
      <RoleSwitcher role={r} />
      {r === "patient" ? <PatientDash /> : r === "doctor" ? <DoctorDash focus={params.appt ?? null} /> : r === "family" ? <FamilyDash /> : <AdminDash />}
      <Disclaimer />
    </div>
  );
}

function ApptRow({ a, tz, action }: { a: Appt; tz: string; action?: React.ReactNode }) {
  const d = doctorById(a.doctorId)!;
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-line p-3" data-testid="appt-row" data-status={a.status}>
      <div className="min-w-0">
        <p className="text-[16px] font-semibold">{a.patientName} · {d.name}</p>
        <p className="text-[14px] text-muted">{when(a, tz)} · {a.mode === "video" ? "Video" : "In person"} · {STATUS[a.status]}{a.followUpOf ? " · follow-up" : ""}</p>
      </div>
      {action}
    </li>
  );
}

function PatientDash() {
  const s = useProto();
  const { active } = useApp();
  const mine = s.appts.filter((a) => !active || a.profileId === active.id);
  const rxs = s.rxs.filter((r) => !active || r.profileId === active.id);
  return (
    <div className="grid gap-4" data-testid="dash-patient">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Appointments" value={mine.length} />
        <Stat label="Prescriptions" value={rxs.length} />
        <Stat label="Unread emails" value={s.mails.filter((m) => !m.read).length} />
        <Stat label="Notifications" value={s.notifs.filter((n) => !n.read).length} />
      </div>
      <Card>
        <SectionHead title="Appointments" badge="simulated" action={<a className={btnSecondary} href={href("/consult")} data-testid="dash-book">Book a doctor</a>} />
        {!mine.length ? <p className="text-[16px] text-muted">No appointments yet.</p> : null}
        <ul className="grid gap-2">{mine.map((a) => <ApptRow key={a.id} a={a} tz={s.viewerTz} action={<a className={btnQuiet} href={href(a.status === "pending_payment" ? `/consult/pay/${a.id}` : `/consult/visit/${a.id}`)} data-testid="appt-open">Open</a>} />)}</ul>
      </Card>
      <div className="grid gap-3 sm:grid-cols-2">
        <LinkTile to="/inbox" title="Inbox" desc="Prescription emails and messages" badge="simulated" testId="dash-inbox" />
        <LinkTile to="/my-medicines" title="My Medicines" desc="Your medicines and reminders" badge="functional" testId="dash-meds" />
        <LinkTile to="/labs" title="Lab Intelligence" desc="Your reports explained" badge="functional" testId="dash-labs" />
        <LinkTile to="/passport" title="Health Passport" desc="Your health summary" badge="functional" testId="dash-passport" />
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-[14px] border border-line bg-white p-3 [overflow-wrap:anywhere]" data-testid="stat">
      <p className="text-[13px] font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className="text-[24px] font-semibold text-ink">{value}</p>
    </div>
  );
}

const TIME_OPTS = [
  { t: "08:00", l: "Morning 08:00" },
  { t: "14:00", l: "Afternoon 14:00" },
  { t: "21:00", l: "Night 21:00" },
];
const blankMed = (): RxMed => ({ name: "", strength: "", times: ["08:00"], days: 5, instructions: "After food" });

function SignaturePad({ onChange }: { onChange: (url: string | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = ref.current!;
    const b = c.getBoundingClientRect();
    return [((e.clientX - b.left) * c.width) / b.width, ((e.clientY - b.top) * c.height) / b.height] as const;
  };
  return (
    <div>
      <canvas
        ref={ref}
        width={600}
        height={160}
        className="h-[120px] w-full touch-none rounded-[12px] border border-dashed border-ink/30 bg-white"
        aria-label="Signature pad: draw your signature (optional, typing your name below also signs)"
        data-testid="sig-pad"
        onPointerDown={(e) => {
          drawing.current = true;
          const ctx = ref.current!.getContext("2d")!;
          ctx.lineWidth = 3;
          ctx.lineCap = "round";
          ctx.strokeStyle = "#1d1d1f";
          ctx.beginPath();
          ctx.moveTo(...pos(e));
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = ref.current!.getContext("2d")!;
          ctx.lineTo(...pos(e));
          ctx.stroke();
        }}
        onPointerUp={() => {
          drawing.current = false;
          onChange(ref.current!.toDataURL("image/png"));
        }}
        onPointerLeave={() => {
          if (drawing.current) onChange(ref.current!.toDataURL("image/png"));
          drawing.current = false;
        }}
      />
      <button type="button" className="mt-1 min-h-11 text-[15px] font-semibold text-accent underline" onClick={() => { const c = ref.current!; c.getContext("2d")!.clearRect(0, 0, c.width, c.height); onChange(null); }} data-testid="sig-clear">Clear signature</button>
    </div>
  );
}

function DoctorDash({ focus }: { focus: string | null }) {
  const s = useProto();
  const { profiles } = useApp();
  const doc = doctorById(s.doctorAs) ?? DOCTORS[0];
  const queue = s.appts.filter((a) => a.doctorId === doc.id && a.status !== "pending_payment" && a.status !== "cancelled");
  const [sel, setSel] = useState<string | null>(focus ?? queue.find((a) => a.status !== "rx_sent")?.id ?? null);
  const a = queue.find((x) => x.id === sel) ?? null;
  return (
    <div className="grid gap-4" data-testid="dash-doctor">
      <Card>
        <label className="block max-w-[420px]">
          <span className="mb-1 block text-[15px] font-semibold">Signed in as (simulated)</span>
          <select className={inputCls} value={doc.id} onChange={(e) => (update((x) => ({ ...x, doctorAs: e.target.value })), setSel(null))} data-testid="doctor-as">
            {DOCTORS.filter((d) => isListed(s, d.id)).map((d) => (
              <option key={d.id} value={d.id}>{d.name} · {d.specialty}</option>
            ))}
          </select>
        </label>
      </Card>
      <div className="grid gap-4 lg:grid-cols-[340px_1fr] [&>*]:min-w-0">
        <Card testId="doctor-queue">
          <SectionHead title="Appointments queue" badge="simulated" />
          {!queue.length ? <p className="text-[16px] text-muted">No paid appointments for {doc.name} yet. Book one as a patient first.</p> : null}
          <ul className="grid gap-2">
            {queue.map((x) => (
              <li key={x.id}>
                <button type="button" onClick={() => setSel(x.id)} aria-current={sel === x.id} data-testid="queue-item" className={`w-full rounded-[12px] border p-3 text-left ${sel === x.id ? "border-accent bg-accent-soft" : "border-line hover:border-accent"}`}>
                  <span className="block text-[16px] font-semibold">{x.patientName}</span>
                  <span className="block text-[13px] text-muted">{when(x, IST)} · {x.mode === "video" ? "Video" : "In person"} · {STATUS[x.status]}</span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
        {a ? <ConsultPanel key={a.id} a={a} familyTo={familyContact(profiles, a.profileId)} /> : <Card><p className="text-[16px] text-muted">Choose an appointment from the queue.</p></Card>}
      </div>
    </div>
  );
}

function familyContact(profiles: ReturnType<typeof useApp>["profiles"], pid: string | null): string | null {
  const child = profiles.find((p) => p.id !== pid && (p.relationship === "self" || p.relationship === "son" || p.relationship === "daughter"));
  return child ? `${child.name} (family, synthetic number)` : null;
}

function ConsultPanel({ a, familyTo }: { a: Appt; familyTo: string | null }) {
  const [notes, setNotes] = useState(a.notes);
  const [diagnosis, setDiagnosis] = useState("");
  const [meds, setMeds] = useState<RxMed[]>([blankMed()]);
  const [advice, setAdvice] = useState("");
  const [follow, setFollow] = useState(7);
  const [shareFamily, setShareFamily] = useState(true);
  const [sigImg, setSigImg] = useState<string | null>(null);
  const [sigName, setSigName] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const d = doctorById(a.doctorId)!;
  const setMed = (i: number, p: Partial<RxMed>) => setMeds((xs) => xs.map((m, j) => (j === i ? { ...m, ...p } : m)));
  const sign = async () => {
    const ms = meds.filter((m) => m.name.trim());
    if (!ms.length) return setErr("Add at least one medicine.");
    if (ms.some((m) => !m.times.length)) return setErr("Each medicine needs at least one time.");
    if (!sigName.trim()) return setErr("Type your full name to sign.");
    if (!confirm) return setErr("Confirm the prescription before signing.");
    setErr(null);
    setBusy(true);
    await signAndSend({ apptId: a.id, meds: ms.map((m) => ({ ...m, name: m.name.trim(), strength: m.strength.trim() })), advice, diagnosis, followUpDays: follow, signedBy: sigName.trim(), signatureImage: sigImg, familyTo: shareFamily ? familyTo : null });
    setBusy(false);
  };
  const toPatient = () => {
    update((x) => ({ ...x, role: "patient" }));
    navigate("/inbox");
  };
  return (
    <Card testId="consult-panel">
      <SectionHead title={`${a.patientName}`} badge="simulated" />
      <p className="text-[15px] text-muted">{when(a, IST)} · {a.mode === "video" ? `Video · ${a.meetUrl ?? ""}` : "In person · clinic address not provided yet"}</p>
      {a.reason ? <p className="mt-1 text-[15px]">Reason: {a.reason}</p> : null}
      {a.status === "confirmed" ? (
        <button type="button" className={`${btnSecondary} mt-3`} onClick={() => setApptStatus(a.id, "in_consult", `doctor:${d.id}`)} data-testid="doc-start">Start consultation</button>
      ) : null}
      <label className="mt-4 block">
        <span className="mb-1 block text-[15px] font-semibold">Consult notes (private to the doctor)</span>
        <textarea className={`${inputCls} min-h-[90px] py-2`} value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="consult-notes" />
      </label>
      <button type="button" className={`${btnQuiet} mt-2`} onClick={() => (update((s) => ({ ...s, appts: s.appts.map((x) => (x.id === a.id ? { ...x, notes } : x)) })), audit(`doctor:${d.id}`, "consult notes saved", a.id))} data-testid="notes-save">Save notes</button>
      {a.status === "rx_sent" ? (
        <div className="mt-4">
          <Notice kind="success" testId="rx-sent">Prescription signed and sent to {emailFor(a.patientName)} (simulated email){familyTo ? `; update shared with ${familyTo} (simulated WhatsApp)` : ""}.</Notice>
          <button type="button" className={btnPrimary} onClick={toPatient} data-testid="view-inbox">Switch to patient: open inbox</button>
        </div>
      ) : (
        <div className="mt-5 border-t border-line pt-4" data-testid="rx-form">
          <h3 className="mb-2 flex flex-wrap items-center gap-2 text-[18px] font-semibold">E-prescription <Badge kind="simulated" /></h3>
          <label className="mb-3 block">
            <span className="mb-1 block text-[15px] font-semibold">Diagnosis / clinical notes for the patient</span>
            <input className={inputCls} value={diagnosis} onChange={(e) => setDiagnosis(e.target.value)} data-testid="rx-diagnosis" />
          </label>
          {meds.map((m, i) => (
            <fieldset key={i} className="mb-3 rounded-[12px] border border-line p-3" data-testid="rxm-row">
              <legend className="px-1 text-[15px] font-semibold">Medicine {i + 1}</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="block"><span className="mb-1 block text-[14px] font-semibold">Name</span><input className={inputCls} value={m.name} onChange={(e) => setMed(i, { name: e.target.value })} data-testid="rxm-name" /></label>
                <label className="block"><span className="mb-1 block text-[14px] font-semibold">Strength</span><input className={inputCls} value={m.strength} onChange={(e) => setMed(i, { strength: e.target.value })} data-testid="rxm-strength" placeholder="for example 500 mg" /></label>
              </div>
              <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Times">
                {TIME_OPTS.map((o) => (
                  <label key={o.t} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-ink/20 px-3 text-[14px]">
                    <input type="checkbox" className="h-5 w-5 accent-[#873b46]" checked={m.times.includes(o.t)} onChange={(e) => setMed(i, { times: e.target.checked ? [...m.times, o.t] : m.times.filter((x) => x !== o.t) })} data-testid={`rxm-time-${o.t}`} />
                    {o.l}
                  </label>
                ))}
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-[120px_1fr]">
                <label className="block"><span className="mb-1 block text-[14px] font-semibold">Days</span><input type="number" min={1} max={90} className={inputCls} value={m.days} onChange={(e) => setMed(i, { days: Math.max(1, Number(e.target.value) || 1) })} data-testid="rxm-days" /></label>
                <label className="block"><span className="mb-1 block text-[14px] font-semibold">Instructions</span><input className={inputCls} value={m.instructions} onChange={(e) => setMed(i, { instructions: e.target.value })} data-testid="rxm-instr" /></label>
              </div>
              {meds.length > 1 ? <button type="button" className="mt-1 min-h-11 text-[14px] font-semibold text-accent underline" onClick={() => setMeds(meds.filter((_, j) => j !== i))}>Remove</button> : null}
            </fieldset>
          ))}
          <button type="button" className={btnQuiet} onClick={() => setMeds([...meds, blankMed()])} data-testid="rxm-add">Add medicine</button>
          <label className="mt-3 block">
            <span className="mb-1 block text-[15px] font-semibold">Advice</span>
            <textarea className={`${inputCls} min-h-[70px] py-2`} value={advice} onChange={(e) => setAdvice(e.target.value)} data-testid="rx-advice" />
          </label>
          <label className="mt-3 block max-w-[240px]">
            <span className="mb-1 block text-[15px] font-semibold">Follow-up in</span>
            <select className={inputCls} value={follow} onChange={(e) => setFollow(Number(e.target.value))} data-testid="rx-followup">
              {[3, 7, 14, 30].map((n) => <option key={n} value={n}>{n} days</option>)}
            </select>
          </label>
          {familyTo ? (
            <label className="mt-3 flex min-h-11 items-center gap-2 text-[15px]">
              <input type="checkbox" className="h-5 w-5 accent-[#873b46]" checked={shareFamily} onChange={(e) => setShareFamily(e.target.checked)} data-testid="rx-share-family" />
              Share a summary with {familyTo} (simulated WhatsApp)
            </label>
          ) : null}
          <div className="mt-4">
            <p className="mb-1 text-[15px] font-semibold">Signature</p>
            <SignaturePad onChange={setSigImg} />
            <label className="mt-2 block">
              <span className="mb-1 block text-[14px] font-semibold">Type your full name to sign</span>
              <input className={inputCls} value={sigName} onChange={(e) => setSigName(e.target.value)} placeholder={d.name} data-testid="sig-name" />
            </label>
            <label className="mt-2 flex min-h-11 items-center gap-2 text-[15px]">
              <input type="checkbox" className="h-5 w-5 accent-[#873b46]" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} data-testid="sig-confirm" />
              I have reviewed this prescription for {a.patientName}.
            </label>
          </div>
          {err ? <Notice kind="error" testId="rx-error-msg">{err}</Notice> : null}
          <button type="button" className={`${btnPrimary} mt-3`} onClick={sign} disabled={busy} data-testid="rx-sign">{busy ? "Signing…" : "Sign & send prescription"}</button>
        </div>
      )}
    </Card>
  );
}

function FamilyDash() {
  const s = useProto();
  const { profiles, setActive } = useApp();
  return (
    <div className="grid gap-4" data-testid="dash-family">
      <Card>
        <SectionHead title="Family members" badge="functional" action={<a className={btnQuiet} href={href("/family")}>Manage</a>} />
        <ul className="grid gap-2 sm:grid-cols-2">
          {profiles.map((p) => {
            const age = displayAge(p);
            const appts = s.appts.filter((a) => a.profileId === p.id && a.status !== "cancelled");
            return (
              <li key={p.id} className="rounded-[12px] border border-line p-3" data-testid="family-member">
                <p className="text-[16px] font-semibold">{p.name}</p>
                <p className="text-[14px] text-muted">{p.relationship}{age !== null ? ` · ${age} yrs` : ""}{s.parentsInIndia[p.id] ? ` · in ${s.parentsInIndia[p.id]}, India` : ""}</p>
                <p className="text-[14px]">{appts.length} appointment{appts.length === 1 ? "" : "s"}</p>
                <button type="button" className="mt-1 min-h-11 text-[15px] font-semibold text-accent underline" onClick={() => (setActive(p.id), navigate("/passport"))}>Open health passport</button>
              </li>
            );
          })}
        </ul>
      </Card>
      <Card testId="nri-view">
        <SectionHead title="NRI view" badge="simulated" action={<a className={btnSecondary} href={href("/global")} data-testid="dash-global">Open MedBridge Global</a>} />
        <p className="text-[16px]">Times shown in your zone ({s.viewerTz}) and India (IST).</p>
        <ul className="mt-2 grid gap-2">{s.appts.filter((a) => a.status !== "cancelled").slice(0, 5).map((a) => <ApptRow key={a.id} a={a} tz={s.viewerTz} />)}</ul>
      </Card>
      <Card>
        <SectionHead title="Shared updates" badge="simulated" />
        {!s.msgs.filter((m) => m.channel === "whatsapp").length ? <p className="text-[16px] text-muted">No updates yet.</p> : null}
        <ul className="grid gap-2">{s.msgs.filter((m) => m.channel === "whatsapp").map((m) => <li key={m.id} className="rounded-[12px] bg-panel p-3 text-[15px]" data-testid="family-update">{m.text}</li>)}</ul>
      </Card>
    </div>
  );
}

function AdminDash() {
  const s = useProto();
  const [reset, setReset] = useState(false);
  const captured = s.payments.filter((p) => p.status === "captured");
  const setV = (id: string, v: "verified" | "rejected") => {
    update((x) => ({ ...x, verification: { ...x.verification, [id]: v } }));
    audit("admin", `doctor ${v}`, id);
  };
  return (
    <div className="grid gap-4" data-testid="dash-admin">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5" data-testid="admin-metrics">
        <Stat label="Verified doctors" value={DOCTORS.filter((d) => isVerified(s, d.id)).length} />
        <Stat label="Pending" value={DOCTORS.filter((d) => (s.verification[d.id] ?? "pending") === "pending").length} />
        <Stat label="Appointments" value={s.appts.length} />
        <Stat label="Test amounts captured" value={money(captured.reduce((n, p) => n + p.amount, 0), "INR")} />
        <Stat label="Prescriptions" value={s.rxs.length} />
      </div>
      <Card testId="admin-doctors">
        <SectionHead title="Doctor verification" badge="simulated" />
        <p className="mb-2 text-[14px] text-muted">Six draft profiles, pending verification and consent. Verify and Hide are simulated workflow steps; no registry is checked.</p>
        <ul className="grid gap-2">
          {DOCTORS.map((d) => {
            const v = s.verification[d.id] ?? "pending";
            return (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-line p-3" data-testid="admin-doctor" data-doctor={d.id}>
                <div>
                  <p className="text-[16px] font-semibold">{d.name}</p>
                  <p className="text-[14px] text-muted">{d.qualifications} · Registration number: {NOT_PROVIDED} · <span data-testid="verify-status">{v}</span></p>
                  <p className="mt-1"><Badge kind="simulated" label={DRAFT_BADGE} small /></p>
                </div>
                <div className="flex gap-2">
                  {v !== "verified" ? <button type="button" className={btnSecondary} onClick={() => setV(d.id, "verified")} data-testid={`verify-${d.id}`}>Verify</button> : null}
                  {v !== "rejected" ? <button type="button" className={btnQuiet} onClick={() => setV(d.id, "rejected")} data-testid={`reject-${d.id}`}>Hide</button> : null}
                </div>
              </li>
            );
          })}
        </ul>
      </Card>
      <Card>
        <SectionHead title="Appointments" badge="simulated" />
        {!s.appts.length ? <p className="text-[16px] text-muted">None yet.</p> : null}
        <ul className="grid gap-2" data-testid="admin-appts">{s.appts.map((a) => <ApptRow key={a.id} a={a} tz={IST} />)}</ul>
      </Card>
      <Card testId="payments-ledger">
        <SectionHead title="Payments ledger (test mode)" badge="simulated" />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-[14px]">
            <thead><tr className="border-b border-line"><th className="py-2 pr-2">Payment</th><th className="py-2 pr-2">Appointment</th><th className="py-2 pr-2">Test amount</th><th className="py-2 pr-2">Method</th><th className="py-2">Status</th></tr></thead>
            <tbody>
              {s.payments.map((p) => (
                <tr key={p.id} className="border-b border-line/60" data-testid="ledger-row"><td className="py-2 pr-2 font-mono">{p.id}</td><td className="py-2 pr-2 font-mono">{p.apptId}</td><td className="py-2 pr-2">{money(p.amount, "INR")}</td><td className="py-2 pr-2">{p.method}</td><td className="py-2">{p.status}</td></tr>
              ))}
            </tbody>
          </table>
          {!s.payments.length ? <p className="py-2 text-[16px] text-muted">No test payments yet.</p> : null}
        </div>
      </Card>
      <Card testId="audit-log">
        <SectionHead title="Audit log" badge="simulated" />
        <ol className="grid max-h-[360px] gap-1 overflow-y-auto text-[14px]">
          {s.audit.map((x) => (
            <li key={x.id} className="border-b border-line/60 py-1" data-testid="audit-row"><span className="text-muted">{new Date(x.at).toLocaleString("en-IN")}</span> · <strong>{x.actor}</strong> · {x.action} · <span className="break-all">{x.detail}</span></li>
          ))}
        </ol>
        {!s.audit.length ? <p className="text-[16px] text-muted">Nothing logged yet.</p> : null}
      </Card>
      <div>
        <button type="button" className={btnQuiet} onClick={() => setReset(true)} data-testid="proto-reset">Reset prototype data</button>
      </div>
      <Confirm open={reset} message="Reset all simulated appointments, payments, prescriptions, emails and the audit log? Your people, reports and medicines are kept." confirmLabel="Reset" onCancel={() => setReset(false)} onConfirm={() => (resetProto(), setReset(false))} />
    </div>
  );
}
