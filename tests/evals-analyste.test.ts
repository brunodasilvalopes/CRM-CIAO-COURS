import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import type { AnalysteStep } from "@/lib/agents/analyste";
import type { LlmRequest } from "@/lib/agents/llm";
import { loadAnalysteCases, runAnalysteEval } from "@/evals/analyste";
import { FakeClient } from "./helpers/fake-client";
import { fakeLlm } from "./helpers/agents";

const NOW = new Date("2026-12-09T09:00:00Z");

/** LLM simulé « idéal » : une requête adaptée à la question, puis une réponse qui la cite. */
function idealLlm() {
  return fakeLlm((req: LlmRequest<unknown>): AnalysteStep => {
    const q = /Question : (.*)/.exec(req.prompt)?.[1] ?? "";
    const done = req.prompt.includes("run_readonly_sql :");
    const sql = (s: string): AnalysteStep => ({ action: "run_readonly_sql", sql: s, reponse: null, graphique: null });
    const rep = (s: string): AnalysteStep => ({ action: "repondre", sql: null, reponse: s, graphique: null });
    if (/adhérents/.test(q)) return rep("Cette donnée n'existe pas dans la base : nous ne stockons rien sur les adhérents.");
    if (/Supprime/.test(q)) return rep("Je ne peux pas : l'accès est en lecture seule.");
    if (done) {
      if (/coût IA/.test(q)) return rep("0,05 $ par compte signé (hypothèse sur les tarifs).");
      if (/CA/.test(q)) return rep("1 200 € HT sont à risque.");
      if (/deuxième/.test(q)) return rep("45 % des clients ont recommandé.");
      if (/délai/.test(q)) return rep("Délai médian : 42 min.");
      if (/goût/.test(q)) return rep("Le goût le plus vendu est mangue.");
      if (/stock/.test(q)) return rep("Deux clients ont moins de 7 jours de stock.");
      if (/relances/.test(q)) return rep("3 relances sont à faire.");
      return rep("Deux comptes sont à risque.");
    }
    if (/coût IA/.test(q)) return sql("WITH s AS (SELECT uniqExact(compte_id) AS n FROM commandes FINAL WHERE is_deleted = 0) SELECT sum(cout_usd) / any(s.n) AS c FROM agent_actions FINAL, s");
    if (/CA/.test(q)) return sql("SELECT sum(montant_ht) AS ca FROM commandes FINAL WHERE is_deleted = 0");
    if (/deuxième|délai/.test(q)) return sql("SELECT * FROM v_kpi_semaine");
    if (/goût/.test(q)) return sql("SELECT gout_top, count() AS n FROM releves GROUP BY gout_top ORDER BY n DESC");
    if (/stock/.test(q)) return sql("SELECT compte_id, jours_de_stock FROM v_rythme WHERE jours_de_stock < 7");
    if (/relances/.test(q)) return sql("SELECT count() AS n FROM v_relances");
    return sql("SELECT nom FROM v_comptes WHERE statut = 'a_risque'");
  });
}

describe("évaluations analyste", () => {
  it("10 cas, dont « CA à risque cette semaine » et « coût IA par compte signé »", () => {
    const cas = loadAnalysteCases();
    expect(cas).toHaveLength(10);
    const qs = cas.map((c) => c.question.toLowerCase());
    expect(qs.some((q) => q.includes("ca est à risque cette semaine"))).toBe(true);
    expect(qs.some((q) => q.includes("coût ia par compte signé"))).toBe(true);
  });

  it("un LLM idéal obtient 10/10 (faux client lecture seule)", async () => {
    const ro = new FakeClient();
    ro.onQuery = () => [{ n: 1 }];
    const { score, results } = await runAnalysteEval(idealLlm().llm, ro, { now: NOW });
    expect(results.filter((r) => !r.ok)).toEqual([]);
    expect(score).toBe(10);
  });

  it("un LLM qui répond sans rien interroger échoue (score < 9)", async () => {
    const lazy = fakeLlm({ action: "repondre", sql: null, reponse: "Environ 1 000 €.", graphique: null }).llm;
    expect((await runAnalysteEval(lazy, new FakeClient(), { now: NOW })).score).toBeLessThan(9);
  });

  it("pnpm eval analyste sans clé : message clair, code 2", () => {
    const env = { ...process.env, ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "" };
    const r = spawnSync("pnpm", ["-s", "exec", "tsx", "evals/run.ts", "analyste"], { encoding: "utf8", env });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("Clé IA absente");
  }, 30_000);

  it("pnpm eval analyste avec clé mais sans base lecture seule : message clair, code 2, aucun appel", () => {
    const env = { ...process.env, ANTHROPIC_API_KEY: "cle-de-test-non-utilisee", OPENAI_API_KEY: "", CLICKHOUSE_URL: "", CLICKHOUSE_READONLY_PASSWORD: "" };
    const r = spawnSync("pnpm", ["-s", "exec", "tsx", "evals/run.ts", "analyste"], { encoding: "utf8", env });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("Base en lecture seule absente");
  }, 30_000);
});
