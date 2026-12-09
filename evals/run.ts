/**
 * `pnpm eval <revenue|ops|analyste>` : rejoue les 10 cas de l'agent avec le VRAI modèle.
 * revenue/ops : base en mémoire (aucune écriture ClickHouse, aucun email).
 * analyste : lectures sur la vraie base en lecture seule (utilisateur analyste, démo seedée), écritures en mémoire.
 * Code 0 si ≥ 9/10, 1 sinon, 2 si une clé ou la base manque.
 */
import { existsSync } from "node:fs";
import { getReadonlyClient } from "@/lib/clickhouse";
import { getLlm } from "@/lib/agents/llm";
import { flushLangfuse, initLangfuse } from "@/lib/langfuse";
import { runAnalysteEval } from "./analyste";
import { runEval } from "./cases";

const SEUIL = 9;

async function main(): Promise<number> {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const agent = process.argv[2];
  if (agent !== "revenue" && agent !== "ops" && agent !== "analyste") {
    console.error("Usage : pnpm eval <revenue|ops|analyste>");
    return 1;
  }
  const llm = getLlm();
  if (!llm) {
    console.error("Clé IA absente (OPENAI_API_KEY ou ANTHROPIC_API_KEY) : évaluation impossible (renseignez-la dans .env.local).");
    return 2;
  }
  let readonly = null;
  if (agent === "analyste") {
    readonly = getReadonlyClient();
    if (!readonly) {
      console.error("Base en lecture seule absente : renseignez CLICKHOUSE_URL et CLICKHOUSE_READONLY_PASSWORD (puis pnpm db:migrate && pnpm db:seed).");
      return 2;
    }
  }
  await initLangfuse();
  const { results, score, total } = readonly ? await runAnalysteEval(llm, readonly) : await runEval(agent as "revenue" | "ops", llm);
  for (const r of results) console.log(`${r.ok ? "✓" : "✗"} ${r.id} — ${r.titre}${r.ok ? "" : `\n    ${r.raisons.join("\n    ")}`}`);
  console.log(`\nAgent ${agent} : ${score}/${total} (seuil ${SEUIL}/10)`);
  await flushLangfuse();
  await readonly?.close();
  return score >= SEUIL ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(`Évaluation en échec : ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  },
);
