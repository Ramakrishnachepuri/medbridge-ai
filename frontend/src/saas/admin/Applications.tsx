// M12: the platform admin's "Applications" (Work with Us doctors and Partner with Us clinics; backend
// applications.py). Drawn only while the server has either form on (GET /auth/options, applications). Each
// pending application shows what the person sent; Approve gives them, in one step on the server, their own
// practice or clinic and the doctor or clinic admin role (a membership for an existing account, else an
// invitation with an email link to create the account), and Reject gives nothing. Either decision needs a fresh
// authenticator code (the step-up sheet asks for it) and is final. Nothing here is automatic.
import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../types";
import type { Lang, T3 } from "../shell/i18n";

export interface ApplicationRow {
  id: string;
  kind: "doctor" | "clinic";
  email: string;
  details: Record<string, unknown>; // M13: onboarding details also hold lists (qualifications, availability, doctors)
  status: "pending" | "approved" | "rejected";
  created_at: string;
}
export interface ApplicationsApi {
  available(): Promise<boolean>;
  list(t: string): Promise<ApplicationRow[]>;
  decide(t: string, id: string, decision: "approve" | "reject", note: string): Promise<{ next: string | null }>;
  /** M13 item 3: the supporting files sent with an application (404 while onboarding is off) and one file. */
  documents?(t: string, id: string): Promise<AppDocument[]>;
  openDocument?(t: string, id: string, docId: string): Promise<Blob>;
}
export interface AppDocument {
  id: string;
  label: string;
  content_type: string;
  bytes: number;
}

const TEXT = Object.freeze({
  title: ["Applications", "దరఖాస్తులు", "आवेदन"],
  intro: [
    "Doctors (Work with Us) and clinics (Partner with Us) who applied. Check the registration and details before you approve. Approving opens their own practice or clinic with the role they asked for; they set up an authenticator before any clinic screen.",
    "దరఖాస్తు చేసిన డాక్టర్లు (మాతో పని చేయండి), క్లినిక్‌లు (మాతో భాగస్వామ్యం). ఆమోదించే ముందు రిజిస్ట్రేషన్, వివరాలు తనిఖీ చేయండి. ఆమోదిస్తే వారు అడిగిన పాత్రతో వారి సొంత ప్రాక్టీస్ లేదా క్లినిక్ తెరుచుకుంటుంది; ఏ క్లినిక్ స్క్రీన్‌కైనా ముందు వారు ఆథెంటికేటర్ సెటప్ చేస్తారు.",
    "आवेदन करने वाले डॉक्टर (हमारे साथ काम करें) और क्लिनिक (हमारे साथ साझेदारी करें)। मंज़ूरी से पहले पंजीकरण और जानकारी जाँचें। मंज़ूरी से उनकी अपनी प्रैक्टिस या क्लिनिक उसी भूमिका के साथ खुलती है जो उन्होंने माँगी; किसी भी क्लिनिक स्क्रीन से पहले वे ऑथेंटिकेटर सेट करते हैं।",
  ],
  none: ["No applications are waiting.", "ఏ దరఖాస్తూ వేచి లేదు.", "कोई आवेदन बाकी नहीं है।"],
  doctor: ["Doctor", "డాక్టర్", "डॉक्टर"],
  clinic: ["Clinic", "క్లినిక్", "क्लिनिक"],
  approve: ["Approve", "ఆమోదించండి", "मंज़ूर करें"],
  reject: ["Reject", "తిరస్కరించండి", "अस्वीकार करें"],
  note: ["Note for the record (optional)", "రికార్డు కోసం గమనిక (ఐచ్ఛికం)", "रिकॉर्ड के लिए नोट (वैकल्पिक)"],
  approved: ["Approved.", "ఆమోదించారు.", "मंज़ूर किया गया।"],
  rejected: ["Rejected. No access was given.", "తిరస్కరించారు. ఏ ప్రవేశమూ ఇవ్వలేదు.", "अस्वीकार किया गया। कोई पहुँच नहीं दी गई।"],
  wayMember: ["The role is on their existing account now.", "పాత్ర ఇప్పుడు వారి ఉన్న ఖాతాలో ఉంది.", "भूमिका अब उनके मौजूदा खाते में है।"],
  wayInvite: ["An invitation waits for their email address.", "వారి ఈమెయిల్ చిరునామాకు ఆహ్వానం వేచి ఉంది.", "उनके ईमेल पते के लिए निमंत्रण इंतज़ार कर रहा है।"],
  emailSent: ["We emailed them how to sign in.", "సైన్ ఇన్ ఎలా చేయాలో వారికి ఈమెయిల్ పంపాము.", "हमने उन्हें साइन इन का तरीका ईमेल किया।"],
  tellThem: [
    "No email could be sent: ask them to open MedBridge, choose Sign in with this email address, and accept the invitation.",
    "ఈమెయిల్ పంపలేకపోయాం: MedBridge తెరిచి, ఈ ఈమెయిల్‌తో సైన్ ఇన్ చేసి, ఆహ్వానాన్ని అంగీకరించమని వారికి చెప్పండి.",
    "ईमेल नहीं भेजा जा सका: उनसे कहें कि MedBridge खोलें, इस ईमेल से साइन इन करें और निमंत्रण स्वीकार करें।",
  ],
  modeOnline: ["Video", "వీడియో", "वीडियो"],
  modeInPerson: ["In person", "నేరుగా", "आमने-सामने"],
  modeBoth: ["In person and video", "నేరుగా మరియు వీడియో", "आमने-सामने और वीडियो"],
  docs: ["Supporting documents", "సహాయక పత్రాలు", "सहायक दस्तावेज़"],
  docsNone: ["No files were sent.", "ఏ ఫైళ్లూ పంపలేదు.", "कोई फ़ाइल नहीं भेजी गई।"],
  docOpen: ["Open", "తెరవండి", "खोलें"],
  lbl_registration_certificate: ["Registration certificate", "రిజిస్ట్రేషన్ సర్టిఫికెట్", "पंजीकरण प्रमाणपत्र"],
  lbl_degree_certificate: ["Degree certificate", "డిగ్రీ సర్టిఫికెట్", "डिग्री प्रमाणपत्र"],
  lbl_identity_proof: ["Proof of identity", "గుర్తింపు పత్రం", "पहचान का प्रमाण"],
  lbl_clinic_licence: ["Clinic licence", "క్లినిక్ లైసెన్స్", "क्लिनिक लाइसेंस"],
  lbl_other: ["Other", "ఇతరం", "अन्य"],
  failed: ["Something did not work. Please try again.", "ఏదో పని చేయలేదు. దయచేసి మళ్ళీ ప్రయత్నించండి.", "कुछ काम नहीं किया। कृपया फिर से कोशिश करें।"],
} satisfies Record<string, T3>);
type K = keyof typeof TEXT;
const tx = (lang: Lang, k: K) => TEXT[k][lang === "te" ? 1 : lang === "hi" ? 2 : 0];

/** M13 item 3: the files an applicant sent, listed on request; each opens in a new tab (audited on the server). */
function AppDocs({ api, t, id, lang }: { api: ApplicationsApi; t: string; id: string; lang: Lang }) {
  const [docs, setDocs] = useState<AppDocument[] | null>(null);
  const [err, setErr] = useState(false);
  if (!api.documents) return null;
  const load = () => api.documents!(t, id).then(setDocs, () => setErr(true));
  const open = async (d: AppDocument) => {
    try {
      const url = URL.createObjectURL(await api.openDocument!(t, id, d.id));
      window.open(url, "_blank", "noopener");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setErr(true);
    }
  };
  const lbl = (l: string) => (`lbl_${l}` in TEXT ? tx(lang, `lbl_${l}` as K) : l);
  return (
    <div className="grid gap-1.5" data-testid={`application-docs-${id}`}>
      {docs === null ? (
        <button type="button" className="min-h-11 justify-self-start rounded-[10px] border border-[#800020] px-3 text-[15px] font-semibold text-[#800020]" onClick={() => void load()} data-testid={`application-docs-show-${id}`}>{tx(lang, "docs")}</button>
      ) : docs.length === 0 ? (
        <p className="m-0 text-[14.5px] text-[#5c5458]">{tx(lang, "docsNone")}</p>
      ) : (
        <ul className="m-0 grid list-none gap-1 p-0">
          {docs.map((d, i) => (
            <li key={d.id} className="flex items-center justify-between gap-2 text-[14.5px]">
              <span>{lbl(d.label)} ({d.content_type === "application/pdf" ? "PDF" : d.content_type === "image/png" ? "PNG" : "JPEG"}, {Math.max(1, Math.round(d.bytes / 1024))} KB)</span>
              {api.openDocument ? <button type="button" className="min-h-11 rounded-[10px] border border-[#800020] px-3 font-semibold text-[#800020]" onClick={() => void open(d)} data-testid={`application-doc-open-${id}-${i}`}>{tx(lang, "docOpen")}</button> : null}
            </li>
          ))}
        </ul>
      )}
      {err ? <p className="m-0 text-[14.5px] text-[#b3261e]" role="alert">{tx(lang, "failed")}</p> : null}
    </div>
  );
}

/** What the admin reads after an approval (the server's "next"). */
export function approvalWords(lang: Lang, next: string | null): string {
  if (!next) return tx(lang, "approved");
  const way = tx(lang, next.startsWith("membership_active") ? "wayMember" : "wayInvite");
  return `${tx(lang, "approved")} ${way} ${tx(lang, next.endsWith("_email_sent") ? "emailSent" : "tellThem")}`;
}

const LABELS: Record<string, string> = {
  full_name: "Name", mobile: "Mobile", qualification: "Qualification", specialization: "Specialization", council: "Council", registration_number: "Registration number",
  years_experience: "Years of experience", practice_name: "Clinic or hospital", city: "City", country: "Country", consultation_type: "Consultation",
  clinic_name: "Clinic", contact_person: "Contact person", address: "Address", doctors_count: "Doctors", message: "Message",
  // M13 onboarding workspace details (lists and numbers the M12 form did not send)
  qualifications: "Qualifications", consultation_fee_inr: "Consultation fee (INR)", availability: "Availability", languages: "Languages",
  issuing_authority: "Registration issued by", state: "State", postal_code: "Postal code", services: "Services", doctors: "Doctors at the clinic",
};

/** M13 demo finding (2026-12-23): onboarding details hold lists of objects (qualifications, availability, doctors),
 *  which read "[object Object]" before. Each becomes words; an empty list or the flat copy of the list is hidden. */
export function shownDetails(details: Record<string, unknown>): [string, unknown][] {
  const quals = Array.isArray(details.qualifications) && details.qualifications.length > 0;
  return Object.entries(details).filter(([k, v]) => v !== "" && v !== null && v !== undefined && !(Array.isArray(v) && v.length === 0) && !(k === "qualification" && quals));
}
const str = (x: unknown) => (x === null || x === undefined ? "" : String(x)).trim();
function itemText(key: string, x: unknown): string {
  if (x === null || typeof x !== "object") return str(x);
  const o = x as Record<string, unknown>;
  if (key === "availability") return `${str(o.day).slice(0, 1).toUpperCase()}${str(o.day).slice(1)} ${str(o.start)} to ${str(o.end)}`.trim();
  if (key === "qualifications") return [o.degree, o.institution, o.year].map(str).filter(Boolean).join(", ");
  if (key === "doctors") return o.registration_number ? `${str(o.name)} (${str(o.registration_number)})` : str(o.name);
  return Object.entries(o).map(([k, v]) => `${k}: ${str(v)}`).join(", ");
}

/** M12 follow-up (demo b): a detail as a person reads it; the stored consultation_type codes get words. */
export function detailText(lang: Lang, key: string, value: unknown): string {
  if (key === "consultation_type") {
    if (value === "online") return tx(lang, "modeOnline");
    if (value === "in_person") return tx(lang, "modeInPerson");
    if (value === "both") return tx(lang, "modeBoth");
  }
  if (Array.isArray(value)) return value.map((x) => itemText(key, x)).filter(Boolean).join(key === "availability" || key === "qualifications" || key === "doctors" ? "; " : ", ");
  if (value !== null && typeof value === "object") return itemText(key, value);
  return String(value);
}

export function Applications({ api, t, lang }: { api: ApplicationsApi; t: string; lang: Lang }) {
  const [rows, setRows] = useState<ApplicationRow[] | null>(null);
  const [note, setNote] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => api.list(t).then(setRows, () => setErr(tx(lang, "failed"))), [api, t, lang]);
  useEffect(() => void load(), [load]);
  const decide = async (r: ApplicationRow, d: "approve" | "reject") => {
    setBusy(r.id);
    setErr(null);
    setMsg(null);
    try {
      const out = await api.decide(t, r.id, d, note[r.id] ?? "");
      setMsg(d === "approve" ? approvalWords(lang, out.next) : tx(lang, "rejected"));
      await load();
    } catch (x) {
      setErr(x instanceof ApiError && x.message ? x.message : tx(lang, "failed"));
    } finally {
      setBusy(null);
    }
  };
  const btn = "inline-flex min-h-11 items-center justify-center rounded-[12px] px-4 text-[15px] font-semibold disabled:opacity-60";
  return (
    <section className="grid gap-3 rounded-[14px] border border-[#e4dfe1] bg-white p-4" aria-labelledby="apps-title" data-testid="applications">
      <h3 id="apps-title" className="m-0 text-[17px] font-bold text-[#800020]">{tx(lang, "title")}</h3>
      <p className="m-0 text-[15px] text-[#1f1f22]">{tx(lang, "intro")}</p>
      {msg ? <p className="m-0 text-[15px]" role="status" data-testid="applications-done">{msg}</p> : null}
      {err ? <p className="m-0 text-[15px] text-[#b3261e]" role="alert" data-testid="applications-error">{err}</p> : null}
      {rows && rows.length === 0 ? <p className="m-0 text-[15px] text-[#5c5458]" data-testid="applications-none">{tx(lang, "none")}</p> : null}
      <ul className="m-0 grid list-none gap-3 p-0">
        {(rows ?? []).map((r) => (
          <li key={r.id} className="grid gap-2 rounded-[12px] border border-[#e4dfe1] p-3" data-testid={`application-${r.id}`}>
            <p className="m-0 text-[16px] font-bold">{tx(lang, r.kind)}: {String(r.details.full_name ?? r.details.clinic_name ?? "")}</p>
            <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[14.5px]">
              <dt className="font-semibold">Email</dt>
              <dd className="m-0 break-all">{r.email}</dd>
              {shownDetails(r.details).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="font-semibold">{LABELS[k] ?? k}</dt>
                  <dd className="m-0 break-words">{detailText(lang, k, v)}</dd>
                </div>
              ))}
            </dl>
            <AppDocs api={api} t={t} id={r.id} lang={lang} />
            <label className="grid gap-1 text-[14.5px] font-semibold">
              {tx(lang, "note")}
              <input className="min-h-11 rounded-[10px] border border-[#cfc6c9] px-3 text-[16px]" maxLength={500} value={note[r.id] ?? ""} onChange={(e) => setNote({ ...note, [r.id]: e.target.value })} data-testid={`application-note-${r.id}`} />
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={`${btn} bg-[#800020] text-white`} disabled={busy !== null} onClick={() => void decide(r, "approve")} data-testid={`application-approve-${r.id}`}>{tx(lang, "approve")}</button>
              <button type="button" className={`${btn} border border-[#800020] text-[#800020]`} disabled={busy !== null} onClick={() => void decide(r, "reject")} data-testid={`application-reject-${r.id}`}>{tx(lang, "reject")}</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
