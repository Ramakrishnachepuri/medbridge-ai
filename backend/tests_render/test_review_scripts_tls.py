"""Review safeguards outside the Blueprint (M3): the database scripts refuse unencrypted connections
to remote hosts, the smoke test refuses plain http to anything but localhost, the API forces an
encrypted database connection when SAAS_DB_SSLMODE is set, and the backup login stays read-only.

Pure checks (bash, python, no database): run with python -m pytest tests_render -v from backend/.
The live proof against PostgreSQL 16 servers that refuse plain text is the CI job backup-roundtrip.
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
S = ROOT / "scripts"
RENDER_HOST = "dpg-abc123-a.singapore-postgres.render.com"


def dburl(url: str, **env) -> tuple[int, str, str]:
    e = {k: v for k, v in os.environ.items() if not k.startswith("REVIEW_DB_")}
    e.update(env)
    r = subprocess.run(["bash", str(S / "review-dburl.sh"), url], capture_output=True, text=True, env=e, timeout=30)
    return r.returncode, r.stdout.strip(), r.stderr.strip()


@pytest.mark.parametrize("mode", ["disable", "allow", "prefer"])
def test_remote_weak_sslmode_refused(mode):
    rc, out, err = dburl(f"postgresql://u:pw@{RENDER_HOST}/medbridge_review?sslmode={mode}")
    assert rc == 5 and out == "" and f"sslmode={mode}" in err


def test_remote_without_sslmode_gets_require():
    rc, out, _ = dburl(f"postgresql://u:pw@{RENDER_HOST}/medbridge_review")
    assert rc == 0 and out == f"postgresql://u:***@{RENDER_HOST}/medbridge_review?sslmode=require"
    rc, out, _ = dburl(f"postgres://u:pw@{RENDER_HOST}:5432/db?connect_timeout=10")
    assert rc == 0 and out.endswith("?connect_timeout=10&sslmode=require")


def test_remote_verify_full_with_root_cert():
    rc, out, _ = dburl(f"postgresql://u:pw@{RENDER_HOST}/db", REVIEW_DB_SSLROOTCERT="system")
    assert rc == 0 and out.endswith("?sslmode=verify-full&sslrootcert=system")


@pytest.mark.parametrize("mode", ["require", "verify-ca", "verify-full"])
def test_remote_strong_sslmode_kept(mode):
    rc, out, _ = dburl(f"postgresql://u:pw@{RENDER_HOST}/db?sslmode={mode}")
    assert rc == 0 and out == f"postgresql://u:***@{RENDER_HOST}/db?sslmode={mode}"


def test_password_never_printed():
    rc, out, err = dburl(f"postgresql://u:s3cret-pw@{RENDER_HOST}/db")
    assert rc == 0 and "s3cret-pw" not in out + err


@pytest.mark.parametrize("url", ["postgresql://u:pw@localhost:5432/db", "postgresql://u:pw@127.0.0.1/db", "postgresql://u:pw@[::1]:5432/db"])
def test_local_hosts_pass_unchanged_unless_tls_required(url):
    rc, out, _ = dburl(url)
    assert rc == 0 and "sslmode" not in out
    rc, out, _ = dburl(url, REVIEW_DB_REQUIRE_TLS="1")
    assert rc == 0 and out.endswith("sslmode=require")
    rc, _, _ = dburl(url + "?sslmode=disable", REVIEW_DB_REQUIRE_TLS="1")
    assert rc == 5


def test_host_parameter_overrides_authority():
    rc, out, _ = dburl(f"postgresql://u:pw@localhost/db?host={RENDER_HOST}")
    assert rc == 0 and out.endswith("&sslmode=require")
    rc, _, _ = dburl(f"postgresql://u:pw@localhost/db?host={RENDER_HOST}&sslmode=disable")
    assert rc == 5


@pytest.mark.parametrize("url", [f"host={RENDER_HOST} dbname=db user=u", f"postgresql://u:pw@{RENDER_HOST},other.example.com/db", "mysql://u:pw@x/db"])
def test_other_forms_refused(url):
    rc, out, _ = dburl(url)
    assert rc == 5 and out == ""


@pytest.mark.parametrize("name", ["review-export.sh", "review-restore.sh", "review-table-counts.sh"])
def test_every_db_script_goes_through_the_tls_guard(name):
    sh = (S / name).read_text(encoding="utf-8")
    assert '. "$here/review-dburl.sh"' in sh
    assert 'url="$(mb_db_url' in sh and 'mb_assert_tls "$url"' in sh
    # after the guard, nothing connects with the raw URL
    body = sh.split('mb_assert_tls "$url"', 1)[1]
    assert "$DATABASE_URL" not in body and '"$1"' not in body


def test_export_refuses_a_login_that_cannot_see_every_row():
    sh = (S / "review-export.sh").read_text(encoding="utf-8")
    assert "pg_get_expr(p.polqual, p.polrelid) = 'true'" in sh and "exit 4" in sh
    assert "--enable-row-security" in sh and "openssl enc -aes-256-cbc -pbkdf2 -iter 600000" in sh
    assert 'rm -f "$f" "$f.toc"' in sh, "the plain dump is deleted; only the encrypted file stays"


@pytest.mark.parametrize("base", ["http://medbridge-review-web.onrender.com", "http://10.0.0.5:8080", "ftp://example.com", "medbridge-review-web.onrender.com"])
def test_smoke_refuses_plain_http_to_remote_hosts(base):
    env = dict(os.environ, BASE=base, API_BASE=base)
    r = subprocess.run([sys.executable, str(S / "review-smoke.py")], capture_output=True, text=True, env=env, timeout=30)
    assert r.returncode == 2 and "refusing" in r.stderr and "PASS" not in r.stdout and "FAIL" not in r.stdout


def test_smoke_tls_rule_unit():
    sys.path.insert(0, str(S))
    try:
        import importlib.util

        spec = importlib.util.spec_from_file_location("review_smoke", S / "review-smoke.py")
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
    finally:
        sys.path.pop(0)
    assert mod.require_tls("https://medbridge-review-api.onrender.com")
    for ok in ("http://localhost:8080", "http://127.0.0.1:8771", "http://[::1]:8080"):
        assert mod.require_tls(ok) == ok
    with pytest.raises(SystemExit):
        mod.require_tls("http://medbridge-review-api.onrender.com")


def test_api_forces_encrypted_db_connection():
    sys.path.insert(0, str(ROOT / "backend"))
    try:
        from medbridge.saas.settings import with_db_sslmode
    finally:
        sys.path.pop(0)
    internal = "postgresql://medbridge_review:pw@dpg-abc123-a/medbridge_review"
    assert with_db_sslmode(internal, "require") == internal + "?sslmode=require"
    assert with_db_sslmode(internal + "?connect_timeout=5", "require").endswith("?connect_timeout=5&sslmode=require")
    assert with_db_sslmode(internal + "?sslmode=verify-full", "require").endswith("?sslmode=verify-full")
    assert with_db_sslmode(internal, "") == internal
    for weak in ("disable", "allow", "prefer"):
        with pytest.raises(ValueError):
            with_db_sslmode(f"{internal}?sslmode={weak}", "require")
    with pytest.raises(ValueError):
        with_db_sslmode(internal, "prefer")


def test_backup_role_is_read_only_and_never_sets_a_password():
    sql = (S / "review-backup-role.sql").read_text(encoding="utf-8")
    code = "\n".join(line.split("--", 1)[0] for line in sql.splitlines())
    assert not re.search(r"\bPASSWORD\s+('|NULL|E')|ENCRYPTED\s+PASSWORD", code, re.I), "the owner sets the password with \\password, never this file"
    grants = re.findall(r"GRANT\s+([A-Z, ]+?)\s+ON", code)
    assert grants and set(grants) <= {"USAGE", "SELECT"}, grants
    assert not re.search(r"GRANT\s+mb_\w+\s+TO", code, re.I), "mb_backup is a member of no role"
    assert "FOR SELECT TO mb_backup USING (true)" in code
    assert not re.search(r"FOR\s+(ALL|INSERT|UPDATE|DELETE)", code, re.I)
    assert not re.search(r"ROW LEVEL SECURITY|\bBYPASSRLS\b|GRANT\s+pg_|ALTER\s+POLICY|DROP\s+POLICY", code, re.I), "RLS settings and other policies are never touched"
    assert "default_transaction_read_only = on" in code
    for role in ("mb_app", "mb_ai", "mb_job", "mb_api", "mb_auth", "mb_definer"):
        assert not re.search(rf"\bTO\s+{role}\b", code), f"no new privilege for {role}"
    roles = (S / "review-roles.sql").read_text(encoding="utf-8")
    assert "CREATE ROLE mb_backup NOLOGIN NOINHERIT" in roles
    assert "'mb_backup'] LOOP" not in roles and "TO mb_backup" not in roles, "the owner gets no SET on mb_backup; mb_backup joins no role"
