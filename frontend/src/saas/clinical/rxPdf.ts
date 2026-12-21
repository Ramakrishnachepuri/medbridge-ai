// M10 batch, track RX: the prescription PDF bytes with the public check code (RxDocs.tsx draws the buttons).
import { buildRxPdf, verifyUrl } from "./pdf";
import type { ClinicalApi, Rx } from "./types";

/** The PDF bytes with the check code (when the server serves it), else the M2 demo PDF. */
export async function rxPdfBytes(api: ClinicalApi, tenant: string, rx: Rx, name: string, origin: string): Promise<Uint8Array> {
  const v = api.rxVerification ? await api.rxVerification(tenant, rx.id) : null;
  return buildRxPdf(rx, name, new Date(rx.signed_at ?? Date.now()), v ? { url: verifyUrl(origin, v.verify_code), code: v.verify_code, hashPrefix: v.hash_prefix, status: v.status } : undefined);
}

/** The check code the server serves for a signed prescription (null when it serves none or the call fails). */
export async function fetchCheckCode(api: ClinicalApi, tenant: string, rid: string): Promise<string | null> {
  if (!api.rxVerification) return null;
  return api.rxVerification(tenant, rid).then(
    (v) => v.verify_code,
    () => null,
  );
}

export function rxFileName(rx: Pick<Rx, "id">): string {
  return `MedBridge-demo-prescription-${rx.id.slice(0, 8)}.pdf`;
}
