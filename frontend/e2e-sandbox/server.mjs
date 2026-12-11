// Serves the single-file preview (dist-preview/index.html) and host pages that load it inside an
// iframe with sandbox="allow-scripts" and no allow-same-origin, like a private review page does.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const port = Number(process.argv[2] ?? 4177);
const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist-preview/index.html");
const host = (body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sandbox host</title>
<style>html,body{margin:0;height:100%}iframe{border:0;width:100%;height:100%;display:block}</style></head><body>${body}</body></html>`;

createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
  if (url.pathname === "/app/index.html") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    return res.end(readFileSync(file));
  }
  if (url.pathname === "/host.html") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(host(`<iframe id="app" title="MedBridge AI preview" sandbox="allow-scripts" src="/app/index.html"></iframe>`));
  }
  if (url.pathname === "/host-srcdoc.html") {
    // the same file given as srcdoc (about:srcdoc, opaque origin)
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    const doc = readFileSync(file, "utf8").replace(/&/g, "&amp;").replace(/"/g, "&quot;");
    return res.end(host(`<iframe id="app" title="MedBridge AI preview" sandbox="allow-scripts" srcdoc="${doc}"></iframe>`));
  }
  if (url.pathname === "/") {
    res.writeHead(200, { "content-type": "text/plain" });
    return res.end("ok");
  }
  res.writeHead(404);
  res.end();
}).listen(port, "127.0.0.1");
