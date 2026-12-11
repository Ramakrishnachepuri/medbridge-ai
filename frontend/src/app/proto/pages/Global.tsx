// MedBridge Global (prototype): NRI families managing parents' healthcare in India.
import { useEffect, useState } from "react";
import { href } from "../../lib/router";
import { useApp, useAsync } from "../../state";
import { btnPrimary, inputCls } from "../../ui/kit";
import { doctorById, fmtIn, IST, money, slotInstant, TEST_AMOUNT_INR, VIEWER_ZONES } from "../doctors";
import { update, useProto } from "../store";
import { Badge, Card, Disclaimer, IGlobe, pillOff, pillOn, SectionHead } from "../ui";
import type { Profile } from "../../data/model";

const PARENT_RELS = ["mother", "father", "grandmother", "grandfather"];

function Clock({ tz, label }: { tz: string; label: string }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="rounded-[12px] border border-white/30 bg-white/10 px-3 py-2" data-testid="clock">
      <p className="text-[13px] opacity-90">{label}</p>
      <p className="text-[18px] font-semibold">{new Intl.DateTimeFormat("en-IN", { timeZone: tz, hour: "numeric", minute: "2-digit", weekday: "short" }).format(now)}</p>
    </div>
  );
}

function ParentMeds({ p, tz }: { p: Profile; tz: string }) {
  const { db } = useApp();
  const meds = useAsync(() => db.listMedicines(p.id), [p.id, db]);
  const rem = (meds.data ?? []).filter((m) => m.schedule?.times.length);
  if (!rem.length) return <p className="text-[14px] text-muted">No reminders.</p>;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: IST, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  return (
    <ul className="grid gap-1 text-[14px]">
      {rem.slice(0, 4).map((m) => (
        <li key={m.id}>{m.name}: {m.schedule!.times.map((t) => `${t} IST (${fmtIn(slotInstant(today, t), tz, false)})`).join(", ")}</li>
      ))}
    </ul>
  );
}

export function Global() {
  const s = useProto();
  const { profiles } = useApp();
  const parents = profiles.filter((p) => PARENT_RELS.includes(p.relationship) || s.parentsInIndia[p.id]);
  return (
    <div data-testid="global-page">
      <div className="mb-2 flex flex-wrap gap-2" data-testid="screen-badges"><Badge kind="simulated" /></div>
      <section className="rounded-[20px] bg-accent p-5 text-white md:p-7" aria-labelledby="global-h">
        <p className="flex items-center gap-2 text-[15px] font-semibold opacity-95"><IGlobe className="h-6 w-6" /> MedBridge Global</p>
        <h1 id="global-h" tabIndex={-1} className="mt-2 text-[28px] font-semibold leading-tight tracking-[-0.01em] outline-none md:text-[34px]" data-testid="global-tagline">Miles Apart. Always Connected.</h1>
        <p className="mt-2 max-w-[620px] text-[17px] opacity-95">Manage your parents' healthcare in India from anywhere in the world: doctor bookings, lab reports, shared updates and reminders in both time zones.</p>
        <div className="mt-4 grid max-w-[420px] grid-cols-2 gap-2">
          <Clock tz={s.viewerTz} label="Your time" />
          <Clock tz={IST} label="India (IST)" />
        </div>
      </section>
      <Card className="mt-4">
        <div className="flex flex-wrap items-end gap-4">
          <label className="block min-w-[220px]">
            <span className="mb-1 block text-[15px] font-semibold">Your time zone</span>
            <select className={inputCls} value={s.viewerTz} onChange={(e) => update((x) => ({ ...x, viewerTz: e.target.value }))} data-testid="tz-select">
              {VIEWER_ZONES.map((z) => <option key={z.id} value={z.id}>{z.label}</option>)}
            </select>
          </label>
          <div>
            <p className="mb-1 text-[15px] font-semibold">Show prices in</p>
            <div className="flex gap-2" role="group" aria-label="Currency">
              {(["INR", "USD"] as const).map((c) => (
                <button key={c} type="button" aria-pressed={s.currency === c} className={s.currency === c ? pillOn : pillOff} onClick={() => update((x) => ({ ...x, currency: c }))} data-testid={`cur-${c}`}>{c}</button>
              ))}
            </div>
          </div>
        </div>
        <p className="mt-2 text-[14px] text-muted">USD uses a fixed illustrative rate (₹84 = US$1), not a live exchange rate. Test checkout amount (not a doctor's fee): <span data-testid="sample-fee">{money(TEST_AMOUNT_INR, s.currency)}</span></p>
      </Card>
      <Card className="mt-4" testId="parents-list">
        <SectionHead title="Parents in India" badge="functional" action={<a className="inline-flex min-h-11 items-center text-[15px] font-semibold text-accent underline" href={href("/family-connect")}>Set where they live</a>} />
        {!parents.length ? <p className="text-[16px] text-muted">Add a parent in Family Connect to see them here.</p> : null}
        <ul className="grid gap-3 md:grid-cols-2">
          {parents.map((p) => {
            const city = s.parentsInIndia[p.id] || "";
            const appts = s.appts.filter((a) => a.profileId === p.id && a.status !== "cancelled");
            return (
              <li key={p.id} className="rounded-[14px] border border-line p-4" data-testid="global-parent">
                <p className="text-[17px] font-semibold">{p.name}</p>
                <p className="text-[14px] text-muted">{p.relationship} · {city ? `${city}, India` : "India, city not set"}</p>
                <p className="mt-2 text-[14px] font-semibold">Upcoming</p>
                {!appts.length ? <p className="text-[14px] text-muted">No appointments.</p> : null}
                <ul className="grid gap-1 text-[14px]">
                  {appts.slice(0, 3).map((a) => (
                    <li key={a.id}>{doctorById(a.doctorId)!.name}: {fmtIn(slotInstant(a.date, a.time), IST)} · your time {fmtIn(slotInstant(a.date, a.time), s.viewerTz)}</li>
                  ))}
                </ul>
                <p className="mt-2 text-[14px] font-semibold">Medicine reminders</p>
                <ParentMeds p={p} tz={s.viewerTz} />
                <div className="mt-3 flex flex-wrap gap-2">
                  <a className={btnPrimary} href={href(`/consult?for=${encodeURIComponent(p.id)}`)} data-testid="global-book">Book a doctor</a>
                  <a className="inline-flex min-h-12 items-center rounded-[12px] border border-ink/25 px-4 text-[16px] font-semibold hover:border-accent" href={href("/labs")} data-testid="global-labs">Lab reports</a>
                </div>
              </li>
            );
          })}
        </ul>
      </Card>
      <Card className="mt-4" testId="global-updates">
        <SectionHead title="Shared updates to family abroad" badge="simulated" />
        {!s.msgs.filter((m) => m.channel === "whatsapp").length ? <p className="text-[16px] text-muted">When a doctor signs a prescription, a summary is shared here (simulated WhatsApp, nothing is sent).</p> : null}
        <ul className="grid gap-2">{s.msgs.filter((m) => m.channel === "whatsapp").map((m) => <li key={m.id} className="rounded-[12px] bg-panel p-3 text-[15px]">{m.text}</li>)}</ul>
      </Card>
      <Card className="mt-4">
        <SectionHead title="Book a lab test at home for a parent" badge="future" />
        <p className="text-[16px] text-muted">Partner labs for home sample collection need a commercial agreement. The flow is designed but not built in this prototype.</p>
      </Card>
      <Disclaimer />
    </div>
  );
}
