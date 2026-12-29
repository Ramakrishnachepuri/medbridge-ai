// P3 (consolidated assessment 2026-12-28, section 6 item 4, owner decision 8, recommended option): the clinic owner
// who is also a doctor adds themself as a doctor of this clinic with the same account (POST
// /api/v2/admin/members/self-doctor). The server gives the doctor role only to this clinic's tenant_admin, asks for
// a fresh identity check ("Confirm it is you", stepUpRoutes.ts), and starts the doctor under review: two different
// MedBridge reviewers verify the registration before any patient is shared. Shown only where the page offers it.
import { useState } from "react";
import { Button, Note, TextField } from "../ds/components";
import type { Lang } from "../shell/i18n";
import { rt3 } from "../shell/rolesText";
import { pageAfterAccept } from "../signinRoutes";
import { ApiError } from "../types";

export interface SelfDoctorApi {
  selfDoctor(t: string, council: string, registrationNumber: string): Promise<{ status: string }>;
}

const browserGo = { assign: (href: string) => window.location.assign(href) };

export function SelfDoctorCard({ api, tenant, lang, go = browserGo }: { api: SelfDoctorApi; tenant: string; lang: Lang; go?: { assign(href: string): void } }) {
  const [open, setOpen] = useState(false);
  const [council, setCouncil] = useState("");
  const [reg, setReg] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const add = async () => {
    if (busy) return;
    if (council.trim().length < 2 || reg.trim().length < 2) return setErr(rt3(lang, "sdNeed"));
    setErr(null);
    setBusy(true);
    try {
      await api.selfDoctor(tenant, council.trim(), reg.trim());
      setDone(true);
    } catch (e) {
      setErr(e instanceof ApiError && e.message && e.code !== "step_up_required" ? e.message : rt3(lang, "sdFailed"));
    } finally {
      setBusy(false);
    }
  };
  const doctorPage = pageAfterAccept("doctor", "admin");
  return (
    <section className="grid gap-3 rounded-[14px] border border-brand-200 bg-white p-4" data-testid="self-doctor" data-state={done ? "done" : open ? "form" : "offer"} lang={lang === "en" ? undefined : lang}>
      <h2 className="m-0 text-[18px] font-semibold text-ink">{rt3(lang, "sdTitle")}</h2>
      <p className="m-0 text-[15px] text-muted">{rt3(lang, "sdLead")}</p>
      {done ? (
        <>
          <div role="status" data-testid="self-doctor-done">
            <Note>{rt3(lang, "sdDone")}</Note>
          </div>
          {doctorPage ? (
            <Button className="justify-self-start" onClick={() => go.assign(__REVIEW_ENV__ ? doctorPage : `.${doctorPage}`)} testId="self-doctor-go">{rt3(lang, "sdGo")}</Button>
          ) : null}
        </>
      ) : open ? (
        <form noValidate className="grid gap-1" onSubmit={(e) => (e.preventDefault(), void add())} data-testid="self-doctor-form">
          <TextField label={rt3(lang, "sdCouncil")} value={council} maxLength={60} onChange={(e) => setCouncil(e.target.value)} lang={lang} testId="self-doctor-council" />
          <TextField label={rt3(lang, "sdReg")} value={reg} maxLength={30} onChange={(e) => setReg(e.target.value)} lang={lang} testId="self-doctor-reg" />
          {err ? <p className="m-0 text-[15px] font-semibold text-danger" role="alert" data-testid="self-doctor-error">{err}</p> : null}
          <div className="mt-2 flex flex-wrap gap-2.5">
            <Button type="submit" busy={busy} testId="self-doctor-add">{rt3(lang, "sdAdd")}</Button>
            <Button kind="secondary" onClick={() => (setOpen(false), setErr(null))} testId="self-doctor-cancel">{rt3(lang, "sdCancel")}</Button>
          </div>
        </form>
      ) : (
        <Button kind="secondary" className="justify-self-start" onClick={() => setOpen(true)} testId="self-doctor-open">{rt3(lang, "sdOpen")}</Button>
      )}
    </section>
  );
}
