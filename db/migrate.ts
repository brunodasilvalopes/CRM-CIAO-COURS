/**
 * `pnpm db:migrate` : applique db/schema.sql (idempotent : IF NOT EXISTS, OR REPLACE, paramètres par défaut
 * en version 1 insérés avec ON CONFLICT DO NOTHING, que toute version saisie dans l'app remplace).
 * Le rôle `analyste` (lecture seule) est créé à part ; le schéma ne fait que lui donner ses droits.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { getClient, type DbClient } from "../lib/db";
import { MISSING_URL, consoleIo, isMain, runMain, type Env, type Io } from "../lib/cli";
import { splitSql } from "./split";

export { splitSql };

export const SCHEMA_PATH = path.join(import.meta.dirname, "schema.sql");

/** Exécute chaque instruction dans l'ordre ; renvoie le nombre d'instructions. */
export async function applySchema(client: DbClient, sql: string): Promise<number> {
  const statements = splitSql(sql);
  for (const s of statements) await client.command({ query: s });
  return statements.length;
}

export async function runMigrate(env: Env, io: Io = consoleIo, client?: DbClient): Promise<number> {
  if (!client && !env.DATABASE_URL) {
    io.error(MISSING_URL);
    return 1;
  }
  const sql = readFileSync(SCHEMA_PATH, "utf8");
  const c = client ?? getClient(env)!;
  try {
    const n = await applySchema(c, sql);
    io.log(`Migration appliquée : ${n} instructions.`);
    return 0;
  } catch (e) {
    io.error(`Migration interrompue : ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  } finally {
    if (!client) await c.close();
  }
}

if (isMain(import.meta.url)) runMain(() => runMigrate(process.env));
