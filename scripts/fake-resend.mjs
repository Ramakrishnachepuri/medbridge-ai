// Review e2e only (M10 track RX): a local fake of the Resend email API, so the prescription email path runs end
// to end with SAAS_EMAIL_SENDER=resend and SAAS_RESEND_API_URL=http://127.0.0.1:<port> (flags.py allows only a
// loopback URL, never in prod). Nothing leaves this machine. Synthetic addresses only (@example.test).
//   node scripts/fake-resend.mjs --port 8711
//   POST /emails   (Authorization: Bearer <any non-empty key>)  -> {"id": "<uuid>"}, the message is kept in memory
//   GET  /messages -> every kept message (to, subject, text, headers, id), newest last
//   GET  /health   -> ok
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

const i = process.argv.indexOf("--port");
const port = Number(i > 0 ? process.argv[i + 1] : 8711);
const kept = [];
createServer((req, res) => {
  const send = (code, body) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (req.method === "GET" && req.url === "/health") return send(200, { ok: true });
  if (req.method === "GET" && req.url === "/messages") return send(200, kept);
  if (req.method === "POST" && req.url === "/emails") {
    if (!/^Bearer \S+$/.test(req.headers.authorization ?? "")) return send(401, { message: "missing key" });
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      try {
        const m = JSON.parse(raw);
        const to = Array.isArray(m.to) ? m.to : [];
        if (!to.length || !to.every((t) => /@example\.test$/.test(t))) return send(422, { message: "synthetic addresses only" });
        const id = randomUUID();
        kept.push({ id, from: m.from, to, subject: m.subject, text: m.text, headers: m.headers ?? {} });
        send(200, { id });
      } catch {
        send(400, { message: "bad json" });
      }
    });
    return;
  }
  send(404, { message: "not found" });
}).listen(port, "127.0.0.1");
