// Vite plugin for the offline single-file preview (VITE_SINGLEFILE=1). A page opened from file://
// cannot fetch() its neighbouring files, so the demo data files (assistant answers, topics, cached
// medicine pages, recorded OCR, sample reports) are embedded in index.html and a small inline
// script answers fetch() for those paths from the embedded copies. Everything else goes to the
// real fetch. Not used by the normal or Pages builds.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../public/demo-data");

function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

export function embedDemoData(): Plugin {
  return {
    name: "medbridge-embed-demo-data",
    apply: "build",
    transformIndexHtml: {
      order: "pre",
      handler: (html) => {
        const files: Record<string, [string, string]> = {};
        for (const f of walk(root)) {
          const rel = path.relative(root, f).split(path.sep).join("/");
          const type = f.endsWith(".json") ? "application/json" : f.endsWith(".pdf") ? "application/pdf" : f.endsWith(".png") ? "image/png" : "application/octet-stream";
          files[rel] = [type, readFileSync(f).toString("base64")];
        }
        const script = `(function(){var F=${JSON.stringify(files)};var real=window.fetch.bind(window);function b(s){var r=atob(s),u=new Uint8Array(r.length);for(var i=0;i<r.length;i++)u[i]=r.charCodeAt(i);return u;}window.fetch=function(input,init){var url=typeof input==="string"?input:(input&&input.url)||String(input);var m=/demo-data\\/([^?#]+)/.exec(url);if(m){var f=F[decodeURIComponent(m[1])];if(f)return Promise.resolve(new Response(new Blob([b(f[1])],{type:f[0]}),{status:200,headers:{"Content-Type":f[0]}}));return Promise.resolve(new Response("not found",{status:404}));}return real(input,init);};window.__MB_PREVIEW__=true;})();`;
        return html.replace("<head>", `<head>\n    <script>${script.replace(/<\/script/gi, "<\\/script")}</script>`);
      },
    },
  };
}
