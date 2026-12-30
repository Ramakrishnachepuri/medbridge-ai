"""Service 5, medical document storage: the ``BlobStore`` interface (revised D5, owner decision D21).

Every adapter stores ciphertext only. ``seal`` and ``unseal`` below do envelope encryption before bytes reach any
store: a fresh 256-bit data key per file, AES-256-GCM over the file with associated data bound to the owner and the
blob id, and the data key wrapped by the KeyManager (``env_key``: derived from SAAS_FIELD_KEY). The SHA-256 of
the plain file is kept and checked on every read; a read by anyone but the owner is refused.

Adapters (SAAS_BLOB_ADAPTER, default ``postgres_sealed``):
* ``postgres_sealed``  working  sealed bytes in one Postgres table (D21). The table is created by P5.L's
  migration (0060 ``document_blobs``, number provisional until merge; reached through definer functions,
  ``DefinerSealedBlobStore``; the DDL below is F0's scratch-table copy for its contract tests). Caps,
  configurable: SAAS_BLOB_MAX_FILE_MB (5), SAAS_BLOB_MAX_PERSON_MB (25), SAAS_BLOB_PLATFORM_CAP_MB (400),
  SAAS_BLOB_ALERT_MB (300).
* ``device_only``      working  nothing leaves the phone (today's behaviour for P5 originals); put records only
  the size and the checksum, get answers "on device".
* ``memory``           mock     in-process dict (tests, demo)
* ``s3`` (AWS S3 Mumbai), ``r2`` (Cloudflare R2), ``neon_object``, ``azure_blob``: needs paid activation (code).
  ``ObjectStoreBlobStore`` is the object-storage shape (key layout, metadata, the same envelope); its network
  calls are disabled until activation.

``migrate(src, dst, ref, owner)`` copies one blob between stores, checks the SHA-256 and returns the new ref; the
caller switches its row to the new ref and deletes the old copy after 7 days (rollback: switch the row back).
"""

from __future__ import annotations

import hashlib
import os
import re
import threading
import uuid
from collections.abc import Callable
from contextlib import AbstractContextManager
from dataclasses import dataclass
from typing import Protocol

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from .base import AdapterRefused, NotActivated

MB = 1024 * 1024
CONTENT_TYPES = ("application/pdf", "image/jpeg", "image/png")
BODY_VERSION = b"b1"
_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
_TABLE = re.compile(r"^[a-z_][a-z0-9_]{0,40}(\.[a-z_][a-z0-9_]{0,40})?$")

# Proposed DDL for P5.L (migration number assigned at merge). F0 tests create it in a scratch schema only.
DOCUMENT_BLOBS_DDL = """
CREATE TABLE {table} (
  id           uuid PRIMARY KEY,
  owner_id     uuid NOT NULL,
  size_bytes   integer NOT NULL CHECK (size_bytes > 0),
  sha256       bytea NOT NULL CHECK (octet_length(sha256) = 32),
  content_type text NOT NULL CHECK (content_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  key_ref      text NOT NULL,
  wrapped_key  bytea NOT NULL,
  body_enc     bytea NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON {table} (owner_id);
"""


class BlobRefused(AdapterRefused):
    """file_too_large | person_cap | platform_cap | wrong_owner | not_found | bad_type | empty | on_device"""


class BlobIntegrityError(RuntimeError):
    """The bytes read back do not match the SHA-256 recorded at upload (never served)."""


@dataclass(frozen=True)
class Caps:
    max_file: int = 5 * MB
    max_person: int = 25 * MB
    platform_cap: int = 400 * MB
    alert_at: int = 300 * MB

    @classmethod
    def from_env(cls) -> Caps:
        def mb(key: str, default: int) -> int:
            raw = os.environ.get(key, "").strip()
            if not raw:
                return default * MB
            if not re.fullmatch(r"\d{1,6}", raw) or int(raw) <= 0:
                raise ValueError(f"{key} must be a whole number of MB above 0")
            return int(raw) * MB

        c = cls(mb("SAAS_BLOB_MAX_FILE_MB", 5), mb("SAAS_BLOB_MAX_PERSON_MB", 25), mb("SAAS_BLOB_PLATFORM_CAP_MB", 400), mb("SAAS_BLOB_ALERT_MB", 300))
        if not (c.max_file <= c.max_person <= c.platform_cap and c.alert_at <= c.platform_cap):
            raise ValueError("blob caps must satisfy file <= person <= platform and alert <= platform")
        return c


@dataclass(frozen=True)
class BlobRef:
    ref: str
    size: int
    sha256: str  # hex
    content_type: str
    alert: bool = False  # platform usage passed the alert level with this upload


@dataclass(frozen=True)
class Sealed:
    blob_id: str
    owner: str
    size: int
    sha256: bytes
    content_type: str
    key_ref: str
    wrapped_key: bytes
    body: bytes


class BlobStore(Protocol):
    name: str

    def put(self, owner: str, data: bytes, content_type: str) -> BlobRef: ...
    def get(self, ref: str, owner: str) -> bytes: ...
    def head(self, ref: str, owner: str) -> BlobRef: ...
    def delete(self, ref: str, owner: str) -> bool: ...
    def list(self, owner: str) -> list[BlobRef]: ...
    def usage(self, owner: str | None = None) -> int: ...


def _aad(owner: str, blob_id: str) -> bytes:
    return f"mb-blob|{owner}|{blob_id}".encode()


def _owner(owner: str) -> str:
    o = str(owner).strip().lower()
    if not _UUID.match(o):
        raise BlobRefused("bad_owner")
    return o


def seal(keys, owner: str, data: bytes, content_type: str, blob_id: str | None = None) -> Sealed:
    owner = _owner(owner)
    if not data:
        raise BlobRefused("empty")
    if content_type not in CONTENT_TYPES:
        raise BlobRefused("bad_type")
    blob_id = blob_id or str(uuid.uuid4())
    dek = AESGCM.generate_key(bit_length=256)
    nonce = os.urandom(12)
    body = BODY_VERSION + nonce + AESGCM(dek).encrypt(nonce, data, _aad(owner, blob_id))
    wrapped, key_ref = keys.wrap("blob", dek, _aad(owner, blob_id))
    return Sealed(blob_id, owner, len(data), hashlib.sha256(data).digest(), content_type, key_ref, wrapped, body)


def unseal(keys, s: Sealed) -> bytes:
    aad = _aad(s.owner, s.blob_id)
    if s.body[:2] != BODY_VERSION:
        raise BlobIntegrityError("unknown blob format")
    dek = keys.unwrap("blob", s.wrapped_key, s.key_ref, aad)
    data = AESGCM(dek).decrypt(s.body[2:14], s.body[14:], aad)
    if hashlib.sha256(data).digest() != s.sha256 or len(data) != s.size:
        raise BlobIntegrityError("checksum mismatch")
    return data


def _check_caps(caps: Caps, size: int, person_used: int, platform_used: int) -> bool:
    if size > caps.max_file:
        raise BlobRefused("file_too_large")
    if person_used + size > caps.max_person:
        raise BlobRefused("person_cap")
    if platform_used + size > caps.platform_cap:
        raise BlobRefused("platform_cap")
    return platform_used + size >= caps.alert_at


def _ref_id(prefix: str, ref: str) -> str:
    if not ref.startswith(prefix + ":") or not _UUID.match(ref[len(prefix) + 1 :]):
        raise BlobRefused("not_found")
    return ref[len(prefix) + 1 :]


class MemoryBlobStore:
    """Mock: the same sealing, caps and checks as postgres_sealed, kept in a dict (tests and demo only)."""

    name = "memory"
    prefix = "mem"

    def __init__(self, keys, caps: Caps | None = None):
        self.keys, self.caps = keys, caps or Caps()
        self.rows: dict[str, Sealed] = {}
        self._lock = threading.Lock()

    def usage(self, owner: str | None = None) -> int:
        return sum(r.size for r in self.rows.values() if owner is None or r.owner == _owner(owner))

    def put(self, owner: str, data: bytes, content_type: str) -> BlobRef:
        s = seal(self.keys, owner, data, content_type)
        with self._lock:
            alert = _check_caps(self.caps, s.size, self.usage(s.owner), self.usage())
            self.rows[s.blob_id] = s
        return BlobRef(f"{self.prefix}:{s.blob_id}", s.size, s.sha256.hex(), s.content_type, alert)

    def _row(self, ref: str, owner: str) -> Sealed:
        r = self.rows.get(_ref_id(self.prefix, ref))
        if r is None:
            raise BlobRefused("not_found")
        if r.owner != _owner(owner):
            raise BlobRefused("wrong_owner")
        return r

    def get(self, ref: str, owner: str) -> bytes:
        return unseal(self.keys, self._row(ref, owner))

    def head(self, ref: str, owner: str) -> BlobRef:
        r = self._row(ref, owner)
        return BlobRef(ref, r.size, r.sha256.hex(), r.content_type)

    def delete(self, ref: str, owner: str) -> bool:
        r = self._row(ref, owner)
        with self._lock:
            return self.rows.pop(r.blob_id, None) is not None

    def list(self, owner: str) -> list[BlobRef]:
        o = _owner(owner)
        return [BlobRef(f"{self.prefix}:{r.blob_id}", r.size, r.sha256.hex(), r.content_type) for r in self.rows.values() if r.owner == o]


class PostgresSealedBlobStore:
    """D21: sealed bytes in Postgres. ``connect`` returns a context manager yielding a dict-row cursor inside one
    transaction (P5.L passes ``lambda: tx("mb_app", ctx)`` so row-level security applies; tests pass a scratch
    connection). Caps are checked under a transaction-level advisory lock so two uploads cannot pass a cap together."""

    name = "postgres_sealed"
    prefix = "pgs"
    LOCK_KEY = 2026122801

    def __init__(self, keys, connect: Callable[[], AbstractContextManager], table: str = "document_blobs", caps: Caps | None = None):
        if not _TABLE.match(table):
            raise ValueError("bad table name")
        self.keys, self.connect, self.table, self.caps = keys, connect, table, caps or Caps()

    def usage(self, owner: str | None = None) -> int:
        with self.connect() as cur:
            return self._usage(cur, owner)

    def _usage(self, cur, owner: str | None) -> int:
        if owner is None:
            cur.execute(f"SELECT coalesce(sum(size_bytes), 0) AS n FROM {self.table}")
        else:
            cur.execute(f"SELECT coalesce(sum(size_bytes), 0) AS n FROM {self.table} WHERE owner_id = %s", (_owner(owner),))
        return int(cur.fetchone()["n"])

    def put(self, owner: str, data: bytes, content_type: str) -> BlobRef:
        s = seal(self.keys, owner, data, content_type)
        with self.connect() as cur:
            cur.execute("SELECT pg_advisory_xact_lock(%s)", (self.LOCK_KEY,))
            alert = _check_caps(self.caps, s.size, self._usage(cur, s.owner), self._usage(cur, None))
            cur.execute(
                f"INSERT INTO {self.table} (id, owner_id, size_bytes, sha256, content_type, key_ref, wrapped_key, body_enc) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
                (s.blob_id, s.owner, s.size, s.sha256, s.content_type, s.key_ref, s.wrapped_key, s.body),
            )
        return BlobRef(f"{self.prefix}:{s.blob_id}", s.size, s.sha256.hex(), s.content_type, alert)

    def _row(self, cur, ref: str, owner: str, body: bool) -> dict:
        cols = "id, owner_id, size_bytes, sha256, content_type, key_ref, wrapped_key" + (", body_enc" if body else "")
        cur.execute(f"SELECT {cols} FROM {self.table} WHERE id = %s", (_ref_id(self.prefix, ref),))
        r = cur.fetchone()
        if r is None:
            raise BlobRefused("not_found")
        if str(r["owner_id"]) != _owner(owner):
            raise BlobRefused("wrong_owner")
        return r

    def get(self, ref: str, owner: str) -> bytes:
        with self.connect() as cur:
            r = self._row(cur, ref, owner, True)
        s = Sealed(str(r["id"]), str(r["owner_id"]), r["size_bytes"], bytes(r["sha256"]), r["content_type"], r["key_ref"], bytes(r["wrapped_key"]), bytes(r["body_enc"]))
        return unseal(self.keys, s)

    def head(self, ref: str, owner: str) -> BlobRef:
        with self.connect() as cur:
            r = self._row(cur, ref, owner, False)
        return BlobRef(ref, r["size_bytes"], bytes(r["sha256"]).hex(), r["content_type"])

    def delete(self, ref: str, owner: str) -> bool:
        with self.connect() as cur:
            r = self._row(cur, ref, owner, False)
            cur.execute(f"DELETE FROM {self.table} WHERE id = %s", (r["id"],))
            return cur.rowcount == 1

    def list(self, owner: str) -> list[BlobRef]:
        with self.connect() as cur:
            cur.execute(f"SELECT id, size_bytes, sha256, content_type FROM {self.table} WHERE owner_id = %s ORDER BY created_at, id", (_owner(owner),))
            return [BlobRef(f"{self.prefix}:{r['id']}", r["size_bytes"], bytes(r["sha256"]).hex(), r["content_type"]) for r in cur.fetchall()]


class DefinerSealedBlobStore(PostgresSealedBlobStore):
    """P5.L: the same postgres_sealed adapter on the migrated ``mb.document_blobs`` table (0060), which the API role
    cannot touch directly (FORCE RLS, no grant). Every call goes through a SECURITY DEFINER function that checks who
    the caller is to the owner (``rec_blob_*``), so the sealing, the caps and the checksums stay here in the adapter
    and the access rules stay in the database. ``connect`` yields the request's own cursor (RLS context set), so an
    upload and its library row commit or roll back together."""

    def __init__(self, keys, connect: Callable[[], AbstractContextManager], caps: Caps | None = None):
        super().__init__(keys, connect, "document_blobs", caps)

    REFUSALS = ("not_found", "wrong_owner", "file_too_large", "person_cap", "platform_cap", "forbidden")

    def _run(self, cur, sql: str, params: tuple):
        """One definer call in its own savepoint; a refusal comes back as BlobRefused (code only, no content)."""
        import psycopg

        try:
            with cur.connection.transaction():
                cur.execute(sql, params)
        except psycopg.errors.RaiseException as e:
            code = str(e.diag.message_primary or "").partition(":")[0]
            raise BlobRefused(code if code in self.REFUSALS else "refused") from e

    def _caps_json(self) -> str:
        import json

        c = self.caps
        return json.dumps({"max_file": c.max_file, "max_person": c.max_person, "platform_cap": c.platform_cap, "alert_at": c.alert_at})

    def usage(self, owner: str | None = None) -> int:
        with self.connect() as cur:
            self._run(cur, "SELECT mb.rec_blob_usage(%s) AS n", (None if owner is None else _owner(owner),))
            return int(cur.fetchone()["n"])

    def put(self, owner: str, data: bytes, content_type: str) -> BlobRef:
        if len(data) > self.caps.max_file:  # refuse before sealing; the database checks every cap again under its lock
            raise BlobRefused("file_too_large")
        s = seal(self.keys, owner, data, content_type)
        with self.connect() as cur:
            self._run(
                cur,
                "SELECT mb.rec_blob_put(%s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb) AS r",
                (s.owner, s.blob_id, s.size, s.sha256, s.content_type, s.key_ref, s.wrapped_key, s.body, self._caps_json()),
            )
            r = cur.fetchone()["r"]
        return BlobRef(f"{self.prefix}:{s.blob_id}", s.size, s.sha256.hex(), s.content_type, bool(r["alert"]))

    def _row(self, cur, ref: str, owner: str, body: bool) -> dict:
        self._run(cur, "SELECT * FROM mb.rec_blob_get(%s, %s, %s)", (_owner(owner), _ref_id(self.prefix, ref), body))
        r = cur.fetchone()
        if r is None:
            raise BlobRefused("not_found")
        return r

    def delete(self, ref: str, owner: str) -> bool:
        with self.connect() as cur:
            self._run(cur, "SELECT mb.rec_blob_delete(%s, %s) AS ok", (_owner(owner), _ref_id(self.prefix, ref)))
            return bool(cur.fetchone()["ok"])

    def list(self, owner: str) -> list[BlobRef]:
        with self.connect() as cur:
            self._run(cur, "SELECT * FROM mb.rec_blob_list(%s)", (_owner(owner),))
            return [BlobRef(f"{self.prefix}:{r['id']}", r["size_bytes"], bytes(r["sha256"]).hex(), r["content_type"]) for r in cur.fetchall()]


class DeviceOnlyBlobStore:
    """The original stays on the phone (today's P5 behaviour). The server keeps nothing: put returns a ref with the
    size and checksum for the caller's own record, every read answers ``on_device``."""

    name = "device_only"

    def put(self, owner: str, data: bytes, content_type: str) -> BlobRef:
        _owner(owner)
        if not data:
            raise BlobRefused("empty")
        if content_type not in CONTENT_TYPES:
            raise BlobRefused("bad_type")
        return BlobRef(f"dev:{uuid.uuid4()}", len(data), hashlib.sha256(data).hexdigest(), content_type)

    def get(self, ref: str, owner: str) -> bytes:
        raise BlobRefused("on_device")

    def head(self, ref: str, owner: str) -> BlobRef:
        raise BlobRefused("on_device")

    def delete(self, ref: str, owner: str) -> bool:
        return False

    def list(self, owner: str) -> list[BlobRef]:
        return []

    def usage(self, owner: str | None = None) -> int:
        return 0


class ObjectStoreBlobStore:
    """Object storage shape (S3 Mumbai, R2, Neon object storage, Azure Blob): object key
    ``<prefix>/<owner>/<blob id>``, metadata (size, sha256, content type, key ref, wrapped key) as object metadata,
    the same envelope as above. Disabled until the owner activates a bucket: every call raises NotActivated and no
    network client is created. Activation adds the signed HTTP client, recorded contract cassettes and the
    migration rehearsal (PROVIDERS.md)."""

    def __init__(self, name: str, keys=None, caps: Caps | None = None):
        self.name, self.keys, self.caps = name, keys, caps or Caps()

    def object_key(self, owner: str, blob_id: str) -> str:
        return f"medbridge/{_owner(owner)}/{blob_id}"

    def _off(self, *a, **k):
        raise NotActivated(self.name)

    put = get = head = delete = list = usage = _off


def migrate(src: BlobStore, dst: BlobStore, ref: str, owner: str) -> BlobRef:
    """Copy one blob to another store and verify the checksum (the old copy is kept)."""
    meta = src.head(ref, owner)
    data = src.get(ref, owner)
    new = dst.put(owner, data, meta.content_type)
    if new.sha256 != meta.sha256 or dst.get(new.ref, owner) != data:
        dst.delete(new.ref, owner)
        raise BlobIntegrityError("copy does not match the original")
    return new


def make(name: str, env: str, keys=None, connect=None, table: str = "document_blobs", definer: bool | None = None):
    """``postgres_sealed`` on the migrated ``document_blobs`` table (the default) is the definer-function store P5.L
    uses; a scratch table (F0 contract tests) keeps direct SQL."""
    from . import key_manager

    if name == "device_only":
        return DeviceOnlyBlobStore()
    keys = keys or key_manager.make("env_key", env)
    caps = Caps.from_env()
    if name == "memory":
        return MemoryBlobStore(keys, caps)
    if name == "postgres_sealed":
        if definer is None:
            definer = table == "document_blobs"
        if connect is None:
            from ..db import tx

            def connect():
                return tx("mb_app")

        return DefinerSealedBlobStore(keys, connect, caps) if definer else PostgresSealedBlobStore(keys, connect, table, caps)
    return ObjectStoreBlobStore(name, keys, caps)
