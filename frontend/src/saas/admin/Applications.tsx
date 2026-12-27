// M12: the platform admin's "Applications" (Work with Us doctors and Partner with Us clinics; backend
// applications.py). Drawn only while the server has either form on (GET /auth/options, applications). Each
// pending application shows what the person sent; Approve gives them, in one step on the server, their own
// practice or clinic and the doctor or clinic admin role (a membership for an existing account, else an
// invitation with an email link to create the account), and Reject gives nothing. Either decision needs a fresh
// authenticator code (the step-up sheet asks for it) and is final. Nothing here is automatic.
import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../types";
import { StepUpDialog } from "../clinical/DoctorClinical";
import type { ClinicalApi } from "../clinical/types";
import type { Lang, T3 } from "../shell/i18n";

export interface ApplicationRow {
  id: string;
  kind: "doctor" | "clinic";
  email: string;
  details: Record<string, unknown>; // M13: onboarding details also hold lists (qualifications, availability, doctors)
  status: "pending" | "approved" | "rejected";
  created_at: string;
  first_approval?: { at: string; by_me: boolean } | null; // M15 (0056): clinic first approval
}
/** M15: a pilot account or an M14 test-window patient (platform admin view). */
export interface PilotRow {
  id: string;
  email: string;
  display_name: string;
  status: string;
  kind: string;
  notice_current: boolean;
  revoked_at: string | null;
  /** Open pilot (2026-12-27): how the account joined, when, and its last sign-in (older servers send none). */
  joined?: "open_google" | "open_email" | "allowlist_google" | "allowlist_email" | "test_window";
  created_at?: string | null;
  last_sign_in?: string | null;
}
/** Open pilot: the limits as the server counts them (patients and applicants together; the India day). */
export interface OpenPilotSummary {
  on: boolean;
  flag: boolean;
  total: number;
  max: number;
  today: number;
  daily_max: number;
  ends_at: string | null;
  day_zone: string;
}
/** Every email MedBridge sent today and this month (UTC days), and what the pilot budget leaves. */
export interface EmailUsage {
  budget: boolean;
  today: number;
  month: number;
  daily_budget?: number;
  shared_left?: number;
  reserve_left?: number;
  monthly_guard?: number;
  daily_cap?: number;
  monthly_cap: number;
}
export type PilotListAnswer = PilotRow[] | { items: PilotRow[]; open_pilot?: OpenPilotSummary; email?: EmailUsage | null };
export interface ApplicationsApi {
  available(): Promise<boolean>;
  list(t: string): Promise<ApplicationRow[]>;
  decide(t: string, id: string, decision: "approve" | "reject", note: string): Promise<{ next: string | null }>;
  /** M13 item 3: the supporting files sent with an application (404 while onboarding is off) and one file. */
  documents?(t: string, id: string): Promise<AppDocument[]>;
  openDocument?(t: string, id: string, docId: string): Promise<Blob>;
  pilotList?(t: string): Promise<PilotListAnswer>;
  pilotRevoke?(t: string, id: string): Promise<{ ok: boolean }>;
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
  firstByMe: ["You gave the first approval. A different platform admin gives the second.", "మీరు మొదటి ఆమోదం ఇచ్చారు. రెండవది వేరే ప్లాట్‌ఫామ్ అడ్మిన్ ఇస్తారు.", "पहली मंज़ूरी आपने दी है। दूसरी मंज़ूरी कोई दूसरा प्लेटफ़ॉर्म एडमिन देगा।"],
  firstByOther: ["Another platform admin gave the first approval. Your approval completes it.", "వేరే ప్లాట్‌ఫామ్ అడ్మిన్ మొదటి ఆమోదం ఇచ్చారు. మీ ఆమోదంతో పూర్తవుతుంది.", "किसी दूसरे प्लेटफ़ॉर्म एडमिन ने पहली मंज़ूरी दी है। आपकी मंज़ूरी से यह पूरा होगा।"],
  pilotTitle: ["Pilot accounts", "పైలట్ ఖాతాలు", "पायलट खाते"],
  pilotRevoke: ["Revoke", "రద్దు చేయండి", "रद्द करें"],
  pilotLoadFailed: ["Pilot accounts could not be loaded. Please open this page again.", "పైలట్ ఖాతాలను చూపలేకపోయాము. దయచేసి ఈ పేజీని మళ్ళీ తెరవండి.", "पायलट खाते नहीं दिखा सके। कृपया यह पेज फिर से खोलें।"],
  pilotRevoked: ["Revoked. This account can no longer sign in.", "రద్దు చేశారు. ఈ ఖాతా ఇకపై సైన్ ఇన్ చేయలేదు.", "रद्द कर दिया। यह खाता अब साइन इन नहीं कर सकता।"],
  pilotNoticeOk: ["Notice accepted", "నోటీసు అంగీకరించారు", "सूचना स्वीकार की"],
  pilotNoticeWaiting: ["Notice not accepted yet", "నోటీసు ఇంకా అంగీకరించలేదు", "सूचना अभी स्वीकार नहीं की"],
  pilotTest: ["Test account", "పరీక్ష ఖాతా", "परीक्षण खाता"],
  // Open pilot (2026-12-27): how each account joined, its dates and the limits. TE and HI wait for a human review.
  joinedOpenGoogle: ["Open sign-up with Google", "Google ద్వారా ఓపెన్ సైన్ అప్", "Google से ओपन साइन अप"],
  joinedOpenEmail: ["Open sign-up with email", "ఈమెయిల్ ద్వారా ఓపెన్ సైన్ అప్", "ईमेल से ओपन साइन अप"],
  joinedListGoogle: ["Pilot list, with Google", "పైలట్ జాబితా, Google ద్వారా", "पायलट सूची, Google से"],
  joinedListEmail: ["Pilot list, with email", "పైలట్ జాబితా, ఈమెయిల్ ద్వారా", "पायलट सूची, ईमेल से"],
  kindPatient: ["Patient", "రోగి", "मरीज़"],
  kindApplicant: ["Doctor or clinic applicant (no role yet)", "డాక్టర్ లేదా క్లినిక్ దరఖాస్తుదారు (ఇంకా పాత్ర లేదు)", "डॉक्टर या क्लिनिक आवेदक (अभी कोई भूमिका नहीं)"],
  kindStaff: ["Invited staff", "ఆహ్వానించిన సిబ్బంది", "आमंत्रित स्टाफ़"],
  registered: ["Registered {d}", "నమోదు {d}", "पंजीकरण {d}"],
  lastSignIn: ["Last sign-in {d}", "చివరి సైన్ ఇన్ {d}", "आख़िरी साइन इन {d}"],
  neverSignedIn: ["No sign-in yet", "ఇంకా సైన్ ఇన్ కాలేదు", "अभी तक साइन इन नहीं"],
  statusActive: ["Active", "యాక్టివ్", "सक्रिय"],
  statusSuspended: ["Suspended", "నిలిపివేశారు", "निलंबित"],
  openSummary: [
    "Open sign-ups: {total} of {max} in total, {today} of {daily} today (India day). Open sign-up ends {end}.",
    "ఓపెన్ సైన్ అప్‌లు: మొత్తం {max} లో {total}, ఈ రోజు {daily} లో {today} (భారత రోజు). ఓపెన్ సైన్ అప్ {end} న ముగుస్తుంది.",
    "ओपन साइन अप: कुल {max} में से {total}, आज {daily} में से {today} (भारतीय दिन)। ओपन साइन अप {end} को खत्म होगा।",
  ],
  emailBudget: [
    "Emails today (UTC): {today} of {budget}, {shared} left for everyone and {reserve} kept for staff sign-in codes. This month: {month} of {guard}.",
    "ఈ రోజు ఈమెయిల్స్ (UTC): {budget} లో {today}, అందరికీ {shared} మిగిలి ఉన్నాయి, సిబ్బంది సైన్ ఇన్ కోడ్‌ల కోసం {reserve} ఉంచాము. ఈ నెల: {guard} లో {month}.",
    "आज के ईमेल (UTC): {budget} में से {today}, सबके लिए {shared} बाकी और स्टाफ़ साइन इन कोड के लिए {reserve} रखे हैं। इस महीने: {guard} में से {month}।",
  ],
  emailPlain: ["Emails today (UTC): {today} of {cap}. This month: {month} of {mcap}.", "ఈ రోజు ఈమెయిల్స్ (UTC): {cap} లో {today}. ఈ నెల: {mcap} లో {month}.", "आज के ईमेल (UTC): {cap} में से {today}। इस महीने: {mcap} में से {month}।"],
  openOff: ["Open sign-up is off.", "ఓపెన్ సైన్ అప్ ఆపివేయబడింది.", "ओपन साइन अप बंद है।"],
  // M15 (0056): a clinic needs two different platform admins
  firstApproved: [
    "First approval recorded. A different platform admin must approve this clinic too.",
    "మొదటి ఆమోదం నమోదైంది. ఈ క్లినిక్‌ను వేరే ప్లాట్‌ఫామ్ అడ్మిన్ కూడా ఆమోదించాలి.",
    "पहली मंज़ूरी दर्ज हो गई। इस क्लिनिक को किसी दूसरे प्लेटफ़ॉर्म एडमिन को भी मंज़ूर करना होगा।",
  ],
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
const tx = (lang: Lang, k: K, v?: Record<string, string>) => {
  const s = TEXT[k][lang === "te" ? 1 : lang === "hi" ? 2 : 0];
  return v ? s.replace(/\{(\w+)\}/g, (m, n: string) => v[n] ?? m) : s;
};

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
  if (next === "second_admin_needed") return tx(lang, "firstApproved");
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
            {r.first_approval ? <p className="m-0 text-[14.5px] font-semibold" data-testid={`application-first-${r.id}`}>{tx(lang, r.first_approval.by_me ? "firstByMe" : "firstByOther")}</p> : null}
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

/** M15: the platform admin's list of pilot accounts (and M14 test-window patients) with Revoke. */
/** An absolute date and time in India time (the pilot's zone), for example "2026-12-27 19:40 IST". */
export function istStamp(iso: string | null | undefined, withTime = true): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return withTime ? `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute} IST` : `${p.year}-${p.month}-${p.day}`;
}

const JOINED: Record<string, K> = { open_google: "joinedOpenGoogle", open_email: "joinedOpenEmail", allowlist_google: "joinedListGoogle", allowlist_email: "joinedListEmail", test_window: "pilotTest" };
const KIND: Record<string, K> = { patient: "kindPatient", applicant: "kindApplicant", staff: "kindStaff" };

export function PilotAccounts({ api, t, lang, stepApi }: { api: ApplicationsApi; t: string; lang: Lang; stepApi?: Pick<ClinicalApi, "stepUp" | "stepUpHint"> }) {
  const [rows, setRows] = useState<PilotRow[] | null>(null);
  const [summary, setSummary] = useState<OpenPilotSummary | null>(null);
  const [mail, setMail] = useState<EmailUsage | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // M17 UAT-06: a Revoke the server refuses with step_up_required opens the authenticator code dialog (the
  // same StepUpDialog the admin useAction opens) and runs once more after a valid code; Cancel leaves the row.
  const [confirm, setConfirm] = useState<PilotRow | null>(null);
  const load = useCallback(
    () =>
      api.pilotList
        ? api.pilotList(t).then(
            (r) => (setRows(Array.isArray(r) ? r : r.items), setSummary(Array.isArray(r) ? null : (r.open_pilot ?? null)), setMail(Array.isArray(r) ? null : (r.email ?? null)), setLoadErr(false)),
            () => (setRows(null), setLoadErr(true)),
          )
        : Promise.resolve(),
    [api, t],
  );
  useEffect(() => void load(), [load]);
  // M17 UAT-06: a list that fails to load says so (an empty list outside a pilot still shows nothing)
  if (api.pilotList && loadErr)
    return (
      <section className="grid gap-3 rounded-[14px] border border-[#e4dfe1] bg-white p-4" aria-labelledby="pilot-title" data-testid="pilot-accounts">
        <h3 id="pilot-title" className="m-0 text-[17px] font-bold text-[#800020]">{tx(lang, "pilotTitle")}</h3>
        <p className="m-0 text-[15px] text-[#b3261e]" role="alert" data-testid="pilot-load-error">{tx(lang, "pilotLoadFailed")}</p>
      </section>
    );
  const showSummary = !!summary && (summary.flag || summary.total > 0);
  if (!api.pilotList || rows === null || (rows.length === 0 && !showSummary)) return null; // nothing to show outside a pilot
  const revoke = async (r: PilotRow) => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await api.pilotRevoke?.(t, r.id);
      setMsg(tx(lang, "pilotRevoked"));
      await load();
    } catch (x) {
      if (x instanceof ApiError && x.code === "step_up_required" && stepApi) setConfirm(r);
      else setErr(x instanceof ApiError && x.message ? x.message : tx(lang, "failed"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="grid gap-3 rounded-[14px] border border-[#e4dfe1] bg-white p-4" aria-labelledby="pilot-title" data-testid="pilot-accounts">
      <h3 id="pilot-title" className="m-0 text-[17px] font-bold text-[#800020]">{tx(lang, "pilotTitle")}</h3>
      {showSummary && summary ? (
        <p className="m-0 rounded-[12px] bg-[#faf3f5] p-3 text-[15px]" data-testid="pilot-open-summary" data-on={summary.on ? "1" : "0"}>
          {summary.on
            ? tx(lang, "openSummary", { total: String(summary.total), max: String(summary.max), today: String(summary.today), daily: String(summary.daily_max), end: istStamp(summary.ends_at) })
            : `${tx(lang, "openOff")} ${tx(lang, "openSummary", { total: String(summary.total), max: String(summary.max), today: String(summary.today), daily: String(summary.daily_max), end: istStamp(summary.ends_at) })}`}
        </p>
      ) : null}
      {mail && (showSummary || mail.budget) ? (
        <p className="m-0 rounded-[12px] bg-[#faf3f5] p-3 text-[15px]" data-testid="pilot-email-usage">
          {mail.budget
            ? tx(lang, "emailBudget", { today: String(mail.today), budget: String(mail.daily_budget ?? 0), shared: String(mail.shared_left ?? 0), reserve: String(mail.reserve_left ?? 0), month: String(mail.month), guard: String(mail.monthly_guard ?? 0) })
            : tx(lang, "emailPlain", { today: String(mail.today), cap: String(mail.daily_cap ?? 0), month: String(mail.month), mcap: String(mail.monthly_cap) })}
        </p>
      ) : null}
      {msg ? <p className="m-0 text-[15px]" role="status">{msg}</p> : null}
      {err ? <p className="m-0 text-[15px] text-[#b3261e]" role="alert">{err}</p> : null}
      <ul className="m-0 grid list-none gap-2 p-0">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[#e4dfe1] p-3" data-testid={`pilot-${r.id}`}>
            <span className="grid text-[14.5px]">
              <strong className="break-all">{r.email}</strong>
              {r.display_name ? <span>{r.display_name}</span> : null}
              {r.joined ? (
                <span data-testid={`pilot-joined-${r.id}`} data-joined={r.joined}>
                  {tx(lang, JOINED[r.joined] ?? "pilotTest")}
                  {KIND[r.kind] ? ` · ${tx(lang, KIND[r.kind])}` : ""}
                </span>
              ) : null}
              {r.joined ? (
                <span className="text-[#5f6166]" data-testid={`pilot-dates-${r.id}`}>
                  {r.created_at ? tx(lang, "registered", { d: istStamp(r.created_at) }) : ""}
                  {" · "}
                  {r.last_sign_in ? tx(lang, "lastSignIn", { d: istStamp(r.last_sign_in) }) : tx(lang, "neverSignedIn")}
                </span>
              ) : null}
              <span data-testid={`pilot-state-${r.id}`}>
                {r.kind === "test_window" ? tx(lang, "pilotTest") : tx(lang, r.notice_current ? "pilotNoticeOk" : "pilotNoticeWaiting")} ·{" "}
                {r.status === "active" ? tx(lang, "statusActive") : r.status === "suspended" ? tx(lang, "statusSuspended") : r.status}
              </span>
            </span>
            {r.status === "active" ? (
              <button type="button" className="inline-flex min-h-11 items-center justify-center rounded-[12px] border border-[#800020] px-4 text-[15px] font-semibold text-[#800020] disabled:opacity-60" disabled={busy} onClick={() => void revoke(r)} data-testid={`pilot-revoke-${r.id}`}>
                {tx(lang, "pilotRevoke")}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {confirm && stepApi ? (
        <StepUpDialog
          lang={lang}
          api={stepApi}
          onCancel={() => setConfirm(null)}
          onDone={() => {
            const r = confirm;
            setConfirm(null);
            void revoke(r);
          }}
        />
      ) : null}
    </section>
  );
}
