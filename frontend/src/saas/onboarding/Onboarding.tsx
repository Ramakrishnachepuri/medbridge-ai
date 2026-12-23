// M13 (SAAS_FLAG_PROFESSIONAL_ONBOARDING): the onboarding workspace of a signed-in account that has no role yet,
// usually one made by Continue with Google from "Apply as a doctor / clinic". The person keeps a draft, sends it
// to the MedBridge team (the platform admin's Applications list) and follows what happens next. Nothing here
// gives access: only a platform admin's approval gives a role, a doctor is then checked by two different
// MedBridge reviewers, and every clinical role needs an authenticator app. English only for now (Telugu and
// Hindi follow with the human translation review). Renders nothing when the server does not offer onboarding.
import { useEffect, useState } from "react";
import { Button, Checkbox, Note, TextField } from "../ds/components";
import { INPUT, LABEL } from "../ds/tokens";
import { ApiError } from "../types";
import type { Details, Mine, MyApplication, OnboardingApi, OnboardKind } from "./api";
import { stepsFor } from "./steps";

const DAYS: [string, string][] = [["mon", "Monday"], ["tue", "Tuesday"], ["wed", "Wednesday"], ["thu", "Thursday"], ["fri", "Friday"], ["sat", "Saturday"], ["sun", "Sunday"]];
type Qual = { degree: string; institution: string; year: string };
type Slot = { day: string; start: string; end: string };
type Doc = { name: string; registration_number: string };

const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const num = (v: string) => (v.trim() === "" ? null : Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : null);
const listOf = (v: string) => v.split(",").map((x) => x.trim()).filter(Boolean);

function Timeline({ kind, a, draftSaved, mfa }: { kind: OnboardKind; a?: MyApplication; draftSaved: boolean; mfa: boolean }) {
  const steps = stepsFor(kind, a, draftSaved, mfa);
  const mark = { done: "Done", now: "In progress", todo: "Next", stopped: "Closed" } as const;
  return (
    <ol className="m-0 grid list-none gap-2 p-0" data-testid="onb-timeline" data-status={a?.status ?? (draftSaved ? "draft" : "new")}>
      {steps.map((s) => (
        <li key={s.id} className="flex items-center justify-between gap-3 rounded-[10px] border border-[#e4dfe1] px-3 py-2 text-[15px]" data-testid={`onb-step-${s.id}`} data-state={s.state}>
          <span className="text-[#1f1f22]">{s.label}</span>
          <span className={s.state === "done" ? "font-semibold text-[#1d6b3a]" : s.state === "stopped" ? "font-semibold text-[#800020]" : "text-[#5f6166]"}>{mark[s.state]}</span>
        </li>
      ))}
    </ol>
  );
}

export function Onboarding({ api, onAvailable }: { api: OnboardingApi; onAvailable?: (on: boolean) => void }) {
  const [mine, setMine] = useState<Mine | null | false>(null);
  const [kind, setKind] = useState<OnboardKind>("doctor");
  const [v, setV] = useState<Record<string, string>>({});
  const [quals, setQuals] = useState<Qual[]>([{ degree: "", institution: "", year: "" }]);
  const [slots, setSlots] = useState<Slot[]>([{ day: "mon", start: "09:00", end: "13:00" }]);
  const [docs, setDocs] = useState<Doc[]>([{ name: "", registration_number: "" }]);
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const fill = (m: Mine, k: OnboardKind) => {
    const d = (m.drafts[k]?.details ?? {}) as Details;
    const flat: Record<string, string> = {};
    for (const [key, val] of Object.entries(d)) if (typeof val === "string" || typeof val === "number") flat[key] = str(val);
    if (Array.isArray(d.languages)) flat.languages = (d.languages as string[]).join(", ");
    if (Array.isArray(d.services)) flat.services = (d.services as string[]).join(", ");
    setV(flat);
    if (Array.isArray(d.qualifications) && d.qualifications.length) setQuals((d.qualifications as Details[]).map((q) => ({ degree: str(q.degree), institution: str(q.institution), year: str(q.year) })));
    if (Array.isArray(d.availability) && d.availability.length) setSlots((d.availability as Details[]).map((s) => ({ day: str(s.day), start: str(s.start), end: str(s.end) })));
    if (Array.isArray(d.doctors) && d.doctors.length) setDocs((d.doctors as Details[]).map((x) => ({ name: str(x.name), registration_number: str(x.registration_number) })));
  };

  const load = async (k?: OnboardKind) => {
    try {
      const m = await api.mine();
      setMine(m);
      onAvailable?.(true);
      const pick = k ?? (m.drafts.clinic && !m.drafts.doctor ? "clinic" : m.applications[0]?.kind ?? "doctor");
      setKind(pick);
      fill(m, pick);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        setMine(false);
        onAvailable?.(false);
      } else setMsg({ kind: "err", text: "We could not load your application. Please try again." });
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once
  }, []);

  if (mine === false) return null;
  if (mine === null) return msg ? <Note alert testId="onb-error">{msg.text}</Note> : null;

  const app = mine.applications.find((a) => a.kind === kind);
  const locked = !!app && app.status !== "rejected";
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  const field = (k: string, label: string, opt = false, type = "text") => <TextField key={k} label={label} optional={opt} type={type} value={v[k] ?? ""} onChange={set(k)} disabled={locked} testId={`onb-${k}`} />;

  const details = (): Details =>
    kind === "doctor"
      ? {
          full_name: v.full_name ?? "", mobile: v.mobile ?? "", council: v.council ?? "", registration_number: v.registration_number ?? "", specialization: v.specialization ?? "",
          years_experience: num(v.years_experience ?? ""), consultation_fee_inr: num(v.consultation_fee_inr ?? ""), consultation_type: v.consultation_type ?? "",
          practice_name: v.practice_name ?? "", city: v.city ?? "", country: v.country ?? "", languages: listOf(v.languages ?? ""),
          qualifications: quals.filter((q) => q.degree.trim()).map((q) => ({ degree: q.degree, institution: q.institution, year: num(q.year) })),
          availability: slots.filter((s) => s.start && s.end),
        }
      : {
          clinic_name: v.clinic_name ?? "", contact_person: v.contact_person ?? "", mobile: v.mobile ?? "", registration_number: v.registration_number ?? "", issuing_authority: v.issuing_authority ?? "",
          address: v.address ?? "", city: v.city ?? "", state: v.state ?? "", postal_code: v.postal_code ?? "", country: v.country ?? "",
          services: listOf(v.services ?? ""), message: v.message ?? "", doctors: docs.filter((d) => d.name.trim()),
        };

  const act = async (what: "save" | "submit") => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      await api.save(kind, details());
      if (what === "submit") {
        if (!terms) throw new ApiError(422, "terms_required", "Please tick that you agree to the Terms and Privacy notice.");
        await api.submit(kind, true);
        setMsg({ kind: "ok", text: "Thank you. Your application is with the MedBridge team. You can follow it here." });
      } else setMsg({ kind: "ok", text: "Saved. You can come back and finish later." });
      await load(kind);
    } catch (e) {
      setMsg({ kind: "err", text: e instanceof ApiError && e.message ? e.message : "That did not work. Please try again." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="grid gap-4 rounded-[14px] border border-brand-200 bg-white p-4" data-testid="onb-workspace" data-kind={kind}>
      <div>
        <h2 className="m-0 text-[20px] font-semibold text-[#1f1f22]" data-testid="onb-title">Your application to join MedBridge</h2>
        <p className="mb-0 mt-1 text-[15px] text-[#5f6166]">
          Signed in as {mine.email}. This account has no access to patients or clinic screens until the MedBridge team approves your application and you set up an authenticator app.
        </p>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="I am applying as">
        {(["doctor", "clinic"] as const).map((k) => (
          <Button key={k} kind={kind === k ? "primary" : "secondary"} small onClick={() => (setKind(k), fill(mine, k), setMsg(null))} testId={`onb-kind-${k}`} aria-pressed={kind === k}>
            {k === "doctor" ? "A doctor" : "A clinic"}
          </Button>
        ))}
      </div>
      <Timeline kind={kind} a={app} draftSaved={!!mine.drafts[kind]} mfa={mine.mfa_enrolled} />
      {msg ? (
        <div role={msg.kind === "err" ? "alert" : "status"} data-testid={msg.kind === "err" ? "onb-error" : "onb-info"}>
          <Note alert={msg.kind === "err"}>{msg.text}</Note>
        </div>
      ) : null}
      {app?.status === "approved" && app.invitation_waiting ? <Note testId="onb-invitation">Your role is waiting for you below: accept it, then set up your authenticator app.</Note> : null}
      {locked ? null : (
        <form noValidate onSubmit={(e) => (e.preventDefault(), void act("submit"))} data-testid="onb-form">
          {kind === "doctor" ? (
            <>
              {field("full_name", "Full name")}
              {field("mobile", "Mobile number", false, "tel")}
              {field("council", "Medical council")}
              {field("registration_number", "Medical registration number")}
              {field("specialization", "Specialization")}
              <fieldset className="mb-3.5 grid gap-2 border-0 p-0" data-testid="onb-qualifications">
                <legend className={LABEL}>Qualifications</legend>
                {quals.map((q, i) => (
                  <div key={i} className="grid gap-2 md:grid-cols-[1fr_1fr_110px]">
                    <input className={INPUT} aria-label={`Degree ${i + 1}`} placeholder="Degree" value={q.degree} maxLength={80} onChange={(e) => setQuals(quals.map((x, j) => (j === i ? { ...x, degree: e.target.value } : x)))} data-testid={`onb-qual-degree-${i}`} />
                    <input className={INPUT} aria-label={`Institution ${i + 1}`} placeholder="Institution" value={q.institution} maxLength={120} onChange={(e) => setQuals(quals.map((x, j) => (j === i ? { ...x, institution: e.target.value } : x)))} data-testid={`onb-qual-institution-${i}`} />
                    <input className={INPUT} aria-label={`Year ${i + 1}`} placeholder="Year" inputMode="numeric" value={q.year} maxLength={4} onChange={(e) => setQuals(quals.map((x, j) => (j === i ? { ...x, year: e.target.value } : x)))} data-testid={`onb-qual-year-${i}`} />
                  </div>
                ))}
                {quals.length < 5 ? <Button kind="secondary" small onClick={() => setQuals([...quals, { degree: "", institution: "", year: "" }])} testId="onb-qual-add">Add a qualification</Button> : null}
              </fieldset>
              {field("years_experience", "Years of experience", false, "number")}
              {field("consultation_fee_inr", "Proposed consultation fee (INR)", false, "number")}
              <div className="mb-3.5">
                <label htmlFor="onb-consult" className={LABEL}>How you consult</label>
                <select id="onb-consult" className={INPUT} value={v.consultation_type ?? ""} onChange={set("consultation_type")} data-testid="onb-consultation_type">
                  <option value="">Choose</option>
                  <option value="in_person">In person</option>
                  <option value="online">Video</option>
                  <option value="both">In person and video</option>
                </select>
              </div>
              <fieldset className="mb-3.5 grid gap-2 border-0 p-0" data-testid="onb-availability">
                <legend className={LABEL}>When you are available (a proposal; nothing can be booked before approval)</legend>
                {slots.map((s, i) => (
                  <div key={i} className="grid grid-cols-[1fr_100px_100px] gap-2">
                    <select className={INPUT} aria-label={`Day ${i + 1}`} value={s.day} onChange={(e) => setSlots(slots.map((x, j) => (j === i ? { ...x, day: e.target.value } : x)))} data-testid={`onb-slot-day-${i}`}>
                      {DAYS.map(([d, n]) => <option key={d} value={d}>{n}</option>)}
                    </select>
                    <input className={INPUT} type="time" aria-label={`From ${i + 1}`} value={s.start} onChange={(e) => setSlots(slots.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))} data-testid={`onb-slot-start-${i}`} />
                    <input className={INPUT} type="time" aria-label={`To ${i + 1}`} value={s.end} onChange={(e) => setSlots(slots.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))} data-testid={`onb-slot-end-${i}`} />
                  </div>
                ))}
                {slots.length < 14 ? <Button kind="secondary" small onClick={() => setSlots([...slots, { day: "tue", start: "09:00", end: "13:00" }])} testId="onb-slot-add">Add a time</Button> : null}
              </fieldset>
              {field("languages", "Languages you consult in (separated by commas)", true)}
              {field("practice_name", "Clinic or hospital", true)}
              {field("city", "City")}
              {field("country", "Country")}
            </>
          ) : (
            <>
              {field("clinic_name", "Clinic name")}
              {field("contact_person", "Contact person")}
              {field("mobile", "Mobile number", false, "tel")}
              {field("registration_number", "Clinic registration or licence number")}
              {field("issuing_authority", "Issued by")}
              {field("address", "Address")}
              {field("city", "City")}
              {field("state", "State")}
              {field("postal_code", "Postal code")}
              {field("country", "Country")}
              {field("services", "Services (separated by commas)")}
              <fieldset className="mb-3.5 grid gap-2 border-0 p-0" data-testid="onb-doctors">
                <legend className={LABEL}>Doctors at the clinic (each is invited only after approval)</legend>
                {docs.map((d, i) => (
                  <div key={i} className="grid gap-2 md:grid-cols-2">
                    <input className={INPUT} aria-label={`Doctor ${i + 1} name`} placeholder="Name" value={d.name} maxLength={120} onChange={(e) => setDocs(docs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} data-testid={`onb-doc-name-${i}`} />
                    <input className={INPUT} aria-label={`Doctor ${i + 1} registration number`} placeholder="Registration number" value={d.registration_number} maxLength={60} onChange={(e) => setDocs(docs.map((x, j) => (j === i ? { ...x, registration_number: e.target.value } : x)))} data-testid={`onb-doc-reg-${i}`} />
                  </div>
                ))}
                {docs.length < 20 ? <Button kind="secondary" small onClick={() => setDocs([...docs, { name: "", registration_number: "" }])} testId="onb-doc-add">Add a doctor</Button> : null}
              </fieldset>
              <div className="mb-3.5">
                <label htmlFor="onb-message" className={LABEL}>Anything else (optional)</label>
                <textarea id="onb-message" className={`${INPUT} min-h-20`} maxLength={500} value={v.message ?? ""} onChange={set("message")} data-testid="onb-message" />
              </div>
            </>
          )}
          <Checkbox checked={terms} onChange={setTerms} testId="onb-terms">I agree to the Terms and Privacy notice, and confirm these details are true.</Checkbox>
          <div className="mt-3 flex flex-wrap gap-2.5">
            <Button kind="secondary" onClick={() => void act("save")} disabled={busy} testId="onb-save">Save and finish later</Button>
            <Button type="submit" disabled={busy} testId="onb-submit">Send my application</Button>
          </div>
        </form>
      )}
    </section>
  );
}
