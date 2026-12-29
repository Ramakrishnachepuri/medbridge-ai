// P5.L My Health Records library: the logic of the screens, kept apart from React so unit tests cover it.
// * b64url: the X-MB-Meta and X-MB-Query headers (UTF-8, base64url, no padding);
// * fileKind: the first bytes decide PDF, JPEG or PNG (the server checks again, this only saves a wasted upload);
// * jpegInfo and jpegsToPdf: several photographed pages become one PDF in the browser (baseline row 1.5), each page
//   a JPEG image as it is (/DCTDecode, no re-encoding), a /Type /Pages tree, an xref table and %%EOF;
// * byMonth: the timeline (?view=timeline) grouped by month, newest first;
// * uploadError: what the person reads for each refusal of the server.

export const MAX_PAGES = 20; // the server's PDF check allows 50; 20 photographed pages already fill a 5 MB file

export function b64url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64url(s: string): string {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export type FileKind = "application/pdf" | "image/jpeg" | "image/png";

export function fileKind(head: Uint8Array): FileKind | null {
  if (head.length >= 5 && head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46 && head[4] === 0x2d) return "application/pdf";
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (head.length >= 8 && png.every((b, i) => head[i] === b)) return "image/png";
  return null;
}

/** Bytes as people read them: 512 KB, 4.2 MB. */
export function sizeText(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  const mb = n / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

export interface JpegInfo {
  width: number;
  height: number;
  channels: 1 | 3 | 4;
}

/** Width, height and colour channels from the JPEG frame header (SOF0 to SOF15, not DHT, JPG or DAC). */
export function jpegInfo(b: Uint8Array): JpegInfo | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) {
      i += 1; // fill byte
      continue;
    }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      i += 2; // markers without a length
      continue;
    }
    if (m === 0xd9 || m === 0xda) return null; // end of image or start of scan before any frame header
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2) return null;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (i + 9 >= b.length) return null;
      const height = (b[i + 5] << 8) | b[i + 6];
      const width = (b[i + 7] << 8) | b[i + 8];
      const ch = b[i + 9];
      if (!width || !height || (ch !== 1 && ch !== 3 && ch !== 4)) return null;
      return { width, height, channels: ch as 1 | 3 | 4 };
    }
    i += 2 + len;
  }
  return null;
}

const A4 = { w: 595, h: 842 };

/** One PDF from JPEG pages, each page A4 (portrait or landscape to suit the photo) with the image fitted inside.
 *  The JPEG bytes go in unchanged. Throws "not_jpeg" for a page that is not a readable JPEG. */
export function jpegsToPdf(pages: Uint8Array[]): Uint8Array {
  if (!pages.length || pages.length > MAX_PAGES) throw new Error("page_count");
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let pos = 0;
  const push = (x: Uint8Array | string) => {
    const u = typeof x === "string" ? enc.encode(x) : x;
    parts.push(u);
    pos += u.length;
  };
  const obj = (n: number) => {
    offsets[n] = pos;
    push(`${n} 0 obj\n`);
  };
  push("%PDF-1.4\n");
  const n = pages.length;
  // objects: 1 catalog, 2 pages; per page k (0-based): 3+3k page, 4+3k image, 5+3k contents
  const kids = Array.from({ length: n }, (_, k) => `${3 + 3 * k} 0 R`).join(" ");
  obj(1);
  push("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  obj(2);
  push(`<< /Type /Pages /Kids [${kids}] /Count ${n} >>\nendobj\n`);
  pages.forEach((img, k) => {
    const info = jpegInfo(img);
    if (!info) throw new Error("not_jpeg");
    const land = info.width > info.height;
    const pw = land ? A4.h : A4.w;
    const ph = land ? A4.w : A4.h;
    const margin = 18;
    const scale = Math.min((pw - 2 * margin) / info.width, (ph - 2 * margin) / info.height);
    const w = +(info.width * scale).toFixed(2);
    const h = +(info.height * scale).toFixed(2);
    const x = +((pw - w) / 2).toFixed(2);
    const y = +((ph - h) / 2).toFixed(2);
    const cs = info.channels === 1 ? "/DeviceGray" : info.channels === 3 ? "/DeviceRGB" : "/DeviceCMYK /Decode [1 0 1 0 1 0 1 0]";
    const content = `q ${w} 0 0 ${h} ${x} ${y} cm /Im0 Do Q`;
    obj(3 + 3 * k);
    push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${4 + 3 * k} 0 R >> >> /Contents ${5 + 3 * k} 0 R >>\nendobj\n`);
    obj(4 + 3 * k);
    push(`<< /Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.length} >>\nstream\n`);
    push(img);
    push("\nendstream\nendobj\n");
    obj(5 + 3 * k);
    push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`);
  });
  const count = 3 + 3 * n;
  const xref = pos;
  let table = `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let i = 1; i < count; i++) table += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  push(table);
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(pos);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export interface MonthGroup<T> {
  month: string; // YYYY-MM
  items: T[];
}

/** Items with a YYYY-MM-DD date, grouped by month, newest month first, order inside each month kept. */
export function byMonth<T extends { date: string }>(items: readonly T[]): MonthGroup<T>[] {
  const map = new Map<string, T[]>();
  for (const it of items) {
    const m = /^\d{4}-\d{2}/.exec(it.date ?? "")?.[0] ?? "0000-00";
    if (!map.has(m)) map.set(m, []);
    map.get(m)!.push(it);
  }
  return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([month, list]) => ({ month, items: list }));
}

/** "March 2026" in the person's language (Intl; the digits stay Western as everywhere in MedBridge). */
export function monthText(month: string, lang: "en" | "te" | "hi"): string {
  const [y, m] = month.split("-").map(Number);
  if (!y || !m) return month;
  const loc = lang === "te" ? "te-IN-u-nu-latn" : lang === "hi" ? "hi-IN-u-nu-latn" : "en-IN";
  return new Intl.DateTimeFormat(loc, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/** The person's own answer to each refusal, by the server's error code. */
export type UploadOutcome = "duplicate" | "tooBig" | "full" | "paused" | "busy" | "type" | "failed";
export function uploadOutcome(code: string | undefined, status: number | undefined): UploadOutcome {
  if (code === "duplicate") return "duplicate";
  if (code === "file_too_large" || status === 413) return "tooBig";
  if (code === "storage_full") return "full";
  if (code === "uploads_paused") return "paused";
  if (code === "rate_limited" || status === 429) return "busy";
  if (code === "file_type" || status === 415) return "type";
  return "failed";
}

/** A fresh Idempotency-Key per pressed button (the same key again only for the same retry). */
export function newKey(prefix: string): string {
  const c = globalThis.crypto as Crypto | undefined;
  const id = c?.randomUUID ? c.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${id}`;
}

/** What a viewer may do in the library: the person (owner or guardian) everything; a family member with
 *  manage_records adds, edits and bins; sharing and deleting for good are the owner's only. */
export interface RecCan {
  manage: boolean;
  owner: boolean;
}
export function canOf(relation: "owner" | "guardian" | "family", scopes: readonly string[] = []): RecCan {
  if (relation === "owner" || relation === "guardian") return { manage: true, owner: true };
  return { manage: scopes.includes("manage_records"), owner: false };
}
