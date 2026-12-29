"""Services 4, 8, 10 and 11 and the identity part of 7: database, hosting, monitoring, backup, identity provider.

These have little or no call surface (Postgres speaks its own protocol; hosting is a container and an environment
contract), so their adapters are profiles: what runs, its limits, and how to switch. Monitoring and backup have a
small call surface each.

* ``DatabaseProfile`` (SAAS_DATABASE_PROFILE): ``neon_free`` (prod default) and ``local_postgres`` (other envs),
  working; ``neon_launch``, ``neon_scale`` (plan change only) and ``render_postgres``, ``rds_mumbai``,
  ``cloudsql_mumbai`` (dump and restore) need paid activation (config).
* ``HostingProfile`` (SAAS_HOSTING_PROFILE): ``render_free`` (prod default), ``local_docker``, working;
  ``render_paid`` (plan change), ``cloud_run_mumbai``, ``aws_mumbai`` (redeploy the same image) need paid
  activation (config).
* ``ErrorReporter`` (SAAS_MONITORING_ADAPTER): ``noop`` (default: nothing is sent, as before F0), ``log`` (one
  scrubbed log line: error class and route only), working; ``sentry`` needs paid activation (code), disabled stub.
  The hash-chained audit log stays the source of truth for who did what and is not an adapter.
* ``BackupTarget`` (SAAS_BACKUP_TARGET): ``owner_local`` (working, script level: the owner's encrypted dumps;
  push, list and fetch of already-encrypted files with a SHA-256 manifest; plaintext is refused);
  ``s3_object_lock``, ``r2`` need paid activation (code), disabled stubs.
* ``IdentityProvider`` (SAAS_IDP_ADAPTER): ``google`` (working: the existing OIDC redirect with PKCE, state and
  nonce in oidc.py and the ID token check in idtoken.py; this profile describes it and does not rewire it);
  ``microsoft``, ``apple``, ``saml`` need paid or later activation (code), disabled stubs.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import shutil
from dataclasses import dataclass
from pathlib import Path

from .base import NotActivated, ProviderError


@dataclass(frozen=True)
class Profile:
    name: str
    service: str
    summary: str

    def describe(self) -> dict:
        return {"name": self.name, "service": self.service, "summary": self.summary}


DB_PROFILES = {
    "neon_free": "Neon Free, PostgreSQL 16 over TLS (verify-full), 1 GB storage, 100 CU-hours a month, 6 hours of restore",
    "local_postgres": "PostgreSQL 16 on this machine or in CI (dev, test, demo, review)",
    "neon_launch": "Neon Launch plan (same project, plan change only)",
    "neon_scale": "Neon Scale plan (same project; for HIPAA and SLA)",
    "render_postgres": "Render Postgres (dump and restore)",
    "rds_mumbai": "Amazon RDS PostgreSQL 16, Mumbai (dump and restore)",
    "cloudsql_mumbai": "Google Cloud SQL PostgreSQL 16, Mumbai (dump and restore)",
}
HOST_PROFILES = {
    "render_free": "Render Free web service, Singapore: sleeps after 15 minutes idle, 512 MB, 750 instance hours a month",
    "local_docker": "docker/saas-api.Dockerfile on a developer machine or CI",
    "render_paid": "Render paid instance (plan change, same service)",
    "cloud_run_mumbai": "Google Cloud Run, Mumbai (the same image and environment contract)",
    "aws_mumbai": "AWS App Runner or ECS, Mumbai (the same image and environment contract)",
}
IDP = {"google": "Google OIDC (own core: sessions, codes, TOTP, passkeys, step-up stay MedBridge's)"}


# ---------------- monitoring ----------------
_SAFE_TAG = re.compile(r"^[a-z_]{1,30}$")
_SAFE_VAL = re.compile(r"^[A-Za-z0-9_./{}:-]{1,80}$")


def scrub(exc: BaseException | str, tags: dict | None = None) -> dict:
    """Only the error class and allow-listed tags with plain values; never a message, a value or a body."""
    out = {"error": exc.__class__.__name__ if isinstance(exc, BaseException) else ("message" if exc else "")}
    for k, v in (tags or {}).items():
        if k in ("route", "service", "adapter", "status", "release") and _SAFE_TAG.match(k) and _SAFE_VAL.match(str(v)):
            out[k] = str(v)
    return out


class NoopReporter:
    name = "noop"

    def capture(self, exc: BaseException | str, tags: dict | None = None) -> dict:
        return scrub(exc, tags)


class LogReporter:
    name = "log"
    log = logging.getLogger("medbridge.saas.errors")

    def capture(self, exc: BaseException | str, tags: dict | None = None) -> dict:
        s = scrub(exc, tags)
        self.log.warning("error_report %s", json.dumps(s, sort_keys=True))
        return s


class StubReporter:
    def __init__(self, name: str):
        self.name = name

    def capture(self, exc, tags=None):
        raise NotActivated(self.name)


# ---------------- backup ----------------
_NAME = re.compile(r"^[A-Za-z0-9._-]{1,120}$")
PLAIN_MARKERS = (b"PGDMP", b"--", b"SET ", b"CREATE ", b"COPY ", b"\x1f\x8b")  # pg_dump outputs and gzip


class OwnerLocalTarget:
    """Script-level target on the owner's own computer (scripts/prod/backup.sh writes the encrypted dump). Only
    already-encrypted files are accepted: a plain pg_dump, SQL text or gzip is refused."""

    name = "owner_local"

    def __init__(self, root: str | os.PathLike | None = None):
        self.root = Path(root or os.environ.get("SAAS_BACKUP_DIR", "") or Path.home() / "medbridge-backups")

    def push(self, path: str | os.PathLike, manifest: dict) -> dict:
        p = Path(path)
        if not _NAME.match(p.name):
            raise ProviderError("bad_name")
        head = p.open("rb").read(16)
        if any(head.startswith(m) for m in PLAIN_MARKERS):
            raise ProviderError("not_encrypted")
        digest = hashlib.sha256(p.read_bytes()).hexdigest()
        if manifest.get("sha256") != digest:
            raise ProviderError("manifest_mismatch")
        self.root.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(p, self.root / p.name)
        (self.root / (p.name + ".manifest.json")).write_text(json.dumps({**manifest, "file": p.name}, sort_keys=True), encoding="utf-8")
        return {"file": p.name, "sha256": digest}

    def list(self) -> list[dict]:
        if not self.root.exists():
            return []
        return [json.loads(m.read_text(encoding="utf-8")) for m in sorted(self.root.glob("*.manifest.json"))]

    def fetch(self, name: str, dest: str | os.PathLike) -> Path:
        if not _NAME.match(name):
            raise ProviderError("bad_name")
        src = self.root / name
        man = json.loads((self.root / (name + ".manifest.json")).read_text(encoding="utf-8"))
        if hashlib.sha256(src.read_bytes()).hexdigest() != man["sha256"]:
            raise ProviderError("checksum_mismatch")
        out = Path(dest) / name
        shutil.copyfile(src, out)
        return out


class StubTarget:
    def __init__(self, name: str):
        self.name = name

    def _off(self, *a, **k):
        raise NotActivated(self.name)

    push = list = fetch = _off


def make_profile(service: str, name: str, env: str):
    table = {"database": DB_PROFILES, "hosting": HOST_PROFILES, "identity_provider": IDP}[service]
    if name in table:
        return Profile(name, service, table[name])

    class _Stub:
        def describe(self):
            raise NotActivated(name)

    s = _Stub()
    s.name = name
    return s


def make_reporter(name: str, env: str):
    return {"noop": NoopReporter, "log": LogReporter}.get(name, lambda: StubReporter(name))()


def make_backup(name: str, env: str):
    return OwnerLocalTarget() if name == "owner_local" else StubTarget(name)
