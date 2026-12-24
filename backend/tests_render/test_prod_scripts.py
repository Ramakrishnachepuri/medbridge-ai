"""Production backup and verification scripts (scripts/prod): connection rules, HMAC tags, retention, refusals.

The full end-to-end run (two TLS-only PostgreSQL 16 servers, backup, tamper and passphrase refusals, restore,
replay, row counts, API over verify-full, post-production checks) is scripts/prod/rehearse-local.sh; these
tests pin the pieces that need no database. Run: python -m pytest tests_render -v
"""

from __future__ import annotations

import datetime as dt
import importlib.util
import os
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
PROD = ROOT / "scripts" / "prod"


def _bash(script: str, *args: str, env: dict | None = None) -> subprocess.CompletedProcess:
    e = {k: v for k, v in os.environ.items() if not k.startswith(("MB_", "DUMP_", "DATABASE_URL"))}
    e.update(env or {})
    return subprocess.run(["bash", script, *args], capture_output=True, text=True, timeout=30, env=e)


def _mod(name: str, file: str):
    spec = importlib.util.spec_from_file_location(name, PROD / file)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)  # type: ignore[union-attr]
    return m


@pytest.mark.parametrize("f", sorted(p.name for p in PROD.glob("*.sh")))
def test_shell_scripts_parse(f):
    assert subprocess.run(["bash", "-n", str(PROD / f)], capture_output=True).returncode == 0


@pytest.mark.parametrize(
    "url,want",
    [
        ("postgresql://u:pw@ep-x.ap-southeast-1.aws.neon.tech/medbridge", "postgresql://u:***@ep-x.ap-southeast-1.aws.neon.tech/medbridge?sslmode=verify-full&sslrootcert=system"),
        (
            "postgresql://u:pw@h/db?sslmode=verify-full&sslrootcert=system&channel_binding=require",
            "postgresql://u:***@h/db?sslmode=verify-full&sslrootcert=system&channel_binding=require",
        ),
        ("postgresql://u:pw@127.0.0.1:5432/db", "postgresql://u:***@127.0.0.1:5432/db?sslmode=verify-full&sslrootcert=system"),
    ],
)
def test_prod_url_rules_force_verify_full(url, want):
    r = _bash(str(PROD / "prod-db.sh"), url)
    assert r.returncode == 0, r.stderr
    assert r.stdout.strip() == want
    assert "pw" not in r.stdout


@pytest.mark.parametrize("mode", ["require", "verify-ca", "prefer", "allow", "disable"])
def test_prod_url_rules_refuse_anything_weaker(mode):
    r = _bash(str(PROD / "prod-db.sh"), f"postgresql://u:pw@ep-x.neon.tech/db?sslmode={mode}")
    assert r.returncode == 5 and "verify-full" in r.stderr


@pytest.mark.parametrize("url", ["host=ep-x.neon.tech user=u", "postgresql://u:p@a,b/db", "mysql://u@h/db"])
def test_prod_url_rules_refuse_other_shapes(url):
    assert _bash(str(PROD / "prod-db.sh"), url).returncode == 5


def test_review_rules_unchanged_without_the_switch():
    """The review scripts keep their own rules (sslmode=require is fine there) unless MB_PROD_DB=1."""
    r = _bash(str(ROOT / "scripts" / "review-dburl.sh"), "postgresql://u:pw@dpg-x.singapore-postgres.render.com/db")
    assert r.returncode == 0 and r.stdout.strip().endswith("?sslmode=require")
    r = _bash(str(ROOT / "scripts" / "review-dburl.sh"), "postgresql://u:pw@dpg-x.render.com/db?sslmode=require", env={"MB_PROD_DB": "1"})
    assert r.returncode == 5


def test_export_refuses_an_unknown_file_prefix(tmp_path):
    r = _bash(
        str(ROOT / "scripts" / "review-export.sh"), str(tmp_path), env={"DATABASE_URL": "postgresql://u@127.0.0.1/db", "DUMP_PASSPHRASE": "x" * 30, "MB_DUMP_PREFIX": "../../etc/x"}
    )
    assert r.returncode == 1 and "MB_DUMP_PREFIX" in r.stderr


def test_backup_refuses_a_short_passphrase(tmp_path):
    r = _bash(str(PROD / "backup.sh"), str(tmp_path), env={"DATABASE_URL": "postgresql://u@h/db", "DUMP_PASSPHRASE": "only-twenty-chars-xx"})
    assert r.returncode == 1 and "24 characters" in r.stderr


def test_verify_refuses_a_non_production_file_name(tmp_path):
    f = tmp_path / "medbridge-review-20261218T0000Z.dump.enc"
    f.write_bytes(b"x")
    r = _bash(str(PROD / "verify-backup.sh"), str(f), env={"DUMP_PASSPHRASE": "p" * 30})
    assert r.returncode == 2


def test_hmac_tag_detects_change_swap_and_other_passphrase(tmp_path, monkeypatch):
    h = _mod("hmac_tag", "hmac_tag.py")
    f = tmp_path / "medbridge-prod-20261218T0000Z.dump.enc"
    f.write_bytes(os.urandom(4096))
    monkeypatch.setenv("DUMP_PASSPHRASE", "a-long-enough-passphrase-0123456789")
    assert h.main(["write", str(f)]) == 0
    assert h.main(["check", str(f)]) == 0
    assert oct((tmp_path / (f.name + ".hmac")).stat().st_mode & 0o777) == "0o600"
    monkeypatch.setenv("DUMP_PASSPHRASE", "another-long-passphrase-0123456789")
    assert h.main(["check", str(f)]) == 3
    monkeypatch.setenv("DUMP_PASSPHRASE", "a-long-enough-passphrase-0123456789")
    b = bytearray(f.read_bytes())
    b[100] ^= 1
    f.write_bytes(bytes(b))
    assert h.main(["check", str(f)]) == 3
    (tmp_path / (f.name + ".hmac")).unlink()
    assert h.main(["check", str(f)]) == 3
    monkeypatch.setenv("DUMP_PASSPHRASE", "short")
    with pytest.raises(SystemExit):
        h.main(["write", str(f)])


def _names(stamps):
    out = []
    for s in stamps:
        for suf in (".dump.enc", ".dump.enc.sha256", ".dump.enc.hmac", ".dump.enc.counts", ".ledger.enc", ".ledger.enc.sha256", ".ledger.enc.hmac", ".manifest.json"):
            out.append(f"medbridge-prod-{s}{suf}")
    return out


def test_retention_policy():
    pr = _mod("prune_backups", "prune-backups.py")
    now = dt.datetime(2027, 6, 30, 12, 0, tzinfo=dt.UTC)
    stamps = []
    t = dt.datetime(2026, 1, 1, 2, 0, tzinfo=dt.UTC)
    while t <= now:  # one backup a day for 18 months
        stamps.append(t.strftime("%Y%m%dT%H%MZ"))
        t += dt.timedelta(days=1)
    keep, delete, other = pr.plan(_names(stamps) + ["notes.txt", "medbridge-review-20261201T0000Z.dump.enc"], now)
    assert other == ["medbridge-review-20261201T0000Z.dump.enc", "notes.txt"]  # never touched
    k = {dt.datetime.strptime(s, "%Y%m%dT%H%MZ").replace(tzinfo=dt.UTC) for s in keep}
    assert all(now - x <= dt.timedelta(days=14) or x.isoweekday() == 7 or x.day >= 28 for x in k)
    assert sum(1 for x in k if now - x <= dt.timedelta(days=14)) == 14  # every daily backup of the last 14 days
    months = {(x.year, x.month) for x in k}
    assert len(months) == 12 and (2026, 6) not in months and (2026, 7) in months  # 12 calendar months
    assert keep[0] == stamps[-1] and set(keep) | set(delete) == set(stamps)
    assert len(keep) < 50


def test_retention_keeps_the_three_newest_even_when_old():
    pr = _mod("prune_backups", "prune-backups.py")
    now = dt.datetime(2029, 1, 1, tzinfo=dt.UTC)
    keep, delete, _ = pr.plan(_names(["20270101T0000Z", "20270102T0000Z", "20270103T0000Z", "20270104T0000Z"]), now)
    assert keep == ["20270104T0000Z", "20270103T0000Z", "20270102T0000Z"] and delete == ["20270101T0000Z"]


def test_retention_dry_run_deletes_nothing_and_apply_deletes_whole_sets(tmp_path):
    pr = _mod("prune_backups", "prune-backups.py")
    old = ["20200101T0000Z", "20200102T0000Z", "20200103T0000Z", "20200104T0000Z", "20200105T0000Z"]
    for n in _names(old) + ["keep-me.txt"]:
        (tmp_path / n).write_text("x")
    before = sorted(p.name for p in tmp_path.iterdir())
    assert pr.main([str(tmp_path)]) == 0
    assert sorted(p.name for p in tmp_path.iterdir()) == before
    assert pr.main([str(tmp_path), "--apply"]) == 0
    left = sorted(p.name for p in tmp_path.iterdir())
    assert "keep-me.txt" in left
    assert {n.split(".")[0] for n in left if n.startswith("medbridge-prod-")} == {f"medbridge-prod-{s}" for s in old[-3:]}
    assert len([n for n in left if n.startswith("medbridge-prod-")]) == 3 * 8


def test_post_production_checks_refuse_http_and_an_unverified_local_site():
    s = str(PROD / "post-production-checks.sh")
    assert _bash(s, env={"WEB": "http://medbridge.rsprsai.com"}).returncode == 2
    assert _bash(s, env={"WEB": "https://127.0.0.1:8752", "API": "https://127.0.0.1:8753"}).returncode == 2  # no LOCAL_CA: never skips the certificate check
    assert _bash(s, env={"ROBOTS": "maybe"}).returncode == 2
    text = Path(s).read_text()
    assert " -k" not in text and "--insecure" not in text
    for needle in ("-X DELETE", "-X PUT", "-X PATCH"):
        assert needle not in text, "read-only: no write requests"


def test_neon_owner_sql_never_grants_bypassrls_or_superuser():
    sql = (PROD / "neon-owner.sql").read_text()
    create = next(line for line in sql.splitlines() if line.strip().startswith("CREATE ROLE mb_owner"))
    assert "NOBYPASSRLS" in create and "NOSUPERUSER" in create and "NOLOGIN" in create and ":'tmp'" in create
    assert "REVOKE CONNECT, TEMPORARY ON DATABASE medbridge FROM PUBLIC" in sql


def test_verification_pass_runs_only_with_the_d5_flag_and_reads_only():
    """D5: the authenticated pass is used only when PROD_VERIFICATION_ACCOUNTS=on; it reads, proves one write is
    refused, signs out, and never prints a secret."""
    import re

    text = (PROD / "post-production-checks.sh").read_text()
    assert 'if [ "${PROD_VERIFICATION_ACCOUNTS:-off}" = on ]' in text and "verification_pass.py" in text
    assert "D5 verification sign-in is off (404)" in text  # with the flag off the route must be absent
    src = (PROD / "verification_pass.py").read_text()
    posts = set(re.findall(r'call\(\s*"POST",\s*"([^"]+)"', src))
    assert posts == {"/api/v2/auth/verification/login", "/api/v2/auth/sessions/revoke-others", "/api/v2/auth/logout"}
    assert 'call("PUT"' not in src and 'call("DELETE"' not in src and "import medbridge" not in src
    assert "verification_read_only" in src  # the one write must be refused, never performed
    for line in (ln for ln in src.splitlines() if "out(" in ln or "print(" in ln):
        assert not re.search(r"\{[^}]*(password|totp_secret|token|cookie)[^}]*\}", line), line  # no secret value in any output
    # The script matches the API (TOTP codes, verification ids, the read list): that cross-check imports the
    # API and so lives in tests_saas/test_prod_blueprint_api.py.


def test_platform_tenant_sql_creates_only_a_real_platform_tenant():
    sql = (PROD / "platform-tenant.sql").read_text()
    assert "'platform', NULL, 'MedBridge platform', 'platform', false" in sql and "ON CONFLICT (id) DO NOTHING" in sql
    assert "RAISE EXCEPTION 'refusing" in sql and "DELETE" not in sql.upper().replace("ON CONFLICT", "")


def test_rehearsal_runs_the_api_in_prod_mode():
    text = (PROD / "rehearse-local.sh").read_text()
    assert "SAAS_ENV=prod AUTH_PROVIDER=local" in text and "EXPECT_ENV=prod" in text and "EXPECT_ENV=review" not in text
    assert "migrate --seed with SAAS_ENV=prod" in text and "PROD_VERIFICATION_ACCOUNTS=on" in text


def test_platform_tenant_sql_starts_with_the_production_role_guard():
    """C10 (live finding 2026-12-20): the file refuses Neon's default neondb_owner on neondb before it touches
    anything (run for real in tests_saas/test_prod_db_role_guard.py and rehearsal step F1)."""
    sql = (PROD / "platform-tenant.sql").read_text()
    guard = sql[sql.index("-- role guard: begin") : sql.index("-- role guard: end")]
    assert sql.index("-- role guard: end") < sql.index("INSERT INTO mb.tenants")
    for w in ("session_user", "rolsuper", "rolbypassrls", "pg_auth_members", "datdba", "RAISE EXCEPTION 'production database role refused"):
        assert w in guard, w


def test_neondb_cleanup_only_runs_as_neondb_owner_on_neondb_with_the_confirmation():
    sql = (PROD / "neondb-cleanup.sql").read_text()
    assert "\\set ON_ERROR_STOP on" in sql and "confirm=remove-medbridge-from-neondb" in sql
    assert "IF session_user <> 'neondb_owner' OR current_database() <> 'neondb' THEN" in sql
    assert sql.index("IF session_user <> 'neondb_owner'") < sql.index("DROP SCHEMA")
    assert "DROP SCHEMA IF EXISTS mb, mb_auth, mb_gate, mb_meta CASCADE" in sql
    assert "DROP DATABASE" not in sql.upper() and "mb_owner'" not in sql.split("ARRAY[")[1].split("]")[0]
    assert "m.admin_option" in sql  # only roles neondb_owner itself created


def _options_check():
    """The python one-liner section 12 runs on GET /api/v2/auth/options, taken from the script itself."""
    import re

    text = (PROD / "post-production-checks.sh").read_text()
    m = re.search(r"python3 -c '(import json,sys; d=json\.load\(open\(sys\.argv\[1\]\)\); g=d\.get\(\"google\"[^']+)' \"\$tmp/b\" \"\$EXPECT_GOOGLE\"", text)
    assert m, "section 12 options check not found"
    return m.group(1)


def test_post_production_flags_check_has_a_google_on_mode(tmp_path):
    """M13: EXPECT_GOOGLE=on wants Google on in redirect mode with a client id; off (default) wants it off. In
    both modes registration, patient onboarding, password reset, passkeys, Calendar and Meet must be off."""
    import json
    import subprocess
    import sys

    code = _options_check()
    base = {
        "registration": "off",
        "password_sign_in": True,
        "password_reset": False,
        "patient_onboarding": False,
        "passkeys": {"enabled": False, "rp_id": None},
        "google_calendar": False,
        "google_meet": False,
        "video_fallback": "none",
    }
    on = {**base, "google": {"enabled": True, "client_id": "123-x.apps.googleusercontent.com", "mode": "redirect"}}
    off = {**base, "google": {"enabled": False, "client_id": None, "mode": None}}

    def run(doc, mode, email="off", onboarding="off"):
        # the script passes EXPECT_GOOGLE, EXPECT_EMAIL and EXPECT_ONBOARDING (M14)
        f = tmp_path / "b.json"
        f.write_text(json.dumps(doc))
        return subprocess.run([sys.executable, "-c", code, str(f), mode, email, onboarding], check=False).returncode

    assert run(off, "off") == 0 and run(on, "on") == 0
    assert run(on, "off") == 1 and run(off, "on") == 1
    assert run({**on, "google": {**on["google"], "mode": "script"}}, "on") == 1
    for bad in ({"registration": "public"}, {"patient_onboarding": True}, {"password_reset": True}, {"google_meet": True}, {"professional_onboarding": True}):
        assert run({**on, **bad}, "on") == 1, bad
        assert run({**off, **bad}, "off") == 1, bad
    assert _bash(str(PROD / "post-production-checks.sh"), env={"EXPECT_GOOGLE": "maybe"}).returncode == 2
    # M14: EXPECT_EMAIL=on wants password reset on (Resend live); EXPECT_ONBOARDING=on wants the window open
    assert run({**on, "password_reset": True}, "on", "on") == 0 and run(on, "on", "on") == 1
    assert run({**on, "password_reset": True, "professional_onboarding": True}, "on", "on", "on") == 0
    assert run({**on, "password_reset": True}, "on", "on", "on") == 1
    assert run({**on, "password_reset": True, "patient_onboarding": True}, "on", "on") == 1

    # M15: EXPECT_CALENDAR (fifth argument) wants Google Calendar on, and with meet also Meet
    def run5(doc, cal):
        f = tmp_path / "c.json"
        f.write_text(json.dumps(doc))
        return subprocess.run([sys.executable, "-c", code, str(f), "on", "on", "off", cal], check=False).returncode

    ok = {**on, "password_reset": True}
    assert run5(ok, "off") == 0 and run5({**ok, "google_calendar": True}, "off") == 1
    assert run5({**ok, "google_calendar": True}, "on") == 0 and run5(ok, "on") == 1
    assert run5({**ok, "google_calendar": True, "google_meet": True}, "meet") == 0 and run5({**ok, "google_calendar": True}, "meet") == 1
    for k in ("EXPECT_EMAIL", "EXPECT_ONBOARDING", "EXPECT_PATIENT_SIGNUP", "EXPECT_PILOT", "EXPECT_CALENDAR"):
        assert _bash(str(PROD / "post-production-checks.sh"), env={k: "maybe"}).returncode == 2
