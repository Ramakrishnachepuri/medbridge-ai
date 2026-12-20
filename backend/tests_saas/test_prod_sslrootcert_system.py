"""Production live finding (owner setup 2026-12-20): the first start of medbridge-saas-api on Render failed with
"certificate verify failed" although Neon's certificate is publicly trusted. psycopg[binary] bundles its own
OpenSSL, whose default CA file (/usr/lib/psycopg-openssl/cert.pem) does not exist on Render, so
sslrootcert=system trusted nothing. OpenSSL reads SSL_CERT_FILE first; render.production.yaml sets it to the
image's CA bundle (/etc/ssl/certs/ca-certificates.crt).

These checks run the bundled libpq for real against a local TLS endpoint that speaks the start of the Postgres
protocol (SSLRequest, then TLS with a certificate from a throwaway CA, then a FATAL error that names this test),
with sslmode=verify-full&sslrootcert=system, exactly the production connection string shape:
  * without SSL_CERT_FILE the certificate is refused (as on Render before the fix);
  * with SSL_CERT_FILE at a bundle that holds the CA, TLS and the host name check pass and the server is reached;
  * with SSL_CERT_FILE at a bundle without the CA it is refused again (the variable is what decides trust).
"""

from __future__ import annotations

import datetime as dt
import ipaddress
import os
import socket
import ssl
import struct
import subprocess
import sys
import threading
from pathlib import Path

import psycopg
import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID

PROBE = "mb-sslrootcert-probe-reached"


def _pem(cert) -> bytes:
    return cert.public_bytes(serialization.Encoding.PEM)


def _certs(d: Path) -> tuple[Path, Path, Path, Path]:
    now = dt.datetime.now(dt.UTC)
    ca_key = ec.generate_private_key(ec.SECP256R1())
    ca_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "MedBridge test CA")])
    ca = (
        x509.CertificateBuilder()
        .subject_name(ca_name)
        .issuer_name(ca_name)
        .public_key(ca_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - dt.timedelta(minutes=5))
        .not_valid_after(now + dt.timedelta(days=1))
        .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
        .add_extension(x509.KeyUsage(False, False, False, False, False, True, True, False, False), critical=True)
        .sign(ca_key, hashes.SHA256())
    )
    key = ec.generate_private_key(ec.SECP256R1())
    srv = (
        x509.CertificateBuilder()
        .subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "localhost")]))
        .issuer_name(ca_name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - dt.timedelta(minutes=5))
        .not_valid_after(now + dt.timedelta(days=1))
        .add_extension(x509.SubjectAlternativeName([x509.DNSName("localhost"), x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]), critical=False)
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .sign(ca_key, hashes.SHA256())
    )
    other_key = ec.generate_private_key(ec.SECP256R1())
    other_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Some other CA")])
    other = (
        x509.CertificateBuilder()
        .subject_name(other_name)
        .issuer_name(other_name)
        .public_key(other_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - dt.timedelta(minutes=5))
        .not_valid_after(now + dt.timedelta(days=1))
        .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
        .sign(other_key, hashes.SHA256())
    )
    (d / "server.crt").write_bytes(_pem(srv))
    (d / "server.key").write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    (d / "bundle.pem").write_bytes(_pem(other) + _pem(ca))  # a CA bundle that holds the test CA
    (d / "other.pem").write_bytes(_pem(other))  # a CA bundle without it
    return d / "server.crt", d / "server.key", d / "bundle.pem", d / "other.pem"


def _error_response(msg: str) -> bytes:
    body = b"SFATAL\x00VFATAL\x00C28000\x00M" + msg.encode() + b"\x00\x00"
    return b"E" + struct.pack("!I", len(body) + 4) + body


@pytest.fixture()
def tls_endpoint(tmp_path):
    crt, key, bundle, other = _certs(tmp_path)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(str(crt), str(key))
    lsock = socket.socket()
    lsock.bind(("127.0.0.1", 0))
    lsock.listen(8)
    lsock.settimeout(30)
    handshakes: list[bool] = []
    stop = threading.Event()

    def serve():
        while not stop.is_set():
            try:
                conn, _ = lsock.accept()
            except OSError:
                return
            with conn:
                conn.settimeout(10)
                try:
                    req = conn.recv(8)  # SSLRequest: length 8, code 80877103
                    if len(req) != 8 or struct.unpack("!II", req) != (8, 80877103):
                        continue
                    conn.sendall(b"S")
                    with ctx.wrap_socket(conn, server_side=True) as tls:
                        handshakes.append(True)
                        tls.recv(65536)  # the startup message
                        tls.sendall(_error_response(PROBE))
                except (OSError, ssl.SSLError):
                    handshakes.append(False)

    t = threading.Thread(target=serve, daemon=True)
    t.start()
    yield {"port": lsock.getsockname()[1], "bundle": bundle, "other": other, "handshakes": handshakes, "dir": tmp_path}
    stop.set()
    lsock.close()


CLIENT = r"""
import sys, psycopg
try:
    psycopg.connect(sys.argv[1], connect_timeout=10).close()
    print("CONNECTED")
except psycopg.OperationalError as e:
    print("ERROR", str(e).replace("\n", " "))
"""


def _connect(port: int, tmp: Path, cert_file: Path | None) -> str:
    empty = tmp / "empty-ca-dir"
    empty.mkdir(exist_ok=True)
    env = {k: v for k, v in os.environ.items() if k not in ("SSL_CERT_FILE", "SSL_CERT_DIR") and not k.startswith("PG")}
    env["SSL_CERT_DIR"] = str(empty)  # no CA folder: only the CA file decides
    if cert_file is not None:
        env["SSL_CERT_FILE"] = str(cert_file)
    dsn = f"postgresql://probe@localhost:{port}/medbridge?sslmode=verify-full&sslrootcert=system&hostaddr=127.0.0.1"
    r = subprocess.run([sys.executable, "-c", CLIENT, dsn], env=env, capture_output=True, text=True, timeout=60)
    return (r.stdout + r.stderr).strip()


def test_bundled_libpq_supports_sslrootcert_system():
    assert psycopg.pq.version() >= 160000, "sslrootcert=system needs libpq 16 or newer"


def test_sslrootcert_system_refuses_without_ssl_cert_file(tls_endpoint):
    out = _connect(tls_endpoint["port"], tls_endpoint["dir"], None)
    assert "certificate verify failed" in out, out
    assert PROBE not in out


def test_sslrootcert_system_trusts_the_bundle_named_by_ssl_cert_file(tls_endpoint):
    out = _connect(tls_endpoint["port"], tls_endpoint["dir"], tls_endpoint["bundle"])
    assert PROBE in out, out  # TLS, the certificate and the host name check passed; the server answered
    assert "certificate verify failed" not in out
    assert True in tls_endpoint["handshakes"]


def test_sslrootcert_system_refuses_a_bundle_without_the_ca(tls_endpoint):
    out = _connect(tls_endpoint["port"], tls_endpoint["dir"], tls_endpoint["other"])
    assert "certificate verify failed" in out, out
    assert PROBE not in out
