"""M13: supporting documents for doctor and clinic applications (flag SAAS_FLAG_PROFESSIONAL_ONBOARDING, off by
default; migration 0055). Every route answers 404 while the flag is off.

    GET    /api/v2/onboarding/{kind}/documents                    my files for that application (no content)
    POST   /api/v2/onboarding/{kind}/documents?label=...          add one file (the request body is the file)
    GET    /api/v2/onboarding/documents/{doc_id}                  open my own file
    DELETE /api/v2/onboarding/documents/{doc_id}                  remove my file (only before I send the application)
    GET    /api/v2/admin/applications/{aid}/documents             platform admin (authenticator): the files sent
    GET    /api/v2/admin/applications/{aid}/documents/{doc_id}    platform admin (authenticator): open one (audited)

Rules:
* PDF, JPEG or PNG only, decided by the file's own first bytes (the declared type must agree); at most 2 MB a file
  and 5 files a kind; an empty file is refused;
* the file is sealed with the existing field key (fieldcrypt, AES-256-GCM) before it reaches the database, bound to
  its owner and its id, and its SHA-256 is kept so an opened file is checked against what was uploaded;
* an applicant reaches only their own files; a platform admin only the files linked to a sent application;
* a file is answered as an attachment with nosniff and no caching; no file name, label or content is logged.
"""

from __future__ import annotations

import base64
import hashlib
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal

import psycopg
from fastapi import Depends, FastAPI, Request
from fastapi.responses import Response

from . import fieldcrypt
from .auth import PLATFORM_TENANT, Principal
from .db import DbContext, tx
from .flags import Flags
from .settings import SaasSettings

COLUMN = "onboarding_documents.body_enc"
MAX_BYTES = 2 * 1024 * 1024
LABELS = ("registration_certificate", "degree_certificate", "identity_proof", "clinic_licence", "other")
TYPES = {"application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png"}


def sniff(data: bytes) -> str | None:
    """The file's real type from its first bytes, or None for anything else."""
    if data[:5] == b"%PDF-":
        return "application/pdf"
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    return None


def binding(owner: str, doc_id: str) -> str:
    return f"{str(owner).lower()}/{str(doc_id).lower()}"


@dataclass
class Helpers:
    s: SaasSettings
    flags: Flags
    principal: Callable
    context: Callable
    require_mfa: Callable
    is_verification: Callable[[str], bool] | None = None


def register(app: FastAPI, h: Helpers) -> None:  # noqa: C901 - one place for the document routes
    S, F = h.s, h.flags
    from .app import Problem

    def when(on: bool, deco):
        return deco if on else (lambda fn: fn)

    def me(p: Principal) -> DbContext:
        if h.is_verification and h.is_verification(p.email):
            raise Problem(403, "forbidden", "This account cannot apply.")
        if S.env == "prod":
            # Pilot accounts (open or pilot list) accept the current pilot notice before any application route
            # works: the same refusal as every other notice-gated route (app.context, app.invitee_context).
            from . import pilot

            with tx("mb_auth") as cur:
                required = pilot.notice_required(cur, p.user_id)
            if required:
                raise Problem(403, "pilot_notice_required", "Please read and accept the pilot notice first.")
        return DbContext(user_id=p.user_id, tenant_id=PLATFORM_TENANT, aal=p.aal)

    def call(ctx: DbContext, sql: str, params: tuple):
        with tx("mb_app", ctx) as cur:
            try:
                with cur.connection.transaction():
                    cur.execute(f"SELECT {sql} AS r", params)
                    return cur.fetchone()["r"]
            except psycopg.errors.RaiseException as e:
                code, _, text = str(e.diag.message_primary or "refused").partition(":")
                st = {"already_submitted": 409, "not_found": 404, "forbidden": 403, "too_many": 409}.get(code, 422)
                raise Problem(st, code if st != 422 else "refused", text.strip() or "That did not work.") from e

    def kind_of(kind: str) -> str:
        if kind not in ("doctor", "clinic"):
            raise Problem(404, "not_found", "Not found.")
        return kind

    def uid(v: str) -> str:
        try:
            return str(uuid.UUID(v))
        except ValueError as e:
            raise Problem(404, "not_found", "That file was not found.") from e

    def answer(r: dict) -> Response:
        blob = base64.b64decode(r["body"])
        try:
            data = fieldcrypt.open_bytes(S, COLUMN, binding(r["owner"], r["id"]), blob)
        except Exception as e:  # noqa: BLE001 - an unreadable file is refused, never shown half-read
            raise Problem(409, "unreadable", "This file cannot be opened.") from e
        if hashlib.sha256(data).hexdigest() != r["sha256"]:
            raise Problem(409, "unreadable", "This file cannot be opened.")
        return Response(
            content=data,
            media_type=r["content_type"],
            headers={
                "Content-Disposition": f'attachment; filename="document{TYPES[r["content_type"]]}"',
                "X-Content-Type-Options": "nosniff",
                "Cache-Control": "no-store",
            },
        )

    @when(F.professional_onboarding, app.get("/api/v2/onboarding/{kind}/documents"))
    def list_mine(kind: str, p: Principal = Depends(h.principal)):
        return {"items": call(me(p), "mb.onboarding_docs_mine(%s)", (kind_of(kind),))}

    @when(F.professional_onboarding, app.post("/api/v2/onboarding/{kind}/documents", status_code=201))
    async def add(
        kind: str,
        request: Request,
        label: Literal["registration_certificate", "degree_certificate", "identity_proof", "clinic_licence", "other"] = "other",
        p: Principal = Depends(h.principal),
    ):
        k = kind_of(kind)
        ctx = me(p)
        declared = (request.headers.get("content-type") or "").split(";")[0].strip().lower()
        try:
            length = int(request.headers.get("content-length") or "0")
        except ValueError:
            length = 0
        if length > MAX_BYTES:
            raise Problem(413, "too_large", "Each file can be at most 2 MB.")
        data = b""
        async for chunk in request.stream():
            data += chunk
            if len(data) > MAX_BYTES:
                raise Problem(413, "too_large", "Each file can be at most 2 MB.")
        if not data:
            raise Problem(422, "empty_file", "That file is empty.")
        real = sniff(data)
        if real is None or declared not in TYPES or declared != real:
            raise Problem(415, "file_type", "Please add a PDF, JPEG or PNG file.")
        doc_id = str(uuid.uuid4())
        sealed = fieldcrypt.seal_bytes(S, COLUMN, binding(p.user_id, doc_id), data)
        return call(ctx, "mb.onboarding_doc_add(%s, %s, %s, %s, %s, %s, %s)", (doc_id, k, label, real, len(data), hashlib.sha256(data).digest(), sealed))

    @when(F.professional_onboarding, app.get("/api/v2/onboarding/documents/{doc_id}"))
    def open_mine(doc_id: str, p: Principal = Depends(h.principal)):
        return answer(call(me(p), "mb.onboarding_doc_body_mine(%s)", (uid(doc_id),)))

    @when(F.professional_onboarding, app.delete("/api/v2/onboarding/documents/{doc_id}"))
    def remove(doc_id: str, p: Principal = Depends(h.principal)):
        return call(me(p), "mb.onboarding_doc_remove(%s)", (uid(doc_id),))

    def platform_admin(c) -> DbContext:
        h.require_mfa(c)
        if c.tenant_id != PLATFORM_TENANT or "platform_admin" not in c.roles:
            raise Problem(403, "forbidden", "Only a platform admin can review applications.")
        return c.db()

    @when(F.professional_onboarding and F.applications, app.get("/api/v2/admin/applications/{aid}/documents"))
    def list_admin(aid: str, c=Depends(h.context)):
        ctx = platform_admin(c)
        return {"items": call(ctx, "mb.onboarding_docs_admin(%s)", (uid(aid),))}

    @when(F.professional_onboarding and F.applications, app.get("/api/v2/admin/applications/{aid}/documents/{doc_id}"))
    def open_admin(aid: str, doc_id: str, c=Depends(h.context)):
        ctx = platform_admin(c)
        return answer(call(ctx, "mb.onboarding_doc_body_admin(%s, %s)", (uid(aid), uid(doc_id))))
