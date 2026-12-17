// M2 clinical helpers: keyword retrieval parity with Python, mock SOAP, labels, PDF, i18n.
import { describe, expect, it } from "vitest";
import parity from "../../../../data/synthetic/assistant-parity.json";
import { readFileSync } from "node:fs";
import { ALL_KEYS, M9_DOCTOR_KEYS, RAW, tr } from "./i18n";
import { askKeyword, draftNoteMock, noteLabel, rxLabel, SCRIPTS, sha256hex, transcribeMock } from "./logic";
import { buildRxPdf, parseQrPayload, PDF_WATERMARK, qrPayload, SIMULATED_PDF_LABEL } from "./pdf";
import type { Rx } from "./types";

describe("Ask MedBridge keyword fallback", () => {
  it.each(parity.cases.map((c) => [c.question, c] as const))("gives the same answer as the Python port: %s", (_q, c) => {
    const r = askKeyword(c.question);
    expect({ covered: r.covered, urls: r.citations.map((x) => x.url), answer: r.answer }).toEqual(c.expected);
  });
  it("never invents a citation and says when it is not covered", () => {
    const r = askKeyword("How to treat a snake bite?");
    expect(r.covered).toBe(false);
    expect(r.citations).toEqual([]);
    expect(r.answer).toContain("not covered");
    expect(r.disclaimer).toContain("Not a substitute for clinical judgement");
  });
});

describe("mock scribe", () => {
  it("has EN, TE and HI scripts and drafts an English SOAP note labelled AI draft", () => {
    expect(new Set(SCRIPTS.map((s) => s.language))).toEqual(new Set(["en", "te", "hi"]));
    const n = draftNoteMock(transcribeMock("diabetes-te"));
    expect(n.label).toBe("Simulated response, demo only");
    expect(n.transcript_language).toBe("te");
    expect(n.plan).toContain("metformin");
    expect(() => transcribeMock("nope")).toThrow();
  });
  it("labels drafts and signed records", () => {
    expect(noteLabel({ status: "ai_draft", provenance: "ai", doctor_name: "Dr X" })).toBe("AI draft, not reviewed by a doctor");
    expect(noteLabel({ status: "signed", provenance: "ai_edited", doctor_name: "Dr X" })).toBe("Signed by Dr X");
    expect(rxLabel({ status: "signed", doctor_name: "Dr X", council: "SYNTH", registration_number: "SYN-1" })).toContain("Demo signature, not a valid prescription");
    expect(noteLabel({ status: "signed", provenance: "ai_edited", doctor_name: "Dr X", is_simulated: true })).toBe("Simulated, demo only. Signed by Dr X");
  });
});

const RX: Rx = {
  id: "7a70d2c4-5e4a-47a1-a4ab-4aa8b388b6b6", encounter_id: "e", patient_id: "p", status: "signed", provenance: "human", diagnosis: "Viral sore throat (synthetic)", advice: "Fluids (and rest)",
  rule_check_passed: true, checks_acknowledged: true, signed_by: "u", signed_at: "2026-12-13T08:00:00Z", signature_ref: "ab".repeat(32), doctor_name: "Dr Farah (synthetic)", council: "SYNTH",
  registration_number: "SYN-C1", mode_used: "video", follow_up: false, label: "", is_simulated: true,
  items: [{ id: "i", medicine_id: "m", name_as_written: "paracetamol", strength: "500 mg", dose_text: "1 tablet", frequency_text: "Up to 3 times a day", duration_days: 3, instructions: null, tm_list_at_issue: "O", provenance: "human", doctor_reviewed: true }],
};

describe("demo prescription PDF", () => {
  it("is a valid single-page PDF with the watermark, synthetic doctor, hash and a QR", async () => {
    const b = buildRxPdf(RX, "Asha (synthetic)", new Date("2026-12-13T09:00:00Z"));
    const s = new TextDecoder().decode(b);
    expect(s.startsWith("%PDF-1.4")).toBe(true);
    expect(s.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(s).toContain("DEMO ONLY - NOT A VALID PRESCRIPTION");
    expect(s).toContain("SYN-C1");
    expect(s).toContain("MedBridge");
    expect(s).not.toMatch(/Powered by|RSPRS/); // BRAND-01: MedBridge alone
    expect(s).toContain("Fluids \\(and rest\\)"); // escaped
    expect((s.match(/ re\n/g) ?? []).length).toBeGreaterThan(100); // QR modules
    const xref = Number(/startxref\n(\d+)/.exec(s)![1]);
    expect(s.slice(xref, xref + 4)).toBe("xref");
    expect(await sha256hex(b)).toMatch(/^[0-9a-f]{64}$/);
  });
  it("prints exactly the specified simulated label and diagonal watermark", () => {
    const strings = (b: Uint8Array) => [...new TextDecoder().decode(b).matchAll(/\((.*?)\) Tj/g)].map((m) => m[1]);
    const sim = buildRxPdf(RX, "Asha (synthetic)", new Date("2026-12-13T09:00:00Z"));
    const s = new TextDecoder().decode(sim);
    // watermark: drawn rotated 45 degrees, exact text
    expect(s).toMatch(/0\.7071 0\.7071 -0\.7071 0\.7071 \d+ \d+ Tm \(DEMO ONLY - NOT A VALID PRESCRIPTION\) Tj/);
    expect(PDF_WATERMARK).toBe("DEMO ONLY - NOT A VALID PRESCRIPTION");
    expect(SIMULATED_PDF_LABEL).toBe("Simulated, demo only");
    expect(strings(sim).filter((t) => t === "Simulated, demo only")).toHaveLength(1);
    expect(strings(sim).filter((t) => t === "DEMO ONLY - NOT A VALID PRESCRIPTION")).toHaveLength(2);
    expect(strings(sim).some((t) => /simulated/i.test(t) && t !== "Simulated, demo only")).toBe(false);
    const real = buildRxPdf({ ...RX, is_simulated: false }, "Asha (synthetic)", new Date("2026-12-13T09:00:00Z"));
    expect(strings(real).some((t) => /simulated/i.test(t))).toBe(false);
    expect(strings(real).filter((t) => t === "DEMO ONLY - NOT A VALID PRESCRIPTION")).toHaveLength(2);
  });
  it("round-trips the QR payload", () => {
    expect(parseQrPayload(qrPayload(RX))).toEqual({ id: RX.id, hash: RX.signature_ref });
    expect(parseQrPayload("hello")).toBeNull();
  });
});

describe("M2 strings", () => {
  it("exist in English, Telugu and Hindi with no em dashes", () => {
    for (const k of ALL_KEYS) {
      for (const v of RAW[k]) expect(v).not.toMatch(/\u2014/);
      if (k !== "langNote") expect(tr("en", k)).not.toBe(""); // English needs no translation note
    }
    expect(tr("te", "passport")).not.toBe(tr("en", "passport"));
    expect(tr("hi", "langNote")).toContain("AI");
  });
});

describe("M9 doctor strings (QA-M9-03): Today, Appointments and the consultation step bar", () => {
  const src = readFileSync(new URL("./DoctorWorkspace.tsx", import.meta.url), "utf8");
  it("every key has its own Telugu and Hindi, with the same placeholders as English", () => {
    for (const k of M9_DOCTOR_KEYS) {
      const [en, te, hi] = RAW[k];
      for (const [lang, v] of [["te", te], ["hi", hi]] as const) {
        expect(v.trim(), `${k} ${lang}`).not.toBe("");
        expect(v, `${k} ${lang} is still English`).not.toBe(en);
        expect(v, `${k} ${lang} has Latin words`).not.toMatch(/[A-Za-z]{3,}/); // "AI" (two letters) is allowed
        expect(v.match(/\{\w+\}/g) ?? [], `${k} ${lang} placeholders`).toEqual(en.match(/\{\w+\}/g) ?? []);
      }
    }
  });
  it("every key is used on the doctor's screens, and the English text is not hard-coded there", () => {
    for (const k of M9_DOCTOR_KEYS) {
      if (k === "apptToday" || k === "later" || k === "tomorrow" || k === "earlier") expect(src).toContain(`"${k}"`);
      else if (k.startsWith("step") && k !== "stepOf") expect(src).toContain(`"${k}"`);
      else expect(src).toContain(`tr(lang, ${k.startsWith("good") ? "" : `"${k}"`}`);
    }
    for (const en of ["Loading your day.", "Notes waiting for your signature", "No notes waiting. Well done.", "Loading appointments.", "Open patient", "Skip recording", "Patient and permission", "Times are India time."]) {
      expect(src, en).not.toContain(en);
    }
    expect(src).not.toMatch(/>\s*Step \{step/);
  });
  it("Telugu and Hindi step labels fill the step number", () => {
    expect(tr("te", "stepOf").replace("{n}", "2")).toBe("దశ 2 / 5");
    expect(tr("hi", "stepOf").replace("{n}", "4")).toBe("चरण 4 / 5");
    expect(tr("en", "stepOf").replace("{n}", "3")).toBe("Step 3 of 5");
  });
});
