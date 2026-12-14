// The real db/migrations and synthetic seeds, applied in order inside PGlite. Kept apart from the
// demo client so the database worker (pglite.worker.ts) bundles only this and PGlite.
import type { PGlite } from "@electric-sql/pglite";

// Every versioned migration and seed file, in order (the same files medbridge.saas.migrate applies).
const byName = (g: Record<string, string>) => Object.keys(g).sort().map((k) => g[k]);
export const MIGRATIONS = byName(import.meta.glob("../../../db/migrations/*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>);
export const SEEDS = byName(import.meta.glob("../../../db/seed/*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>);
export const SEED = SEEDS[0];
// The server seeds encrypt *_enc values with SAAS_FIELD_KEY (backend fieldcrypt.seal_seed_sql). This
// in-browser demo has no server and no key, so its synthetic copies of those values stay UTF-8.
const SEAL_CALL = /mb_seal\(\s*'[a-z_]+\.[a-z_]+'\s*,\s*'[0-9a-fA-F-]{36}'\s*,\s*('(?:[^']|'')*')\s*\)/g;
export function demoSeedSql(sql: string): string {
  const out = sql.replace(SEAL_CALL, "convert_to($1,'UTF8')");
  if (out.includes("mb_seal(")) throw new Error("malformed mb_seal call in a seed file");
  return out;
}

export async function migrate(db: Pick<PGlite, "exec">): Promise<void> {
  for (const sql of [...MIGRATIONS, ...SEEDS.map(demoSeedSql)]) {
    await db.exec(`BEGIN;\n${sql}\nCOMMIT;`);
  }
}

