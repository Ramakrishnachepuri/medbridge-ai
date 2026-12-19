// Patient and family side of M2: Health Passport (summary from the account) and My Care Journey
// (care plan with ticks, signed notes and prescriptions, timeline). Only signed items reach here;
// the database decides what each person may see (family needs the matching delegated scope).
import { useCallback, useEffect, useState } from "react";
import { dx } from "./drText";
import { bQuiet, card, chipAi } from "./brand";
import { type Lang, tr } from "./i18n";
import { Icon, Initials } from "./Icon";
import { buildRxPdf } from "./pdf";
import type { ClinicalApi, PatientClinical, TimelineItem } from "./types";
import { fmtDay } from "../shell/format";
import { READING, readingText, STATE_WORD, timelineText } from "./readings";
import { RxPdfButtons, RxStateNote } from "./RxDocs";
import { rt } from "./rxText";

export function PatientCare({ api, tenant, pid, name, view, lang = "en", family = false, focusRx }: { api: ClinicalApi; tenant: string; pid: string; name: string; view: "passport" | "care"; lang?: Lang; family?: boolean; focusRx?: string }) {
  const [c, setC] = useState<PatientClinical | null>(null);
  const [tl, setTl] = useState<TimelineItem[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const [a, b] = await Promise.all([api.patientClinical(tenant, pid), api.timeline(tenant, pid)]);
      setC(a);
      setTl(b);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, [api, tenant, pid]);
  useEffect(() => {
    void load();
  }, [load]);
  if (err) return <p role="alert" className={card}>{err}</p>;
  if (!c) return <p className={card}>{dx(lang, "Loading.")}</p>;
  const latest = (k: string) => c.vitals.find((v) => v.kind === k);
  if (view === "passport")
    return (
      <section className={`${card} grid gap-3`} data-testid="passport">
        <div className="flex items-center gap-3">
          <Initials name={name} />
          <span className="flex flex-col"><span className="text-[20px] font-bold text-brand-600">{tr(lang, "passport")}</span><span className="text-[15px]">{name}</span></span>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <div className="rounded-[12px] bg-brand-50 p-3" data-testid="passport-problems"><p className="mb-1 flex items-center gap-1 font-semibold"><Icon name="clipboard" size={18} /> {dx(lang, "Problems")}</p>{c.problems.length ? <ul className="text-[15px]">{c.problems.map((p) => <li key={p.id}>{p.description}, {STATE_WORD[p.status] ?? "noted"}</li>)}</ul> : <p className="text-[15px] text-muted">{dx(lang, "None recorded.")}</p>}</div>
          <div className="rounded-[12px] bg-brand-50 p-3" data-testid="passport-vitals"><p className="mb-1 flex items-center gap-1 font-semibold"><Icon name="activity" size={18} /> {dx(lang, "Latest readings")}</p>{c.vitals.length ? <ul className="text-[15px]">{Object.keys(READING).map((k) => latest(k)).filter(Boolean).map((v) => <li key={v!.id}>{readingText(v!.kind, v!.value)}</li>)}</ul> : <p className="text-[15px] text-muted">{dx(lang, "None recorded.")}</p>}</div>
          <div className="rounded-[12px] bg-brand-50 p-3" data-testid="passport-rx"><p className="mb-1 flex items-center gap-1 font-semibold"><Icon name="pill" size={18} /> {dx(lang, "Prescriptions from doctors")}</p>{c.prescriptions.length ? <ul className="text-[15px]">{c.prescriptions.map((r) => <li key={r.id}>{r.items.map((i) => i.name_as_written).join(", ")} ({r.doctor_name})</li>)}</ul> : <p className="text-[15px] text-muted">{family ? dx(lang, "None shared with you.") : dx(lang, "None yet.")}</p>}</div>
        </div>
        <p className="text-[14px] text-muted">{dx(lang, "Only notes and prescriptions your doctor has signed appear here. This test site has made-up people only.")}</p>
      </section>
    );
  return (
    <div className="grid gap-4" data-testid="care-journey">
      <section className={card} data-testid="care-plan">
        <h3 className="mb-2 flex items-center gap-2 text-[17px] font-semibold"><Icon name="calendar" /> {tr(lang, "carePlan")}</h3>
        {c.care_plan.length ? (
          <ul className="grid gap-2">
            {c.care_plan.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-2 text-[15px]" data-testid="care-item">
                <span className={`flex-1 ${i.status === "done" ? "line-through text-muted" : ""}`}>{i.title}{i.due_on ? ` (by ${fmtDay(i.due_on)})` : ""}</span>
                <button type="button" className={bQuiet} data-testid="care-toggle" onClick={async () => { try { await api.carePlanStatus(tenant, i.id, i.status === "done" ? "open" : "done"); await load(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } }}>
                  {i.status === "done" ? dx(lang, "Mark not done") : <><Icon name="check" size={16} /> {tr(lang, "done")}</>}
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="text-[15px] text-muted">{dx(lang, "No care plan yet.")}</p>}
      </section>
      <section className={card} data-testid="signed-records">
        <h3 className="mb-2 text-[17px] font-semibold">{tr(lang, "fromDoctors")}</h3>
        {!c.notes.length && !c.prescriptions.length ? <p className="text-[15px] text-muted">{family ? dx(lang, "Nothing shared with you yet. The patient decides what you can see.") : dx(lang, "Nothing yet.")}</p> : null}
        <ul className="grid gap-2">
          {c.notes.map((n) => (
            <li key={n.id} className="rounded-[10px] bg-brand-50 p-2 text-[15px]" data-testid="signed-note">
              <span className={chipAi}>{n.label}</span>{n.is_simulated ? <span className="ml-2 font-bold text-danger" data-testid="sim-badge">{dx(lang, "Simulated")}</span> : null}
              <p className="mt-1"><span className="font-semibold">{dx(lang, "Assessment:")}</span> {n.body.assessment}</p>
              <p><span className="font-semibold">{dx(lang, "Plan:")}</span> {n.body.plan}</p>
            </li>
          ))}
          {c.prescriptions.map((r) => (
            <li key={r.id} className={`rounded-[10px] border p-2 text-[15px] ${focusRx === r.id ? "border-2 border-brand-600" : "border-brand-200"}`} data-testid="signed-rx" data-focus={focusRx === r.id ? "1" : undefined}>
              {focusRx === r.id ? <p className="mb-1 text-[14px] font-semibold text-brand-600" data-testid="rx-opened">{rt(lang, "opened")}</p> : null}
              <span className={chipAi}>{r.label}</span>{r.is_simulated ? <span className="ml-2 font-bold text-danger" data-testid="sim-badge">{dx(lang, "Simulated")}</span> : null}
              <RxStateNote status={r.status} reason={r.withdraw_reason} lang={lang} />
              <ul className="mt-1">{r.items.map((i) => <li key={i.id}>{i.name_as_written}: {i.dose_text}, {i.frequency_text}</li>)}</ul>
              {api.rxVerification ? <RxPdfButtons api={api} tenant={tenant} rx={r} name={name} lang={lang} /> : <button type="button" className={`${bQuiet} mt-2`} onClick={() => {
                const bytes = buildRxPdf(r, name, new Date(r.signed_at ?? Date.now()));
                const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
                const a = document.createElement("a");
                a.href = url;
                a.download = `MedBridge-demo-prescription-${r.id.slice(0, 8)}.pdf`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 5000);
              }}><Icon name="download" size={16} /> {dx(lang, "Demo PDF (not valid)")}</button>}
            </li>
          ))}
        </ul>
      </section>
      <section className={card} data-testid="timeline">
        <h3 className="mb-2 flex items-center gap-2 text-[17px] font-semibold"><Icon name="timeline" /> {tr(lang, "timeline")}</h3>
        <ol className="grid gap-1 border-l-2 border-brand-200 pl-3 text-[15px]">
          {tl.map((i) => <li key={`${i.kind}-${i.id}`} data-testid="timeline-item"><span className="font-semibold">{fmtDay(i.at)}</span> {timelineText(i)}</li>)}
        </ol>
      </section>
    </div>
  );
}
