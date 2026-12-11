// GitHub Pages serves 404.html for any path it does not know. The demo is a single page, so the
// fallback is the app itself: a mistyped link under /medbridge-ai/ still opens MedBridge AI.
import { copyFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist-demo");
copyFileSync(path.join(dist, "index.html"), path.join(dist, "404.html"));
console.log("dist-demo/404.html written");
