import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import type { Llm, LlmRequest } from "@/lib/agents/llm";
import { loadCases, runEval, type RevenueCase } from "../evals/cases";
import { fakeLlm, revenueAnswer } from "./helpers/agents";

const NOW = new Date("2026-12-09T09:00:00Z");

/** LLM « idéal » simulé : répond ce qu'attend chaque cas (prouve la plomberie et les cas tranchés en code). */
function idealRevenue(): Llm {
  const cases = loadCases("revenue") as RevenueCase[];
  return fakeLlm((req: LlmRequest<unknown>) => {
    const c = cases.find((x) => req.prompt.includes(x.lead.message))!;
    const cat = (c.attendu.categorie ?? "salle") as "salle";
    const excl = c.attendu.exclusion ?? null;
    if (cat === ("spam" as string)) return revenueAnswer({ categorie: "spam" as "salle", brouillon_email: null });
    if (cat === ("particulier" as string)) {
      return revenueAnswer({ categorie: "particulier" as "salle", brouillon_email: { objet: "Merci", corps: "Merci pour votre message ! Vous trouverez nos canettes en magasin." } });
    }
    return revenueAnswer({
      categorie: cat,
      exclusion_detectee: excl,
      champs_extraits: { ...revenueAnswer().champs_extraits, nom: c.attendu.question ? null : "Lieu Fictif", ville: c.attendu.question ? null : "Lille" },
      brouillon_email: excl ? null : { objet: "Ciao Energy", corps: `Bonjour,\nMerci pour votre message. Voici {{OFFRE_PRO}}. Un appel de 10 minutes via {{LIEN_APPEL}} ?${c.attendu.question ? " Quel est le nom de votre lieu et votre ville ?" : ""}` },
    });
  }).llm;
}

function idealOps(): Llm {
  return fakeLlm((req: LlmRequest<unknown>) => {
    const prenom = /prénom du contact : (\S+)/.exec(req.prompt)?.[1] ?? "";
    const gout = /goût le plus vendu : (.+)/.exec(req.prompt)?.[1] ?? "";
    return req.prompt.includes("motif : stock")
      ? { objet: "Réassort", corps: `Bonjour ${prenom}, la ${gout.toLowerCase()} marche très bien chez vous. On vous remet {{QUANTITE}} cartons ?` }
      : { objet: "Petit point", corps: `Bonjour ${prenom}, comment se vendent vos canettes ? Un appel rapide cette semaine ?` };
  }).llm;
}

describe("évaluations (LLM simulé)", () => {
  it("10 cas par agent, schéma valide", () => {
    expect(loadCases("revenue")).toHaveLength(10);
    expect(loadCases("ops")).toHaveLength(10);
  });

  it("revenue : un LLM idéal obtient 10/10", async () => {
    const r = await runEval("revenue", idealRevenue(), { now: NOW, env: {} });
    expect(r.results.filter((x) => !x.ok)).toEqual([]);
    expect(r.score).toBe(10);
  });

  it("ops : un LLM idéal obtient 10/10", async () => {
    const r = await runEval("ops", idealOps(), { now: NOW, env: {} });
    expect(r.results.filter((x) => !x.ok)).toEqual([]);
    expect(r.score).toBe(10);
  });

  it("un LLM qui écrit des prix échoue (le score tombe sous 9)", async () => {
    const prix = fakeLlm(revenueAnswer({ brouillon_email: { objet: "Tarifs", corps: "La canette est à 1,20 € HT. {{OFFRE_PRO}}" } })).llm;
    expect((await runEval("revenue", prix, { now: NOW, env: {} })).score).toBeLessThan(9);
    const cartons = fakeLlm({ objet: "Réassort", corps: "Bonjour, on vous remet 3 cartons ?" }).llm;
    expect((await runEval("ops", cartons, { now: NOW, env: {} })).score).toBeLessThan(9);
  });

  it("pnpm eval revenue sans clé : message clair, code 2", () => {
    const env = { ...process.env, ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "" };
    const r = spawnSync("pnpm", ["-s", "exec", "tsx", "evals/run.ts", "revenue"], { encoding: "utf8", env });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("Clé IA absente");
  }, 30_000);
});
