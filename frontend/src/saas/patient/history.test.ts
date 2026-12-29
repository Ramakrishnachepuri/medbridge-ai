// P5.5 connected history: words (English, Telugu, Hindi; no em or en dash, no hyphen as a dash, no technical
// terms), plain word dates, the event and trend lines, where items came from, what is not shared, and the
// HTTP client asking /auth/options before it shows anything. Synthetic data only.
import { describe, expect, it } from "vitest";
import { HT, ht } from "./historyText";
import { detailText, hasDash, kindText, notSharedText, plainDay, sourceText, trendLines } from "./historyLogic";
import { HttpPatient } from "./http";
import type { HttpClient } from "../http";
import type { ConnectedHistory, HistoryEvent, HistoryTrend } from "./types";

const TECH = /\b(API|RLS|JSON|SQL|database|server error|endpoint|token|null|undefined|OCR|flag|timeline\.py)\b/;

const point = (date: string, value: number, flag: "low" | "normal" | "high" | "unknown" = "normal") => ({ date, value, value_text: String(value), flag, report_id: `r-${date}`, corrected: false });
const trend = (direction: HistoryTrend["direction"]): HistoryTrend => {
  const points = [point("2026-01-02", 6.1), point("2026-04-15", 7.4, "high")];
  return { test_id: "hba1c", name: "HbA1c", unit: "%", points, direction, latest: points[1] };
};
const hist = (shared: Partial<ConnectedHistory["shared"]> = {}): ConnectedHistory => ({
  patient_id: "p1",
  relation: "family",
  shared: { reports: true, prescriptions: true, medicines: true, visits: true, ...shared },
  events: [],
  trends: [],
  medicines: [],
  undated_medicines: 0,
});

describe("P5.5 history words", () => {
  it("every key has English, Telugu and Hindi (the translation note only in TE and HI)", () => {
    for (const [k, e] of Object.entries(HT)) {
      for (const l of ["en", "te", "hi"] as const) if (!(k === "ai_note" && l === "en")) expect(e[l].trim(), `${k}.${l}`).not.toBe("");
      if (k !== "ai_note") {
        expect(e.te, k).not.toBe(e.en);
        expect(e.hi, k).not.toBe(e.en);
      }
    }
    expect(HT.ai_note.en).toBe("");
  });
  it("no em dash, no en dash, no hyphen used as a dash and no technical terms", () => {
    for (const [k, e] of Object.entries(HT))
      for (const v of Object.values(e)) {
        expect(hasDash(v), `${k}: ${v}`).toBe(false);
        expect(TECH.test(v.replace(/\{\w+\}/g, "")), `${k}: ${v}`).toBe(false);
      }
  });
  it("placeholders are the same in every language", () => {
    const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
    for (const [k, e] of Object.entries(HT)) {
      expect(vars(e.te), k).toBe(vars(e.en));
      expect(vars(e.hi), k).toBe(vars(e.en));
    }
  });
  it("ht fills values and falls back to English for an empty entry", () => {
    expect(ht("en", "report_line", { n: 3 })).toBe("3 results saved");
    expect(ht("hi", "rx_line", { doctor: "Dr Rao (synthetic)", n: 2 })).toContain("Dr Rao (synthetic)");
  });
  it("hasDash finds an em dash, an en dash and a spaced hyphen, not a hyphen inside a word", () => {
    expect(hasDash("a \u2014 b")).toBe(true);
    expect(hasDash("1\u20132")).toBe(true);
    expect(hasDash("a - b")).toBe(true);
    expect(hasDash("Atorva-SYN")).toBe(false);
  });
});

describe("P5.5 plain word dates", () => {
  it("writes the day, month name and year with no dashes, in each language", () => {
    expect(plainDay("2026-01-02", "en")).toBe("2 January 2026");
    for (const l of ["te", "hi"] as const) {
      const s = plainDay("2026-01-02", l);
      expect(s).toContain("2026");
      expect(s).not.toMatch(/-/);
      expect(s).not.toBe(plainDay("2026-01-02", "en"));
    }
  });
  it("is the calendar day as written (no time zone shift) and leaves anything else alone", () => {
    expect(plainDay("2026-12-31", "en")).toBe("31 December 2026");
    expect(plainDay("", "en")).toBe("");
    expect(plainDay(null, "en")).toBe("");
    expect(plainDay("soon", "en")).toBe("soon");
  });
});

describe("P5.5 event and trend lines", () => {
  const ev = (over: Partial<HistoryEvent>): HistoryEvent => ({ kind: "report", id: "e1", date: "2026-03-04", title: "", source: "self", ...over });
  it("a report says how many results, how many outside the usual range and how many are not clear", () => {
    expect(detailText(ev({ title: "Synthetic Lab", values: 5, outside_range: 2, unclear: 1 }), "en")).toBe("Synthetic Lab. 5 results saved. 2 outside the usual range. 1 not clear, check the paper");
    expect(detailText(ev({ values: 1 }), "en")).toBe("1 result saved");
  });
  it("a prescription names the signing doctor and the count, a visit its doctor", () => {
    expect(detailText(ev({ kind: "prescription", title: "Dr Rao (synthetic)", items: 1 }), "en")).toBe("Signed by Dr Rao (synthetic), 1 medicine");
    expect(detailText(ev({ kind: "prescription", title: "Dr Rao (synthetic)", items: 3 }), "en")).toBe("Signed by Dr Rao (synthetic), 3 medicines");
    expect(detailText(ev({ kind: "visit", title: "Dr Farah (synthetic)" }), "en")).toBe("With Dr Farah (synthetic)");
    expect(detailText(ev({ kind: "visit", title: "" }), "en")).toBe("");
  });
  it("kinds in plain words, with a coming visit apart from a past one", () => {
    expect(kindText(ev({ kind: "visit", upcoming: true }), "en")).toBe("Coming visit");
    expect(kindText(ev({ kind: "visit", upcoming: false }), "en")).toBe("Visit");
    expect(kindText(ev({ kind: "medicine" }), "en")).toBe("Medicine started");
  });
  it("a trend says the direction (no judgement), the latest value with its day and range, and the span", () => {
    const lines = trendLines(trend("higher"), "en");
    expect(lines).toEqual(["Higher than last time", "Latest 7.4 % on 15 April 2026, above the usual range", "2 results, from 2 January 2026 to 15 April 2026"]);
    expect(trendLines(trend("same"), "en")[0]).toBe("Same as last time");
    for (const l of ["en", "te", "hi"] as const) for (const s of trendLines(trend("lower"), l)) expect(hasDash(s), s).toBe(false);
    expect(lines.join(" ")).not.toMatch(/better|worse|improv|danger/i);
  });
  it("where an item came from, and an unknown source reads as added by a person", () => {
    expect(sourceText("doctor_confirmed", "en")).toBe("From a prescription your doctor signed");
    expect(sourceText("photo", "en")).toBe("Read from a photo and checked by you");
    expect(sourceText("sample_data", "en")).toBe("Made up sample, not a real result");
    expect(sourceText("something_new", "en")).toBe("Added by you or your family");
  });
  it("names what is not shared, and nothing when all is shared", () => {
    expect(notSharedText(hist(), "en")).toBeNull();
    expect(notSharedText(hist({ prescriptions: false, visits: false }), "en")).toBe("Not shared with you: signed prescriptions, visits.");
    expect(notSharedText(hist({ medicines: false }), "te")).toContain(HT.area_medicines.te);
  });
});

describe("P5.5 HTTP client", () => {
  const client = (options: unknown, fail = false) => {
    const calls: string[] = [];
    const h = {
      request: async (method: string, path: string) => {
        calls.push(`${method} ${path}`);
        if (path === "/auth/options") {
          if (fail) throw new Error("offline");
          return options;
        }
        return hist();
      },
    } as unknown as HttpClient;
    return { api: new HttpPatient(h), calls };
  };
  it("is available only when /auth/options says connected_history is true", async () => {
    expect(await client({ connected_history: true }).api.history.available()).toBe(true);
    expect(await client({ connected_history: false }).api.history.available()).toBe(false);
    expect(await client({}).api.history.available()).toBe(false);
    expect(await client(null, true).api.history.available()).toBe(false);
  });
  it("reads GET /patient/{pid}/history with the id encoded", async () => {
    const { api, calls } = client({ connected_history: true });
    await api.history.get("a/b");
    expect(calls).toEqual(["GET /patient/a%2Fb/history"]);
  });
});
