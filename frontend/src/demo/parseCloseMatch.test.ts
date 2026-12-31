// Browser report reader: a close spelling match never swaps a letter inside a short word (port of the backend fix on
// saas-reader-fix 4b761d3, backend/tests/test_reader_fix_wire.py). Short words on a report are abbreviations where
// one letter is a different test (WBC/RBC, HDL/LDL, ALT/AST, T3/T4). Before this fix the browser read "Total RBC" as
// the white cell count (close to the catalog name "total wbc") and "HDL Cholesterol Calculated" as the LDL. Synthetic
// text only. Invariant: a value is never shown under another test's name; an unmatched name keeps its printed range
// and its status from that range, so nothing is shown as normal that the page does not show as normal.
import { describe, expect, it } from "vitest";
import { matchTest, parseText, shortTokenChanged } from "./parse";

const HEAD = "Sunrise Lab (synthetic)\nPatient Name : SYNTHETIC RF   Age/Sex : 48 Y / Male\nCOMPLETE BLOOD COUNT\n";

function one(line: string) {
  const { values } = parseText(HEAD + line);
  expect(values, line).toHaveLength(1);
  return values[0];
}

describe("a white cell name is the WBC, never the RBC", () => {
  it.each(["Total WBC Count", "TOTAL WBC COUNT", "Total WBC", "Total WBC Count (TLC)", "WBC Count"])("%s -> wbc", (name) => {
    expect(matchTest(name)?.id).toBe("wbc");
  });

  it("a Total WBC Count row is read as the WBC with its own status", () => {
    const v = one("Total WBC Count            2100      cells/cumm    4000 - 11000");
    expect(v.test_id).toBe("wbc");
    expect(v.value).toBe(2100);
    expect(v.flag).toBe("low");
  });
});

describe("neighbouring abbreviations keep their own test", () => {
  it.each([
    ["Total RBC Count", "rbc"],
    ["RBC Count", "rbc"],
    ["HDL Cholestrol", "hdl"],
    ["LDL Cholestrol", "ldl"],
  ])("%s -> %s", (name, id) => {
    expect(matchTest(name)?.id).toBe(id);
  });
});

describe("spelling tolerance on long words and dropped letters is kept", () => {
  it.each([
    ["Haemoglobn", "hemoglobin"],
    ["Platelet Cont", "platelets"],
    ["Serum Creatinne", "creatinine"],
  ])("%s -> %s", (name, id) => {
    expect(matchTest(name)?.id).toBe(id);
  });
});

describe("a close match that swaps a letter in a short word is refused, and the name is asked about", () => {
  it.each([
    ["total xbc count", "total rbc count"],
    ["hdl cholesterol", "ldl cholesterol"],
    ["t3 total", "t4 total"],
  ])("%s is not %s", (probe, alias) => {
    expect(shortTokenChanged(probe, alias)).toBe(true);
  });

  it.each(["Total RBC", "HDL Cholesterol Calculated", "Total XBC Count"])("%s is not matched to a neighbouring test", (name) => {
    expect(matchTest(name)).toBeNull();
  });

  it("a Total RBC row is never shown as the white cell count; it keeps its printed range and status", () => {
    const v = one("Total RBC            3.1      million/uL    4.5 - 5.5");
    expect(v.test_id).toBeNull();
    expect(v.name).toBe("Total RBC");
    expect(v.ref?.text).toBe("4.5 - 5.5");
    expect(v.flag).toBe("low");
  });

  it("an HDL Cholesterol Calculated row is never shown as the LDL; a low HDL stays low", () => {
    const v = one("HDL Cholesterol Calculated     32     mg/dL     40 - 60");
    expect(v.test_id).toBeNull();
    expect(v.flag).toBe("low");
  });
});
