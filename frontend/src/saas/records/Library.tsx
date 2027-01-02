// P5.L My Health Records library (baseline rows 2.1 to 2.16, 1.3 to 1.5): add files (several at once, a camera
// photo, or several photographed pages joined into one PDF on the device), eight standard folders and the person's
// own, search (the words go in a header), sort, details and edit, open and download, the bin (30 days, restore,
// delete for good by the owner), the timeline by month, and sharing chosen files with a verified doctor (owner only,
// consent, at most 30 days, "Confirm it is you"). Every rule is the server's (records.py, 0060); this screen offers
// only what the viewer may do (RecCan) and says why the rest is not offered.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Checkbox, Chip, EmptyState, LoadingState, Note, Row, Rows, SectionHeader, Segmented, Sheet, Tag, TextField } from "../ds";
import type { Lang } from "../shell/i18n";
import type { DirectoryDoctor } from "../patient/types";
import type { FolderKey, ListQuery, RecDoc, RecFolder, RecordsApi, RecShare, RecStorage, RecTimelineItem, UploadMeta } from "./api";
import { byMonth, fileKind, jpegsToPdf, MAX_PAGES, monthText, newKey, type RecCan, sizeText, uploadOutcome } from "./logic";
import { folderName, rt } from "./text";
import { DocReadsPart } from "../docintel/parts";
import { canDrag, movePage } from "./pageOrder";
import { MadeUpOnly } from "../tester/Tester";

type View = "library" | "timeline" | "bin" | "shares";
type Sort = NonNullable<ListQuery["sort"]>;
interface Outcome {
  name: string;
  kind: "added" | "held" | "duplicate" | "tooBig" | "full" | "paused" | "busy" | "type" | "failed";
  why?: string;
  retry?: { bytes: ArrayBuffer; mime: string; meta: UploadMeta };
}

const errOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const errCode = (e: unknown) => (e as { code?: string })?.code;
const errStatus = (e: unknown) => (e as { status?: number })?.status;
const dateOf = (d: RecDoc) => d.doc_date ?? d.uploaded_at.slice(0, 10);
const baseName = (n: string) => n.replace(/\.[a-z0-9]{1,5}$/i, "").slice(0, 120);

/** startFolder (P5.4 Home hooks, integration): open on that standard folder, so a file added goes there. */
export function RecordsLibrary({ api, pid, lang, can, directory, startFolder }: { api: RecordsApi; pid: string; lang: Lang; can: RecCan; directory?: () => Promise<DirectoryDoctor[]>; startFolder?: FolderKey }) {
  const [view, setView] = useState<View>("library");
  const [storage, setStorage] = useState<RecStorage | null>(null);
  const [folders, setFolders] = useState<RecFolder[] | null>(null);
  const [docs, setDocs] = useState<RecDoc[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [folder, setFolder] = useState<string>(startFolder ?? ""); // a folder id, or a standard folder key (the server takes both)
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("date_desc");
  const [n, setN] = useState(0);
  const [open, setOpen] = useState<RecDoc | null>(null);
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [pages, setPages] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [sharing, setSharing] = useState<string[] | null>(null);
  const reload = useCallback(() => setN((x) => x + 1), []);

  useEffect(() => {
    let live = true;
    Promise.all([api.storage(pid), api.folders(pid)]).then(
      ([s, f]) => live && (setStorage(s), setFolders(f)),
      (e) => live && setErr(errOf(e)),
    );
    return () => {
      live = false;
    };
  }, [api, pid, n]);
  useEffect(() => {
    if (view !== "library" && view !== "bin") return;
    let live = true;
    const t = setTimeout(
      () =>
        api.list(pid, { folder: view === "library" ? folder : "", sort, q: view === "library" ? q : "", bin: view === "bin" }).then(
          (r) => live && (setDocs(r.items), setErr(null)),
          (e) => live && setErr(errOf(e)),
        ),
      q ? 250 : 0,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [api, pid, folder, sort, q, view, n]);

  const folderOf = (d: RecDoc) => folders?.find((f) => f.id === d.folder_id);
  const currentFolder = folders?.find((f) => f.id === folder || f.system_key === folder);
  const fileMb = storage ? Math.round(storage.file_limit / (1024 * 1024)) : 5;

  async function sendOne(name: string, bytes: ArrayBuffer, mime: string, meta: UploadMeta): Promise<Outcome> {
    try {
      const d = await api.upload(pid, bytes, mime, meta, newKey("rec-up"));
      return { name, kind: d.held || d.scan_status === "quarantine" ? "held" : "added" };
    } catch (e) {
      const k = uploadOutcome(errCode(e), errStatus(e));
      return { name, kind: k, why: errOf(e), retry: k === "duplicate" ? { bytes, mime, meta } : undefined };
    }
  }

  function metaFor(title: string): UploadMeta {
    const m: UploadMeta = { title, via: "web" };
    if (currentFolder?.kind === "custom") m.folder_id = currentFolder.id;
    else if (currentFolder?.system_key) m.folder = currentFolder.system_key;
    return m;
  }

  async function addFiles(list: FileList | File[]) {
    const files = Array.from(list);
    if (!files.length) return;
    const out: Outcome[] = [];
    setOutcomes([]);
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      setBusy(rt(lang, "uploading", { n: i + 1, total: files.length }));
      if (storage && f.size > storage.file_limit) {
        out.push({ name: f.name, kind: "tooBig" });
        continue;
      }
      let bytes: ArrayBuffer;
      try {
        bytes = await f.arrayBuffer();
      } catch (e) {
        out.push({ name: f.name, kind: "failed", why: errOf(e) });
        continue;
      }
      const kind = fileKind(new Uint8Array(bytes.slice(0, 8)));
      if (!kind) {
        out.push({ name: f.name, kind: "type" });
        continue;
      }
      out.push(await sendOne(f.name, bytes, kind, metaFor(baseName(f.name))));
    }
    setBusy(null);
    setOutcomes(out);
    reload();
  }

  async function keepBoth(o: Outcome) {
    if (!o.retry) return;
    setBusy(rt(lang, "uploading", { n: 1, total: 1 }));
    const r = await sendOne(o.name, o.retry.bytes, o.retry.mime, { ...o.retry.meta, keep_duplicate: true });
    setBusy(null);
    setOutcomes((xs) => xs.map((x) => (x === o ? r : x)));
    reload();
  }

  async function act(f: () => Promise<unknown>, done: string, after?: () => void) {
    setErr(null);
    try {
      await f();
      setFlash(done);
      after?.();
      reload();
    } catch (e) {
      setErr(errOf(e));
    }
  }

  if (!folders || !storage) return err ? <Note alert icon="alert" testId="rec-error">{err}</Note> : <LoadingState lang={lang} testId="rec-loading" />;

  const views: { id: View; label: string; testId: string }[] = [
    { id: "library", label: rt(lang, "library"), testId: "rec-view-library" },
    { id: "timeline", label: rt(lang, "timeline"), testId: "rec-view-timeline" },
    ...(can.manage ? [{ id: "bin" as View, label: rt(lang, "bin"), testId: "rec-view-bin" }] : []),
    ...(can.owner ? [{ id: "shares" as View, label: rt(lang, "sharesTitle"), testId: "rec-view-shares" }] : []),
  ];

  return (
    <div className="grid max-w-[760px] gap-4" data-testid="rec-library">
      <Note icon="lock" testId="rec-lead">{rt(lang, "lead")}</Note>
      {!can.manage ? <Note icon="eye" testId="rec-view-only">{rt(lang, "viewOnly")}</Note> : null}
      {can.manage && !can.owner ? <p className="m-0 text-[14px] text-[#5f6166]" data-testid="rec-only-owner">{rt(lang, "onlyOwner")}</p> : null}
      <p className="m-0 text-[15px]" data-testid="rec-storage" data-percent={storage.percent}>
        {rt(lang, "storage", { used: sizeText(storage.used), limit: sizeText(storage.limit) })}
      </p>
      {can.manage ? <AddBar lang={lang} fileMb={fileMb} disabled={Boolean(busy)} onFiles={(f) => void addFiles(f)} onPages={() => setPages(true)} /> : null}
      {busy ? <p className="m-0" role="status" data-testid="rec-busy">{busy}</p> : null}
      {outcomes.length ? (
        <ul className="m-0 grid list-none gap-2 p-0" data-testid="rec-outcomes" aria-live="polite">
          {outcomes.map((o, i) => (
            <li key={i} data-testid="rec-outcome" data-kind={o.kind} className="grid gap-1.5">
              <span>{outcomeText(lang, o, fileMb)}</span>
              {o.kind === "duplicate" ? <span><Button small kind="secondary" onClick={() => void keepBoth(o)} testId="rec-keep-both">{rt(lang, "keepBoth")}</Button></span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {flash ? <p className="m-0 font-semibold text-[#1d6b3a]" role="status" data-testid="rec-flash">{flash}</p> : null}
      {err ? <Note alert icon="alert" testId="rec-error">{err}</Note> : null}
      <Segmented options={views} value={view} onChange={(v) => (setView(v), setDocs(null), setFlash(null), setSelecting(false), setChosen([]))} label={rt(lang, "title")} testId="rec-views" />

      {view === "library" ? (
        <>
          <TextField label={rt(lang, "search")} hint={rt(lang, "searchHint")} value={q} onChange={(e) => setQ(e.target.value)} lang={lang} testId="rec-search" type="search" />
          <div className="flex flex-wrap gap-2" role="group" aria-label={rt(lang, "folders")} data-testid="rec-folders">
            <Chip on={!folder} onClick={() => setFolder("")} testId="rec-folder-all">{rt(lang, "all")}</Chip>
            {folders.map((f) => (
              <Chip key={f.id} on={folder === f.id || (!!f.system_key && folder === f.system_key)} onClick={() => setFolder(f.id)} testId={`rec-folder-${f.system_key ?? "custom"}`}>
                {folderName(lang, f)}
                {f.count ? ` (${f.count})` : ""}
              </Chip>
            ))}
          </div>
          <label className="grid max-w-[260px] gap-1 text-[15px] font-semibold">
            {rt(lang, "sort")}
            <select className="min-h-[44px] rounded-[10px] border border-[#cfc9cb] bg-white px-3 text-[16px] font-normal" value={sort} onChange={(e) => setSort(e.target.value as Sort)} data-testid="rec-sort">
              <option value="date_desc">{rt(lang, "sortNew")}</option>
              <option value="date_asc">{rt(lang, "sortOld")}</option>
              <option value="title">{rt(lang, "sortTitle")}</option>
            </select>
          </label>
          {can.owner && docs?.length ? (
            <div className="flex flex-wrap items-center gap-2.5">
              {selecting ? (
                <>
                  <span data-testid="rec-chosen">{rt(lang, "chosen", { n: chosen.length })}</span>
                  <Button small disabled={!chosen.length} onClick={() => setSharing(chosen)} testId="rec-share-chosen">{rt(lang, "share")}</Button>
                  <Button small kind="secondary" onClick={() => (setSelecting(false), setChosen([]))} testId="rec-select-cancel">{rt(lang, "cancel")}</Button>
                </>
              ) : (
                <Button small kind="secondary" icon="send" onClick={() => setSelecting(true)} testId="rec-select">{rt(lang, "select")}</Button>
              )}
            </div>
          ) : null}
          {!docs ? <LoadingState lang={lang} /> : docs.length === 0 ? (
            <EmptyState icon="folder" text={q ? rt(lang, "noMatch") : rt(lang, "empty")} testId="rec-empty" />
          ) : (
            <Rows label={rt(lang, "title")} testId="rec-list">
              {docs.map((d) =>
                selecting ? (
                  <Checkbox key={d.id} checked={chosen.includes(d.id)} onChange={(v) => setChosen((c) => (v ? [...c, d.id] : c.filter((x) => x !== d.id)))} testId="rec-choose" sub={dateOf(d)}>
                    {d.title || rt(lang, "untitled")}
                  </Checkbox>
                ) : (
                  <DocRow key={d.id} d={d} lang={lang} folder={folderOf(d)} onClick={() => setOpen(d)} />
                ),
              )}
            </Rows>
          )}
          <FolderAdmin api={api} pid={pid} lang={lang} folders={folders} can={can} onChanged={(m) => (setFlash(m), reload())} onError={setErr} />
        </>
      ) : null}

      {view === "bin" ? (
        <>
          <p className="m-0 text-[15px]" data-testid="rec-bin-lead">{rt(lang, "binLead")}</p>
          {!docs ? <LoadingState lang={lang} /> : docs.length === 0 ? <EmptyState icon="trash" text={rt(lang, "binEmpty")} testId="rec-bin-empty" /> : (
            <Rows label={rt(lang, "bin")} testId="rec-bin-list">
              {docs.map((d) => (
                <BinRow key={d.id} d={d} lang={lang} can={can} onRestore={() => void act(() => api.restore(d.id), rt(lang, "restored"))} onPurge={() => void act(() => api.purge(d.id), rt(lang, "forevered"))} />
              ))}
            </Rows>
          )}
        </>
      ) : null}

      {view === "timeline" ? <Timeline api={api} pid={pid} lang={lang} n={n} /> : null}
      {view === "shares" ? <Shares api={api} pid={pid} lang={lang} n={n} onStop={(g) => void act(() => api.revokeShare(g), rt(lang, "stopped"))} /> : null}

      {open ? (
        <DocSheet
          api={api}
          doc={open}
          lang={lang}
          can={can}
          folders={folders}
          onClose={() => setOpen(null)}
          onShare={() => (setSharing([open.id]), setOpen(null))}
          onChanged={(m, close) => (setFlash(m), reload(), close ? setOpen(null) : undefined)}
          onError={setErr}
        />
      ) : null}
      {pages ? (
        <PagesSheet
          lang={lang}
          maxBytes={storage.file_limit}
          onClose={() => setPages(false)}
          onSave={async (pdf, title) => {
            setPages(false);
            setBusy(rt(lang, "uploading", { n: 1, total: 1 }));
            const ab = pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength) as ArrayBuffer;
            const o = await sendOne(title || rt(lang, "pagesTitle"), ab, "application/pdf", metaFor(title));
            setBusy(null);
            setOutcomes([o]);
            reload();
          }}
        />
      ) : null}
      {sharing ? (
        <ShareSheet
          api={api}
          pid={pid}
          ids={sharing}
          lang={lang}
          directory={directory}
          onClose={() => setSharing(null)}
          onDone={(until) => (setSharing(null), setSelecting(false), setChosen([]), setFlash(rt(lang, "shared", { when: until.slice(0, 10) })), reload())}
        />
      ) : null}
    </div>
  );
}

function outcomeText(lang: Lang, o: Outcome, mb: number): string {
  switch (o.kind) {
    case "added":
      return rt(lang, "added", { name: o.name });
    case "held":
      return rt(lang, "held", { name: o.name });
    case "duplicate":
      return rt(lang, "duplicate", { name: o.name });
    case "tooBig":
      return rt(lang, "tooBig", { name: o.name, mb });
    case "full":
      return rt(lang, "full");
    case "paused":
      return rt(lang, "paused");
    case "busy":
      return rt(lang, "busy");
    case "type":
      return rt(lang, "failed", { name: o.name, why: rt(lang, "badType") });
    default:
      return rt(lang, "failed", { name: o.name, why: o.why ?? "" });
  }
}

function AddBar({ lang, fileMb, disabled, onFiles, onPages }: { lang: Lang; fileMb: number; disabled: boolean; onFiles: (f: FileList) => void; onPages: () => void }) {
  const pick = useRef<HTMLInputElement>(null);
  const cam = useRef<HTMLInputElement>(null);
  const take = (el: HTMLInputElement | null) => {
    if (el?.files?.length) onFiles(el.files);
    if (el) el.value = "";
  };
  return (
    <section className="grid gap-2" data-testid="rec-add">
      <div className="flex flex-wrap gap-2.5">
        <Button icon="upload" disabled={disabled} onClick={() => pick.current?.click()} testId="rec-add-files">{rt(lang, "add")}</Button>
        <Button kind="secondary" icon="camera" disabled={disabled} onClick={() => cam.current?.click()} testId="rec-take-photo">{rt(lang, "takePhoto")}</Button>
        <Button kind="secondary" icon="file" disabled={disabled} onClick={onPages} testId="rec-pages">{rt(lang, "pagesTitle")}</Button>
      </div>
      <p className="m-0 text-[14px] text-[#5f6166]">{rt(lang, "addHint", { mb: fileMb })}</p>
      <MadeUpOnly lang={lang} />
      <input ref={pick} type="file" multiple accept="application/pdf,image/jpeg,image/png" className="hidden" onChange={(e) => take(e.currentTarget)} data-testid="rec-file-input" />
      <input ref={cam} type="file" accept="image/jpeg,image/png" capture="environment" className="hidden" onChange={(e) => take(e.currentTarget)} data-testid="rec-camera-input" />
    </section>
  );
}

function DocRow({ d, lang, folder, onClick }: { d: RecDoc; lang: Lang; folder?: RecFolder; onClick: () => void }) {
  const held = d.scan_status === "quarantine";
  const sub = [dateOf(d), folder ? folderName(lang, folder) : "", d.hospital, sizeText(d.bytes)].filter(Boolean).join(" · ");
  return (
    <Row
      icon={d.mime === "application/pdf" ? "file" : "camera"}
      title={d.title || rt(lang, "untitled")}
      sub={sub}
      end={held ? <Tag kind="warn">{rt(lang, "heldBadge")}</Tag> : undefined}
      onClick={onClick}
      testId="rec-doc"
    />
  );
}

function BinRow({ d, lang, can, onRestore, onPurge }: { d: RecDoc; lang: Lang; can: RecCan; onRestore: () => void; onPurge: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <div className="grid gap-2 rounded-[12px] border border-[#e4dfe1] bg-white px-3.5 py-3" data-testid="rec-bin-doc">
      <span className="font-semibold">{d.title || rt(lang, "untitled")}</span>
      {d.purge_after ? <span className="text-[14px] text-[#5f6166]">{rt(lang, "inBinUntil", { when: d.purge_after.slice(0, 10) })}</span> : null}
      <span className="flex flex-wrap gap-2.5">
        {can.manage ? <Button small kind="secondary" icon="refresh" onClick={onRestore} testId="rec-restore">{rt(lang, "restore")}</Button> : null}
        {can.owner ? <Button small kind="danger" icon="trash" onClick={() => setSure(true)} testId="rec-forever">{rt(lang, "forever")}</Button> : null}
      </span>
      {sure ? (
        <Sheet title={rt(lang, "forever")} onClose={() => setSure(false)} lang={lang} testId="rec-forever-confirm">
          <p className="m-0 text-[15px]" role="alert">{rt(lang, "foreverSure")}</p>
          <div className="mt-4 flex flex-wrap gap-2.5 [&>*]:flex-1">
            <Button kind="danger" onClick={() => (setSure(false), onPurge())} testId="rec-forever-yes">{rt(lang, "forever")}</Button>
            <Button kind="secondary" onClick={() => setSure(false)} testId="rec-forever-no">{rt(lang, "cancel")}</Button>
          </div>
        </Sheet>
      ) : null}
    </div>
  );
}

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

function DocSheet({ api, doc, lang, can, folders, onClose, onShare, onChanged, onError }: { api: RecordsApi; doc: RecDoc; lang: Lang; can: RecCan; folders: RecFolder[]; onClose: () => void; onShare: () => void; onChanged: (msg: string, close?: boolean) => void; onError: (e: string) => void }) {
  const [full, setFull] = useState<RecDoc | null>(null);
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState({ title: doc.title, folder_id: doc.folder_id ?? "", doc_date: doc.doc_date ?? "", hospital: doc.hospital, doctor: doc.doctor });
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.get(doc.id).then((d) => live && setFull(d), () => undefined);
    return () => {
      live = false;
    };
  }, [api, doc.id]);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);
  const held = doc.scan_status === "quarantine";
  const ext = doc.mime === "application/pdf" ? ".pdf" : doc.mime === "image/png" ? ".png" : ".jpg";
  const run = async (fn: () => Promise<unknown>, msg: string, close?: boolean) => {
    try {
      await fn();
      onChanged(msg, close);
    } catch (e) {
      onError(errOf(e));
      onClose();
    }
  };
  const openIt = async () => {
    try {
      const b = await api.content(doc.id);
      setPreview(URL.createObjectURL(b));
    } catch (e) {
      onError(errOf(e));
    }
  };
  const download = async () => {
    try {
      saveBlob(await api.content(doc.id, true), `medbridge-record${ext}`);
    } catch (e) {
      onError(errOf(e));
    }
  };
  const fieldRow = (label: string, value: string | number | null | undefined, id: string) =>
    value ? (
      <div className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-2 text-[15px]" data-testid={`rec-d-${id}`}>
        <span className="text-[#5f6166]">{label}</span>
        <span className="min-w-0 break-words">{value}</span>
      </div>
    ) : null;
  const fo = folders.find((x) => x.id === doc.folder_id);
  return (
    <Sheet title={doc.title || rt(lang, "untitled")} onClose={onClose} lang={lang} testId="rec-doc-sheet">
      <div className="grid gap-3">
        {held ? <Note alert icon="shield" testId="rec-held-note">{rt(lang, "heldText")}</Note> : null}
        {!editing ? (
          <div className="grid gap-1.5" data-testid="rec-details">
            {fieldRow(rt(lang, "fFolder"), fo ? folderName(lang, fo) : "", "folder")}
            {fieldRow(rt(lang, "fDate"), doc.doc_date, "date")}
            {fieldRow(rt(lang, "fHospital"), doc.hospital, "hospital")}
            {fieldRow(rt(lang, "fDoctor"), doc.doctor, "doctor")}
            {fieldRow(rt(lang, "fUploaded"), doc.uploaded_at.slice(0, 10), "uploaded")}
            {fieldRow(rt(lang, "fSize"), sizeText(doc.bytes), "size")}
            {fieldRow(rt(lang, "fPages"), doc.mime === "application/pdf" ? doc.page_count : null, "pages")}
          </div>
        ) : (
          <form
            className="grid gap-3"
            data-testid="rec-edit"
            onSubmit={(e) => {
              e.preventDefault();
              void run(
                () =>
                  api.update(doc.id, {
                    title: f.title,
                    hospital: f.hospital,
                    doctor: f.doctor,
                    ...(f.folder_id && f.folder_id !== doc.folder_id ? { folder_id: f.folder_id } : {}),
                    ...(f.doc_date ? { doc_date: f.doc_date } : doc.doc_date ? { clear_date: true } : {}),
                  }),
                rt(lang, "saved"),
                true,
              );
            }}
          >
            <TextField label={rt(lang, "fTitle")} value={f.title} maxLength={120} onChange={(e) => setF({ ...f, title: e.target.value })} lang={lang} testId="rec-e-title" />
            <label className="grid gap-1 text-[15px] font-semibold">
              {rt(lang, "fFolder")}
              <select className="min-h-[44px] rounded-[10px] border border-[#cfc9cb] bg-white px-3 text-[16px] font-normal" value={f.folder_id} onChange={(e) => setF({ ...f, folder_id: e.target.value })} data-testid="rec-e-folder">
                {folders.map((x) => <option key={x.id} value={x.id}>{folderName(lang, x)}</option>)}
              </select>
            </label>
            <TextField label={rt(lang, "fDate")} type="date" value={f.doc_date} onChange={(e) => setF({ ...f, doc_date: e.target.value })} lang={lang} optional testId="rec-e-date" />
            <TextField label={rt(lang, "fHospital")} value={f.hospital} maxLength={120} onChange={(e) => setF({ ...f, hospital: e.target.value })} lang={lang} optional testId="rec-e-hospital" />
            <TextField label={rt(lang, "fDoctor")} value={f.doctor} maxLength={120} onChange={(e) => setF({ ...f, doctor: e.target.value })} lang={lang} optional testId="rec-e-doctor" />
            <div className="flex flex-wrap gap-2.5 [&>*]:flex-1">
              <Button type="submit" testId="rec-e-save">{rt(lang, "save")}</Button>
              <Button kind="secondary" onClick={() => setEditing(false)} testId="rec-e-cancel">{rt(lang, "cancel")}</Button>
            </div>
          </form>
        )}
        {preview ? (
          doc.mime === "application/pdf" ? (
            <iframe title={doc.title || rt(lang, "untitled")} src={preview} sandbox="" className="h-[60vh] w-full rounded-[10px] border border-[#e4dfe1]" data-testid="rec-preview" />
          ) : (
            <img src={preview} alt={doc.title || rt(lang, "untitled")} className="max-h-[60vh] w-full rounded-[10px] object-contain" data-testid="rec-preview" />
          )
        ) : null}
        {!editing ? (
          <div className="flex flex-wrap gap-2.5">
            {!held ? <Button small icon="eye" onClick={() => void openIt()} testId="rec-open">{rt(lang, "open")}</Button> : null}
            {!held ? <Button small kind="secondary" icon="download" onClick={() => void download()} testId="rec-download">{rt(lang, "download")}</Button> : null}
            {can.manage ? <Button small kind="secondary" icon="edit" onClick={() => setEditing(true)} testId="rec-edit-open">{rt(lang, "editDetails")}</Button> : null}
            {can.owner && !held ? <Button small kind="secondary" icon="send" onClick={onShare} testId="rec-share-one">{rt(lang, "share")}</Button> : null}
            {can.manage ? <Button small kind="danger" icon="trash" onClick={() => void run(() => api.toBin(doc.id), rt(lang, "toBinDone"), true)} testId="rec-to-bin">{rt(lang, "toBin")}</Button> : null}
          </div>
        ) : null}
        {!editing && !held && api.intel ? (
          <DocReadsPart intel={api.intel} doc={doc} lang={lang} manage={can.manage} content={() => api.content(doc.id)} onOpenOriginal={() => void openIt()} />
        ) : null}
        {full?.previous?.length ? (
          <section className="grid gap-1.5" data-testid="rec-previous">
            <SectionHeader title={rt(lang, "previous")} />
            <ul className="m-0 grid list-none gap-1 p-0">
              {full.previous.map((p) => <li key={p.id} className="text-[15px]">{p.doc_date ?? p.uploaded_at.slice(0, 10)}</li>)}
            </ul>
          </section>
        ) : null}
      </div>
    </Sheet>
  );
}

function FolderAdmin({ api, pid, lang, folders, can, onChanged, onError }: { api: RecordsApi; pid: string; lang: Lang; folders: RecFolder[]; can: RecCan; onChanged: (m: string) => void; onError: (e: string) => void }) {
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  if (!can.manage) return null;
  const own = folders.filter((f) => f.kind === "custom");
  const go = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      onChanged(msg);
    } catch (e) {
      onError(errOf(e));
    }
  };
  return (
    <section className="grid gap-2" data-testid="rec-folder-admin">
      <SectionHeader title={rt(lang, "folders")} />
      {own.length ? (
        <ul className="m-0 grid list-none gap-2 p-0">
          {own.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-2.5" data-testid="rec-own-folder">
              {renaming?.id === f.id ? (
                <>
                  <TextField label={rt(lang, "renameFolder")} value={renaming.name} maxLength={60} onChange={(e) => setRenaming({ id: f.id, name: e.target.value })} lang={lang} testId="rec-folder-rename-input" />
                  <Button small disabled={!renaming.name.trim()} onClick={() => (setRenaming(null), void go(() => api.renameFolder(pid, f.id, renaming.name.trim()), rt(lang, "saved")))} testId="rec-folder-rename-save">{rt(lang, "save")}</Button>
                </>
              ) : (
                <>
                  <span className="font-semibold">{f.name}</span>
                  <Button small kind="ghost" icon="edit" onClick={() => setRenaming({ id: f.id, name: f.name })} testId="rec-folder-rename">{rt(lang, "renameFolder")}</Button>
                  <Button small kind="ghost" icon="trash" onClick={() => void go(() => api.removeFolder(pid, f.id), rt(lang, "removeFolderHint"))} testId="rec-folder-remove">{rt(lang, "removeFolder")}</Button>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      <form
        className="flex flex-wrap items-end gap-2.5"
        onSubmit={(e) => {
          e.preventDefault();
          const v = name.trim();
          if (!v) return;
          setName("");
          void go(() => api.addFolder(pid, v, newKey("rec-folder")), rt(lang, "saved"));
        }}
      >
        <TextField label={rt(lang, "newFolder")} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} lang={lang} testId="rec-folder-name" />
        <Button type="submit" small icon="plus" disabled={!name.trim()} testId="rec-folder-add">{rt(lang, "addFolder")}</Button>
      </form>
      <p className="m-0 text-[14px] text-[#5f6166]">{rt(lang, "removeFolderHint")}</p>
    </section>
  );
}

function Timeline({ api, pid, lang, n }: { api: RecordsApi; pid: string; lang: Lang; n: number }) {
  const [items, setItems] = useState<RecTimelineItem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.timeline(pid).then((x) => live && setItems(x), (e) => live && setErr(errOf(e)));
    return () => {
      live = false;
    };
  }, [api, pid, n]);
  if (!items) return err ? <Note alert icon="alert">{err}</Note> : <LoadingState lang={lang} />;
  if (!items.length) return <EmptyState icon="clock" text={rt(lang, "tlEmpty")} testId="rec-tl-empty" />;
  const label = (i: RecTimelineItem) =>
    i.type === "document" ? `${rt(lang, "tlDocument")}: ${i.title || rt(lang, "untitled")}` : i.type === "report" ? `${rt(lang, "tlReport")}${i.lab_name ? `: ${i.lab_name}` : ""}` : rt(lang, "tlPrescription");
  return (
    <section className="grid gap-3" data-testid="rec-timeline">
      <p className="m-0 text-[15px]">{rt(lang, "timelineLead")}</p>
      {byMonth(items).map((g) => (
        <div key={g.month} className="grid gap-1.5" data-testid="rec-tl-month" data-month={g.month}>
          <SectionHeader title={monthText(g.month, lang)} />
          <Rows>
            {g.items.map((i) => <Row key={`${i.type}-${i.id}`} icon={i.type === "document" ? "file" : i.type === "report" ? "flask" : "rx"} title={label(i)} sub={i.date} testId="rec-tl-item" end={null} />)}
          </Rows>
        </div>
      ))}
    </section>
  );
}

function Shares({ api, pid, lang, n, onStop }: { api: RecordsApi; pid: string; lang: Lang; n: number; onStop: (grantId: string) => void }) {
  const [items, setItems] = useState<RecShare[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.shares(pid).then((x) => live && setItems(x), (e) => live && setErr(errOf(e)));
    return () => {
      live = false;
    };
  }, [api, pid, n]);
  if (!items) return err ? <Note alert icon="alert">{err}</Note> : <LoadingState lang={lang} />;
  if (!items.length) return <EmptyState icon="users" text={rt(lang, "shareLead")} testId="rec-shares-empty" />;
  return (
    <ul className="m-0 grid list-none gap-2 p-0" data-testid="rec-shares">
      {items.map((s) => (
        <li key={s.grant_id} className="grid gap-2 rounded-[12px] border border-[#e4dfe1] bg-white px-3.5 py-3" data-testid="rec-share-row">
          <span>{rt(lang, "shareRow", { doctor: `${s.doctor_name} (${s.clinic})`, files: s.files, when: s.valid_until.slice(0, 10) })}</span>
          <span><Button small kind="secondary" onClick={() => onStop(s.grant_id)} testId="rec-share-stop">{rt(lang, "stopShare")}</Button></span>
        </li>
      ))}
    </ul>
  );
}

const DAYS = [1, 3, 7, 14, 30] as const;

function ShareSheet({ api, pid, ids, lang, directory, onClose, onDone }: { api: RecordsApi; pid: string; ids: string[]; lang: Lang; directory?: () => Promise<DirectoryDoctor[]>; onClose: () => void; onDone: (until: string) => void }) {
  const [docs, setDocs] = useState<DirectoryDoctor[] | null>(null);
  const [doctor, setDoctor] = useState("");
  const [days, setDays] = useState<number>(7);
  const [ok, setOk] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [key] = useState(() => newKey("rec-share"));
  useEffect(() => {
    let live = true;
    (directory ? directory() : Promise.resolve([])).then((d) => live && setDocs(d), (e) => live && (setDocs([]), setErr(errOf(e))));
    return () => {
      live = false;
    };
  }, [directory]);
  const send = async () => {
    setSending(true);
    setErr(null);
    try {
      const r = await api.share(pid, ids, doctor, days, lang, key);
      onDone(r.valid_until);
    } catch (e) {
      setErr(errOf(e));
    } finally {
      setSending(false);
    }
  };
  return (
    <Sheet title={rt(lang, "share")} onClose={onClose} lang={lang} testId="rec-share-sheet">
      <div className="grid gap-3">
        <p className="m-0 text-[15px]">{rt(lang, "shareLead")}</p>
        <p className="m-0 text-[15px] font-semibold" data-testid="rec-share-count">{rt(lang, "chosen", { n: ids.length })}</p>
        {!docs ? <LoadingState lang={lang} /> : docs.length === 0 ? (
          <Note icon="info" testId="rec-share-no-doctors">{rt(lang, "noDoctors")}</Note>
        ) : (
          <label className="grid gap-1 text-[15px] font-semibold">
            {rt(lang, "shareDoctor")}
            <select className="min-h-[44px] rounded-[10px] border border-[#cfc9cb] bg-white px-3 text-[16px] font-normal" value={doctor} onChange={(e) => setDoctor(e.target.value)} data-testid="rec-share-doctor">
              <option value="">{rt(lang, "shareDoctor")}</option>
              {docs.map((d) => <option key={d.id} value={d.id}>{`${d.display_name}, ${d.organisation}`}</option>)}
            </select>
          </label>
        )}
        <label className="grid gap-1 text-[15px] font-semibold">
          {rt(lang, "shareDays")}
          <select className="min-h-[44px] rounded-[10px] border border-[#cfc9cb] bg-white px-3 text-[16px] font-normal" value={days} onChange={(e) => setDays(Number(e.target.value))} data-testid="rec-share-days">
            {DAYS.map((d) => <option key={d} value={d}>{rt(lang, "days", { n: d })}</option>)}
          </select>
        </label>
        <Checkbox checked={ok} onChange={setOk} testId="rec-share-consent">{rt(lang, "shareConsent")}</Checkbox>
        {err ? <Note alert icon="alert" testId="rec-share-error">{err}</Note> : null}
        <Button disabled={!doctor || !ok || sending} busy={sending} onClick={() => void send()} testId="rec-share-go">{rt(lang, "shareGo")}</Button>
      </div>
    </Sheet>
  );
}

function PagesSheet({ lang, maxBytes, onClose, onSave }: { lang: Lang; maxBytes: number; onClose: () => void; onSave: (pdf: Uint8Array, title: string) => void }) {
  const [list, setList] = useState<{ id: number; name: string; bytes: Uint8Array }[]>([]);
  const [title, setTitle] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // wire-ux (1.5): reorder. Each page keeps its own id, so its row and buttons follow it when it moves; after a move
  // with a button the focus stays on that page's button (or its other one at the end of the list) and a polite live
  // region says where the page is now. Dragging is offered with a fine pointer only (canDrag).
  // A drop may land anywhere on a row. A disabled Move button (page 1's Move up, the last page's Move down) takes no
  // pointer events, so a drop over it reaches the row: Firefox dispatches no drag events to a disabled button and does
  // not pass them on to its row, so without this a mouse drop over that button was lost and the page did not move.
  const nextId = useRef(1);
  const [moved, setMoved] = useState("");
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [refocus, setRefocus] = useState<{ id: number; dir: "up" | "down" } | null>(null);
  const drag = useMemo(() => canDrag(), []);
  const rows = useRef(new Map<number, HTMLLIElement>());
  useEffect(() => {
    if (!refocus) return;
    const li = rows.current.get(refocus.id);
    const want = li?.querySelector<HTMLButtonElement>(`[data-move="${refocus.dir}"]:not([disabled])`) ?? li?.querySelector<HTMLButtonElement>("[data-move]:not([disabled])");
    want?.focus();
    setRefocus(null);
  }, [refocus, list]);
  const move = (from: number, to: number, dir?: "up" | "down") => {
    const next = movePage(list, from, to);
    const at = next.findIndex((p) => p.id === list[from]?.id);
    if (at === from || at < 0) return;
    setList(next);
    setMoved(rt(lang, "pageMoved", { n: at + 1, total: next.length }));
    if (dir) setRefocus({ id: list[from].id, dir });
  };
  const add = async (files: FileList | null) => {
    setErr(null);
    const next = [...list];
    for (const f of Array.from(files ?? [])) {
      if (next.length >= MAX_PAGES) {
        setErr(rt(lang, "pagesMax", { n: MAX_PAGES }));
        break;
      }
      const b = new Uint8Array(await f.arrayBuffer());
      if (fileKind(b.subarray(0, 8)) !== "image/jpeg") {
        setErr(rt(lang, "pagesJpegOnly"));
        continue;
      }
      next.push({ id: nextId.current++, name: f.name, bytes: b });
    }
    setList(next);
  };
  const save = () => {
    try {
      const pdf = jpegsToPdf(list.map((p) => p.bytes));
      if (pdf.byteLength > maxBytes) {
        setErr(rt(lang, "tooBig", { name: title || rt(lang, "pagesTitle"), mb: Math.round(maxBytes / (1024 * 1024)) }));
        return;
      }
      onSave(pdf, title.trim());
    } catch {
      setErr(rt(lang, "pagesJpegOnly"));
    }
  };
  return (
    <Sheet title={rt(lang, "pagesTitle")} onClose={onClose} lang={lang} testId="rec-pages-sheet">
      <div className="grid gap-3">
        <p className="m-0 text-[15px]">{rt(lang, "pagesHint")}</p>
        <TextField label={rt(lang, "fTitle")} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} lang={lang} optional testId="rec-pages-title" />
        {list.length ? (
          <>
            {list.length > 1 ? <p className="m-0 text-[14px] text-[#5f6166]" id="rec-pages-reorder-hint" data-testid="rec-pages-reorder-hint">{rt(lang, "reorderHint")}</p> : null}
            <ol className="m-0 grid list-none gap-1.5 p-0" aria-describedby={list.length > 1 ? "rec-pages-reorder-hint" : undefined} data-testid="rec-pages-list">
              {list.map((p, i) => (
                <li
                  key={p.id}
                  ref={(el) => void (el ? rows.current.set(p.id, el) : rows.current.delete(p.id))}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-[10px] px-2 py-1 ${dragFrom === i ? "bg-[#f8edf0]" : ""}`}
                  data-testid="rec-page"
                  data-page-id={p.id}
                  draggable={drag && list.length > 1 ? true : undefined}
                  onDragStart={drag ? (e) => (setDragFrom(i), e.dataTransfer.setData("text/plain", String(i)), (e.dataTransfer.effectAllowed = "move")) : undefined}
                  onDragOver={drag ? (e) => (e.preventDefault(), (e.dataTransfer.dropEffect = "move")) : undefined}
                  onDrop={drag ? (e) => (e.preventDefault(), dragFrom !== null && move(dragFrom, i), setDragFrom(null)) : undefined}
                  onDragEnd={drag ? () => setDragFrom(null) : undefined}
                >
                  <span className="min-w-0 break-words">{rt(lang, "pageN", { n: i + 1 })}</span>
                  <span className="flex flex-wrap gap-1.5">
                    <Button small kind="ghost" icon="chevu" disabled={i === 0} onClick={() => move(i, i - 1, "up")} aria-label={rt(lang, "movePageUp", { n: i + 1 })} data-move="up" className="disabled:pointer-events-none" testId="rec-page-up" />
                    <Button small kind="ghost" icon="chevd" disabled={i === list.length - 1} onClick={() => move(i, i + 1, "down")} aria-label={rt(lang, "movePageDown", { n: i + 1 })} data-move="down" className="disabled:pointer-events-none" testId="rec-page-down" />
                    <Button small kind="ghost" icon="x" onClick={() => setList(list.filter((x) => x.id !== p.id))} testId="rec-page-remove">{rt(lang, "removePage", { n: i + 1 })}</Button>
                  </span>
                </li>
              ))}
            </ol>
          </>
        ) : null}
        <p className="sr-only" role="status" aria-live="polite" data-testid="rec-pages-moved">{moved}</p>
        {err ? <Note alert icon="alert" testId="rec-pages-error">{err}</Note> : null}
        <input ref={input} type="file" accept="image/jpeg" capture="environment" multiple className="hidden" onChange={(e) => (void add(e.currentTarget.files), (e.currentTarget.value = ""))} data-testid="rec-page-input" />
        <div className="flex flex-wrap gap-2.5">
          <Button kind="secondary" icon="camera" disabled={list.length >= MAX_PAGES} onClick={() => input.current?.click()} testId="rec-page-add">{rt(lang, "addPage")}</Button>
          <Button disabled={!list.length} onClick={save} testId="rec-pages-save">{rt(lang, "makePdf", { n: list.length })}</Button>
        </div>
      </div>
    </Sheet>
  );
}

export type { FolderKey };
