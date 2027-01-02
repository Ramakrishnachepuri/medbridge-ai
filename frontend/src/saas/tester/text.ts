// Named testers (migration 0071, backend medbridge.saas.testers): the words a named tester sees, in English, Telugu
// and Hindi. Shown only while GET /auth/options says tester (the owner's named UAT accounts, with the server's master
// switch SAAS_NAMED_TESTERS on); every other account sees none of them. Telugu and Hindi were written with AI help and
// are not yet reviewed by a native speaker. No em or en dashes (text.test.ts checks every line).
import { type Lang, pick, type T3 } from "../shell/i18n";

export const TESTER_TEXT = Object.freeze({
  banner: [
    "Tester mode: features here are not yet clinically approved. Use made-up patient data only.",
    "టెస్టర్ మోడ్: ఇక్కడి ఫీచర్లు ఇంకా వైద్యపరంగా ఆమోదించబడలేదు. కల్పిత రోగి సమాచారాన్ని మాత్రమే ఉపయోగించండి.",
    "टेस्टर मोड: यहाँ की सुविधाएँ अभी चिकित्सकीय रूप से स्वीकृत नहीं हैं। केवल काल्पनिक मरीज़ डेटा का उपयोग करें।",
  ],
  notApproved: [
    "Not clinically approved",
    "వైద్యపరంగా ఆమోదించబడలేదు",
    "चिकित्सकीय रूप से स्वीकृत नहीं",
  ],
  madeUp: [
    "Made-up data only. Do not upload a real patient's documents.",
    "కల్పిత సమాచారం మాత్రమే. నిజమైన రోగి పత్రాలను అప్‌లోడ్ చేయవద్దు.",
    "केवल काल्पनिक डेटा। किसी असली मरीज़ के दस्तावेज़ अपलोड न करें।",
  ],
  until: [
    "Tester access ends on {d}.",
    "టెస్టర్ యాక్సెస్ {d}న ముగుస్తుంది.",
    "टेस्टर एक्सेस {d} को समाप्त होगा।",
  ],
} satisfies Record<string, T3>);

export type TesterKey = keyof typeof TESTER_TEXT;

export function tt(
  lang: Lang,
  k: TesterKey,
  vars: Record<string, string> = {},
): string {
  return pick(TESTER_TEXT[k], lang).replace(
    /\{(\w+)\}/g,
    (_, v: string) => vars[v] ?? "",
  );
}

export interface TesterInfo {
  tester: boolean;
  until: string | null;
}

const NONE: TesterInfo = Object.freeze({ tester: false, until: null });
const seen = new WeakMap<object, Promise<TesterInfo>>();

/** GET /auth/options with the signed-in token: tester true only for a named tester (the server decides). */
export function testerInfo(client: unknown): Promise<TesterInfo> {
  const t = client as {
    request?: <T>(method: string, path: string) => Promise<T>;
  } | null;
  if (!t || typeof t.request !== "function") return Promise.resolve(NONE);
  let p = seen.get(t);
  if (!p) {
    p = t
      .request<{ tester?: boolean; tester_until?: string | null }>(
        "GET",
        "/auth/options",
      )
      .then(
        (o) =>
          o?.tester === true
            ? {
                tester: true,
                until:
                  typeof o.tester_until === "string" ? o.tester_until : null,
              }
            : NONE,
        () => NONE,
      );
    seen.set(t, p);
  }
  return p;
}

/** The end date in the person's language, as a plain calendar date in India (the service country). */
export function untilText(lang: Lang, iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const loc = lang === "te" ? "te-IN" : lang === "hi" ? "hi-IN" : "en-IN";
  return d.toLocaleDateString(loc, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}
