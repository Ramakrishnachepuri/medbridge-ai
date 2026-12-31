// wire-ux (baseline row 2.13, consent-based sharing): the doctor's view of the files patients shared with them from
// their My Health Records library. It reads GET /doctor/shared-documents (records.py shared_with_me, the database
// function rec_shared_with_me): only active grants with live consent and the documents scope reach this list, so a
// revoked or expired sharing, a withdrawn consent or a file moved to the bin is simply not there. The list itself is
// audited (records.shared.list) and every open or download is audited by rec_doc_open (records.document.view or
// .download, "by grant"). Drawn only when GET /auth/options says the library is served (sharedDocuments returns
// null otherwise, and the demo has no such method). Initials only, no photos. No em or en dashes.
import { useCallback, useEffect, useState } from "react";
import { Button, InitialsAvatar, Note } from "../ds";
import type { Lang } from "../shell/i18n";
import { fmtDay } from "../shell/format";
import type { ClinicalApi, DoctorPatient, SharedDoc, SharedGrant } from "./types";
import { docLine, sft } from "./sharedFilesText";

const EXT: Record<string, string> = { "application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png" };

function saveBlob(b: Blob, name: string) {
  const url = URL.createObjectURL(b);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function SharedFiles({ api, tenant, lang }: { api: ClinicalApi; tenant: string; lang: Lang }) {
  const [grants, setGrants] = useState<SharedGrant[] | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ id: string; url: string; mime: string; title: string } | null>(null);
  const [n, setN] = useState(0);
  const reload = useCallback(() => setN((x) => x + 1), []);
  useEffect(() => {
    if (!api.sharedDocuments) return;
    let live = true;
    setFailed(false);
    api.sharedDocuments(tenant).then(
      (r) => live && setGrants(r),
      () => live && (setGrants([]), setFailed(true)),
    );
    api.patients(tenant).then(
      (ps: DoctorPatient[]) => live && setNames(Object.fromEntries(ps.filter((p) => !p.name_unreadable && p.name).map((p) => [p.patient_id, p.name]))),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api, tenant, n]);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview.url)), [preview]);
  if (!api.sharedDocuments || grants === null) return null;
  const title = (d: SharedDoc) => d.title || sft(lang, "untitled");
  const fetchIt = async (d: SharedDoc, download: boolean) => {
    setMsg(null);
    try {
      const b = await api.sharedDocumentContent!(tenant, d.id, download);
      if (download) saveBlob(b, `medbridge-shared${EXT[d.mime] ?? ""}`);
      else setPreview({ id: d.id, url: URL.createObjectURL(b), mime: d.mime, title: title(d) });
    } catch {
      // a sharing stopped (or expired) since the list was read: the server answers not found; read the list again
      setPreview(null);
      setMsg(sft(lang, "gone"));
      reload();
    }
  };
  return (
    <section className="grid gap-3 rounded-[14px] border border-[#e4dfe1] bg-white p-4" aria-labelledby="sf-title" data-testid="sf-section">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="sf-title" className="m-0 text-[18px] font-bold text-[#1f1f22]">{sft(lang, "title")}</h2>
        <Button small kind="secondary" icon="refresh" onClick={reload} testId="sf-refresh">{sft(lang, "refresh")}</Button>
      </div>
      <p className="m-0 text-[15px] text-[#5f6166]" data-testid="sf-lead">{sft(lang, "lead")}</p>
      {msg ? <Note alert icon="alert" testId="sf-msg">{msg}</Note> : null}
      {failed ? <Note alert icon="alert" testId="sf-failed">{sft(lang, "failed")}</Note> : null}
      {!grants.length && !failed ? <p className="m-0 text-[15px] text-[#5f6166]" data-testid="sf-empty">{sft(lang, "empty")}</p> : null}
      {grants.length ? (
        <ul className="m-0 grid list-none gap-3 p-0" data-testid="sf-grants">
          {grants.map((g) => {
            const who = names[g.patient_id] ?? sft(lang, "aPatient");
            return (
              <li key={g.grant_id} className="grid gap-2 rounded-[12px] bg-[#faf3f5] p-3" data-testid="sf-grant" data-grant={g.grant_id}>
                <div className="flex min-w-0 flex-wrap items-center gap-3">
                  <InitialsAvatar name={who} size={40} light testId="sf-avatar" />
                  <span className="grid min-w-0">
                    <span className="break-words text-[16px] font-semibold" data-testid="sf-patient">{who}</span>
                    <span className="text-[14px] text-[#5f6166]" data-testid="sf-until">
                      {sft(lang, "until", { date: fmtDay(g.valid_until) })}, {g.documents.length === 1 ? sft(lang, "oneFile") : sft(lang, "files", { n: g.documents.length })}
                    </span>
                  </span>
                </div>
                <ul className="m-0 grid list-none gap-2 p-0">
                  {g.documents.map((d) => (
                    <li key={d.id} className="grid gap-2 rounded-[10px] bg-white px-3 py-2.5" data-testid="sf-doc" data-doc={d.id}>
                      <span className="grid min-w-0">
                        <span className="break-words text-[15px] font-semibold" data-testid="sf-doc-title">{title(d)}</span>
                        <span className="text-[14px] text-[#5f6166]">{docLine(lang, d)}</span>
                      </span>
                      <span className="flex flex-wrap gap-2">
                        <Button small kind="secondary" icon="eye" onClick={() => void fetchIt(d, false)} aria-label={sft(lang, "openName", { name: title(d) })} testId="sf-open">{sft(lang, "open")}</Button>
                        <Button small kind="ghost" icon="download" onClick={() => void fetchIt(d, true)} aria-label={sft(lang, "downloadName", { name: title(d) })} testId="sf-download">{sft(lang, "download")}</Button>
                      </span>
                      {preview?.id === d.id ? (
                        <div className="grid gap-2" data-testid="sf-preview-box">
                          {preview.mime === "application/pdf" ? (
                            <iframe title={preview.title} src={preview.url} sandbox="" className="h-[60vh] w-full rounded-[10px] border border-[#e4dfe1]" data-testid="sf-preview" />
                          ) : (
                            <img src={preview.url} alt={preview.title} className="max-h-[60vh] w-full rounded-[10px] object-contain" data-testid="sf-preview" />
                          )}
                          <Button small kind="ghost" icon="x" className="justify-self-start" onClick={() => setPreview(null)} testId="sf-close">{sft(lang, "close")}</Button>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      ) : null}
      {grants.length ? <p className="m-0 text-[15px] font-semibold text-[#1f1f22]" data-testid="sf-next">{sft(lang, "next")}</p> : null}
    </section>
  );
}
