import type { Llm, LlmRequest, LlmResult } from "@/lib/agents/llm";
import type { RevenueOutput } from "@/lib/agents/revenue";

/** LLM simulé : renvoie la sortie donnée (ou calculée depuis la requête) et compte ses appels. */
export function fakeLlm(answer: unknown | ((req: LlmRequest<unknown>) => unknown), usage = { tokensIn: 1000, tokensOut: 200, costUsd: 0.002 }) {
  const calls: LlmRequest<unknown>[] = [];
  const llm: Llm = async <T,>(req: LlmRequest<T>): Promise<LlmResult<T>> => {
    calls.push(req as LlmRequest<unknown>);
    const output = typeof answer === "function" ? (answer as (r: LlmRequest<unknown>) => unknown)(req as LlmRequest<unknown>) : answer;
    return { output: output as T, ...usage, traceId: "trace-simulee", model: "claude-haiku-5-5" };
  };
  return { llm, calls };
}

export function revenueAnswer(over: Partial<RevenueOutput> = {}): RevenueOutput {
  return {
    categorie: "salle",
    champs_extraits: {
      nom: "CrossFit Fictif Nord",
      ville: "Lille",
      segment: "crossfit",
      point_de_vente: "comptoir",
      adherents_estimes: 400,
      mineurs: false,
      exclusivite: null,
      contact_prenom: "Alex",
      contact_role: "gerant",
    },
    exclusion_detectee: null,
    brouillon_email: {
      objet: "Ciao Energy pour CrossFit Fictif Nord",
      corps: "Bonjour Alex,\n\nMerci pour votre message. Voici {{OFFRE_PRO}}.\nJe vous propose un appel de 10 minutes via {{LIEN_APPEL}}.\n\nBien à vous,",
    },
    confiance: 0.9,
    ...over,
  };
}

export const LEAD_CROSSFIT = {
  email: "gerant@crossfit-fictif.example.com",
  nom: "Alex Martin",
  canal: "formulaire",
  message: "Bonjour, je gère CrossFit Fictif Nord à Lille, 400 adhérents, on a un comptoir. Vos canettes m'intéressent.",
};
