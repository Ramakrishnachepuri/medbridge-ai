// Consult a Doctor (prototype): search the six draft doctor profiles, pick a sample slot, test
// checkout, consultation. Only the facts given for each doctor are shown; nothing is made up.
import { useMemo, useState } from "react";
import { href, navigate } from "../../lib/router";
import { useApp } from "../../state";
import { btnPrimary, btnQuiet, btnSecondary, inputCls, Notice } from "../../ui/kit";
import { doctorById, DOCTORS, DRAFT_BADGE, fmtDay, fmtIn, IST, LANGUAGES, MODES, money, NOT_PROVIDED, preBooked, slotDays, slotInstant, SPECIALTIES, TIMES, type DraftDoctor, type Mode } from "../doctors";
import { setAskPrefill, specialtyFor } from "../prefill";
import { apptById, book, isListed, isTaken, pay, setApptStatus, update, useProto } from "../store";
import { Badge, Card, Disclaimer, IVideo, pillOff, pillOn, ProtoTitle, SectionHead } from "../ui";

const initials = (name: string) => name.replace("Dr. ", "").split(" ").map((x) => x[0]).slice(0, 2).join("");

/** The facts given for a doctor, with "Not provided yet" where a fact is missing. */
export function DoctorFacts({ d, compact = false }: { d: DraftDoctor; compact?: boolean }) {
  const row = (label: string, value: string | undefined, testId: string) => (
    <div className="flex flex-wrap gap-x-1 text-[15px]" data-testid={testId}>
      <dt className="text-muted">{label}:</dt>
      <dd className={value ? "text-ink" : "text-muted italic"}>{value ?? NOT_PROVIDED}</dd>
    </div>
  );
  return (
    <dl className={`grid ${compact ? "gap-0.5" : "gap-1"}`} data-testid="doctor-facts">
      {row("Qualifications", d.qualifications, "fact-qualifications")}
      {row("Designation", d.title, "fact-title")}
      {row("Experience", d.years !== undefined ? `${d.years} years` : undefined, "fact-years")}
      {row("Languages", d.languages?.join(", "), "fact-languages")}
    </dl>
  );
}

export function ConsultSearch({ params }: { params: Record<string, string> }) {
  const s = useProto();
  const { profiles } = useApp();
  const [q, setQ] = useState(params.q ?? "");
  const [spec, setSpec] = useState(params.specialty ?? (params.q ? specialtyFor(params.q) ?? "" : ""));
  const [lang, setLang] = useState("");
  const list = useMemo(() => {
    const words = q.trim().toLowerCase();
    const sp = spec || (words ? specialtyFor(words) : null);
    const free = words.replace(/\b(doctor|dr\.?|find|a|near me|specialist)\b/g, "").trim();
    return DOCTORS.filter((d) => isListed(s, d.id))
      .filter((d) => !sp || d.specialty === sp)
      .filter((d) => !lang || (d.languages ?? []).includes(lang))
      .filter((d) => !words || sp || `${d.name} ${d.specialty} ${d.qualifications} ${d.title ?? ""}`.toLowerCase().includes(free));
  }, [s, q, spec, lang]);
  const forQ = params.for ? `?for=${encodeURIComponent(params.for)}` : "";
  const forName = params.for ? profiles.find((p) => p.id === params.for)?.name : undefined;
  const mine = s.appts.filter((a) => a.status !== "cancelled").slice(0, 4);
  const sel = (label: string, value: string, set: (v: string) => void, opts: [string, string][], testId: string) => (
    <label className="block">
      <span className="mb-1 block text-[15px] font-semibold">{label}</span>
      <select className={inputCls} value={value} onChange={(e) => set(e.target.value)} data-testid={testId}>
        {opts.map(([v, l]) => (
          <option key={v} value={v}>{l}</option>
        ))}
      </select>
    </label>
  );
  return (
    <div>
      <ProtoTitle testId="consult-page" title="Book a consultation" sub="Draft doctor profiles, pending verification and consent. Slots and payments are simulated for this prototype." badges={["simulated"]} />
      {forName ? <Notice testId="consult-for">Booking for {forName}.</Notice> : null}
      {mine.length ? (
        <Card className="mb-4" testId="my-bookings">
          <SectionHead title="Your bookings" badge="simulated" />
          <ul className="grid gap-2">
            {mine.map((a) => (
              <li key={a.id}>
                <a href={href(`/consult/visit/${a.id}`)} className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-line px-3 py-2 text-[15px] hover:border-accent" data-testid="my-booking">
                  <span className="font-semibold">{doctorById(a.doctorId)!.name} · {a.patientName}</span>
                  <span className="text-muted">{a.date} at {a.time} IST</span>
                </a>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      <Card className="mb-4">
        <label className="block">
          <span className="mb-1 block text-[15px] font-semibold">Search doctors</span>
          <input className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or need (for example child, diabetes, fever)" data-testid="doc-search" />
        </label>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {sel("Area", spec, setSpec, [["", "All areas"], ...SPECIALTIES.map((x) => [x, x] as [string, string])], "f-specialty")}
          {sel("Language", lang, setLang, [["", "Any language"], ...LANGUAGES.map((x) => [x, x] as [string, string])], "f-language")}
        </div>
        <p className="mt-2 text-[14px] text-muted">Areas and languages come only from the details each doctor has given.</p>
      </Card>
      <p className="mb-3 text-[15px] text-muted" role="status" data-testid="doc-count">{list.length} doctor{list.length === 1 ? "" : "s"} found</p>
      <ul className="grid gap-3 md:grid-cols-2" data-testid="doctor-list">
        {list.map((d) => (
          <li key={d.id} className="flex flex-col rounded-[16px] border border-line border-t-4 border-t-accent bg-white p-4" data-testid="doctor-card" data-doctor={d.id}>
            <div className="flex items-start gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[16px] font-semibold text-accent" aria-hidden="true">{initials(d.name)}</span>
              <div className="min-w-0">
                <p className="text-[18px] font-semibold leading-snug" data-testid="doctor-name">{d.name}</p>
                <p className="text-[14px] font-semibold text-accent" data-testid="doctor-area">{d.specialty}</p>
              </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-2"><Badge kind="simulated" label={DRAFT_BADGE} small /></div>
            <div className="mt-2"><DoctorFacts d={d} compact /></div>
            <p className="mt-2 text-[16px] font-semibold" data-testid="doctor-fee">Fee to be confirmed</p>
            <a className={`${btnPrimary} mt-3`} href={href(`/consult/doctor/${d.id}${forQ}`)} data-testid="book-doctor">View sample slots</a>
          </li>
        ))}
      </ul>
      {!list.length ? (
        <div className="rounded-[14px] border border-line bg-panel p-4" role="status" data-testid="doc-none">
          <p className="text-[16px] font-semibold text-ink">No doctor in this area yet</p>
          <p className="mt-1 text-[14px] text-muted">Available areas:</p>
          <div className="mt-2 flex flex-wrap gap-2" data-testid="doc-none-areas">
            {SPECIALTIES.map((x) => (
              <button key={x} type="button" className="inline-flex min-h-11 items-center rounded-full border border-accent/40 bg-white px-3 text-[14px] font-semibold text-accent hover:bg-accent-soft" onClick={() => (setQ(""), setSpec(x), setLang(""))} data-testid="doc-area-chip">
                {x}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`${btnSecondary} mt-3`}
            onClick={() => {
              setAskPrefill(q.trim());
              navigate("/ask");
            }}
            data-testid="doc-none-ask"
          >
            Ask MedBridge AI instead
          </button>
        </div>
      ) : null}
      <Disclaimer />
    </div>
  );
}

export function DoctorBook({ id, params }: { id: string; params: Record<string, string> }) {
  const { profiles, active } = useApp();
  const s = useProto();
  const d = doctorById(id);
  const followUpOf = params.followup ?? null;
  const prev = followUpOf ? apptById(s, followUpOf) : undefined;
  const days = useMemo(() => slotDays(7), []);
  const [day, setDay] = useState(days[0]);
  const [time, setTime] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>(prev?.mode ?? "video");
  const [who, setWho] = useState(prev?.profileId ?? params.for ?? active?.id ?? "");
  const [reason, setReason] = useState(prev ? `Follow-up of ${prev.date} consultation` : "");
  const [err, setErr] = useState<string | null>(null);
  if (!d) return <Notice kind="error">This doctor does not exist.</Notice>;
  const person = profiles.find((p) => p.id === who) ?? null;
  const go = () => {
    if (!time) return setErr("Choose a time slot.");
    if (!person) return setErr("Choose who the appointment is for.");
    const a = book({ doctorId: d.id, profileId: person.id, patientName: person.name, date: day, time, mode, reason, followUpOf });
    navigate(followUpOf ? `/consult/visit/${a.id}` : `/consult/pay/${a.id}`);
  };
  return (
    <div>
      <a href={href("/consult")} className="mb-3 inline-flex min-h-11 items-center gap-1 text-[16px] font-medium text-accent hover:underline"><span aria-hidden="true">←</span> All doctors</a>
      <ProtoTitle testId="book-page" title={followUpOf ? `Follow-up with ${d.name}` : `Book ${d.name}`} sub={d.qualifications} badges={["simulated"]} />
      <div className="-mt-3 mb-4 flex flex-wrap gap-2"><Badge kind="simulated" label={DRAFT_BADGE} small /></div>
      {followUpOf ? <Notice testId="followup-note">Follow-up consultations within the doctor's advice window are free in this prototype, so there is no payment step.</Notice> : null}
      <div className="grid gap-4 lg:grid-cols-[1fr_320px] [&>*]:min-w-0">
        <Card>
          <SectionHead title="Choose a day" />
          <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Day">
            {days.map((x) => {
              const f = fmtDay(x);
              return (
                <button key={x} type="button" aria-pressed={day === x} onClick={() => (setDay(x), setTime(null))} data-testid="day-btn" className={`flex min-h-[64px] min-w-[64px] shrink-0 flex-col items-center justify-center rounded-[12px] border text-[14px] ${day === x ? "border-accent bg-accent text-white" : "border-line bg-white hover:border-accent"}`}>
                  <span>{f.wd}</span>
                  <span className="text-[18px] font-semibold">{f.day}</span>
                  <span>{f.mon}</span>
                </button>
              );
            })}
          </div>
          <SectionHead title="Choose a time (IST)" />
          <p className="-mt-2 mb-2 text-[14px] text-muted" data-testid="sample-slots">Sample slots for the prototype, not the doctor's real timings.</p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5" role="group" aria-label="Time">
            {TIMES.map((tm) => {
              const off = preBooked(d.id, day, tm) || isTaken(s, d.id, day, tm);
              return (
                <button key={tm} type="button" disabled={off} aria-pressed={time === tm} onClick={() => setTime(tm)} data-testid="slot-btn" data-time={tm} className={`min-h-11 rounded-[10px] border text-[15px] font-semibold disabled:cursor-not-allowed disabled:border-line disabled:bg-panel disabled:text-muted disabled:line-through ${time === tm ? "border-accent bg-accent text-white" : "border-ink/20 bg-white hover:border-accent"}`}>
                  {tm}
                  <span className="sr-only">{off ? " (booked)" : ""}</span>
                </button>
              );
            })}
          </div>
          {time ? (
            <p className="mt-3 text-[15px] text-muted" data-testid="slot-zones">
              {fmtIn(slotInstant(day, time), IST)} · your time: {fmtIn(slotInstant(day, time), s.viewerTz)}
            </p>
          ) : null}
        </Card>
        <Card>
          <SectionHead title="Details" />
          <div className="mb-1 flex flex-wrap gap-2" role="group" aria-label="Consult type">
            {MODES.map((m) => (
              <button key={m} type="button" className={mode === m ? pillOn : pillOff} aria-pressed={mode === m} onClick={() => setMode(m)} data-testid={`mode-${m}`}>
                {m === "video" ? "Video" : "In person"}
              </button>
            ))}
          </div>
          <p className="mb-3 text-[13px] text-muted">Consult type is a prototype option, not yet confirmed by the doctor.</p>
          <label className="mb-3 block">
            <span className="mb-1 block text-[15px] font-semibold">Appointment for</span>
            <select className={inputCls} value={who} onChange={(e) => setWho(e.target.value)} data-testid="book-for">
              <option value="">Choose a person</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
          <label className="mb-3 block">
            <span className="mb-1 block text-[15px] font-semibold">Reason (optional)</span>
            <textarea className={`${inputCls} min-h-[80px] py-2`} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="book-reason" />
          </label>
          <p className="mb-3 text-[16px]" data-testid="book-fee">Fee: <strong>{followUpOf ? "Free follow-up (prototype)" : "Fee to be confirmed"}</strong></p>
          {err ? <Notice kind="error">{err}</Notice> : null}
          <button type="button" className={`${btnPrimary} w-full`} onClick={go} data-testid="book-continue">
            {followUpOf ? "Confirm free follow-up" : "Continue to test checkout"}
          </button>
        </Card>
      </div>
      <Disclaimer />
    </div>
  );
}

const METHODS = [
  { id: "upi", label: "UPI" },
  { id: "card", label: "Card" },
  { id: "netbanking", label: "Netbanking" },
];

export function Checkout({ id }: { id: string }) {
  const s = useProto();
  const a = apptById(s, id);
  const [method, setMethod] = useState("upi");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!a) return <Notice kind="error">This appointment does not exist.</Notice>;
  const d = doctorById(a.doctorId)!;
  if (a.status !== "pending_payment")
    return (
      <div>
        <ProtoTitle testId="checkout-page" title="Already paid" badges={["simulated"]} />
        <a className={btnPrimary} href={href(`/consult/visit/${a.id}`)}>View appointment</a>
      </div>
    );
  const run = async (outcome: "success" | "failure") => {
    setBusy(true);
    setErr(null);
    const r = await pay(a.id, METHODS.find((m) => m.id === method)!.label, outcome);
    setBusy(false);
    if (r.ok) navigate(`/consult/visit/${a.id}`);
    else setErr(`Payment failed: ${r.reason}. You can try again.`);
  };
  return (
    <div className="mx-auto max-w-[520px]">
      <ProtoTitle testId="checkout-page" title="Checkout" sub={`${d.name} · ${a.date} at ${a.time} IST`} badges={["simulated"]} />
      <div className="mb-3 rounded-[12px] border-2 border-dashed border-accent bg-accent-soft px-4 py-3 text-[16px] font-semibold text-accent" data-testid="test-mode-banner" role="note">
        Test mode, no real payment. Mock checkout, no payment provider is contacted.
      </div>
      <div className="overflow-hidden rounded-[16px] border border-line shadow-sm" data-testid="mock-checkout">
        <div className="flex items-center justify-between bg-accent px-4 py-3 text-white">
          <span className="font-semibold">MedBridge Test Checkout</span>
          <span className="rounded-full bg-white/20 px-2 py-0.5 text-[13px] font-semibold">TEST</span>
        </div>
        <div className="p-4">
          <p className="text-[15px] text-muted">Test amount</p>
          <p className="text-[28px] font-semibold" data-testid="checkout-amount">{money(a.fee, "INR")}</p>
          <p className="text-[14px] font-semibold text-accent" data-testid="test-amount-note">Test amount, not the doctor's fee. The fee is to be confirmed.</p>
          <p className="text-[14px] text-muted">≈ {money(a.fee, "USD")} at an illustrative fixed rate</p>
          <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Payment method">
            {METHODS.map((m) => (
              <button key={m.id} type="button" className={method === m.id ? pillOn : pillOff} aria-pressed={method === m.id} onClick={() => setMethod(m.id)} data-testid={`pm-${m.id}`}>
                {m.label}
              </button>
            ))}
          </div>
          <div className="mt-3 rounded-[12px] bg-panel px-3 py-3 text-[15px]" data-testid="pm-detail">
            {method === "upi" ? "Test UPI ID: success@test (simulated)" : method === "card" ? "Test card ending 1111, expiry 12/30 (simulated, no card data is collected)" : "Test Bank (simulated)"}
          </div>
          {err ? <Notice kind="error" testId="pay-error">{err}</Notice> : null}
          <button type="button" className={`${btnPrimary} mt-4 w-full`} disabled={busy} onClick={() => run("success")} data-testid="pay-now">
            {busy ? "Processing…" : `Pay ${money(a.fee, "INR")} (test)`}
          </button>
          <button type="button" className={`${btnQuiet} mt-2 w-full`} disabled={busy} onClick={() => run("failure")} data-testid="pay-fail">
            Simulate a failed payment
          </button>
        </div>
      </div>
      <p className="mt-3 text-[14px] text-muted">Razorpay-style mock. A real gateway plugs in later through the PaymentProvider interface (requires future investment).</p>
    </div>
  );
}

export function Visit({ id }: { id: string }) {
  const s = useProto();
  const a = apptById(s, id);
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(true);
  if (!a) return <Notice kind="error">This appointment does not exist.</Notice>;
  const d = doctorById(a.doctorId)!;
  const when = slotInstant(a.date, a.time);
  const pay = s.payments.find((p) => p.id === a.paymentId);
  const toDoctor = () => {
    update((x) => ({ ...x, role: "doctor", doctorAs: d.id }));
    navigate(`/dashboard/doctor?appt=${a.id}`);
  };
  return (
    <div>
      <ProtoTitle testId="visit-page" title={a.status === "in_consult" && a.mode === "video" ? "Video consultation" : "Your appointment"} sub={`${d.name} · draft profile · ${d.specialty}`} badges={["simulated"]} />
      {a.status === "pending_payment" ? (
        <Notice kind="warning">
          Payment pending. <a className="font-semibold underline" href={href(`/consult/pay/${a.id}`)}>Go to checkout</a>
        </Notice>
      ) : null}
      {a.status !== "pending_payment" ? (
        <Card className="mb-4" testId="booking-confirmed">
          <SectionHead title={a.followUpOf ? "Follow-up confirmed" : "Booking confirmed"} badge="simulated" />
          <p className="text-[16px]">{fmtIn(when, IST)} <span className="text-muted">· your time {fmtIn(when, s.viewerTz)}</span></p>
          <p className="text-[16px]">For {a.patientName} · {a.mode === "video" ? "Video" : "In person"}</p>
          <p className="text-[15px] text-muted">{pay ? `Test payment ${pay.id} · test amount ${money(pay.amount, "INR")} · ${pay.method}` : a.fee === 0 ? "No payment needed" : ""}</p>
          {a.mode === "video" && a.meetUrl ? (
            <p className="mt-2 break-all text-[15px]" data-testid="meet-link">
              Video link (placeholder): <span className="font-mono">{a.meetUrl}</span> <span className="text-muted">· no real meeting is created</span>
            </p>
          ) : null}
          {a.mode === "clinic" ? (
            <p className="mt-2 text-[15px]" data-testid="clinic-address">Clinic address: <span className="italic text-muted">{NOT_PROVIDED}</span></p>
          ) : null}
        </Card>
      ) : null}
      {a.status === "confirmed" ? (
        a.mode === "video" ? (
          <button type="button" className={btnPrimary} onClick={() => setApptStatus(a.id, "in_consult", "patient")} data-testid="join-video">
            <IVideo className="h-6 w-6" /> Join video consultation (simulated)
          </button>
        ) : (
          <button type="button" className={btnPrimary} onClick={() => setApptStatus(a.id, "in_consult", "patient")} data-testid="check-in">
            Check in at the clinic (simulated)
          </button>
        )
      ) : null}
      {a.status === "in_consult" ? (
        a.mode === "video" ? (
          <div className="overflow-hidden rounded-[16px] bg-[#202124] p-3 text-white" data-testid="video-room">
            <p className="mb-2 truncate px-1 text-[14px] text-white/80">{a.meetUrl} · simulated call</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {[d.name, a.patientName].map((n, i) => (
                <div key={n} className="flex aspect-video items-center justify-center rounded-[12px] bg-[#3c4043]">
                  <span className="flex h-16 w-16 items-center justify-center rounded-full bg-accent text-[22px] font-semibold">{n.replace("Dr. ", "")[0]}</span>
                  <span className="sr-only">{i === 0 ? "Doctor" : "You"}: {n}</span>
                </div>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              <button type="button" aria-pressed={!mic} onClick={() => setMic(!mic)} className="min-h-11 rounded-full bg-[#3c4043] px-4 font-semibold" data-testid="vc-mic">{mic ? "Mute" : "Unmute"}</button>
              <button type="button" aria-pressed={!cam} onClick={() => setCam(!cam)} className="min-h-11 rounded-full bg-[#3c4043] px-4 font-semibold" data-testid="vc-cam">{cam ? "Camera off" : "Camera on"}</button>
              <button type="button" onClick={() => setApptStatus(a.id, "completed", "patient")} className="min-h-11 rounded-full bg-accent px-5 font-semibold" data-testid="end-consult">End consultation</button>
            </div>
          </div>
        ) : (
          <Card testId="clinic-visit">
            <p className="text-[16px]">You are checked in for your visit with {d.name}. The doctor will see you shortly (simulated).</p>
            <button type="button" className={`${btnPrimary} mt-3`} onClick={() => setApptStatus(a.id, "completed", "patient")} data-testid="end-consult">Finish visit</button>
          </Card>
        )
      ) : null}
      {a.status === "completed" ? (
        <Card testId="awaiting-rx">
          <p className="text-[16px]">Consultation finished. {d.name} is writing your prescription.</p>
          <p className="mt-1 text-[15px] text-muted">In the prototype you play the doctor too: open the Doctor dashboard to write and sign it.</p>
          <button type="button" className={`${btnSecondary} mt-3`} onClick={toDoctor} data-testid="go-doctor">Open Doctor dashboard (prototype)</button>
        </Card>
      ) : null}
      {a.status === "rx_sent" ? (
        <Card testId="rx-ready">
          <p className="text-[16px]">Your prescription was signed and sent to your inbox (simulated email).</p>
          <a className={`${btnPrimary} mt-3`} href={href("/inbox")} data-testid="go-inbox">Open inbox</a>
        </Card>
      ) : null}
      <Disclaimer />
    </div>
  );
}
