// M10 batch, track RX: reading the #v=<code> address and asking the public check (VerifyPage.tsx draws it).
import { apiBaseUrl } from "../http";

export interface PublicVerify {
  result: "valid" | "invalid" | "withdrawn" | "replaced";
  signed_on?: string | null;
  doctor?: { name: string; council: string | null; registration: string | null };
  clinic?: string;
  hash_prefix?: string;
  demo?: boolean;
}

export { readVerifyCode, verifyCodeOfPage, verifyCodeOfText } from "./verifyCode";

export async function fetchVerify(base: string, code: string, f: typeof fetch = fetch): Promise<PublicVerify | "off" | "error"> {
  try {
    const r = await f(`${apiBaseUrl(base)}/api/v2/verify/rx/${encodeURIComponent(code)}`, { credentials: "omit", headers: { Accept: "application/json" } });
    if (r.status === 404) return "off";
    if (!r.ok) return "error";
    const j = (await r.json()) as PublicVerify;
    return j && typeof j.result === "string" && ["valid", "invalid", "withdrawn", "replaced"].includes(j.result) ? j : "error";
  } catch {
    return "error";
  }
}
