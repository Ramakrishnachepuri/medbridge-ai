// M9-TZ: the zone helpers at every boundary the owner named, with fixed instants (never now() + an
// offset). The same cases as backend/tests_saas/test_m9_tz.py, so the browser and the database agree.
import { describe, expect, it } from "vitest";
import { buildRxPdf } from "../clinical/pdf";
import type { Rx } from "../clinical/types";
import { greetingKey } from "./dashText";
import { dayKey } from "./format";
import { addDays, CLINIC_TZ, dayIn, daySlots, daysFromToday, floorHourIn, offsetMinutes, seedVisitStart, wallInstant, zoneLabel } from "./zone";

const Z = (s: string) => Date.parse(s);
const wall = (t: number, tz: string) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(t);

describe("calendar day of an instant in a zone, at midnight", () => {
  it.each([
    ["2026-12-15T18:29:59Z", "Asia/Kolkata", "2026-12-15"],
    ["2026-12-15T18:30:00Z", "Asia/Kolkata", "2026-12-16"],
    ["2026-12-16T04:59:59Z", "America/New_York", "2026-12-15"],
    ["2026-12-16T05:00:00Z", "America/New_York", "2026-12-16"],
    ["2026-12-16T05:59:59Z", "America/Chicago", "2026-12-15"],
    ["2026-12-16T06:00:00Z", "America/Chicago", "2026-12-16"],
    ["2026-07-01T04:59:59Z", "America/Chicago", "2026-06-30"],
    ["2026-07-01T05:00:00Z", "America/Chicago", "2026-07-01"],
  ])("%s in %s is %s", (at, tz, day) => {
    expect(dayIn(at, tz)).toBe(day);
    expect(dayIn(new Date(at), tz)).toBe(day);
    expect(dayIn(Z(at), tz)).toBe(day);
  });

  it("the queue's day key is India's day, never the UTC day (toISOString)", () => {
    expect(dayKey("2026-12-15T18:30:00Z")).toBe("2026-12-16");
    expect(new Date("2026-12-15T18:30:00Z").toISOString().slice(0, 10)).toBe("2026-12-15"); // what the old code read
  });
});

describe("days ahead in the clinic's calendar (follow-up due dates)", () => {
  it("adds calendar days without a zone", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-07", 1)).toBe("2026-03-08");
    expect(addDays("2026-11-01", 7)).toBe("2026-11-08");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });
  it("a follow-up 'in 7 days' set at 00:00 India time is a week after India's today, not the UTC day's", () => {
    const at = Z("2026-12-15T18:30:00Z"); // 16 Dec 00:00 in India, still 15 Dec in UTC
    expect(daysFromToday(CLINIC_TZ, 7, at)).toBe("2026-12-23");
    expect(new Date(at + 7 * 864e5).toISOString().slice(0, 10)).toBe("2026-12-22"); // DoctorWorkspace before M9-TZ
    expect(daysFromToday(CLINIC_TZ, 7, Z("2026-12-15T18:29:59Z"))).toBe("2026-12-22");
  });
  it("the same rule in a US clinic over the clocks going back", () => {
    expect(daysFromToday("America/New_York", 1, Z("2026-11-01T03:59:59Z"))).toBe("2026-11-01"); // 23:59:59 EDT on 31 Oct
    expect(daysFromToday("America/New_York", 1, Z("2026-11-01T04:00:00Z"))).toBe("2026-11-02");
  });
});

describe("wall clock instants and the clocks changing", () => {
  it.each([
    ["2026-03-08", 1 * 60 + 59, "America/New_York", "2026-03-08T06:59:00Z"],
    ["2026-03-08", 2 * 60, "America/New_York", null],
    ["2026-03-08", 2 * 60 + 30, "America/New_York", null],
    ["2026-03-08", 3 * 60, "America/New_York", "2026-03-08T07:00:00Z"],
    ["2026-03-08", 2 * 60 + 30, "America/Chicago", null],
    ["2026-03-08", 3 * 60, "America/Chicago", "2026-03-08T08:00:00Z"],
    ["2026-11-01", 59, "America/New_York", "2026-11-01T04:59:00Z"],
    ["2026-11-01", 90, "America/New_York", "2026-11-01T06:30:00Z"],
    ["2026-11-01", 90, "America/Chicago", "2026-11-01T07:30:00Z"],
    ["2026-12-16", 0, "Asia/Kolkata", "2026-12-15T18:30:00Z"],
  ] as const)("%s +%i min in %s", (day, mins, tz, want) => {
    expect(wallInstant(day, mins, tz)).toBe(want === null ? null : Z(want));
  });

  it("offsets on both sides of each change", () => {
    expect(offsetMinutes(Z("2026-03-08T06:59:59Z"), "America/New_York")).toBe(-300);
    expect(offsetMinutes(Z("2026-03-08T07:00:00Z"), "America/New_York")).toBe(-240);
    expect(offsetMinutes(Z("2026-11-01T05:59:59Z"), "America/New_York")).toBe(-240);
    expect(offsetMinutes(Z("2026-11-01T06:00:00Z"), "America/New_York")).toBe(-300);
    expect(offsetMinutes(Z("2026-12-15T18:30:00Z"), "Asia/Kolkata")).toBe(330);
  });

  it.each(["America/New_York", "America/Chicago"])("clocks forward (%s): no slot at the skipped hour, none past the end", (tz) => {
    const rows = daySlots("2026-03-08", 60, 240, 30, tz);
    expect(rows.map((r) => wall(r.starts_at, tz))).toEqual(["01:00", "01:30", "03:00", "03:30"]);
    expect(rows.every((r) => r.ends_at - r.starts_at === 30 * 60_000)).toBe(true);
    expect(new Set(rows.map((r) => r.starts_at)).size).toBe(rows.length);
    expect(daySlots("2026-03-08", 60, 150, 30, tz).map((r) => wall(r.starts_at, tz))).toEqual(["01:00"]);
  });

  it.each(["America/New_York", "America/Chicago"])("clocks back (%s): each wall time once, the repeated hour too", (tz) => {
    const rows = daySlots("2026-11-01", 0, 180, 30, tz);
    expect(rows.map((r) => wall(r.starts_at, tz))).toEqual(["00:00", "00:30", "01:00", "01:30", "02:00", "02:30"]);
    expect(rows.every((r) => r.ends_at - r.starts_at === 30 * 60_000)).toBe(true);
    for (let i = 1; i < rows.length; i++) expect(rows[i].starts_at).toBeGreaterThanOrEqual(rows[i - 1].ends_at);
  });

  it("India has no clock change: every step, as before", () => {
    expect(daySlots("2026-12-16", 540, 600, 20, CLINIC_TZ).map((r) => r.starts_at)).toEqual([Z("2026-12-16T03:30:00Z"), Z("2026-12-16T03:50:00Z"), Z("2026-12-16T04:10:00Z")]);
  });
});

describe("the seed clock (db/seed/0005) and the window that broke CI run 49589711882", () => {
  it.each([
    ["2026-12-15T16:29:59Z", "2026-12-15T17:30:00Z", "2026-12-15"],
    ["2026-12-15T16:30:00Z", "2026-12-15T18:30:00Z", "2026-12-16"],
    ["2026-12-15T16:45:00Z", "2026-12-15T18:30:00Z", "2026-12-16"],
    ["2026-12-15T16:59:59Z", "2026-12-15T18:30:00Z", "2026-12-16"],
    ["2026-12-15T17:00:00Z", "2026-12-15T18:30:00Z", "2026-12-16"],
  ])("seeded at %s: visit %s, India day %s", (at, visit, day) => {
    expect(seedVisitStart(Z(at))).toBe(Z(visit));
    expect(dayIn(seedVisitStart(Z(at)), CLINIC_TZ)).toBe(day);
    // 0001's own placement (UTC hour + 2 h) and the specs' "now + 2 h" disagreed from 16:30 to 17:00 UTC
    const utcHour = Math.floor(Z(at) / 3_600_000) * 3_600_000 + 2 * 3_600_000;
    expect(dayIn(utcHour, CLINIC_TZ) !== dayIn(Z(at) + 2 * 3_600_000, CLINIC_TZ)).toBe(at >= "2026-12-15T16:30:00Z" && at < "2026-12-15T17:00:00Z");
  });
  it("floors to the zone's own hour (half past in UTC for India; the repeated hour in New York)", () => {
    expect(floorHourIn(Z("2026-12-15T16:45:00Z"), CLINIC_TZ)).toBe(Z("2026-12-15T16:30:00Z"));
    expect(floorHourIn(Z("2026-11-01T05:30:00Z"), "America/New_York")).toBe(Z("2026-11-01T05:00:00Z"));
    expect(floorHourIn(Z("2026-11-01T06:30:00Z"), "America/New_York")).toBe(Z("2026-11-01T06:00:00Z"));
  });
});

describe("labels and the person's own clock", () => {
  it("names the zone beside a time", () => {
    expect(zoneLabel("Asia/Kolkata")).toBe("India time");
    expect(zoneLabel("America/Chicago", Z("2026-12-15T12:00:00Z"))).toBe("CST time");
    expect(zoneLabel("America/Chicago", Z("2026-07-15T12:00:00Z"))).toBe("CDT time");
  });
  it("greets staff on India's clock and a patient on their own", () => {
    const at = Z("2026-12-15T14:00:00Z"); // 19:30 in India, 08:00 in Chicago
    expect(greetingKey(at)).toBe("goodEvening");
    expect(greetingKey(at, "America/Chicago")).toBe("goodMorning");
  });
  it("prints a prescription with the clinic's date, not the UTC date", () => {
    const rx = {
      id: "7a70d2c4-5e4a-47a1-a4ab-4aa8b388b6b6", encounter_id: "e", patient_id: "p", status: "signed", provenance: "human", diagnosis: "Synthetic", advice: "Rest",
      rule_check_passed: true, checks_acknowledged: true, signed_by: "u", signed_at: "2026-12-15T18:40:00Z", signature_ref: "ab".repeat(32), doctor_name: "Dr Farah (synthetic)", council: "SYNTH",
      registration_number: "SYN-C1", mode_used: "video", follow_up: false, label: "", is_simulated: true, items: [],
    } as unknown as Rx;
    const s = new TextDecoder().decode(buildRxPdf(rx, "Asha (synthetic)", new Date("2026-12-15T18:40:00Z"))); // 00:10 on 16 Dec in India
    expect(s).toContain("2026-12-16"); // the Date line: India's day
    expect(s).toContain("2026-12-15 18:40 UTC"); // the signature moment stays labelled UTC
    expect(s.match(/2026-12-15/g)).toHaveLength(1);
  });
});
