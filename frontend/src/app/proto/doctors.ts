// Doctor directory for the private v2 prototype. Only these six draft profiles are listed, with
// exactly the facts the owner gave. Nothing else is filled in: no fees, ratings, cities, hospitals,
// clinic addresses, registration numbers or photos. A missing fact is shown as "Not provided yet".
// Every profile is a DRAFT, pending verification and the doctor's consent.

export type Mode = "video" | "clinic";
export type DraftDoctor = {
  id: string;
  name: string;
  /** Qualifications exactly as given. */
  qualifications: string;
  /** Designation, only when given. */
  title?: string;
  /** Years of experience, only when given. */
  years?: number;
  /** Languages, only when given. */
  languages?: string[];
  /** Filter category derived only from the given qualification (not a separate claim). */
  specialty: string;
};

/** Filter categories, each taken only from a given qualification or designation. */
export const SPECIALTIES = ["Pediatrics", "Diabetes", "Internal Medicine", "General (MBBS)", "Emergency Medicine", "Neurosurgery"];

/** All six doctors speak these three languages (as given). */
const TE_HI_EN = ["Telugu", "Hindi", "English"];

export const DOCTORS: DraftDoctor[] = [
  { id: "d-shiva-prasad", name: "Dr. Shiva Prasad", qualifications: "MBBS, MD (Pediatrics)", title: "Senior Consultant – Pediatrics", years: 20, languages: TE_HI_EN, specialty: "Pediatrics" },
  { id: "d-soujanya", name: "Dr. Soujanya", qualifications: "MBBS (Osmania), Fellowship in Diabetes", years: 20, languages: TE_HI_EN, specialty: "Diabetes" },
  { id: "d-pranathi", name: "Dr. Pranathi", qualifications: "MBBS, DNB (Internal Medicine)", languages: TE_HI_EN, specialty: "Internal Medicine" },
  { id: "d-shathragna", name: "Dr. Shathragna", qualifications: "MBBS", languages: TE_HI_EN, specialty: "General (MBBS)" },
  { id: "d-anudeep", name: "Dr. Anudeep", qualifications: "MBBS", title: "Emergency Medicine", languages: TE_HI_EN, specialty: "Emergency Medicine" },
  { id: "d-karthik", name: "Dr. Karthik", qualifications: "MBBS, MCh", title: "Neurosurgeon", languages: TE_HI_EN, specialty: "Neurosurgery" },
];

/** Languages offered in the filter: only the ones given for a doctor. */
export const LANGUAGES = [...new Set(DOCTORS.flatMap((d) => d.languages ?? []))];

/** Consult types the prototype flow offers for every draft profile (a simulated option, not confirmed by the doctor). */
export const MODES: Mode[] = ["video", "clinic"];

/** Placeholder amount used only by the test checkout. It is NOT any doctor's fee. */
export const TEST_AMOUNT_INR = 500;
export const NOT_PROVIDED = "Not provided yet";
export const DRAFT_BADGE = "Draft profile: details pending verification and consent";

/** Cities a family member can be marked as living in (Family Connect / Global). Not doctor data. */
export const CITIES = ["Hyderabad", "Vijayawada", "Visakhapatnam", "Bengaluru", "Chennai", "Delhi"];

export const doctorById = (id: string) => DOCTORS.find((d) => d.id === id);

/** India Standard Time: all doctor slots are in IST. */
export const IST = "Asia/Kolkata";
/** Illustrative fixed conversion for the INR/USD toggle. Not a live exchange rate. */
export const USD_PER_INR = 1 / 84;
export const money = (inr: number, cur: "INR" | "USD") => (cur === "INR" ? `₹${inr.toLocaleString("en-IN")}` : `US$${(inr * USD_PER_INR).toFixed(2)}`);

export const TIMES = ["10:00", "10:30", "11:00", "11:30", "12:00", "17:00", "17:30", "18:00", "18:30"];

/** Today's date in IST as YYYY-MM-DD. */
export function istToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: IST, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}
/** The next `n` days after today (IST), skipping Sundays (clinics closed in the demo). */
export function slotDays(n = 7, now = new Date()): string[] {
  const out: string[] = [];
  let i = 1;
  while (out.length < n) {
    const d = addDays(istToday(now), i++);
    if (new Date(`${d}T00:00:00Z`).getUTCDay() !== 0) out.push(d);
  }
  return out;
}
/** Deterministic "already booked by someone else" slots, so the calendar looks realistic. */
export function preBooked(doctorId: string, date: string, time: string): boolean {
  let h = 0;
  for (const c of `${doctorId}|${date}|${time}`) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 4 === 0 && time !== "10:00";
}
/** UTC instant of an IST wall-clock slot (IST is UTC+5:30 all year). */
export function slotInstant(date: string, time: string): Date {
  return new Date(`${date}T${time}:00+05:30`);
}
export function fmtIn(d: Date, tz: string, withDate = true): string {
  try {
    const main = new Intl.DateTimeFormat("en-IN", { timeZone: tz, ...(withDate ? { weekday: "short", day: "numeric", month: "short" } : {}), hour: "numeric", minute: "2-digit" }).format(d);
    // zone abbreviation the way people abroad read it (CST, EST, GMT, IST); en-IN would print "GMT-6"
    const zone = tz === IST ? "IST" : new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(d).find((p) => p.type === "timeZoneName")?.value ?? tz;
    return `${main} ${zone}`;
  } catch {
    return d.toISOString();
  }
}
export function fmtDay(iso: string): { wd: string; day: string; mon: string } {
  const d = new Date(`${iso}T00:00:00Z`);
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", ...o }).format(d);
  return { wd: f({ weekday: "short" }), day: f({ day: "numeric" }), mon: f({ month: "short" }) };
}
export const VIEWER_ZONES = [
  { id: "Asia/Kolkata", label: "India (IST)" },
  { id: "America/Chicago", label: "US Central" },
  { id: "America/New_York", label: "US Eastern" },
  { id: "America/Los_Angeles", label: "US Pacific" },
  { id: "Europe/London", label: "UK" },
  { id: "Asia/Dubai", label: "UAE" },
  { id: "Australia/Sydney", label: "Australia (Sydney)" },
];
export function localZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
  } catch {
    return "Asia/Kolkata";
  }
}
