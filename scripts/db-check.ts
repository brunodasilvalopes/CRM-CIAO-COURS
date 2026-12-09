/**
 * `pnpm db:check` : vérifie la base réelle d'un coup.
 * migrate ×2, seed ×2, absence de doublons (comptes stables entre les deux passages ; ids uniques),
 * puis exécution de chaque requête de lib/queries.ts (OK/KO). Code 1 au moindre KO.
 */
import { runMigrate } from "../clickhouse/migrate";
import { getClient, selectFinal, TABLES, type DbClient, type TableName } from "../lib/clickhouse";
import { MISSING_URL, consoleIo, isMain, runMain, type Env, type Io } from "../lib/cli";
import { QUERIES } from "../lib/queries";
import { runSeed } from "./seed-demo";

type Counts = Record<string, { n: number; u: number }>;

async function counts(client: DbClient): Promise<Counts> {
  const out: Counts = {};
  for (const table of Object.keys(TABLES) as TableName[]) {
    const def = TABLES[table];
    const final = def.kind === "event" ? "" : " FINAL";
    const rows = await selectFinal<{ n: string | number; u: string | number }>(
      client,
      `SELECT count() AS n, uniqExact(${def.key}) AS u FROM ciao_pro.${table}${final}`,
    );
    out[table] = { n: Number(rows[0]?.n ?? 0), u: Number(rows[0]?.u ?? 0) };
  }
  return out;
}

export async function runDbCheck(env: Env, io: Io = consoleIo, injected?: DbClient): Promise<number> {
  if (!injected && !env.CLICKHOUSE_URL) {
    io.error(MISSING_URL);
    return 1;
  }
  const client = injected ?? getClient(env)!;
  let ko = 0;
  const step = (ok: boolean, label: string) => {
    io.log(`${ok ? "OK" : "KO"}  ${label}`);
    if (!ok) ko++;
  };
  const silent: Io = { log: () => {}, error: (m) => io.error(`    ${m}`) };
  try {
    for (const pass of [1, 2]) {
      step((await runMigrate(env, silent, client)) === 0, `migrate (passage ${pass})`);
      if (ko) return 1;
    }
    step((await runSeed(env, silent, client)) === 0, "seed (passage 1)");
    if (ko) return 1;
    const first = await counts(client);
    step((await runSeed(env, silent, client)) === 0, "seed (passage 2)");
    const second = await counts(client);
    for (const t of Object.keys(TABLES)) {
      const a = first[t];
      const b = second[t];
      const unique = b.n === b.u;
      const stable = a.u === b.u;
      step(unique && stable, `${t} : ${b.u} lignes${unique ? "" : ` — doublon : ${b.n} lignes pour ${b.u} ids`}${stable ? "" : ` — doublon : ${a.u} avant le 2e seed, ${b.u} après`}`);
    }
    for (const q of QUERIES) {
      try {
        const rows = await selectFinal(client, q.sql, q.params);
        step(true, `${q.name} (${rows.length} lignes)`);
      } catch (e) {
        step(false, `${q.name} : ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
      }
    }
  } catch (e) {
    io.error(`Erreur : ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
    return 1;
  } finally {
    if (!injected) await client.close();
  }
  io.log(ko ? `${ko} vérification(s) KO.` : "Tout est OK.");
  return ko ? 1 : 0;
}

if (isMain(import.meta.url)) runMain(() => runDbCheck(process.env));
