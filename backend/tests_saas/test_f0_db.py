"""F0 against PostgreSQL 16 (synthetic data): the postgres_sealed BlobStore runs the same contract as the memory
store, on the DDL proposed for P5.L created in a scratch schema of the throwaway test database (no migration);
caps hold under concurrent uploads; the Postgres rate limiter and budget counter; the gateway's audit row in the
hash-chained audit log; the status endpoint lists every provider slot; the API refuses to start on a stub."""

from __future__ import annotations

import contextlib
import threading

import psycopg
import pytest
from psycopg.rows import dict_row

from medbridge.saas.providers import blob_store, key_manager, rate_limit
from medbridge.saas.providers import gateway as gw
from medbridge.saas.settings import get_saas_settings

from .f0_contracts import OWNER_A, OWNER_B, blob_caps_contract, blob_contract
from .test_f0_contracts import rate_limit_contract

TABLE = "f0_scratch.document_blobs"


@pytest.fixture
def scratch(db_url):
    with psycopg.connect(db_url, autocommit=True) as c:
        c.execute("CREATE SCHEMA f0_scratch")
        c.execute(blob_store.DOCUMENT_BLOBS_DDL.format(table=TABLE))

    @contextlib.contextmanager
    def connect():
        with psycopg.connect(db_url, row_factory=dict_row) as conn:
            with conn.transaction():
                with conn.cursor() as cur:
                    yield cur

    yield connect
    with psycopg.connect(db_url, autocommit=True) as c:
        c.execute("DROP SCHEMA f0_scratch CASCADE")


def _store(connect, caps=None):
    return blob_store.PostgresSealedBlobStore(key_manager.make("env_key", "test", get_saas_settings()), connect, TABLE, caps)


def test_postgres_sealed_blob_contract(scratch, db_url):
    s = _store(scratch)
    blob_contract(s)
    blob_caps_contract(lambda caps: _store(scratch, caps))


def test_postgres_sealed_stores_ciphertext_only(scratch, db_url):
    s = _store(scratch)
    marker = b"%PDF-1.4 SYNTHETIC-MARKER-f0 Hb 9.1"
    ref = s.put(OWNER_A, marker, "application/pdf")
    with psycopg.connect(db_url) as c:
        body, wrapped, sha = c.execute(f"SELECT body_enc, wrapped_key, sha256 FROM {TABLE} WHERE id = %s", (ref.ref.split(":", 1)[1],)).fetchone()
    assert b"SYNTHETIC-MARKER" not in bytes(body) and b"Hb 9.1" not in bytes(body) and len(bytes(sha)) == 32 and bytes(wrapped)[:2] == b"k1"
    assert s.get(ref.ref, OWNER_A) == marker


def test_postgres_sealed_caps_hold_under_concurrent_uploads(scratch):
    s = _store(scratch, blob_store.Caps(max_file=100, max_person=100, platform_cap=1000, alert_at=900))
    body = b"%PDF-" + b"9" * 95
    results = []
    barrier = threading.Barrier(4)

    def up():
        barrier.wait()
        try:
            results.append(s.put(OWNER_B, body, "application/pdf").ref)
        except blob_store.BlobRefused as e:
            results.append(str(e))

    ts = [threading.Thread(target=up) for _ in range(4)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    assert sorted(r.split(":")[0] for r in results) == ["person_cap"] * 3 + ["pgs"] and s.usage(OWNER_B) == 100


def test_postgres_rate_limiter_contract_and_shared_counting(db_url):
    lim = rate_limit.make("postgres", "test")
    rate_limit_contract(lim)
    other = rate_limit.make("postgres", "test")  # a second process sees the same counts
    assert other.hit("f0_contract:bucket", 3, 60) is False
    from medbridge.saas.db import tx

    with tx("mb_auth") as cur:  # the role that writes the counters reads them back (RLS applies as in production)
        cur.execute("SELECT count(*) AS n FROM mb_auth.attempts WHERE bucket = 'f0_contract:budget'")
        assert cur.fetchone()["n"] == 2


def test_gateway_audit_row_lands_in_the_hash_chained_log_without_content(db_url, owner):
    g = gw.Gateway("test", consent=lambda s, p: True, limiter=rate_limit.make("postgres", "test"), register=frozenset({"ai_models:local"}))

    class Local:
        def run(self, req):
            return "answer with Hb 9.1"

    g.call(
        gw.CallContext("ai_models", "document_ai_processing", "personal", "20000000-0000-0000-0000-000000000001"),
        [("local", Local())],
        lambda a, r: a.run(r),
        "Asha a@example.test Hb 9.1",
    )
    row = owner.execute(
        "SELECT action, entity_type, entity_id::text, outcome, details, row_hash FROM mb.audit_log WHERE action = 'provider.call' ORDER BY id DESC LIMIT 1"
    ).fetchone()
    assert row[0:4] == ("provider.call", "provider", "20000000-0000-0000-0000-000000000001", "success") and row[5]
    assert row[4]["provider"] == "local" and row[4]["purpose"] == "document_ai_processing" and row[4]["data_class"] == "personal"
    assert "Asha" not in str(row[4]) and "9.1" not in str(row[4]) and "example.test" not in str(row[4])


def test_status_endpoint_lists_every_provider_slot(login):
    from medbridge.saas.providers import SLOTS

    r = login("asha").get("/api/v2/integrations").json()
    assert [p["slot"] for p in r["providers"]] == list(SLOTS)
    by = {p["slot"]: p for p in r["providers"]}
    assert by["document_storage"]["adapter"] == "postgres_sealed" and by["payments"]["status"] == "mock" and by["malware_scan"]["available"]
    assert "integrations" in r and r["ai"]["gemini"] == "removed"  # the M6 fields are unchanged


def test_create_app_refuses_a_disabled_stub(db_url, monkeypatch):
    from medbridge.saas.app import create_app

    monkeypatch.setenv("SAAS_BLOB_ADAPTER", "s3")
    with pytest.raises(RuntimeError, match="Provider configuration refused.*disabled stub"):
        create_app()
    monkeypatch.setenv("SAAS_BLOB_ADAPTER", "postgres_sealed")
    monkeypatch.setenv("SAAS_PROVIDER_PHI_REGISTER", "ai_models:groq")
    with pytest.raises(RuntimeError, match="may not receive personal data"):
        create_app()
