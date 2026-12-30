// M4 Clinic and Admin workspace strings in English, Telugu and Hindi. Telugu and Hindi were written
// with AI help and are NOT reviewed by a translator (the screen says so whenever they are in use).
// Messages from the server (refusal reasons) stay in English for now.
export type Lang = "en" | "te" | "hi";
const S = {
  todayWord: ["Today", "ఈ రోజు", "आज"],
  overview: ["Overview", "అవలోకనం", "सारांश"],
  platformOverview: ["Platform overview", "ప్లాట్‌ఫారమ్ అవలోకనం", "प्लैटफ़ॉर्म का सारांश"],
  frontDesk: ["Today's queue", "ఈ రోజు క్యూ", "आज की कतार"],
  members: ["Staff and invitations", "సిబ్బంది మరియు ఆహ్వానాలు", "स्टाफ़ और निमंत्रण"],
  team: ["Platform team", "ప్లాట్‌ఫారమ్ బృందం", "प्लैटफ़ॉर्म टीम"],
  clinics: ["Clinic details", "క్లినిక్ వివరాలు", "क्लिनिक की जानकारी"],
  features: ["Features on your plan", "మీ ప్లాన్‌లోని ఫీచర్లు", "आपके प्लान की सुविधाएँ"],
  requestChange: ["Request a change", "మార్పు కోరండి", "बदलाव का अनुरोध करें"],
  doctors: ["Doctors", "డాక్టర్లు", "डॉक्टर"],
  schedules: ["Schedules", "షెడ్యూల్‌లు", "समय-सारणी"],
  billing: ["Payments and plan", "చెల్లింపులు మరియు ప్లాన్", "भुगतान और प्लान"],
  analytics: ["Reports", "నివేదికలు", "रिपोर्ट"],
  audit: ["Activity log", "కార్యకలాపాల లాగ్", "गतिविधि लॉग"],
  breakGlass: ["Emergency access", "అత్యవసర యాక్సెస్", "आपातकालीन पहुँच"],
  flags: ["Platform settings", "ప్లాట్‌ఫారమ్ సెట్టింగ్‌లు", "प्लैटफ़ॉर्म सेटिंग"],
  organisations: ["Organisations", "సంస్థలు", "संस्थाएँ"],
  // P4.1 Platform Admin dashboards
  accounts: ["Accounts", "ఖాతాలు", "खाते"],
  applications: ["Applications", "దరఖాస్తులు", "आवेदन"],
  allDoctors: ["All doctors", "అందరు డాక్టర్లు", "सभी डॉक्टर"],
  allOrganisations: ["All organisations", "అన్ని సంస్థలు", "सभी संस्थाएँ"],
  checkIn: ["Check in", "చెక్ ఇన్", "चेक इन"],
  noShow: ["No-show", "రాలేదు", "नहीं आए"],
  cancel: ["Cancel", "రద్దు", "रद्द करें"],
  invite: ["Send invitation", "ఆహ్వానం పంపండి", "निमंत्रण भेजें"],
  suspend: ["Pause access", "యాక్సెస్ ఆపండి", "पहुँच रोकें"],
  reactivate: ["Give access again", "మళ్లీ యాక్సెస్ ఇవ్వండి", "फिर से पहुँच दें"],
  save: ["Save", "సేవ్ చేయండి", "सहेजें"],
  verify: ["Verify as second reviewer", "రెండవ సమీక్షకుడిగా ధృవీకరించండి", "दूसरे समीक्षक के रूप में सत्यापित करें"],
  sendReview: ["Send for review", "సమీక్షకు పంపండి", "समीक्षा के लिए भेजें"],
  generate: ["Open times for booking", "బుకింగ్ సమయాలు తెరవండి", "बुकिंग के समय खोलें"],
  refund: ["Refund (test mode)", "రీఫండ్ (టెస్ట్ మోడ్)", "रिफ़ंड (टेस्ट मोड)"],
  download: ["Download as a spreadsheet file", "స్ప్రెడ్‌షీట్ ఫైల్‌గా డౌన్‌లోడ్ చేయండి", "स्प्रेडशीट फ़ाइल के रूप में डाउनलोड करें"],
  noPatientData: [
    "You see times, doctors and status. Patient names, reasons and notes stay private.",
    "మీకు సమయాలు, డాక్టర్లు, స్థితి కనిపిస్తాయి. రోగి పేర్లు, కారణాలు, నోట్స్ గోప్యంగా ఉంటాయి.",
    "आपको समय, डॉक्टर और स्थिति दिखती है। मरीज़ के नाम, कारण और नोट्स निजी रहते हैं।",
  ],
  noPatientDataPlatform: [
    "Platform admins see counts and settings. Patient records open only through emergency access.",
    "ప్లాట్‌ఫారమ్ అడ్మిన్‌లు సంఖ్యలు, సెట్టింగ్‌లు మాత్రమే చూస్తారు. రోగి రికార్డులు అత్యవసర యాక్సెస్ ద్వారా మాత్రమే తెరుచుకుంటాయి.",
    "प्लैटफ़ॉर्म एडमिन केवल गिनती और सेटिंग देखते हैं। मरीज़ के रिकॉर्ड केवल आपातकालीन पहुँच से खुलते हैं।",
  ],
  billingOff: ["Billing is not switched on yet. No card or payment details are collected here.", "బిల్లింగ్ ప్రారంభించలేదు. ఇక్కడ కార్డు లేదా చెల్లింపు వివరాలు తీసుకోరు.", "बिलिंग चालू नहीं है। यहाँ कार्ड या भुगतान का कोई विवरण नहीं लिया जाता।"],
  langNote: ["", "తెలుగు పాఠం AI సహాయంతో రాయబడింది, అనువాదకుడు ఇంకా సమీక్షించలేదు.", "हिंदी पाठ AI की मदद से लिखा गया है, अनुवादक ने अभी नहीं जाँचा।"],
} as const;
export type Key = keyof typeof S;
const IDX: Record<Lang, number> = { en: 0, te: 1, hi: 2 };
export function ta(lang: Lang, k: Key): string {
  return S[k][IDX[lang]] || S[k][0];
}
export const ADMIN_KEYS = Object.keys(S) as Key[];
export const ADMIN_RAW = S;

export const ROLE_NAME: Record<string, string> = {
  doctor: "Doctor",
  doctor_assistant: "Doctor's assistant",
  front_desk: "Front desk",
  tenant_admin: "Clinic admin",
  billing_admin: "Billing admin",
  platform_admin: "Platform admin",
  platform_support: "Platform support",
  auditor: "Auditor",
};
export const STATUS_NAME: Record<string, string> = {
  applied: "Applied",
  under_review: "Under review",
  verified: "Verified",
  suspended: "Suspended",
  rejected: "Rejected",
  pending_payment: "Waiting for payment",
  confirmed: "Confirmed",
  checked_in: "Checked in",
  in_progress: "In consultation",
  completed: "Completed",
  cancelled_by_patient: "Cancelled by patient",
  cancelled_by_clinic: "Cancelled by clinic",
  no_show: "No-show",
  refunded: "Refunded",
  captured: "Paid",
  partially_refunded: "Part refunded",
  active: "Active",
  invited: "Invited",
  accepted: "Accepted",
  revoked: "Withdrawn",
  expired: "Expired",
  awaiting_approval: "Waiting for a second admin",
  refused: "Refused by the patient",
  ended: "Ended, to review",
  reviewed: "Reviewed, patient told",
};
export const CHECK_NAME: Record<string, string> = {
  nmr_search: "National Medical Register search",
  imr_search: "Indian Medical Register search",
  smc_certificate: "State Medical Council certificate",
  govt_id: "Government ID",
  degree: "Medical degree",
  telemedicine_course: "Telemedicine course",
  video_interview: "Video interview",
  blacklist_check: "Removed or suspended list check",
};
/** Plain names for plan features and platform settings (the technical key stays for the platform team only). */
/** M7: plain names for the service choices in Platform settings (the technical value stays in small grey text). */
export const SERVICE_NAME: Record<string, string> = {
  mock: "Test mode, nothing is sent",
  resend: "Resend email service",
  demo_hash: "Demo seal",
  esign_sandbox: "E-sign test service",
  esign_live: "E-sign live service",
  dsc: "Digital signature certificate",
  groq: "Cloud AI service (synthetic data only)",
  offline: "Offline, no AI service",
  whatsapp_test: "WhatsApp test",
  whatsapp_live: "WhatsApp live",
  sms_dlt: "SMS",
  razorpay_test: "Razorpay test",
  razorpay_live: "Razorpay live",
  doctor_direct_link: "Doctor's own payment link",
  whisper_groq: "Cloud speech to text",
  whisper_self: "Speech to text on our own server",
  jitsi_link: "Jitsi video link",
  meet: "Google Meet link",
};

export const FEATURE_NAME: Record<string, string> = {
  scribe: "AI Medical Scribe",
  "scribe.enabled": "AI Medical Scribe",
  ai_questions_month: "Ask MedBridge questions each month",
  doctor_seats: "Doctors on the plan",
  "ai.ask.personal": "Personal questions in Ask MedBridge",
  "family.nri": "Help for families living abroad",
  "abdm.enabled": "Health record exchange with other apps",
  "demo.role_switcher": "Demo sign-in switcher",
  "adapter.payment": "Payments",
  "adapter.video": "Video calls",
  "adapter.email": "Email sending",
  "adapter.messaging": "SMS and WhatsApp",
  "adapter.esign": "Document seal",
  "adapter.transcriber": "Speech to text",
  "adapter.llm_personal": "AI for personal questions",
};
/** Settings a clinic can ask the MedBridge team to change (on or off). */
export const REQUESTABLE = ["scribe.enabled", "ai.ask.personal", "family.nri"];
export const PLAN_NAME: Record<string, string> = { doctor_solo: "Solo doctor plan", clinic_std: "Clinic plan", pilot_free: "Free pilot plan", org_ent: "Group plan" };
export const KIND_NAME: Record<string, string> = { clinic: "Clinic", organisation: "Group of clinics", independent_doctor: "Solo practice", platform: "MedBridge platform" };
/** Activity log: what an action code means, in plain words (longest matching prefix wins). */
export const ACTION_NAME: [string, string][] = [
  ["audit.read", "opened the activity log"], ["audit.export", "downloaded the activity log"], ["audit.verify", "checked the log had not been changed"],
  ["analytics.read", "opened Reports"], ["admin.overview", "opened the overview"], ["workspace.admin.open", "opened the admin workspace"], ["workspace.", "opened a workspace"],
  ["member.invite_accept", "accepted an invitation"], ["member.invite_revoke", "withdrew an invitation"], ["member.invite", "sent an invitation"], ["member.status", "changed someone's access"], ["member.", "looked at staff"],
  ["clinic.", "changed clinic details"], ["doctor.verify", "verified a doctor"], ["doctor.check", "recorded a doctor check"], ["doctor.status", "changed a doctor's status"], ["doctor.submit", "sent a doctor for checks"], ["doctor.profile", "updated a doctor's details"], ["doctor.dashboard", "opened Today"], ["doctor.patients", "opened Patients"], ["doctor.", "looked at doctors"],
  ["schedule.generate_slots", "opened times for booking"], ["schedule.exception_add", "added a day off"], ["schedule.exception_remove", "removed a day off"], ["schedule.", "changed schedules"],
  ["appointment.check_in", "checked a patient in"], ["appointment.cancelled_by_patient", "a patient cancelled a visit"], ["appointment.", "changed a visit"],
  ["payment.refund", "refunded a payment"], ["payment.", "looked at payments"], ["plan.", "looked at the plan"],
  ["break_glass.request", "asked for emergency access"], ["break_glass.approve", "approved emergency access"], ["break_glass.end", "ended emergency access"], ["break_glass.review", "reviewed emergency access"], ["break_glass.patient_notified", "told the patient about emergency access"], ["break_glass.read", "read records during emergency access"], ["break_glass.", "looked at emergency access"],
  ["feature.change_requested", "asked for a feature change"], ["feature.", "looked at feature requests"], ["flag.set", "changed a platform setting"], ["flag.clear", "reset a platform setting"], ["flag.", "looked at settings"],
  ["tenant.create", "created an organisation"], ["tenant.status", "changed an organisation's status"], ["tenant.", "looked at organisations"],
  ["note.approve_sign", "signed a note"], ["note.", "worked on a note"], ["rx.approve_sign", "signed a prescription"], ["rx.withdraw", "withdrew a prescription"], ["rx.replace", "started a newer version of a prescription"], ["rx.", "worked on a prescription"], ["encounter.", "worked on a consultation"], ["scribe.", "used the AI Medical Scribe"],
  ["consent.give", "gave consent"], ["consent.withdraw", "withdrew consent"], ["family.", "changed family sharing"], ["grant.revoke", "stopped a doctor's access"], ["report.add", "added a report"], ["medicine.add", "added a medicine"],
  ["patient.read", "opened a patient's record"], ["clinical.read", "opened a patient's record"], ["timeline.read", "opened a patient's timeline"], ["attachment.", "worked on an attachment"],
  ["auth.", "signed in"], ["fhir.export", "downloaded their records"], ["assistant.", "used the medical reference"],
];
export function actionText(code: string): string {
  const hit = ACTION_NAME.filter(([k]) => code === k || code.startsWith(k)).sort((a, b) => b[0].length - a[0].length)[0];
  if (hit) return hit[1];
  const words = code.replace(/[._]+/g, " ").trim();
  return words ? `did "${words}"` : "did something";
}
export const AUDIT_KINDS: [string, string][] = [["", "Any action"], ["member", "Staff and invitations"], ["schedule", "Schedules"], ["appointment", "Visits"], ["doctor", "Doctors"], ["payment", "Payments"], ["clinic", "Clinic details"], ["audit", "Activity log"], ["analytics", "Reports"], ["break_glass", "Emergency access"], ["flag", "Settings"], ["feature", "Feature requests"], ["tenant", "Organisations"]];

export const WEEKDAY = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const MODE_NAME: Record<string, string> = { video: "Video", audio: "Phone call", text: "Chat", in_person: "In clinic" };

/** "Today, Thu 17 Dec" on the clinic's clock (India), for the Home heading (mockup c-home). */
export function adminToday(lang: Lang, now: number = Date.now()): string {
  const loc = lang === "te" ? "te-IN" : lang === "hi" ? "hi-IN" : "en-GB";
  const d = new Date(now).toLocaleDateString(loc, { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" });
  return `${S.todayWord[lang === "te" ? 1 : lang === "hi" ? 2 : 0]}, ${d}`;
}

