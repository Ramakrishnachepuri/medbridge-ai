// M10 batch, track RX: the public prescription check the QR code opens (https://<web>/#v=<code>). No sign-in.
// It sends only the opaque code to GET /api/v2/verify/rx/{code} and shows what the server answers: valid,
// withdrawn, replaced or not valid, the signing date, the doctor's name and registration, and the clinic.
// The server never sends the patient, a medicine or the diagnosis, and this page has no place to show one.
import { useEffect, useState } from "react";
import type { Lang } from "../shell/i18n";
import { type RxKey, rt } from "./rxText";
import { fetchVerify, type PublicVerify } from "./verifyApi";

const HEAD: Record<PublicVerify["result"], RxKey> = { valid: "valid", invalid: "invalid", withdrawn: "vWithdrawn", replaced: "vReplaced" };
const LANGS: { id: Lang; label: string }[] = [
  { id: "en", label: "English" },
  { id: "te", label: "తెలుగు" },
  { id: "hi", label: "हिंदी" },
];

export function VerifyPage({ code, base = (import.meta.env.VITE_API_BASE as string | undefined) ?? "" }: { code: string; base?: string }) {
  const [lang, setLang] = useState<Lang>("en");
  const [res, setRes] = useState<PublicVerify | "off" | "error" | null>(null);
  useEffect(() => {
    let live = true;
    void fetchVerify(base, code).then((r) => live && setRes(r));
    return () => {
      live = false;
    };
  }, [base, code]);
  const ok = res && typeof res === "object" && res.result === "valid";
  return (
    <main className="mx-auto grid w-full max-w-[640px] gap-4 px-4 py-6" lang={lang} data-testid="rx-verify-page">
      <h1 className="m-0 text-[24px] font-bold text-[#800020]">{rt(lang, "verifyTitle")}</h1>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Language">
        {LANGS.map((l) => (
          <button key={l.id} type="button" lang={l.id} aria-pressed={lang === l.id} onClick={() => setLang(l.id)} data-testid={`rx-verify-lang-${l.id}`}
            className={`inline-flex min-h-11 min-w-11 items-center rounded-full border px-3.5 text-[14px] ${lang === l.id ? "border-[#800020] bg-[#800020] font-semibold text-white" : "border-[#d6cfd2] bg-white text-[#1f1f22]"}`}>
            {l.label}
          </button>
        ))}
      </div>
      {res === null ? <p className="m-0 text-[16px]" role="status">{rt(lang, "verifyBusy")}</p> : null}
      {res === "off" ? <p className="m-0 text-[16px]" role="status" data-testid="rx-verify-off">{rt(lang, "verifyOff")}</p> : null}
      {res === "error" ? <p className="m-0 text-[16px]" role="alert" data-testid="rx-verify-error">{rt(lang, "verifyError")}</p> : null}
      {res && typeof res === "object" ? (
        <section className={`grid gap-3 rounded-[14px] border-2 p-4 ${ok ? "border-[#1d6b3a] bg-[#e8f4ec]" : "border-[#800020] bg-[#fbe7ec]"}`} data-testid="rx-verify-result" data-result={res.result} role="status">
          <p className={`m-0 text-[18px] font-bold ${ok ? "text-[#1d6b3a]" : "text-[#800020]"}`}>{rt(lang, HEAD[res.result])}</p>
          {res.result !== "invalid" ? (
            <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[15px]">
              <dt className="font-semibold">{rt(lang, "signedOn")}</dt>
              <dd className="m-0" data-testid="rx-verify-date">{res.signed_on ?? ""}</dd>
              <dt className="font-semibold">{rt(lang, "doctor")}</dt>
              <dd className="m-0" data-testid="rx-verify-doctor">{res.doctor?.name ?? ""}</dd>
              <dt className="font-semibold">{rt(lang, "registration")}</dt>
              <dd className="m-0">{[res.doctor?.council, res.doctor?.registration].filter(Boolean).join(" ")}</dd>
              <dt className="font-semibold">{rt(lang, "clinic")}</dt>
              <dd className="m-0" data-testid="rx-verify-clinic">{res.clinic ?? ""}</dd>
              <dt className="font-semibold">{rt(lang, "fingerprint")}</dt>
              <dd className="m-0 break-all font-mono text-[14px]">{res.hash_prefix ?? ""}</dd>
            </dl>
          ) : null}
        </section>
      ) : null}
      <p className="m-0 text-[14px] text-[#4a474b]">{rt(lang, "verifyPrivacy")}</p>
      <p className="m-0 text-[14px] text-[#4a474b]">{rt(lang, "verifyDemo")}</p>
      <a className="inline-flex min-h-11 items-center text-[15px] font-semibold text-[#800020] underline" href="/" data-testid="rx-verify-signin">{rt(lang, "signInLink")}</a>
    </main>
  );
}
