import { describe, expect, it } from "vitest";
import { INDIAN_BRANDS } from "./meds";
import { editDistance, matchMedicine, RX_BRANDS, styleLike } from "./rxLexicon";

describe("medicine list matching", () => {
  it("matches listed generics and brands exactly, case ignored", () => {
    expect(matchMedicine("Atorvastatin")).toEqual({ kind: "exact", name: "atorvastatin" });
    expect(matchMedicine("PANTOPRAZOLE")).toEqual({ kind: "exact", name: "pantoprazole" });
    expect(matchMedicine("Dolo")).toEqual({ kind: "exact", name: "dolo" });
  });
  it("offers the listed spelling for a close misreading, never more than the allowed edits", () => {
    expect(matchMedicine("Atorvastatn")).toEqual({ kind: "similar", name: "atorvastatin", distance: 1 });
    expect(matchMedicine("Pantoprazo1e")).toEqual({ kind: "similar", name: "pantoprazole", distance: 1 });
    expect(matchMedicine("Metfromin")).toEqual({ kind: "similar", name: "metformin", distance: 1 }); // swapped letters
    expect(matchMedicine("Mtfrmn").kind).toBe("none"); // too far: not guessed
  });
  it("never matches short words fuzzily, and gives no suggestion when two names are equally close", () => {
    expect(matchMedicine("Pam").kind).toBe("none");
    expect(matchMedicine("Zinc")).toEqual({ kind: "exact", name: "zinc" });
    expect(matchMedicine("Zync").kind).toBe("none");
    // "orfloxacin" is one edit from both ofloxacin and norfloxacin: no suggestion
    expect(matchMedicine("Orfloxacin").kind).toBe("none");
    expect(matchMedicine("Losarten")).toEqual({ kind: "similar", name: "losartan", distance: 1 });
    expect(matchMedicine("Zyxomab").kind).toBe("none");
  });
  it("edit distance counts swaps as one edit and stops early", () => {
    expect(editDistance("abcd", "abdc")).toBe(1);
    expect(editDistance("kitten", "sitting")).toBe(3);
    expect(editDistance("a", "abcdefgh", 2)).toBe(3);
  });
  it("keeps the brand list in step with meds.ts", () => {
    expect(RX_BRANDS).toEqual(INDIAN_BRANDS);
  });
  it("styles the listed name like the word that was read", () => {
    expect(styleLike("atorvastatin", "ATORVASTATN")).toBe("ATORVASTATIN");
    expect(styleLike("atorvastatin", "Atorvastatn")).toBe("Atorvastatin");
  });
});
