#!/usr/bin/env node
// M9 S15 (Safari session persistence): a tiny HTTPS reverse proxy for the review e2e only, with a
// throwaway self-signed certificate made at start-up (openssl, never committed, never deployed).
//
//   node scripts/review-tls-proxy.mjs --listen 127.0.0.1:4180 --route /api/=http://127.0.0.1:8766 --route /=http://127.0.0.1:4190
//
// Same-origin mode (REVIEW_E2E_SAME_ORIGIN=1) emulates the Render static-site rewrite of /api/* to the
// review API (render.review.yaml): one https origin serves the pages and /api/*, so the refresh cookie is
// first-party. Like Render's rewrite (https://render.com/articles/how-to-proxy-analytics-through-your-own-domain:
// method, body, path and query forwarded unchanged; Host set to the destination host; the visitor IP appended
// to X-Forwarded-For; Cookie forwarded unchanged) it forwards every request header but Host, and every
// response header, Set-Cookie included, unchanged. TLS cross-site mode (REVIEW_E2E_TLS=1 with
// REVIEW_E2E_CROSS_SITE=1) runs two of these: the pages on https://localhost:<web> and the API on
// https://127.0.0.1:<api tls>, two different sites as on the two onrender.com review hosts. WebKit only keeps
// Secure cookies on https, hence TLS. Local and CI test use only: binds 127.0.0.1.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";

const args = process.argv.slice(2);
let listen = "";
const routes = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--listen") listen = args[++i];
  else if (args[i] === "--route") {
    const [prefix, target] = args[++i].split(/=(.+)/);
    const t = new URL(target);
    if (t.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(t.hostname)) throw new Error(`local http targets only: ${target}`);
    routes.push({ prefix, target: t });
  } else throw new Error(`unknown argument ${args[i]}`);
}
const [host, port] = listen.split(":");
if (host !== "127.0.0.1" || !Number(port) || routes.length === 0) {
  console.error("usage: review-tls-proxy.mjs --listen 127.0.0.1:<port> --route <prefix>=http://127.0.0.1:<port> ...");
  process.exit(2);
}
routes.sort((a, b) => b.prefix.length - a.prefix.length); // longest prefix first, like ordered rewrite rules

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mb-review-tls-"));
const key = path.join(dir, "key.pem");
const cert = path.join(dir, "cert.pem");
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1", "-keyout", key, "-out", cert], { stdio: "ignore" });
const tls = { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
fs.rmSync(dir, { recursive: true, force: true });

const HOP = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "te", "trailer"]);

const server = https.createServer(tls, (req, res) => {
  const route = routes.find((r) => (req.url ?? "/").startsWith(r.prefix));
  if (!route) {
    res.writeHead(404).end();
    return;
  }
  const headers = {};
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    const k = req.rawHeaders[i];
    const lk = k.toLowerCase();
    if (HOP.has(lk) || lk === "host") continue;
    headers[lk] = headers[lk] ? `${headers[lk]}, ${req.rawHeaders[i + 1]}` : req.rawHeaders[i + 1];
  }
  headers.host = route.target.host;
  const ip = req.socket.remoteAddress ?? "";
  headers["x-forwarded-for"] = headers["x-forwarded-for"] ? `${headers["x-forwarded-for"]}, ${ip}` : ip;
  headers["x-forwarded-proto"] = "https";
  const up = http.request({ host: route.target.hostname, port: route.target.port, method: req.method, path: req.url, headers }, (ur) => {
    const out = [];
    for (let i = 0; i < ur.rawHeaders.length; i += 2) if (!HOP.has(ur.rawHeaders[i].toLowerCase())) out.push(ur.rawHeaders[i], ur.rawHeaders[i + 1]);
    res.writeHead(ur.statusCode ?? 502, out);
    ur.pipe(res);
  });
  up.on("error", () => {
    if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain" });
    res.end("upstream unavailable");
  });
  req.pipe(up);
});
server.listen(Number(port), host, () => console.log(`review-tls-proxy https://${host}:${port} -> ${routes.map((r) => `${r.prefix}=${r.target.origin}`).join(" ")}`));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => server.close(() => process.exit(0)));
