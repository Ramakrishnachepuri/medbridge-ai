// Synthetic doctors for the v2 prototype. Every doctor, clinic and address here is FICTIONAL,
// made up for the demo. None of them is a real person or a real practice.

export type Mode = "video" | "clinic";
export type SyntheticDoctor = {
  id: string;
  name: string;
  specialty: string;
  languages: string[];
  city: string;
  fee: number; // INR
  years: number;
  modes: Mode[];
  clinic: string;
  address: string;
  rating: number;
  /** Doctors added "pending" show only after the Admin dashboard verifies them. */
  initialVerification: "verified" | "pending";
  regNo: string;
};

export const SPECIALTIES = ["General Physician", "Cardiologist", "Endocrinologist", "Pediatrician", "Dermatologist", "Gynecologist", "Orthopedic", "Psychiatrist"];
export const LANGUAGES = ["English", "Telugu", "Hindi", "Tamil", "Kannada"];
export const CITIES = ["Hyderabad", "Vijayawada", "Visakhapatnam", "Bengaluru", "Chennai", "Delhi"];

export const DOCTORS: SyntheticDoctor[] = [
  { id: "d-ananya", name: "Dr. Ananya Varma", specialty: "General Physician", languages: ["English", "Telugu", "Hindi"], city: "Hyderabad", fee: 500, years: 12, modes: ["video", "clinic"], clinic: "Sunrise Family Clinic (fictional)", address: "Plot 12, Example Road, Banjara Hills, Hyderabad 500034 (fictional address)", rating: 4.8, initialVerification: "verified", regNo: "DEMO-TS-10234" },
  { id: "d-ravi", name: "Dr. Ravi Shankar Kota", specialty: "Cardiologist", languages: ["English", "Telugu"], city: "Hyderabad", fee: 1200, years: 18, modes: ["video", "clinic"], clinic: "Heartline Care Centre (fictional)", address: "4th Floor, Sample Towers, Madhapur, Hyderabad 500081 (fictional address)", rating: 4.9, initialVerification: "verified", regNo: "DEMO-TS-20871" },
  { id: "d-meera", name: "Dr. Meera Iyer", specialty: "Endocrinologist", languages: ["English", "Tamil", "Hindi"], city: "Chennai", fee: 900, years: 15, modes: ["video"], clinic: "Thyro-Sugar Clinic (fictional)", address: "22 Placeholder Street, T. Nagar, Chennai 600017 (fictional address)", rating: 4.7, initialVerification: "verified", regNo: "DEMO-TN-33410" },
  { id: "d-suresh", name: "Dr. Suresh Naidu", specialty: "General Physician", languages: ["Telugu", "English"], city: "Vijayawada", fee: 350, years: 22, modes: ["clinic", "video"], clinic: "Krishna Health Point (fictional)", address: "Door 7-1, Demo Lane, Benz Circle, Vijayawada 520010 (fictional address)", rating: 4.6, initialVerification: "verified", regNo: "DEMO-AP-11872" },
  { id: "d-farah", name: "Dr. Farah Siddiqui", specialty: "Dermatologist", languages: ["English", "Hindi"], city: "Delhi", fee: 800, years: 9, modes: ["video", "clinic"], clinic: "ClearSkin Studio (fictional)", address: "B-14, Example Enclave, Saket, New Delhi 110017 (fictional address)", rating: 4.5, initialVerification: "verified", regNo: "DEMO-DL-55021" },
  { id: "d-kiran", name: "Dr. Kiran Hegde", specialty: "Orthopedic", languages: ["English", "Kannada", "Hindi"], city: "Bengaluru", fee: 1000, years: 14, modes: ["clinic"], clinic: "Spine & Joint Care (fictional)", address: "88 Mock Avenue, Jayanagar, Bengaluru 560041 (fictional address)", rating: 4.7, initialVerification: "verified", regNo: "DEMO-KA-40912" },
  { id: "d-lalitha", name: "Dr. Lalitha Prasad", specialty: "Gynecologist", languages: ["Telugu", "English", "Hindi"], city: "Visakhapatnam", fee: 700, years: 16, modes: ["video", "clinic"], clinic: "Coastal Women's Clinic (fictional)", address: "3-12 Sample Beach Road, Visakhapatnam 530017 (fictional address)", rating: 4.8, initialVerification: "verified", regNo: "DEMO-AP-27654" },
  { id: "d-arjun", name: "Dr. Arjun Mehta", specialty: "Pediatrician", languages: ["English", "Hindi"], city: "Delhi", fee: 600, years: 11, modes: ["video", "clinic"], clinic: "Little Steps Child Care (fictional)", address: "Shop 5, Demo Market, Dwarka, New Delhi 110075 (fictional address)", rating: 4.6, initialVerification: "verified", regNo: "DEMO-DL-61230" },
  { id: "d-sameera", name: "Dr. Sameera Rao", specialty: "Psychiatrist", languages: ["English", "Telugu", "Hindi"], city: "Hyderabad", fee: 1100, years: 10, modes: ["video"], clinic: "Calm Minds Practice (fictional)", address: "Online only (fictional practice)", rating: 4.9, initialVerification: "verified", regNo: "DEMO-TS-70345" },
  { id: "d-vikram", name: "Dr. Vikram Reddy", specialty: "Endocrinologist", languages: ["Telugu", "English"], city: "Hyderabad", fee: 950, years: 7, modes: ["video", "clinic"], clinic: "Deccan Diabetes Care (fictional)", address: "Plot 9, Example Colony, Kukatpally, Hyderabad 500072 (fictional address)", rating: 4.4, initialVerification: "pending", regNo: "DEMO-TS-88120" },
  { id: "d-priya", name: "Dr. Priya Natarajan", specialty: "Cardiologist", languages: ["English", "Tamil"], city: "Chennai", fee: 1300, years: 20, modes: ["clinic"], clinic: "Marina Heart Institute (fictional)", address: "1 Placeholder Main Road, Adyar, Chennai 600020 (fictional address)", rating: 4.8, initialVerification: "pending", regNo: "DEMO-TN-90311" },
];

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
