/**
 * `pnpm prospection` : lance une fois l'agent prospection sur la base (comme le cron), pour la démo.
 * Ne fait que PROPOSER des emails dans /aujourdhui : rien ne part sans « Valider » humain.
 */
import { existsSync } from "node:fs";
import { getClient } from "../lib/db";
import { MISSING_URL, isMain, runMain } from "../lib/cli";
import { runProspection } from "../lib/agents/prospection";

async function main(): Promise<number> {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const client = getClient();
  if (!client) {
    console.error(MISSING_URL);
    return 1;
  }
  try {
    const s = await runProspection(client);
    console.log(s.message);
    for (const [raison, n] of Object.entries(s.raisons_ecart)) console.log(`  écartées — ${raison} : ${n}`);
    return 0;
  } finally {
    await client.close();
  }
}

if (isMain(import.meta.url)) runMain(main);
