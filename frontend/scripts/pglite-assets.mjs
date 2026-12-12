// Copies the PGlite runtime files the demo database needs into src/demo-env/pglite-assets/,
// gzip-compressed (the browser unpacks them with DecompressionStream). Generated, not committed.
import { gzipSync } from "node:zlib";
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules/@electric-sql/pglite/dist");
const out = join(root, "src/demo-env/pglite-assets");
mkdirSync(out, { recursive: true });
for (const f of ["pglite.wasm", "pglite.data", "initdb.wasm"]) {
  const dst = join(out, `${f}.gz`);
  if (existsSync(dst) && statSync(dst).mtimeMs > statSync(join(src, f)).mtimeMs) continue;
  writeFileSync(dst, gzipSync(readFileSync(join(src, f)), { level: 9 }));
}
for (const f of ["pgcrypto.tar.gz", "citext.tar.gz"]) copyFileSync(join(src, f), join(out, f));
console.log("pglite assets ready in src/demo-env/pglite-assets");
