/**
 * `pnpm eval <revenue|ops>` : rejoue les 10 cas de l'agent avec le VRAI modèle (MODEL_FAST) sur une base en
 * mémoire (aucune écriture ClickHouse, aucun email). Code 0 si ≥ 9/10, 1 sinon, 2 si la clé est absente.
 */
import { existsSync } from "node:fs";
import { getLlm } from "@/lib/agents/llm";
import { flushLangfuse, initLangfuse } from "@/lib/langfuse";
import { runEval } from "./cases";

const SEUIL = 9;

async function main(): Promise<number> {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const agent = process.argv[2];
  if (agent === "analyste") {
    console.error("Évaluations de l'agent analyste : pas encore disponibles (jalon suivant).");
    return 1;
  }
  if (agent !== "revenue" && agent !== "ops") {
    console.error("Usage : pnpm eval <revenue|ops>");
    return 1;
  }
  const llm = getLlm();
  if (!llm) {
    console.error("Clé ANTHROPIC_API_KEY absente : évaluation impossible (renseignez-la dans .env.local).");
    return 2;
  }
  await initLangfuse();
  const { results, score, total } = await runEval(agent, llm);
  for (const r of results) console.log(`${r.ok ? "✓" : "✗"} ${r.id} — ${r.titre}${r.ok ? "" : `\n    ${r.raisons.join("\n    ")}`}`);
  console.log(`\nAgent ${agent} : ${score}/${total} (seuil ${SEUIL}/10)`);
  await flushLangfuse();
  return score >= SEUIL ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(`Évaluation en échec : ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  },
);
