/**
 * `pnpm db:migrate` : applique clickhouse/schema.sql (idempotent : IF NOT EXISTS, OR REPLACE, INSERT des
 * paramètres par défaut en version 1, que toute version saisie dans l'app remplace).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { getClient, type DbClient } from "../lib/clickhouse";
import { MISSING_URL, consoleIo, isMain, runMain, type Env, type Io } from "../lib/cli";
import { splitSql } from "./split";

export { splitSql };

export const SCHEMA_PATH = path.join(import.meta.dirname, "schema.sql");

/** Injecte le mot de passe de l'utilisateur `analyste` (CHANGER_MOI dans le DDL), échappé pour SQL. */
export function prepareSchema(sql: string, readonlyPassword: string | undefined): string {
  if (!readonlyPassword) throw new Error("CLICKHOUSE_READONLY_PASSWORD manquant (mot de passe de l'utilisateur analyste).");
  const escaped = readonlyPassword.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  if (!sql.includes("'CHANGER_MOI'")) throw new Error("schema.sql : mot de passe à remplacer 'CHANGER_MOI' introuvable.");
  return sql.split("'CHANGER_MOI'").join(`'${escaped}'`);
}

/** Exécute chaque instruction dans l'ordre ; renvoie le nombre d'instructions. */
export async function applySchema(client: DbClient, sql: string): Promise<number> {
  const statements = splitSql(sql);
  for (const s of statements) await client.command({ query: s });
  return statements.length;
}

export async function runMigrate(env: Env, io: Io = consoleIo, client?: DbClient): Promise<number> {
  if (!client && !env.CLICKHOUSE_URL) {
    io.error(MISSING_URL);
    return 1;
  }
  let sql: string;
  try {
    sql = prepareSchema(readFileSync(SCHEMA_PATH, "utf8"), env.CLICKHOUSE_READONLY_PASSWORD);
  } catch (e) {
    io.error(e instanceof Error ? e.message : String(e));
    return 1;
  }
  // La base ciao_pro n'existe pas encore au premier passage : connexion sur « default » (tout le DDL est qualifié).
  const c = client ?? getClient({ ...env, CLICKHOUSE_DATABASE: "default" })!;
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
