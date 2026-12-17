// M10 Phase 2b: the pure helpers of the redesigned patient screens (India-time days, the date strip and
// the morning, afternoon and evening groups of p-book-3-time, upcoming and past visits, the Home summary
// rows, the visit calendar file and the directory filter), and the words of the new screens in three
// languages with no dashes (O10).
import { describe, expect, it } from "vitest";
import type { Appointment, Report, Slot } from "../types";
import type { MedicineRow } from "../restoreTypes";
import { dateStrip, dayPart, dayParts, istDay, istTime, latestReport, matchDoctor, medicinesToday, slotsByPart, splitVisits, visitIcs } from "./logic";
import { EXCEPTION_TEXT, EXCEPTIONS_FALLBACK, V2, vt } from "./text";

const slot = (id: string, startsAt: string, mins = 15): Slot => ({ id, starts_at: startsAt, ends_at: new Date(Date.parse(startsAt) + mins * 60_000).toISOString(), mode: "in_person", clinic: "Synthetic City Clinic", city: "Hyderabad", fee_paise: 50000 });
const appt = (id: string, startsAt: string, status = "confirmed"): Appointment => ({ id, patient_id: "p", doctor_id: "d", doctor_name: "Dr Farah (synthetic)", organisation: "Synthetic Group", clinic: "Synthetic City Clinic", city: "Hyderabad", starts_at: startsAt, ends_at: new Date(Date.parse(startsAt) + 900_000).toISOString(), mode: "video", status, kind: "consult", fee_paise: 50000, booked_by: "me", booked_by_me: true, rebooked_from: null, cancelled_at: null, can_cancel: true, can_rebook: true });

describe("India time", () => {
  it("days, times and parts of the day follow IST (UTC+05:30), whatever the device clock", () => {
    expect(istDay("2026-12-16T19:00:00Z")).toBe("2026-12-17"); // 00:30 IST next day
    expect(istTime("2026-12-17T03:30:00Z")).toBe("9:00 am");
    expect(istTime("2026-12-17T06:30:00Z")).toBe("12:00 pm");
    expect(istTime("2026-12-17T08:30:00Z")).toBe("2:00 pm");
    expect(dayPart("2026-12-17T06:29:00Z")).toBe("morning");
    expect(dayPart("2026-12-17T06:30:00Z")).toBe("afternoon");
    expect(dayPart("2026-12-17T11:30:00Z")).toBe("evening");
    expect(dayParts("2026-12-17", "en")).toEqual({ weekday: "Thu", num: "17", month: "December 2026" });
  });
});

describe("p-book-3-time: date strip first, then the times of the chosen day", () => {
  const slots = [slot("a", "2026-12-17T03:30:00Z"), slot("b", "2026-12-17T04:30:00Z"), slot("c", "2026-12-17T08:30:00Z"), slot("d", "2026-12-19T12:00:00Z")];
  it("every day from the first open day to the last, a closed day kept with 0", () => {
    expect(dateStrip(slots)).toEqual([{ day: "2026-12-17", count: 3 }, { day: "2026-12-18", count: 0 }, { day: "2026-12-19", count: 1 }]);
    expect(dateStrip([])).toEqual([]);
    expect(dateStrip(Array.from({ length: 20 }, (_, i) => slot(String(i), new Date(Date.parse("2026-12-17T04:00:00Z") + i * 86_400_000).toISOString())), 14)).toHaveLength(14);
  });
  it("times grouped as morning, afternoon, evening, in time order, empty groups left out", () => {
    expect(slotsByPart(slots, "2026-12-17").map((g) => [g.part, g.slots.map((s) => s.id)])).toEqual([["morning", ["a", "b"]], ["afternoon", ["c"]]]);
    expect(slotsByPart(slots, "2026-12-19").map((g) => g.part)).toEqual(["evening"]);
  });
});

describe("Visits: Upcoming and Past", () => {
  it("cancelled, finished and earlier visits are Past (newest first); live later ones Upcoming (nearest first)", () => {
    const now = Date.parse("2026-12-17T00:00:00Z");
    const list = [appt("late", "2026-12-20T04:00:00Z"), appt("soon", "2026-12-18T04:00:00Z"), appt("gone", "2026-12-10T04:00:00Z", "completed"), appt("cx", "2026-12-19T04:00:00Z", "cancelled_by_clinic"), appt("old", "2026-12-01T04:00:00Z")];
    const s = splitVisits(list, now);
    expect(s.upcoming.map((a) => a.id)).toEqual(["soon", "late"]);
    expect(s.past.map((a) => a.id)).toEqual(["cx", "gone", "old"]);
  });
});

describe("Home summary rows (O1)", () => {
  const v = (flag: "low" | "normal" | "high" | "unknown") => ({ name: "x", value: 1, value_text: "1", unit: "", ref_low: null, ref_high: null, ref_text: null, unreadable: false, flag, provenance: "" });
  it("the newest report and how many values are outside the printed range; none: null", () => {
    const r = (id: string, d: string, flags: ("low" | "normal" | "high")[]): Report => ({ id, report_date: d, lab_name: "Lab", source: "manual", label: "patient_entered", values: flags.map(v) });
    expect(latestReport([r("a", "2026-06-18", ["high"]), r("b", "2026-11-22", ["high", "low", "normal"])])).toMatchObject({ report: { id: "b" }, outside: 2 });
    expect(latestReport([])).toBeNull();
    expect(latestReport(null)).toBeNull();
  });
  it("today's medicines (started, not ended) and the next time still to come today, India time", () => {
    const m = (id: string, times: string[], start = "", end = ""): MedicineRow => ({ id, name: id, strength: "", instructions: "", times, start_on: start, end_on: end, notes: "", source: "self", provenance: "", can_edit: true, reminder_on: false, created_at: "" });
    const now = Date.parse("2026-12-17T09:00:00Z"); // 14:30 IST
    expect(medicinesToday([m("a", ["08:00", "20:00"]), m("b", ["21:00"]), m("old", ["15:00"], "2026-01-01", "2026-12-01")], now)).toEqual({ count: 2, next: "8:00 pm" });
    expect(medicinesToday([m("a", ["08:00"])], now)).toEqual({ count: 1, next: null });
    expect(medicinesToday([], now)).toEqual({ count: 0, next: null });
  });
});

describe("Add to my calendar", () => {
  it("one event in UTC with the doctor and the place, nothing about health", () => {
    const ics = visitIcs(appt("a1", "2026-12-17T05:00:00Z"), new Date("2026-12-16T00:00:00Z"));
    expect(ics).toContain("DTSTART:20261217T050000Z");
    expect(ics).toContain("DTEND:20261217T051500Z");
    expect(ics).toContain("SUMMARY:Visit with Dr Farah (synthetic)");
    expect(ics).toContain("LOCATION:Synthetic City Clinic\\, Hyderabad");
    expect(ics).toContain("UID:visit-a1@medbridge");
    expect(ics).not.toMatch(/reason|report|medicine/i);
    expect(ics.split("\r\n")[0]).toBe("BEGIN:VCALENDAR");
  });
});

describe("p-book-1-doctor: search and chips", () => {
  const d = { display_name: "Dr Farah (synthetic)", specialties: ["Pediatrics"], languages: ["en", "te"] };
  it("name or specialty, a specialty chip, a language chip", () => {
    expect(matchDoctor(d, "", "")).toBe(true);
    expect(matchDoctor(d, "farah", "")).toBe(true);
    expect(matchDoctor(d, "pedia", "")).toBe(true);
    expect(matchDoctor(d, "kiran", "")).toBe(false);
    expect(matchDoctor(d, "", "Pediatrics")).toBe(true);
    expect(matchDoctor(d, "", "Internal Medicine")).toBe(false);
    expect(matchDoctor(d, "", "lang:te")).toBe(true);
    expect(matchDoctor(d, "", "lang:hi")).toBe(false);
  });
});

describe("words of the new screens (O10)", () => {
  it("every string in English, Telugu and Hindi, none empty, no em or en dash, no AI notice", () => {
    for (const [k, t] of Object.entries(V2)) {
      expect(t, k).toHaveLength(3);
      for (const s of t) {
        expect(s.trim(), k).not.toBe("");
        expect(s, k).not.toMatch(/[\u2013\u2014]/);
        expect(s, k).not.toMatch(/AI-written|AI written/i);
      }
    }
    expect(vt("en", "hello", { name: "Asha" })).toBe("Hello, Asha");
    expect(vt("te", "minutes", { n: 15 })).toBe("15 నిమిషాలు");
  });
  it("O3: the seven retention exceptions, each with Telugu and Hindi words", () => {
    expect(EXCEPTIONS_FALLBACK.map((e) => e.key)).toEqual(["clinic_kept_records", "report_attached_to_visit", "prescription_medicines", "doctor_readings", "legal_hold", "activity_log", "backups"]);
    for (const e of EXCEPTIONS_FALLBACK) {
      expect(EXCEPTION_TEXT[e.key].title.every((s) => s.length > 3)).toBe(true);
      expect(EXCEPTION_TEXT[e.key].detail.every((s) => s.length > 20 && !/[\u2013\u2014]/.test(s))).toBe(true);
    }
  });
});
