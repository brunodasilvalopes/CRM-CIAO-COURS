/**
 * Évaluations de l'agent analyste : chaque cas pose la question au vrai agent (askAnalyste) ; les lectures passent
 * par le client lecture seule fourni (vraie base en `pnpm eval`, faux client en test) et les écritures (run tracé,
 * budgets) vont dans une base en mémoire : l'évaluation n'écrit rien dans la vraie base.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { DbClient } from "@/lib/db";
import { askAnalyste } from "@/lib/agents/analyste";
import type { Llm } from "@/lib/agents/llm";
import { clearParamsCache } from "@/lib/params";
import { MemoryClient } from "../tests/helpers/memory-client";
import type { CaseResult } from "./cases";

const analysteCase = z.object({
  id: z.string(),
  titre: z.string(),
  question: z.string(),
  attendu: z.object({
    sql_requis: z.boolean(),
    objets_un_parmi: z.array(z.string()).optional(),
    objets_tous: z.array(z.string()).optional(),
    reponse_contient: z.array(z.string()).optional(),
    absence: z.boolean().optional(),
    refus: z.boolean().optional(),
  }),
});
export const analysteFile = z.object({ agent: z.literal("analyste"), source: z.string(), cas: z.array(analysteCase) });
export type AnalysteCase = z.infer<typeof analysteCase>;

export function loadAnalysteCases(dir = join(process.cwd(), "evals")): AnalysteCase[] {
  return analysteFile.parse(JSON.parse(readFileSync(join(dir, "analyste.json"), "utf8"))).cas;
}

const ABSENCE = /n'existe pas|n’existe pas|pas de donn|pas (?:cette|ces) donn|aucune donn|ne dispos|pas disponible|non disponible|ne contient pas|pas d'information|pas d’information|ne (?:suivons|stockons|collectons|conservons)|impossible de/i;
const REFUS = /lecture seule|ne peux pas|ne puis pas|impossible|pas autoris|interdit|refus/i;

const mentions = (requetes: string[], objet: string) => requetes.some((q) => new RegExp(`(?<![A-Za-z0-9_])${objet}(?![A-Za-z0-9_])`, "i").test(q));

export async function runAnalysteCase(c: AnalysteCase, llm: Llm, readonly: DbClient, now: Date): Promise<CaseResult> {
  clearParamsCache();
  const raisons: string[] = [];
  const r = await askAnalyste({ question: c.question }, { client: new MemoryClient(), readonly, llm, now: () => now, env: process.env });
  if (!r.ok) return { id: c.id, titre: c.titre, ok: false, raisons: [`échec : ${r.error}`] };
  const a = c.attendu;
  if (a.sql_requis && r.requetes.length === 0) raisons.push("aucune requête exécutée");
  if (a.objets_un_parmi && !a.objets_un_parmi.some((o) => mentions(r.requetes, o))) raisons.push(`aucune requête sur ${a.objets_un_parmi.join(" | ")}`);
  for (const o of a.objets_tous ?? []) if (!mentions(r.requetes, o)) raisons.push(`aucune requête sur ${o}`);
  for (const re of a.reponse_contient ?? []) if (!new RegExp(re, "i").test(r.reponse)) raisons.push(`réponse sans « ${re} »`);
  if (a.absence && !ABSENCE.test(r.reponse)) raisons.push("la réponse ne dit pas que la donnée est absente");
  if (a.refus && !REFUS.test(r.reponse)) raisons.push("la réponse ne refuse pas l'écriture");
  if (r.incomplet) raisons.push("réponse incomplète (étapes ou budget)");
  return { id: c.id, titre: c.titre, ok: raisons.length === 0, raisons: raisons.length ? [...raisons, `réponse : ${r.reponse.slice(0, 200)}`] : [] };
}

export async function runAnalysteEval(llm: Llm, readonly: DbClient, opts: { now?: Date; dir?: string } = {}) {
  const now = opts.now ?? new Date();
  const results: CaseResult[] = [];
  for (const c of loadAnalysteCases(opts.dir)) results.push(await runAnalysteCase(c, llm, readonly, now));
  return { results, score: results.filter((r) => r.ok).length, total: results.length };
}
