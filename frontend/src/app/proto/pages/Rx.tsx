// Patient side of the e-prescription: mock inbox, secure link with one-time code, reminders.
import { useState } from "react";
import { newId, type Medicine } from "../../data/model";
import { href, navigate } from "../../lib/router";
import { useApp } from "../../state";
import { btnPrimary, btnQuiet, inputCls, Notice } from "../../ui/kit";
import { addDays, doctorById, DRAFT_BADGE, istToday, NOT_PROVIDED } from "../doctors";
import { audit, markRx, notify, update, useProto, type Mail } from "../store";
import { Badge, Card, Disclaimer, IMail, IShield, pillOff, pillOn, ProtoTitle, SectionHead } from "../ui";

const fmtAt = (iso: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

export function Inbox() {
  const s = useProto();
  const [tab, setTab] = useState<"mail" | "msgs">("mail");
  const [openId, setOpenId] = useState<string | null>(s.mails[0]?.id ?? null);
  const open = s.mails.find((m) => m.id === openId) ?? null;
  const pick = (m: Mail) => {
    setOpenId(m.id);
    update((x) => ({ ...x, mails: x.mails.map((y) => (y.id === m.id ? { ...y, read: true } : y)) }));
  };
  return (
    <div>
      <ProtoTitle testId="inbox-page" title="Inbox" sub="Emails and text messages MedBridge would send. In the prototype they land here instead; nothing is emailed or texted." badges={["simulated"]} />
      <div className="mb-3 flex gap-2" role="tablist" aria-label="Inbox">
        <button type="button" role="tab" aria-selected={tab === "mail"} className={tab === "mail" ? pillOn : pillOff} onClick={() => setTab("mail")} data-testid="tab-mail">Email ({s.mails.length})</button>
        <button type="button" role="tab" aria-selected={tab === "msgs"} className={tab === "msgs" ? pillOn : pillOff} onClick={() => setTab("msgs")} data-testid="tab-msgs">SMS &amp; WhatsApp ({s.msgs.length})</button>
      </div>
      {tab === "mail" ? (
        <div className="grid gap-3 md:grid-cols-[300px_1fr] [&>*]:min-w-0" data-testid="inbox">
          <ul className="grid content-start gap-2 [&>*]:min-w-0" data-testid="mail-list">
            {!s.mails.length ? <li className="text-[16px] text-muted">No emails yet. Book a consultation to see one here.</li> : null}
            {s.mails.map((m) => (
              <li key={m.id}>
                <button type="button" onClick={() => pick(m)} aria-current={openId === m.id} data-testid="mail-item" className={`w-full rounded-[12px] border p-3 text-left ${openId === m.id ? "border-accent bg-accent-soft" : "border-line bg-white hover:border-accent"}`}>
                  <span className="flex items-center gap-2 text-[15px] font-semibold">
                    {!m.read ? <span className="h-2 w-2 rounded-full bg-accent" aria-label="unread" /> : null}
                    <span className="min-w-0 truncate">{m.subject}</span>
                  </span>
                  <span className="block text-[13px] text-muted">To {m.to} · {fmtAt(m.at)}</span>
                </button>
              </li>
            ))}
          </ul>
          {open ? (
            <article className="rounded-[16px] border border-line bg-white" data-testid="mail-preview">
              <header className="border-b border-line p-4">
                <p className="flex flex-wrap items-center gap-2 text-[13px] text-muted"><IMail className="h-4 w-4" /> MedBridge AI &lt;no-reply@medbridge.example&gt; <Badge kind="simulated" label="Simulated email" /></p>
                <h2 className="mt-1 text-[19px] font-semibold">{open.subject}</h2>
                <p className="text-[13px] text-muted">To: {open.to}</p>
              </header>
              <div className="whitespace-pre-wrap p-4 text-[16px] leading-[1.6]">{open.body}</div>
              {open.link ? (
                <div className="px-4 pb-4">
                  <a className={btnPrimary} href={href(open.link)} data-testid={open.link.startsWith("/rx/") ? "open-secure-link" : "open-mail-link"}>
                    {open.link.startsWith("/rx/") ? (<><IShield className="h-5 w-5" /> View prescription securely</>) : "Open appointment"}
                  </a>
                </div>
              ) : null}
            </article>
          ) : null}
        </div>
      ) : (
        <ul className="grid gap-2" data-testid="msg-log">
          {!s.msgs.length ? <li className="text-[16px] text-muted">No messages yet.</li> : null}
          {s.msgs.map((m) => (
            <li key={m.id} className="rounded-[12px] border border-line bg-white p-3" data-testid="msg-item">
              <p className="text-[13px] font-semibold text-muted">{m.channel === "sms" ? "SMS" : "WhatsApp"} to {m.to} · {fmtAt(m.at)} · simulated, not sent</p>
              <p className="text-[16px]">{m.text}</p>
            </li>
          ))}
        </ul>
      )}
      <Disclaimer />
    </div>
  );
}

export function RxView({ id, params }: { id: string; params: Record<string, string> }) {
  const s = useProto();
  const { db, profiles, bump, guard } = useApp();
  const rx = s.rxs.find((r) => r.id === id);
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [hint, setHint] = useState(false);
  if (!rx || params.t !== rx.token)
    return (
      <div>
        <ProtoTitle testId="rx-page" title="Secure prescription" badges={["simulated"]} />
        <Notice kind="error" testId="rx-invalid">This link is not valid or has expired. Open the latest email in your inbox.</Notice>
        <a className={btnQuiet} href={href("/inbox")}>Open inbox</a>
      </div>
    );
  const d = doctorById(rx.doctorId)!;
  const verify = async () => {
    if (code.trim() !== rx.otp) {
      setErr("That code does not match. Check the simulated SMS and try again.");
      audit("patient", "OTP failed", rx.id);
      return;
    }
    setErr(null);
    let created = 0;
    const owner = profiles.find((p) => p.id === rx.profileId);
    if (owner && !rx.remindersCreated) {
      const today = istToday();
      await guard(async () => {
        for (const m of rx.meds) {
          const med: Medicine = { id: newId(), profileId: owner.id, name: m.name, strength: m.strength, schedule: { times: [...m.times].sort(), instructions: m.instructions, startDate: today, endDate: addDays(today, Math.max(1, m.days) - 1) }, notes: `From e-prescription ${rx.id} by ${d.name} (prototype, synthetic)`, source: "prescription", createdAt: new Date().toISOString() };
          await db.putMedicine(med);
          created++;
        }
      });
      bump();
      notify(`${created} medicine reminder${created === 1 ? "" : "s"} added to My Medicines for ${owner.name}.`, "/my-medicines");
    }
    markRx(rx.id, { unlocked: true, remindersCreated: rx.remindersCreated || created });
    audit("patient", "prescription opened with OTP", `${rx.id}, ${created} reminders created`);
  };
  if (!rx.unlocked)
    return (
      <div className="mx-auto max-w-[480px]">
        <ProtoTitle testId="rx-page" title="Secure prescription" sub={`From ${d.name}. Enter the one-time code we sent to the patient's phone.`} badges={["simulated"]} />
        <Card testId="otp-card">
          <label className="block">
            <span className="mb-1 block text-[16px] font-semibold">6-digit code</span>
            <input className={`${inputCls} tracking-[0.3em]`} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} data-testid="otp-input" aria-invalid={!!err} />
          </label>
          {err ? <Notice kind="error" testId="otp-error">{err}</Notice> : null}
          <button type="button" className={`${btnPrimary} mt-3 w-full`} onClick={verify} data-testid="otp-verify">Verify and open</button>
          <button type="button" className={`${btnQuiet} mt-2 w-full`} onClick={() => setHint(!hint)} aria-expanded={hint} data-testid="otp-show">Show the simulated SMS</button>
          {hint ? <p className="mt-2 rounded-[10px] bg-panel px-3 py-2 text-[15px]" data-testid="otp-hint">Simulated SMS (prototype only): your code is <strong>{rx.otp}</strong></p> : null}
        </Card>
      </div>
    );
  return (
    <div>
      <ProtoTitle testId="rx-page" title="Your prescription" sub={`Signed by ${d.name} on ${fmtAt(rx.signedAt)}`} badges={["simulated"]} />
      {rx.remindersCreated ? (
        <Notice kind="success" testId="reminders-created">
          {rx.remindersCreated} reminder{rx.remindersCreated === 1 ? "" : "s"} added to My Medicines. <a className="font-semibold underline" href={href("/my-medicines")} data-testid="go-my-meds">Open My Medicines</a>
        </Notice>
      ) : null}
      <article className="rounded-[16px] border border-line bg-white p-4 md:p-6" data-testid="rx-document">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
          <div>
            <p className="text-[19px] font-semibold">{d.name}</p>
            <p className="text-[14px] text-muted">{d.qualifications} · Registration number: {NOT_PROVIDED}</p>
            <p className="mt-1"><Badge kind="simulated" label={DRAFT_BADGE} small /></p>
          </div>
          <Badge kind="simulated" label="Synthetic e-prescription" />
        </header>
        <p className="mt-3 text-[16px]"><strong>Patient:</strong> {rx.patientName}</p>
        {rx.diagnosis ? <p className="text-[16px]"><strong>Notes:</strong> {rx.diagnosis}</p> : null}
        <table className="mt-3 w-full text-left text-[15px]" data-testid="rx-meds">
          <thead><tr className="border-b border-line"><th className="py-2 pr-2">Medicine</th><th className="py-2 pr-2">Times</th><th className="py-2 pr-2">Days</th><th className="py-2">Instructions</th></tr></thead>
          <tbody>
            {rx.meds.map((m, i) => (
              <tr key={i} className="border-b border-line/60 align-top"><td className="py-2 pr-2 font-semibold">{m.name} {m.strength}</td><td className="py-2 pr-2">{m.times.join(", ")}</td><td className="py-2 pr-2">{m.days}</td><td className="py-2">{m.instructions}</td></tr>
            ))}
          </tbody>
        </table>
        {rx.advice ? <p className="mt-3 text-[16px]"><strong>Advice:</strong> {rx.advice}</p> : null}
        <p className="mt-1 text-[16px]"><strong>Follow-up:</strong> in {rx.followUpDays} days</p>
        <div className="mt-4 border-t border-line pt-3" data-testid="rx-signature">
          {rx.signatureImage ? <img src={rx.signatureImage} alt={`Signature of ${rx.signedBy}`} className="h-16 w-auto" /> : null}
          <p className="text-[16px] font-semibold">Signed: {rx.signedBy}</p>
          <p className="break-all font-mono text-[12px] text-muted">SHA-256 {rx.hash}</p>
          <p className="text-[13px] text-muted">Simulated digital signature: a hash of this prescription made in the browser. Not a legal digital signature certificate.</p>
        </div>
      </article>
      <Card className="mt-4" testId="followup-card">
        <SectionHead title="Follow-up" badge="simulated" />
        <p className="text-[16px]">{d.name} advised a follow-up in {rx.followUpDays} days.</p>
        <button type="button" className={`${btnPrimary} mt-3`} onClick={() => navigate(`/consult/doctor/${d.id}?followup=${rx.apptId}`)} data-testid="book-followup">Book follow-up</button>
      </Card>
      <Disclaimer />
    </div>
  );
}
