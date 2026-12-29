"""P5.L: My Health Records library (flag SAAS_FLAG_RECORDS_LIBRARY, off by default; migration 0060). Synthetic data
only outside production. Every route answers 404 while the flag is off.

    POST   /api/v2/patient/{pid}/documents         add one file: the request body is the file, its own type as
                                                   Content-Type; metadata as X-MB-Meta (base64url JSON, never in
                                                   the address, so no title reaches an access log); Idempotency-Key
    GET    /api/v2/patient/{pid}/documents         the library: ?folder=&from=&to=&kind=&sort=&bin=1 and the search
                                                   words in X-MB-Query (base64url, never in the address), or
                                                   ?view=timeline (files, reports, prescriptions) or ?view=shares
    GET    /api/v2/documents/{id}                  one file's details, with the earlier files of the same kind
                                                   (``previous``: the comparison hook for P5.1 and P5.Q)
    GET    /api/v2/documents/{id}/content          the file itself (?download=1: as an attachment); audited
    PATCH  /api/v2/documents/{id}                  rename, move, document date, hospital, doctor
    DELETE /api/v2/documents/{id}                  to the bin for 30 days (?permanent=1: owner, from the bin, for good)
    POST   /api/v2/documents/{id}/restore          back from the bin
    GET    /api/v2/patient/{pid}/folders           the eight standard folders and the person's own
    POST   /api/v2/patient/{pid}/folders           a new folder
    PATCH  /api/v2/patient/{pid}/folders/{fid}     rename or reorder
    DELETE /api/v2/patient/{pid}/folders/{fid}     remove (its files move to Other)
    GET    /api/v2/patient/{pid}/storage           space used and the limits
    POST   /api/v2/documents/share                 share chosen files with a verified doctor (consent, at most
                                                   30 days, confirm it is you); revoke: POST /patient/grants/{id}/revoke
    GET    /api/v2/doctor/shared-documents         a doctor: files shared with them in this clinic (audited)

Rules (the database functions rec_* hold the access rules and write the audit rows):
* storage only through the F0 BlobStore adapter (SAAS_BLOB_ADAPTER, postgres_sealed): a fresh AES-256-GCM key per
  file, caps from SAAS_BLOB_* checked in the database under a lock, the SHA-256 checked on every read;
* every upload passes the F0 MalwareScanner (SAAS_SCAN_ADAPTER, static): first-byte allow-list, images re-encoded
  without EXIF, PDF checks; a doubtful file is kept apart as "held for a safety check" and never opened;
* titles, hospital and doctor names and folder names are sealed with the field key before the database sees them;
  search decrypts per person (lean cut: the 25 MB person cap keeps each library small);
* no title, file name, hospital, doctor name or content is ever logged or put in an audit row;
* credits play no part here (D24: records are never blocked by credits).
"""

from __future__ import annotations

import base64
import binascii
import contextlib
import hashlib
import json
import logging
import re
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date

import psycopg
from fastapi import Depends, FastAPI, Header, Query, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field

from . import fieldcrypt, providers, replay
from .auth import PLATFORM_TENANT
from .db import tx
from .flags import Flags
from .providers import blob_store, malware
from .settings import SaasSettings

_log = logging.getLogger("medbridge.saas.records")

FOLDER_KEYS = (
    "medical_reports",
    "handwritten_prescriptions",
    "printed_prescriptions",
    "medicine_photos",
    "discharge_summaries",
    "consultation_notes",
    "referral_letters",
    "other",
)
SOURCE_KINDS = (
    "written_report",
    "raw_image",
    "prescription_handwritten",
    "prescription_printed",
    "prescription_digital",
    "medicine_photo",
    "discharge_summary",
    "consultation_note",
    "referral_letter",
    "other",
)
VIA = ("web", "android", "ios", "tablet", "api")
EXT = {"application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png"}
MAX_META = 4096
CODES = {
    "not_found": (404, "not_found"),
    "forbidden": (403, "forbidden"),
    "consent_required": (403, "consent_required"),
    "file_too_large": (413, "file_too_large"),
    "person_cap": (409, "storage_full"),
    "platform_cap": (503, "uploads_paused"),
    "duplicate": (409, "duplicate"),
    "rate_limited": (429, "rate_limited"),
    "quarantined": (423, "quarantined"),
    "retention": (409, "retention"),
    "wrong_owner": (404, "not_found"),
    "refused": (409, "refused"),
}
SCAN_REJECT = {
    "empty": (422, "empty_file", "That file is empty."),
    "too_large": (413, "file_too_large", "This file is too large."),
    "type_not_allowed": (415, "file_type", "Please add a PDF, JPEG or PNG file."),
    "type_mismatch": (415, "file_type", "Please add a PDF, JPEG or PNG file."),
    "image_too_large": (422, "image_too_large", "This picture is too large to keep. Please take it again at a smaller size."),
    "decompression_bomb": (422, "file_unsafe", "This file cannot be added."),
    "too_many_pages": (422, "too_many_pages", "This PDF has too many pages."),
}

# Rule-based folder suggestion (P5.1 replaces it with document type detection). Words in EN, TE and HI that are
# common on the title a person types or on the screen they came from; no AI, nothing leaves the server.
_SUGGEST = (
    ("discharge_summaries", ("discharge", "డిశ్చార్జ్", "डिस्चार्ज")),
    ("referral_letters", ("referral", "refer ", "రిఫరల్", "रेफरल")),
    ("consultation_notes", ("consultation", "consult note", "opd note", "సంప్రదింపు", "परामर्श")),
    ("handwritten_prescriptions", ("handwritten", "చేతితో", "हाथ से")),
    ("printed_prescriptions", ("prescription", "rx", "ప్రిస్క్రిప్షన్", "पर्चा", "प्रिस्क्रिप्शन")),
    ("medicine_photos", ("tablet", "strip", "medicine", "bottle", "మందు", "मात्रा", "दवा")),
    ("medical_reports", ("report", "blood", "urine", "cbc", "lipid", "thyroid", "x-ray", "xray", "scan", "mri", "ct ", "ultrasound", "ecg", "echo", "రిపోర్ట్", "रिपोर्ट", "जांच")),
)
_MODULE = {"report": "medical_reports", "prescription": "printed_prescriptions", "medicine": "medicine_photos"}


def suggest_folder(title: str, module: str, mime: str) -> str:
    t = f" {title.lower()} "
    for key, words in _SUGGEST:
        if any(w in t for w in words):
            return key
    if module in _MODULE:
        return _MODULE[module]
    return "medical_reports" if mime == "application/pdf" else "other"


_PAGE = re.compile(rb"/type\s*/page(?![a-z])")


def page_count(data: bytes, mime: str) -> int:
    if mime != "application/pdf":
        return 1
    n = len(_PAGE.findall(malware._norm_names(data)))  # noqa: SLF001 - the scanner's own name normaliser
    return max(1, min(n, 500))


class MetaIn(BaseModel):
    title: str = Field(default="", max_length=120)
    folder: str = Field(default="", max_length=40)
    folder_id: str = Field(default="", max_length=40)
    doc_date: date | None = None
    hospital: str = Field(default="", max_length=120)
    doctor: str = Field(default="", max_length=120)
    source_kind: str = Field(default="", max_length=40)
    module: str = Field(default="", max_length=20)
    keep_duplicate: bool = False
    via: str = Field(default="web", max_length=10)


class DocPatch(BaseModel):
    title: str | None = Field(default=None, max_length=120)
    folder_id: str | None = Field(default=None, max_length=40)
    doc_date: date | None = None
    clear_date: bool = False
    hospital: str | None = Field(default=None, max_length=120)
    doctor: str | None = Field(default=None, max_length=120)
    source_kind: str | None = Field(default=None, max_length=40)


class FolderIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)


class FolderPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=60)
    sort: int | None = Field(default=None, ge=0, le=10000)


class ShareIn(BaseModel):
    patient_id: str = Field(max_length=40)
    document_ids: list[str] = Field(min_length=1, max_length=50)
    doctor_id: str = Field(max_length=40)
    days: int = Field(default=7, ge=1, le=30)
    consent: bool = False
    language: str = Field(default="en", max_length=2)


@dataclass
class Helpers:
    s: SaasSettings
    flags: Flags
    context: Callable
    audit: Callable
    require_mfa: Callable
    fresh: Callable


def check_startup(s: SaasSettings, flags: Flags) -> None:
    """Production with the library on needs the postgres_sealed adapter set explicitly (fail closed)."""
    if not flags.records_library:
        return
    name = providers.resolve("document_storage", s.env)
    if name != "postgres_sealed" and (s.env == "prod" or name == "device_only"):
        raise RuntimeError("Provider configuration refused: SAAS_FLAG_RECORDS_LIBRARY needs SAAS_BLOB_ADAPTER=postgres_sealed (the library keeps the originals)")


def _search_text(raw: str) -> str:
    """Search words arrive in a header (base64url UTF-8), so they never reach an access log with the address."""
    if not raw:
        return ""
    try:
        return base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)).decode("utf-8").strip().lower()[:80]
    except (binascii.Error, UnicodeDecodeError, ValueError):
        return ""


def _uid(v: str, what: str = "file") -> str:
    from .app import Problem

    try:
        return str(uuid.UUID(str(v)))
    except (ValueError, TypeError) as e:
        raise Problem(404, "not_found", f"That {what} was not found.") from e


def register(app: FastAPI, h: Helpers) -> None:  # noqa: C901 - one place for the library routes
    from .app import Ctx, Problem

    S, F = h.s, h.flags
    check_startup(S, F)

    def when(deco):
        return deco if F.records_library else (lambda fn: fn)

    def patient_wall(c: Ctx = Depends(h.context)) -> Ctx:
        if c.tenant_id != PLATFORM_TENANT or not {"patient", "family_member"} & set(c.roles):
            raise Problem(403, "no_workspace_access", "You have no access to this workspace.")
        return c

    def any_wall(c: Ctx = Depends(h.context)) -> Ctx:
        """A file by id: the person and their family (platform tenant), or a doctor in the clinic of a live share."""
        h.require_mfa(c)
        return c

    pw, aw = Depends(patient_wall), Depends(any_wall)

    def store(cur):
        return providers.make("document_storage", S.env, connect=lambda: contextlib.nullcontext(cur))

    def run(cur, c: Ctx, action: str, sql: str, params: tuple, entity: str = "document", eid: str | None = None, pid: str | None = None):
        try:
            with cur.connection.transaction():
                cur.execute(f"SELECT {sql} AS r", params)
                return cur.fetchone()["r"]
        except psycopg.errors.RaiseException as e:
            raise refusal(cur, c, action, str(e.diag.message_primary or "refused"), entity, eid, pid) from e
        except psycopg.errors.InsufficientPrivilege as e:
            h.audit(cur, c, action, entity, eid, pid, outcome="denied", details={"reason": "privilege"})
            raise Problem(403, "forbidden", "You do not have access to this.") from e
        except (psycopg.errors.DataError, psycopg.errors.IntegrityError) as e:
            h.audit(cur, c, action, entity, eid, pid, outcome="denied", details={"reason": "invalid"})
            raise Problem(409, "invalid", "That change is not allowed.") from e

    def refusal(cur, c: Ctx, action: str, msg: str, entity: str, eid: str | None, pid: str | None) -> Problem:
        head, _, rest = msg.partition(": ")
        st, code = CODES.get(head, (409, "refused"))
        text = rest[:1].upper() + rest[1:] + ("" if rest.endswith(".") else ".") if rest else "That did not work."
        if head == "duplicate":
            text = "This file is already in the library."
        h.audit(cur, c, action, entity, eid, pid, outcome="denied", details={"reason": code, "status": st})
        p = Problem(st, code, text)
        if head == "duplicate":
            p.extra = {"existing_id": rest.strip()}  # type: ignore[attr-defined]
        return p

    # ---------------- sealing of metadata ----------------
    def seal(column: str, binding: str, text: str | None) -> bytes | None:
        t = (text or "").strip()
        return fieldcrypt.seal(S, column, binding, t) if t else None

    def opened(column: str, binding: str, b64: str | None) -> str:
        if not b64:
            return ""
        try:
            return fieldcrypt.open_(S, column, binding, base64.b64decode(b64))
        except Exception:  # noqa: BLE001 - an unreadable label is shown as empty, never half-read, never logged
            return ""

    def doc_out(d: dict) -> dict:
        pid, did = d["patient_id"], d["id"]
        b = f"{pid}/{did}"
        out = {k: v for k, v in d.items() if not k.endswith("_enc")}
        out.update(
            title=opened("documents.title_enc", b, d.get("title_enc")),
            hospital=opened("documents.hospital_enc", b, d.get("hospital_enc")),
            doctor=opened("documents.doctor_enc", b, d.get("doctor_enc")),
        )
        return out

    def folder_out(pid: str, f: dict) -> dict:
        out = {k: v for k, v in f.items() if k != "name_enc"}
        out["name"] = opened("record_folders.name_enc", pid, f.get("name_enc")) if f["kind"] == "custom" else ""
        return out

    def meta_of(raw: str) -> MetaIn:
        if not raw:
            return MetaIn()
        if len(raw) > MAX_META:
            raise Problem(422, "invalid", "The file details are too long.")
        try:
            pad = "=" * (-len(raw) % 4)
            data = json.loads(base64.urlsafe_b64decode(raw + pad).decode("utf-8"))
            return MetaIn.model_validate(data)
        except (binascii.Error, UnicodeDecodeError, ValueError) as e:
            raise Problem(422, "invalid", "The file details could not be read.") from e

    def caps() -> blob_store.Caps:
        return blob_store.Caps.from_env()

    # ---------------- upload ----------------
    @when(app.post("/api/v2/patient/{pid}/documents", status_code=201))
    async def upload(pid: str, request: Request, c: Ctx = pw, idempotency_key: str = Header(default=""), x_mb_meta: str = Header(default="")):
        pid = _uid(pid, "person")
        cp = caps()
        meta = meta_of(x_mb_meta)
        if meta.folder and meta.folder not in FOLDER_KEYS:
            raise Problem(422, "invalid", "Unknown folder.")
        if meta.source_kind and meta.source_kind not in SOURCE_KINDS:
            raise Problem(422, "invalid", "Unknown kind of document.")
        if meta.via not in VIA:
            raise Problem(422, "invalid", "Unknown device.")
        try:
            length = int(request.headers.get("content-length") or "0")
        except ValueError:
            length = 0
        too_big = Problem(413, "file_too_large", f"Each file can be at most {cp.max_file // blob_store.MB} MB.")
        if length > cp.max_file:
            raise too_big
        data = b""
        async for chunk in request.stream():
            data += chunk
            if len(data) > cp.max_file:
                raise too_big
        declared = (request.headers.get("content-type") or "").split(";")[0].strip().lower()
        scanner = providers.make("malware_scan", S.env)
        res = scanner.scan(data, declared)
        if res.verdict == "reject":
            st, code, text = SCAN_REJECT.get(res.reason, (422, "file_unsafe", "This file cannot be added."))
            with tx("mb_app", c.db()) as cur:
                h.audit(cur, c, "records.document.upload", "patient", pid, pid, outcome="denied", details={"reason": res.reason, "engine": res.engine})
            raise Problem(st, code, text)
        held = res.verdict != "clean"
        body = data if held else (res.sanitized or data)
        mime = res.content_type or declared
        key = replay.key_of(c.p.user_id, f"records.upload:{pid}", {"sha": hashlib.sha256(data).hexdigest(), "meta": meta.model_dump(mode="json")}, idempotency_key)

        def go() -> dict:
            doc_id = str(uuid.uuid4())
            b = f"{pid}/{doc_id}"
            suggestion = suggest_folder(meta.title, meta.module, mime)
            m = {
                "folder_id": meta.folder_id,
                "folder_key": meta.folder,
                "category_suggested": suggestion,
                "doc_date": meta.doc_date.isoformat() if meta.doc_date else "",
                "source_kind": meta.source_kind,
                "uploaded_via": meta.via,
                "page_count": page_count(body, mime),
                "keep_duplicate": meta.keep_duplicate,
                "scan_status": "quarantine" if held else "clean",
                "scan_reason": res.reason if held else "",
                "scan_engine": res.engine,
                "uploads_per_hour": F.records_uploads_per_hour,
            }
            with tx("mb_app", c.db()) as cur:
                if not meta.keep_duplicate:
                    dup = run(cur, c, "records.document.upload", "mb.rec_doc_duplicate(%s, %s)", (pid, hashlib.sha256(body).digest()), "patient", pid, pid)
                    if dup:
                        h.audit(cur, c, "records.document.upload", "patient", pid, pid, outcome="denied", details={"reason": "duplicate", "status": 409})
                        raise _dup(str(dup))
                try:
                    with cur.connection.transaction():
                        ref = store(cur).put(pid, body, mime)
                        d = run(
                            cur,
                            c,
                            "records.document.upload",
                            "mb.rec_doc_add(%s, %s, %s, %s::jsonb, %s, %s, %s)",
                            (
                                pid,
                                doc_id,
                                ref.ref,
                                json.dumps(m),
                                seal("documents.title_enc", b, meta.title),
                                seal("documents.hospital_enc", b, meta.hospital),
                                seal("documents.doctor_enc", b, meta.doctor),
                            ),
                            "patient",
                            pid,
                            pid,
                        )
                except blob_store.BlobRefused as e:
                    st, code = CODES.get(str(e), (409, "refused"))
                    h.audit(cur, c, "records.document.upload", "patient", pid, pid, outcome="denied", details={"reason": code, "status": st})
                    raise Problem(st, code, CAP_TEXT.get(str(e), "This file could not be stored.")) from e
                if ref.alert:
                    # platform storage passed the alert level (D21: 300 MB of 400 MB); numbers only, no person
                    h.audit(cur, c, "records.storage.alert", "platform", None, None, details={"alert_mb": cp.alert_at // blob_store.MB})
                    _log.warning("records storage alert: platform usage passed %s MB", cp.alert_at // blob_store.MB)
            out = doc_out(d)
            out["held"] = held
            return out

        return replay.once(key, go)

    CAP_TEXT = {
        "file_too_large": "This file is larger than the limit for one file.",
        "person_cap": "The storage for this person is full. Please remove a file you no longer need first.",
        "platform_cap": "New uploads are paused for a while. Your saved records can still be opened.",
        "forbidden": "Adding files has not been shared with you.",
        "not_found": "No such person for you.",
    }

    def _dup(existing: str) -> Problem:
        p = Problem(409, "duplicate", "This file is already in the library.")
        p.extra = {"existing_id": existing}  # type: ignore[attr-defined]
        return p

    # ---------------- library, timeline, shares ----------------
    @when(app.get("/api/v2/patient/{pid}/documents"))
    def library(
        pid: str,
        c: Ctx = pw,
        folder: str = "",
        kind: str = "",
        sort: str = "date_desc",
        bin: bool = False,  # noqa: A002 - the bin of deleted files
        view: str = "list",
        limit: int = 100,
        offset: int = 0,
        from_: str = Query(default="", alias="from", max_length=10),
        to: str = Query(default="", max_length=10),
        x_mb_query: str = Header(default="", max_length=240),
    ):
        pid = _uid(pid, "person")
        with tx("mb_app", c.db()) as cur:
            if view == "timeline":
                items = run(cur, c, "records.timeline.read", "mb.rec_timeline(%s)", (pid,), "patient", pid, pid)
                for i in items:
                    if i["type"] == "document":
                        i["title"] = opened("documents.title_enc", f"{pid}/{i['id']}", i.pop("title_enc", None))
                return {"items": items}
            if view == "shares":
                return {"items": run(cur, c, "records.share.list", "mb.rec_shares(%s)", (pid,), "patient", pid, pid)}
            rows = run(cur, c, "records.document.list", "mb.rec_docs(%s, %s)", (pid, bin), "patient", pid, pid)
        items = [doc_out(d) for d in rows]
        if folder:
            items = [d for d in items if d["folder_id"] == folder or d["folder_key"] == folder]
        if kind:
            items = [d for d in items if d["source_kind"] == kind or d["mime"] == kind]
        for v in (from_, to):
            if v and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", v):
                raise Problem(422, "invalid", "Dates are YYYY-MM-DD.")
        frm = from_
        needle = _search_text(x_mb_query)
        if needle:
            items = [d for d in items if needle in " ".join((d["title"], d["hospital"], d["doctor"])).lower()]
        if frm:
            items = [d for d in items if (d["doc_date"] or d["uploaded_at"][:10]) >= frm]
        if to:
            items = [d for d in items if (d["doc_date"] or d["uploaded_at"][:10]) <= to]
        keyf = {
            "date_desc": (lambda d: (d["doc_date"] or d["uploaded_at"][:10], d["uploaded_at"]), True),
            "date_asc": (lambda d: (d["doc_date"] or d["uploaded_at"][:10], d["uploaded_at"]), False),
            "uploaded_desc": (lambda d: d["uploaded_at"], True),
            "title": (lambda d: (d["title"].lower(), d["uploaded_at"]), False),
        }.get(sort)
        if keyf is None:
            raise Problem(422, "invalid", "Unknown sort.")
        items.sort(key=keyf[0], reverse=keyf[1])
        total = len(items)
        lim = max(1, min(limit, 200))
        off = max(0, offset)
        return {"items": items[off : off + lim], "total": total, "offset": off, "limit": lim}

    # ---------------- one document ----------------
    @when(app.get("/api/v2/documents/{doc_id}"))
    def get_doc(doc_id: str, c: Ctx = aw):
        did = _uid(doc_id)
        with tx("mb_app", c.db()) as cur:
            d = run(cur, c, "records.document.read", "mb.rec_doc_get(%s)", (did,), "document", did)
        out = doc_out(d)
        if d.get("via") == "grant":
            for k in ("legal_hold", "retention_until", "purge_after", "uploaded_by_me", "previous", "category_suggested"):
                out.pop(k, None)
        return out

    @when(app.get("/api/v2/documents/{doc_id}/content"))
    def content(doc_id: str, c: Ctx = aw, download: bool = False):
        did = _uid(doc_id)
        mode = "download" if download else "view"
        with tx("mb_app", c.db()) as cur:
            r = run(cur, c, f"records.document.{mode}", "mb.rec_doc_open(%s, %s)", (did, mode), "document", did)
            try:
                with cur.connection.transaction():
                    data = store(cur).get(r["blob_ref"], r["patient_id"])
            except (blob_store.BlobRefused, blob_store.BlobIntegrityError, ValueError) as e:
                h.audit(cur, c, f"records.document.{mode}", "document", did, r["patient_id"], outcome="error", details={"reason": "unreadable"})
                raise Problem(409, "unreadable", "This file cannot be opened.") from e
        if hashlib.sha256(data).hexdigest() != r["sha256"]:
            raise Problem(409, "unreadable", "This file cannot be opened.")
        disp = "attachment" if download else "inline"
        return Response(
            content=data,
            media_type=r["mime"],
            headers={
                "Content-Disposition": f'{disp}; filename="medbridge-record{EXT[r["mime"]]}"',
                "X-Content-Type-Options": "nosniff",
                "Cache-Control": "no-store",
                "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
            },
        )

    @when(app.patch("/api/v2/documents/{doc_id}"))
    def patch_doc(doc_id: str, body: DocPatch, c: Ctx = pw):
        did = _uid(doc_id)
        if body.source_kind is not None and body.source_kind not in SOURCE_KINDS:
            raise Problem(422, "invalid", "Unknown kind of document.")
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT patient_id FROM documents WHERE id = %s", (did,))  # RLS: only a row this caller may read
            row = cur.fetchone()
            pid = str(row["patient_id"]) if row and row["patient_id"] else str(uuid.UUID(int=0))
            b = f"{pid}/{did}"
            m: dict = {}
            if body.folder_id is not None:
                m["folder_id"] = body.folder_id
            if body.doc_date is not None or body.clear_date:
                m["doc_date"] = body.doc_date.isoformat() if body.doc_date and not body.clear_date else ""
            if body.source_kind is not None:
                m["source_kind"] = body.source_kind
            for f in ("title", "hospital", "doctor"):
                if getattr(body, f) is not None:
                    m[f"set_{f}"] = True
            d = run(
                cur,
                c,
                "records.document.update",
                "mb.rec_doc_update(%s, %s::jsonb, %s, %s, %s)",
                (did, json.dumps(m), seal("documents.title_enc", b, body.title), seal("documents.hospital_enc", b, body.hospital), seal("documents.doctor_enc", b, body.doctor)),
                "document",
                did,
            )
        return doc_out(d)

    @when(app.delete("/api/v2/documents/{doc_id}"))
    def delete_doc(doc_id: str, c: Ctx = pw, permanent: bool = False):
        did = _uid(doc_id)
        if permanent:
            h.fresh(c, "records.purge")  # delete for good: confirm it is you
        with tx("mb_app", c.db()) as cur:
            if permanent:
                out = run(cur, c, "records.document.purge", "mb.rec_doc_purge(%s)", (did,), "document", did)
            else:
                out = run(cur, c, "records.document.delete", "mb.rec_doc_delete(%s)", (did,), "document", did)
        replay.forget_user(c.p.user_id)  # deleted, then the same file added again: a new upload
        return out

    @when(app.post("/api/v2/documents/{doc_id}/restore"))
    def restore_doc(doc_id: str, c: Ctx = pw):
        did = _uid(doc_id)
        with tx("mb_app", c.db()) as cur:
            return doc_out(run(cur, c, "records.document.restore", "mb.rec_doc_restore(%s)", (did,), "document", did))

    # ---------------- folders ----------------
    @when(app.get("/api/v2/patient/{pid}/folders"))
    def folders(pid: str, c: Ctx = pw):
        pid = _uid(pid, "person")
        with tx("mb_app", c.db()) as cur:
            return {"items": [folder_out(pid, f) for f in run(cur, c, "records.folder.list", "mb.rec_folders(%s)", (pid,), "patient", pid, pid)]}

    @when(app.post("/api/v2/patient/{pid}/folders", status_code=201))
    def folder_add(pid: str, body: FolderIn, c: Ctx = pw, idempotency_key: str = Header(default="")):
        pid = _uid(pid, "person")
        name = body.name.strip()
        if not name:
            raise Problem(422, "invalid", "Please give the folder a name.")
        key = replay.key_of(c.p.user_id, f"records.folder.add:{pid}", {"name": name}, idempotency_key)

        def go():
            with tx("mb_app", c.db()) as cur:
                return run(cur, c, "records.folder.add", "mb.rec_folder_add(%s, %s)", (pid, fieldcrypt.seal(S, "record_folders.name_enc", pid, name)), "patient", pid, pid)

        return replay.once(key, go)

    @when(app.patch("/api/v2/patient/{pid}/folders/{fid}"))
    def folder_patch(pid: str, fid: str, body: FolderPatch, c: Ctx = pw):
        pid, fid = _uid(pid, "person"), _uid(fid, "folder")
        sealed = fieldcrypt.seal(S, "record_folders.name_enc", pid, body.name.strip()) if body.name and body.name.strip() else None
        with tx("mb_app", c.db()) as cur:
            return run(cur, c, "records.folder.update", "mb.rec_folder_update(%s, %s, %s)", (fid, sealed, body.sort), "record_folder", fid, pid)

    @when(app.delete("/api/v2/patient/{pid}/folders/{fid}"))
    def folder_delete(pid: str, fid: str, c: Ctx = pw):
        pid, fid = _uid(pid, "person"), _uid(fid, "folder")
        with tx("mb_app", c.db()) as cur:
            return run(cur, c, "records.folder.delete", "mb.rec_folder_delete(%s)", (fid,), "record_folder", fid, pid)

    # ---------------- storage ----------------
    @when(app.get("/api/v2/patient/{pid}/storage"))
    def storage(pid: str, c: Ctx = pw):
        pid = _uid(pid, "person")
        cp = caps()
        with tx("mb_app", c.db()) as cur:
            r = run(cur, c, "records.storage.read", "mb.rec_storage(%s)", (pid,), "patient", pid, pid)
        used = int(r["used"])
        return {**r, "used": used, "limit": cp.max_person, "file_limit": cp.max_file, "percent": min(100, round(used * 100 / cp.max_person)) if cp.max_person else 0}

    # ---------------- sharing with a doctor ----------------
    @when(app.post("/api/v2/documents/share", status_code=201))
    def share(body: ShareIn, c: Ctx = pw, idempotency_key: str = Header(default="")):
        pid = _uid(body.patient_id, "person")
        ids = sorted({_uid(x) for x in body.document_ids})
        doc = _uid(body.doctor_id, "doctor")
        if not body.consent:
            raise Problem(403, "consent_required", "Please read and accept the sharing notice first.")
        h.fresh(c, "records.share")  # sharing medical files: confirm it is you
        lang = body.language if body.language in ("en", "te", "hi") else "en"
        key = replay.key_of(c.p.user_id, f"records.share:{pid}", {"ids": ids, "doctor": doc, "days": body.days}, idempotency_key)

        def go():
            with tx("mb_app", c.db()) as cur:
                return run(cur, c, "records.share", "mb.rec_share(%s, %s::uuid[], %s, %s, %s, %s)", (pid, ids, doc, body.days, lang, S.env), "patient", pid, pid)

        return replay.once(key, go)

    @when(app.get("/api/v2/doctor/shared-documents"))
    def shared_with_me(c: Ctx = aw):
        if "doctor" not in c.roles:
            raise Problem(403, "forbidden", "Doctors only.")
        with tx("mb_app", c.db()) as cur:
            grants = run(cur, c, "records.shared.list", "mb.rec_shared_with_me()", (), "access_grant")
        return {"items": [{**g, "documents": [doc_out({**d, "patient_id": g["patient_id"]}) for d in g["documents"]]} for g in grants]}
