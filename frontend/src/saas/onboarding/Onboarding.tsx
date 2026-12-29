// M13 (SAAS_FLAG_PROFESSIONAL_ONBOARDING): the onboarding workspace of a signed-in account that has no role yet,
// usually one made by Continue with Google from "Apply as a doctor / clinic". The person keeps a draft, sends it
// to the MedBridge team (the platform admin's Applications list) and follows what happens next. Nothing here
// gives access: only a platform admin's approval gives a role, a doctor is then checked by two different
// MedBridge reviewers, and every clinical role needs an authenticator app. English, Telugu and Hindi (onbText.ts).
// Supporting documents (PDF, JPEG, PNG, 2 MB, 5 a kind; migration 0055) are sent sealed with the application.
// Renders nothing when the server does not offer onboarding.
import { useEffect, useState } from "react";
import { Button, Checkbox, Note, TextField } from "../ds/components";
import { INPUT, LABEL } from "../ds/tokens";
import type { Lang } from "../shell/i18n";
import { LANGS, rememberLang, storedLang } from "../shell/prefs";
import { ApiError } from "../types";
import { DOC_MAX_BYTES, DOC_MAX_COUNT, DOC_TYPES, type DocLabel, type Details, type Mine, type MyApplication, type MyDocument, type OnboardingApi, type OnboardKind } from "./api";
import { onbT, type OnbKey } from "./onbText";
import { OnboardingPreview } from "./OnboardingPreview";
import { rt3 } from "../shell/rolesText";
import { stepsFor } from "./steps";

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
const LANG_NAME: Record<Lang, string> = { en: "English", te: "తెలుగు", hi: "हिन्दी" };
const DOC_LABELS: Record<OnboardKind, [DocLabel, OnbKey][]> = {
  doctor: [["registration_certificate", "lblRegistration"], ["degree_certificate", "lblDegree"], ["identity_proof", "lblIdentity"], ["other", "lblOther"]],
  clinic: [["clinic_licence", "lblLicence"], ["registration_certificate", "lblRegistration"], ["identity_proof", "lblIdentity"], ["other", "lblOther"]],
};
const LABEL_KEY: Record<DocLabel, OnbKey> = { registration_certificate: "lblRegistration", degree_certificate: "lblDegree", identity_proof: "lblIdentity", clinic_licence: "lblLicence", other: "lblOther" };
type Qual = { degree: string; institution: string; year: string };
type Slot = { day: string; start: string; end: string };
type Doc = { name: string; registration_number: string };

const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const num = (v: string) => (v.trim() === "" ? null : Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : null);
const listOf = (v: string) => v.split(",").map((x) => x.trim()).filter(Boolean);

function Timeline({ kind, a, draftSaved, mfa, lang, emailCode }: { kind: OnboardKind; a?: MyApplication; draftSaved: boolean; mfa: boolean; lang: Lang; emailCode: boolean }) {
  const steps = stepsFor(kind, a, draftSaved, mfa, lang, emailCode);
  const mark = { done: onbT("mkDone", lang), now: onbT("mkNow", lang), todo: onbT("mkTodo", lang), stopped: onbT("mkStopped", lang) } as const;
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

/** M13 item 3: the supporting files of one application kind. Checks type, size and count before sending; the
 * server checks them again by the file's own bytes. */
function Documents({ api, kind, locked, lang }: { api: OnboardingApi; kind: OnboardKind; locked: boolean; lang: Lang }) {
  const [items, setItems] = useState<MyDocument[] | null>(null);
  const [label, setLabel] = useState<DocLabel>(DOC_LABELS[kind][0][0]);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const t = (k: OnbKey) => onbT(k, lang);
  const load = async () => {
    try {
      setItems((await api.documents?.(kind)) ?? []);
    } catch {
      setItems([]);
    }
  };
  useEffect(() => {
    setLabel(DOC_LABELS[kind][0][0]);
    setFile(null);
    setMsg(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- per kind
  }, [kind]);
  if (!api.documents || !api.addDocument) return null;
  const add = async () => {
    if (!file || busy) return;
    setMsg(null);
    if (!(DOC_TYPES as readonly string[]).includes(file.type)) return setMsg({ kind: "err", text: t("docType") });
    if (file.size > DOC_MAX_BYTES) return setMsg({ kind: "err", text: t("docBig") });
    if ((items?.length ?? 0) >= DOC_MAX_COUNT) return setMsg({ kind: "err", text: t("docMany") });
    setBusy(true);
    try {
      await api.addDocument!(kind, label, file);
      setFile(null);
      setMsg({ kind: "ok", text: t("docAdded") });
      await load();
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "";
      setMsg({ kind: "err", text: code === "file_type" ? t("docType") : code === "too_large" ? t("docBig") : code === "too_many" ? t("docMany") : t("failed") });
    } finally {
      setBusy(false);
    }
  };
  const open = async (d: MyDocument) => {
    try {
      const blob = await api.openDocument!(d.id);
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setMsg({ kind: "err", text: t("failed") });
    }
  };
  const remove = async (d: MyDocument) => {
    try {
      await api.removeDocument!(d.id);
      await load();
    } catch {
      setMsg({ kind: "err", text: t("failed") });
    }
  };
  return (
    <fieldset className="mb-3.5 grid gap-2 border-0 p-0" data-testid="onb-docs" data-count={items?.length ?? 0}>
      <legend className={LABEL}>{t("docsTitle")}</legend>
      <p className="m-0 text-[14px] text-[#5f6166]">{t("docsLead")}</p>
      {items && items.length === 0 ? <p className="m-0 text-[14px] text-[#5f6166]" data-testid="onb-docs-none">{t("docNone")}</p> : null}
      {items && items.length > 0 ? (
        <ul className="m-0 grid list-none gap-1.5 p-0">
          {items.map((d, i) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#e4dfe1] px-3 py-2 text-[15px]" data-testid={`onb-doc-${i}`} data-sent={d.sent}>
              <span className="text-[#1f1f22]">
                {t(LABEL_KEY[d.label])} <span className="text-[#5f6166]">({d.content_type === "application/pdf" ? "PDF" : d.content_type === "image/png" ? "PNG" : "JPEG"}, {Math.max(1, Math.round(d.bytes / 1024))} KB)</span>
              </span>
              <span className="flex gap-2">
                {api.openDocument ? <Button kind="secondary" small onClick={() => void open(d)} testId={`onb-doc-open-${i}`}>{t("docOpen")}</Button> : null}
                {d.sent || locked ? <span className="self-center font-semibold text-[#1d6b3a]">{t("docSent")}</span> : <Button kind="secondary" small onClick={() => void remove(d)} testId={`onb-doc-remove-${i}`}>{t("docRemove")}</Button>}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {!locked && (items?.length ?? 0) < DOC_MAX_COUNT ? (
        <div className="grid gap-2 md:grid-cols-[1fr_1fr_auto] md:items-end">
          <div>
            <label htmlFor="onb-doc-label" className={LABEL}>{t("docKind")}</label>
            <select id="onb-doc-label" className={INPUT} value={label} onChange={(e) => setLabel(e.target.value as DocLabel)} data-testid="onb-doc-label">
              {DOC_LABELS[kind].map(([v, k]) => <option key={v} value={v}>{t(k)}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="onb-doc-file" className={LABEL}>{t("docChoose")}</label>
            <input id="onb-doc-file" className={INPUT} type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} data-testid="onb-doc-file" />
          </div>
          <Button kind="secondary" small onClick={() => void add()} disabled={!file || busy} testId="onb-doc-add-file">{t("docAdd")}</Button>
        </div>
      ) : null}
      {msg ? (
        <div role={msg.kind === "err" ? "alert" : "status"} data-testid={msg.kind === "err" ? "onb-doc-error" : "onb-doc-info"}>
          <Note alert={msg.kind === "err"}>{msg.text}</Note>
        </div>
      ) : null}
    </fieldset>
  );
}

export function Onboarding({ api, onAvailable, lang: langIn, initialKind, addRole = false }: { api: OnboardingApi; onAvailable?: (on: boolean) => void; lang?: Lang; initialKind?: OnboardKind; addRole?: boolean }) {
  const [lang, setLang] = useState<Lang>(() => langIn ?? storedLang() ?? "en");
  const t = (k: OnbKey, vars?: Record<string, string>) => onbT(k, lang, vars);
  const [mine, setMine] = useState<Mine | null | false>(null);
  const [kind, setKind] = useState<OnboardKind>(initialKind ?? "doctor");
  const [v, setV] = useState<Record<string, string>>({});
  const [quals, setQuals] = useState<Qual[]>([{ degree: "", institution: "", year: "" }]);
  const [slots, setSlots] = useState<Slot[]>([{ day: "mon", start: "09:00", end: "13:00" }]);
  const [docs, setDocs] = useState<Doc[]>([{ name: "", registration_number: "" }]);
  const [terms, setTerms] = useState(false);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  // P2 (owner decision 7): the pilot words (a code from your email) when the server says every sign-in uses it
  const [emailCode, setEmailCode] = useState(false);
  useEffect(() => {
    let live = true;
    api.emailCode?.().then((on) => live && setEmailCode(on), () => undefined);
    return () => {
      live = false;
    };
  }, [api]);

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
      // P3: Add a role (or Work with Us / Partner with Us with an existing account) opens the kind the person chose
      const pick = k ?? initialKind ?? (m.drafts.clinic && !m.drafts.doctor ? "clinic" : m.applications[0]?.kind ?? "doctor");
      setKind(pick);
      fill(m, pick);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        setMine(false);
        onAvailable?.(false);
      } else setMsg({ kind: "err", text: t("loadFailed") });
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
        if (!terms) throw new ApiError(422, "terms_required", t("termsNeeded"));
        await api.submit(kind, true);
        setMsg({ kind: "ok", text: t("sent") });
      } else setMsg({ kind: "ok", text: t("saved") });
      await load(kind);
    } catch (e) {
      setMsg({ kind: "err", text: e instanceof ApiError && e.message ? e.message : t("failed") });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="grid gap-4 rounded-[14px] border border-brand-200 bg-white p-4" data-testid="onb-workspace" data-kind={kind}>
      <div>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h2 className="m-0 text-[20px] font-semibold text-[#1f1f22]" data-testid="onb-title">{t("title")}</h2>
          <label className="flex items-center gap-2 text-[14px] text-[#5f6166]">
            {t("language")}
            <select className="rounded-[8px] border border-[#e4dfe1] bg-white px-2 py-1 text-[14px] text-[#1f1f22]" value={lang} onChange={(e) => { const l = e.target.value as Lang; setLang(l); rememberLang(l); }} data-testid="onb-lang">
              {LANGS.map((l) => <option key={l} value={l}>{LANG_NAME[l]}</option>)}
            </select>
          </label>
        </div>
        <p className="mb-0 mt-1 text-[15px] text-[#5f6166]" lang={lang}>
          {t("signedInAs", { email: mine.email })} {addRole ? rt3(lang, "addRoleLead") : t(emailCode ? "noAccessYetPilot" : "noAccessYet")}
        </p>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label={t("applyingAs")}>
        {(["doctor", "clinic"] as const).map((k) => (
          <Button key={k} kind={kind === k ? "primary" : "secondary"} small onClick={() => (setKind(k), fill(mine, k), setMsg(null))} testId={`onb-kind-${k}`} aria-pressed={kind === k}>
            {k === "doctor" ? t("aDoctor") : t("aClinic")}
          </Button>
        ))}
      </div>
      <Timeline kind={kind} a={app} draftSaved={!!mine.drafts[kind]} mfa={mine.mfa_enrolled} lang={lang} emailCode={emailCode} />
      {app?.status === "approved" ? null : preview ? (
        <OnboardingPreview kind={kind} lang={lang} emailCode={emailCode} onClose={() => setPreview(false)} />
      ) : (
        <div className="grid gap-2 rounded-[12px] border border-[#e4dfe1] p-3.5" data-testid="onb-preview-offer">
          <p className="m-0 text-[16px] font-semibold text-[#1f1f22]">{t("previewTitle")}</p>
          <p className="m-0 text-[14px] text-[#5f6166]">{t("previewLead")}</p>
          <Button kind="secondary" small className="justify-self-start" onClick={() => setPreview(true)} testId="onb-preview-open">{t("previewOpen")}</Button>
        </div>
      )}
      {msg ? (
        <div role={msg.kind === "err" ? "alert" : "status"} data-testid={msg.kind === "err" ? "onb-error" : "onb-info"}>
          <Note alert={msg.kind === "err"}>{msg.text}</Note>
        </div>
      ) : null}
      {app?.status === "approved" && app.invitation_waiting ? <Note testId="onb-invitation">{t(emailCode ? "invitationPilot" : "invitation")}</Note> : null}
      {locked ? <Documents api={api} kind={kind} locked lang={lang} /> : null}
      {locked ? null : (
        <form noValidate onSubmit={(e) => (e.preventDefault(), void act("submit"))} data-testid="onb-form">
          {kind === "doctor" ? (
            <>
              {field("full_name", t("fullName"))}
              {field("mobile", t("mobile"), false, "tel")}
              {field("council", t("council"))}
              {field("registration_number", t("regNo"))}
              {field("specialization", t("specialization"))}
              <fieldset className="mb-3.5 grid gap-2 border-0 p-0" data-testid="onb-qualifications">
                <legend className={LABEL}>{t("qualifications")}</legend>
                {quals.map((q, i) => (
                  <div key={i} className="grid gap-2 md:grid-cols-[1fr_1fr_110px]">
                    <input className={INPUT} aria-label={`${t("degree")} ${i + 1}`} placeholder={t("degree")} value={q.degree} maxLength={80} onChange={(e) => setQuals(quals.map((x, j) => (j === i ? { ...x, degree: e.target.value } : x)))} data-testid={`onb-qual-degree-${i}`} />
                    <input className={INPUT} aria-label={`${t("institution")} ${i + 1}`} placeholder={t("institution")} value={q.institution} maxLength={120} onChange={(e) => setQuals(quals.map((x, j) => (j === i ? { ...x, institution: e.target.value } : x)))} data-testid={`onb-qual-institution-${i}`} />
                    <input className={INPUT} aria-label={`${t("year")} ${i + 1}`} placeholder={t("year")} inputMode="numeric" value={q.year} maxLength={4} onChange={(e) => setQuals(quals.map((x, j) => (j === i ? { ...x, year: e.target.value } : x)))} data-testid={`onb-qual-year-${i}`} />
                  </div>
                ))}
                {quals.length < 5 ? <Button kind="secondary" small onClick={() => setQuals([...quals, { degree: "", institution: "", year: "" }])} testId="onb-qual-add">{t("addQual")}</Button> : null}
              </fieldset>
              {field("years_experience", t("experience"), false, "number")}
              {field("consultation_fee_inr", t("fee"), false, "number")}
              <div className="mb-3.5">
                <label htmlFor="onb-consult" className={LABEL}>{t("consult")}</label>
                <select id="onb-consult" className={INPUT} value={v.consultation_type ?? ""} onChange={set("consultation_type")} data-testid="onb-consultation_type">
                  <option value="">{t("choose")}</option>
                  <option value="in_person">{t("inPerson")}</option>
                  <option value="online">{t("video")}</option>
                  <option value="both">{t("both")}</option>
                </select>
              </div>
              <fieldset className="mb-3.5 grid gap-2 border-0 p-0" data-testid="onb-availability">
                <legend className={LABEL}>{t("availability")}</legend>
                {slots.map((s, i) => (
                  <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_9.5rem_9.5rem]" data-testid={`onb-slot-${i}`}>
                    <select className={`${INPUT} col-span-2 sm:col-span-1`} aria-label={`${t("day")} ${i + 1}`} value={s.day} onChange={(e) => setSlots(slots.map((x, j) => (j === i ? { ...x, day: e.target.value } : x)))} data-testid={`onb-slot-day-${i}`}>
                      {DAYS.map((d) => <option key={d} value={d}>{t(d)}</option>)}
                    </select>
                    <input className={INPUT} type="time" aria-label={`${t("from")} ${i + 1}`} value={s.start} onChange={(e) => setSlots(slots.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))} data-testid={`onb-slot-start-${i}`} />
                    <input className={INPUT} type="time" aria-label={`${t("to")} ${i + 1}`} value={s.end} onChange={(e) => setSlots(slots.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))} data-testid={`onb-slot-end-${i}`} />
                  </div>
                ))}
                {slots.length < 14 ? <Button kind="secondary" small onClick={() => setSlots([...slots, { day: "tue", start: "09:00", end: "13:00" }])} testId="onb-slot-add">{t("addTime")}</Button> : null}
              </fieldset>
              {field("languages", t("languages"), true)}
              {field("practice_name", t("practice"), true)}
              {field("city", t("city"))}
              {field("country", t("country"))}
            </>
          ) : (
            <>
              {field("clinic_name", t("clinicName"))}
              {field("contact_person", t("contact"))}
              {field("mobile", t("mobile"), false, "tel")}
              {field("registration_number", t("clinicRegNo"))}
              {field("issuing_authority", t("issuedBy"))}
              {field("address", t("address"))}
              {field("city", t("city"))}
              {field("state", t("state"))}
              {field("postal_code", t("postal"))}
              {field("country", t("country"))}
              {field("services", t("services"))}
              <fieldset className="mb-3.5 grid gap-2 border-0 p-0" data-testid="onb-doctors">
                <legend className={LABEL}>{t("doctors")}</legend>
                {docs.map((d, i) => (
                  <div key={i} className="grid gap-2 md:grid-cols-2">
                    <input className={INPUT} aria-label={`${t("name")} ${i + 1}`} placeholder={t("name")} value={d.name} maxLength={120} onChange={(e) => setDocs(docs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} data-testid={`onb-doc-name-${i}`} />
                    <input className={INPUT} aria-label={`${t("regNumber")} ${i + 1}`} placeholder={t("regNumber")} value={d.registration_number} maxLength={60} onChange={(e) => setDocs(docs.map((x, j) => (j === i ? { ...x, registration_number: e.target.value } : x)))} data-testid={`onb-doc-reg-${i}`} />
                  </div>
                ))}
                {docs.length < 20 ? <Button kind="secondary" small onClick={() => setDocs([...docs, { name: "", registration_number: "" }])} testId="onb-doc-add">{t("addDoctor")}</Button> : null}
              </fieldset>
              <div className="mb-3.5">
                <label htmlFor="onb-message" className={LABEL}>{t("message")}</label>
                <textarea id="onb-message" className={`${INPUT} min-h-20`} maxLength={500} value={v.message ?? ""} onChange={set("message")} data-testid="onb-message" />
              </div>
            </>
          )}
          <Documents api={api} kind={kind} locked={false} lang={lang} />
          <Checkbox checked={terms} onChange={setTerms} testId="onb-terms">{t("terms")}</Checkbox>
          <div className="mt-3 flex flex-wrap gap-2.5">
            <Button kind="secondary" onClick={() => void act("save")} disabled={busy} testId="onb-save">{t("saveLater")}</Button>
            <Button type="submit" disabled={busy} testId="onb-submit">{t("send")}</Button>
          </div>
        </form>
      )}
    </section>
  );
}
