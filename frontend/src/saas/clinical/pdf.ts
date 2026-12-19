// Demo prescription PDF, written by hand in the browser (no PDF library; QR from
// qrcode-generator, MIT). Watermarked "DEMO ONLY - NOT A VALID PRESCRIPTION", synthetic doctor
// details only, and a QR + SHA-256 hash that the demo can verify. Nothing is uploaded.
import qrcode from "qrcode-generator";
import type { Rx } from "./types";
import { CLINIC_TZ, dayIn } from "../shell/zone";

const W = 595;
const H = 842; // A4 in points
const BURGUNDY = "0.502 0 0.125"; // #800020
export const PDF_WATERMARK = "DEMO ONLY - NOT A VALID PRESCRIPTION";
export const SIMULATED_PDF_LABEL = "Simulated, demo only";
const BLUSH = "0.96 0.92 0.93";

function esc(s: string): string {
  // Standard 14 fonts are WinAnsi: keep ASCII, escape PDF string specials.
  return s.replace(/[^\x20-\x7e]/g, "?").replace(/([\\()])/g, "\\$1");
}
function text(x: number, y: number, size: number, s: string, bold = false, color = "0.11 0.11 0.12"): string {
  return `BT ${color} rg /${bold ? "F2" : "F1"} ${size} Tf ${x} ${y} Td (${esc(s)}) Tj ET\n`;
}
function wrap(s: string, max: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const w of s.split(/\s+/)) {
    if ((line + " " + w).trim().length > max) {
      if (line) out.push(line);
      line = w;
    } else line = (line + " " + w).trim();
  }
  if (line) out.push(line);
  return out.length ? out : [""];
}

export function qrPayload(rx: Pick<Rx, "id" | "signature_ref">): string {
  return `MEDBRIDGE-DEMO-RX|${rx.id}|${rx.signature_ref ?? ""}`;
}
export function parseQrPayload(s: string): { id: string; hash: string } | null {
  const m = /^MEDBRIDGE-DEMO-RX\|([0-9a-f-]{36})\|([0-9a-f]{64})$/.exec(s.trim());
  return m ? { id: m[1], hash: m[2] } : null;
}

/** M10 track RX: the public check address in the QR code. Only the opaque, server-signed code: never the
 * prescription id, a medicine or the patient. The fragment (#v=) never reaches a server log. */
export function verifyUrl(origin: string, code: string): string {
  return `${origin.replace(/\/+$/, "")}/#v=${code}`;
}
export interface RxPdfVerify {
  url: string;
  code: string;
  hashPrefix: string;
  status?: string;
}
export const PDF_STATUS: Record<string, string> = { revoked: "WITHDRAWN BY THE DOCTOR", superseded: "REPLACED BY A NEWER PRESCRIPTION" };

export function buildRxPdf(rx: Rx, patientName: string, issuedAt: Date, verify?: RxPdfVerify): Uint8Array {
  let c = "";
  // watermark (diagonal, light), drawn first so content stays readable
  c += `q 0.94 0.82 0.85 rg BT /F2 34 Tf 0.7071 0.7071 -0.7071 0.7071 95 190 Tm (${esc(PDF_WATERMARK)}) Tj ET Q\n`;
  // header band
  c += `q ${BLUSH} rg 0 ${H - 96} ${W} 96 re f Q\n`;
  c += text(40, H - 52, 24, "MedBridge", true, BURGUNDY);
  c += text(330, H - 52, 12, PDF_WATERMARK, true, BURGUNDY);
  c += text(330, H - 70, 10, "Synthetic data. Not for dispensing.");
  if (rx.is_simulated) c += text(330, H - 86, 10, SIMULATED_PDF_LABEL, true, BURGUNDY);
  let y = H - 130;
  const line = (label: string, value: string) => {
    c += text(40, y, 10, label, true, BURGUNDY);
    for (const l of wrap(value, 70)) {
      c += text(150, y, 11, l);
      y -= 15;
    }
    y -= 4;
  };
  line("Doctor", `${rx.doctor_name} (synthetic)`);
  line("Registration", `${rx.council ?? ""} ${rx.registration_number ?? ""} (synthetic, demo)`);
  line("Patient", patientName);
  line("Consultation", `${rx.mode_used ?? ""}${rx.follow_up ? ", follow-up" : ", first consultation"}`);
  line("Date", dayIn(issuedAt, CLINIC_TZ)); // the clinic's calendar day (M9-TZ), not the UTC day
  line("Diagnosis", rx.diagnosis || "-");
  y -= 6;
  c += `q ${BURGUNDY} RG 1 w 40 ${y + 8} m ${W - 40} ${y + 8} l S Q\n`;
  c += text(40, y - 8, 13, "Rx", true, BURGUNDY);
  y -= 30;
  rx.items.forEach((it, i) => {
    c += text(40, y, 11, `${i + 1}. ${it.name_as_written}${it.strength ? " " + it.strength : ""}`, true);
    y -= 15;
    for (const l of wrap(`${it.dose_text}, ${it.frequency_text}${it.duration_days ? `, for ${it.duration_days} days` : ""}${it.instructions ? `. ${it.instructions}` : ""}`, 80)) {
      c += text(56, y, 10, l);
      y -= 14;
    }
    y -= 4;
  });
  if (rx.advice) {
    y -= 6;
    c += text(40, y, 10, "Advice", true, BURGUNDY);
    y -= 15;
    for (const l of wrap(rx.advice, 90)) {
      c += text(40, y, 10, l);
      y -= 14;
    }
  }
  // signature block + QR
  const qr = qrcode(0, "M");
  qr.addData(verify ? verify.url : qrPayload(rx));
  qr.make();
  const n = qr.getModuleCount();
  const size = 120;
  const cell = size / n;
  const qx = W - 40 - size;
  const qy = 70;
  c += `q 0 0 0 rg\n`;
  for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) if (qr.isDark(r, col)) c += `${(qx + col * cell).toFixed(2)} ${(qy + (n - 1 - r) * cell).toFixed(2)} ${cell.toFixed(2)} ${cell.toFixed(2)} re\n`;
  c += "f Q\n";
  c += text(40, 170, 10, "Signed (demo signature, not legally valid)", true, BURGUNDY);
  c += text(40, 155, 10, `${rx.doctor_name}, ${rx.signed_at ? new Date(rx.signed_at).toISOString().replace("T", " ").slice(0, 16) + " UTC" : ""}`);
  if (verify) {
    c += text(40, 135, 9, "Check code:");
    c += text(40, 122, 8, verify.code);
    c += text(40, 108, 9, `Content fingerprint: ${verify.hashPrefix}`);
    c += text(40, 92, 9, "Scan the QR code to check that a doctor signed it in MedBridge.");
    const st = verify.status ? PDF_STATUS[verify.status] : undefined;
    if (st) c += text(40, H - 116, 14, st, true, BURGUNDY);
  } else {
    c += text(40, 135, 9, "SHA-256 of the signed content:");
    c += text(40, 122, 8, (rx.signature_ref ?? "").slice(0, 32));
    c += text(40, 111, 8, (rx.signature_ref ?? "").slice(32));
    c += text(40, 92, 9, "Scan the QR in the MedBridge demo to check this hash.");
  }
  c += text(40, 40, 8, "MedBridge demo. Synthetic people only. A demo prescription is never valid for dispensing.");

  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>`,
    `<< /Length ${c.length} >>\nstream\n${c}endstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    `<< /Title (${esc("MedBridge demo prescription - not valid")}) /Producer (MedBridge demo) >>`,
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 7 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out); // content is ASCII only, so string length == byte length
}
