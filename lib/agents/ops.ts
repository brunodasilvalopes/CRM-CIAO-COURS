/**
 * Agent ops (cron 8 h) : (code) statuts automatiques, relances calculées (jours de stock, quantité, motif),
 * exclusion des opposés et des perdus, budget → (LLM) rédaction seule → (code) garde anti-prix/quantité,
 * remplacement de {{QUANTITE}} → agent_actions `proposee`. Aucun envoi ici.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { insertEvent, updateVersion, type DbClient } from "../clickhouse";
import { listRelances, type RelanceItem } from "../data/read";
import { compact, mapCommande, mapContact, str, type ContactRow } from "../data/rows";
import { GOUTS, label } from "../domain";
import { getParams } from "../params";
import { run } from "../queries";
import { toDate } from "../rules/dates";
import { autoStatut } from "../rules/statuts";
import { createAction, createAlerte, spentToday, type LlmUsage } from "./actions";
import { allContactsOpposed, checkBudget, opsViolations, wordCount } from "./guards";
import { estimateRequestCost, failedCallUsage, getLlm, LLM_MISSING, modelFast, type Llm } from "./llm";
import { OPS_SYSTEM } from "./prompts";

type Env = Record<string, string | undefined>;

export const opsOutputSchema = z.object({ objet: z.string(), corps: z.string() });
export type OpsOutput = z.infer<typeof opsOutputSchema>;

export const OPS_MAX_OUTPUT_TOKENS = 400;
export const OPS_MAX_WORDS = 80;

export type OpsContext = {
  prenom: string;
  nom_lieu: string;
  motif: "stock" | "suivi_sans_releve";
  jours_de_stock: number | null;
  gout_top: string;
  quantite: number;
};

export function buildOpsPrompt(c: OpsContext): string {
  return [
    "Compte client (valeurs calculées par le code, à ne pas modifier) :",
    `- prénom du contact : ${c.prenom || "inconnu (utilisez « Bonjour, »)"}`,
    `- nom du lieu : ${c.nom_lieu}`,
    `- motif : ${c.motif}`,
    `- jours de stock : ${c.jours_de_stock === null ? "inconnu" : Math.floor(c.jours_de_stock)}`,
    `- goût le plus vendu : ${c.gout_top || "inconnu"}`,
    c.motif === "stock"
      ? "- quantité suggérée : {{QUANTITE}} cartons (écrivez exactement {{QUANTITE}}, le code remplacera)"
      : "- quantité suggérée : aucune (suivi : ne proposez pas de commande)",
  ].join("\n");
}

/** Contrôle du message de l'IA. Renvoie le texte final (quantité insérée par le code) ou les motifs de refus. */
export function checkOpsMessage(out: OpsOutput, c: OpsContext): { ok: true; objet: string; corps: string } | { ok: false; motifs: string[] } {
  const motifs = opsViolations(`${out.objet}\n${out.corps}`);
  const hasQ = out.corps.includes("{{QUANTITE}}") || out.objet.includes("{{QUANTITE}}");
  if (c.motif === "stock" && !hasQ) motifs.push("quantité {{QUANTITE}} absente");
  if (c.motif === "suivi_sans_releve" && hasQ) motifs.push("commande proposée alors que le motif est un suivi");
  if (wordCount(out.corps) > OPS_MAX_WORDS) motifs.push(`plus de ${OPS_MAX_WORDS} mots`);
  const q = String(c.quantite);
  const objet = out.objet.replaceAll("{{QUANTITE}}", q);
  const corps = out.corps.replaceAll("{{QUANTITE}}", q);
  if (/\{\{[^}]*\}\}/.test(`${objet}\n${corps}`)) motifs.push("champ {{…}} inconnu");
  return motifs.length ? { ok: false, motifs } : { ok: true, objet, corps };
}

export const ALERT_BUDGET = "budget_ops";
export const ALERT_LLM_MISSING = "ia_absente_ops";

/** Code d'une alerte globale (payload.code), ou "" si ce n'en est pas une. */
export function globalAlertCode(payload: unknown): string {
  try {
    const p = typeof payload === "string" ? JSON.parse(payload) : payload;
    return p && typeof p === "object" && typeof (p as { code?: unknown }).code === "string" ? (p as { code: string }).code : "";
  } catch {
    return "";
  }
}

export type PastAction = { compte_id: string; type: string; statut: string; created_at: Date };

/**
 * Évite de reproposer chaque jour la même relance une fois qu'un humain l'a traitée (validée, envoyée ou rejetée) :
 * - relance stock : déjà traitée si une action a été créée APRÈS le dernier relevé et la dernière livraison
 *   (un nouveau relevé ou une nouvelle livraison relance le calcul) ;
 * - suivi sans relevé : déjà traité si une action date de moins de `suivi_sans_releve_jours` jours (« puis tous les 14 jours »).
 * Une action en `erreur` ne compte pas (on repropose).
 */
export function alreadyHandled(
  past: PastAction[],
  compteId: string,
  type: string,
  ref: { dernier_releve: Date | null; derniere_livraison: Date | null },
  suiviJours: number,
  now: Date,
): boolean {
  const mine = past.filter((a) => a.compte_id === compteId && a.type === type && a.statut !== "erreur");
  if (type === "appel_suivi") return mine.some((a) => now.getTime() - a.created_at.getTime() < suiviJours * 86_400_000);
  const refMs = Math.max(ref.dernier_releve?.getTime() ?? 0, ref.derniere_livraison?.getTime() ?? 0);
  return mine.some((a) => a.created_at.getTime() > refMs);
}

export type OpsDeps = {
  llm?: Llm | null;
  now?: () => Date;
  env?: Env;
  /** Chargement des relances (par défaut listRelances, qui lit la base). Injectable pour les tests. */
  loadRelances?: (client: DbClient, now: Date) => Promise<RelanceItem[]>;
};

export type OpsSummary = {
  statuts_modifies: number;
  propositions: number;
  alertes: number;
  exclus: number;
  deja_proposees: number;
  appels_llm: number;
  message: string;
};

function pickContact(contacts: ContactRow[]): ContactRow | null {
  const ok = contacts.filter((c) => !c.opposition);
  return ok.find((c) => c.principal && c.email) ?? ok.find((c) => c.email) ?? ok.find((c) => c.principal) ?? ok[0] ?? null;
}

export async function runOps(client: DbClient, deps: OpsDeps = {}): Promise<OpsSummary> {
  const now = (deps.now ?? (() => new Date()))();
  const env = deps.env ?? process.env;
  const params = await getParams(client);
  const items = await (deps.loadRelances ?? listRelances)(client, now);
  const s: OpsSummary = { statuts_modifies: 0, propositions: 0, alertes: 0, exclus: 0, deja_proposees: 0, appels_llm: 0, message: "" };

  // 1. Statuts automatiques (perdu n'est jamais touché : autoStatut renvoie null).
  const commandes = compact((await run(client, "toutes_commandes")).map(mapCommande));
  for (const { compte } of items) {
    const next = autoStatut({
      statut: compte.statut,
      commandes_at: commandes.filter((c) => c.compte_id === compte.id).map((c) => c.commande_at),
      today: now,
      seuil_a_risque_jours: params.values.seuil_a_risque_jours,
    });
    if (!next) continue;
    await updateVersion(client, "comptes", compte.id, { statut: next, modifie_par: "agent:ops" });
    await insertEvent(client, "activites", [
      { id: randomUUID(), compte_id: compte.id, at: now, type: "changement_statut", resultat: `Statut : ${compte.statut} → ${next} (automatique, agent ops).`, prochaine_action: null, prochaine_at: null, auteur: "agent:ops" },
    ]);
    s.statuts_modifies++;
  }

  // Propositions déjà en attente : pas de doublon si le cron repasse.
  const pendingRows = (await run(client, "actions_par_statut", { statut: "proposee" })).filter((r) => str(r.agent) === "ops");
  const pending = new Set(pendingRows.map((r) => `${str(r.compte_id)}|${str(r.type)}`));
  // Alertes globales (budget, IA absente) encore en attente : on ne les répète pas à chaque passage du cron.
  const pendingCodes = new Set(pendingRows.filter((r) => str(r.type) === "alerte").map((r) => globalAlertCode(r.payload)).filter(Boolean));

  const past: PastAction[] = [];
  for (const r of await run(client, "actions_ops_depuis", { debut: new Date(now.getTime() - 60 * 86_400_000).toISOString() })) {
    const created = toDate(r.created_at);
    if (str(r.agent || "ops") === "ops" && created) past.push({ compte_id: str(r.compte_id), type: str(r.type), statut: str(r.statut), created_at: created });
  }

  const llm = deps.llm === undefined ? getLlm(env) : deps.llm;
  const model = modelFast(env);
  let spent = await spentToday(client, now);
  let llmMissingReported = pendingCodes.has(ALERT_LLM_MISSING);
  const budgetBlocked: { nom: string; raison: string }[] = [];

  for (const { compte, plan } of items) {
    if (plan.exclu) {
      s.exclus++;
      continue;
    }
    if (!plan.action) continue;
    const type = plan.action === "alerte" ? "alerte" : plan.action === "appel_suivi" ? "appel_suivi" : "email_relance";
    const ref = {
      dernier_releve: plan.rythme.kind === "ok" || plan.rythme.kind === "sans_reference" ? plan.rythme.dernier_releve_at : null,
      derniere_livraison: plan.derniere_livraison,
    };
    if (pending.has(`${compte.id}|${type}`) || alreadyHandled(past, compte.id, type, ref, params.values.suivi_sans_releve_jours, now)) {
      s.deja_proposees++;
      continue;
    }
    if (plan.action === "alerte") {
      await createAlerte(client, { agent: "ops", titre: `Relevés incohérents : ${compte.nom}`, raison: plan.raison, compte_id: compte.id, now });
      s.alertes++;
      continue;
    }
    // Opposition revérifiée en code juste avant le LLM.
    const contacts = (await run(client, "contacts_complets_du_compte", { compte_id: compte.id })).map(mapContact);
    if (allContactsOpposed(contacts)) {
      s.exclus++;
      continue;
    }
    if (!llm) {
      if (!llmMissingReported) {
        await createAlerte(client, { agent: "ops", titre: "Relances non rédigées : IA non configurée", raison: LLM_MISSING, now, extra: { code: ALERT_LLM_MISSING } });
        s.alertes++;
        llmMissingReported = true;
      }
      continue;
    }
    const contact = pickContact(contacts);
    const ctx: OpsContext = {
      prenom: contact?.prenom ?? "",
      nom_lieu: compte.nom,
      motif: plan.motif ?? "stock",
      jours_de_stock: plan.jours_de_stock,
      gout_top: plan.rythme.kind === "ok" ? label(GOUTS, plan.rythme.gout_top) : "",
      quantite: plan.quantite,
    };
    const prompt = buildOpsPrompt(ctx);
    const estimate = estimateRequestCost(model, OPS_SYSTEM, prompt, opsOutputSchema, OPS_MAX_OUTPUT_TOKENS);
    const budget = checkBudget({ estimate, runBudget: params.values.budget_ia_run_usd, dayBudget: params.values.budget_ia_jour_usd, spentToday: spent });
    if (!budget.ok) {
      budgetBlocked.push({ nom: compte.nom, raison: budget.raison });
      continue;
    }
    let out: OpsOutput;
    let usage: LlmUsage;
    s.appels_llm++;
    try {
      const r = await llm({ agent: "ops", model, system: OPS_SYSTEM, prompt, schema: opsOutputSchema, maxOutputTokens: OPS_MAX_OUTPUT_TOKENS });
      usage = { modele: r.model, tokens_in: r.tokensIn, tokens_out: r.tokensOut, cout_usd: r.costUsd, trace_id: r.traceId };
      spent += r.costUsd;
      const parsed = opsOutputSchema.safeParse(r.output);
      if (!parsed.success) {
        await createAlerte(client, { agent: "ops", titre: `Réponse de l'IA illisible (${compte.nom})`, raison: "Sortie hors schéma.", compte_id: compte.id, now, llm: usage });
        s.alertes++;
        continue;
      }
      out = parsed.data;
    } catch (e) {
      const failed = failedCallUsage(e, model);
      spent += failed.cout_usd;
      await createAlerte(client, {
        agent: "ops",
        titre: `Erreur de l'IA (${compte.nom})`,
        raison: e instanceof Error ? e.message : String(e),
        compte_id: compte.id,
        now,
        llm: failed,
      });
      s.alertes++;
      continue;
    }
    const checked = checkOpsMessage(out, ctx);
    if (!checked.ok) {
      await createAlerte(client, {
        agent: "ops",
        titre: `Brouillon de relance refusé (${compte.nom})`,
        raison: `Garde du code : ${checked.motifs.join(", ")}.`,
        compte_id: compte.id,
        now,
        llm: usage,
        extra: { brouillon_refuse: out },
      });
      s.alertes++;
      continue;
    }
    await createAction(client, {
      agent: "ops",
      type,
      compte_id: compte.id,
      now,
      llm: usage,
      payload: {
        titre: `${type === "email_relance" ? "Relance stock" : "Suivi sans relevé"} : ${compte.nom}`,
        pourquoi: [
          plan.raison,
          ctx.motif === "stock" ? `Quantité suggérée calculée par le code : ${plan.quantite} cartons.` : "Aucune commande proposée (suivi).",
          contact?.email ? `Destinataire : ${contact.prenom || "contact"} <${contact.email}>.` : "Aucun email de contact : message à utiliser par téléphone.",
        ],
        to: contact?.email ?? null,
        contact_id: contact?.email ? contact.id : null,
        objet: checked.objet,
        corps: checked.corps,
        motif: ctx.motif,
        quantite: ctx.motif === "stock" ? plan.quantite : null,
        jours_de_stock: plan.jours_de_stock,
        gout_top: ctx.gout_top,
      },
    });
    s.propositions++;
  }
  if (budgetBlocked.length && !pendingCodes.has(ALERT_BUDGET)) {
    await createAlerte(client, {
      agent: "ops",
      titre: `Relances non rédigées : budget IA (${budgetBlocked.length} compte(s))`,
      raison: `${budgetBlocked[0].raison} Comptes en attente : ${budgetBlocked.map((b) => b.nom).join(", ")}. Le cron réessaiera au prochain passage.`,
      now,
      extra: { code: ALERT_BUDGET, comptes: budgetBlocked.map((b) => b.nom) },
    });
    s.alertes++;
  }
  s.message = `${s.propositions} proposition(s), ${s.alertes} alerte(s), ${s.statuts_modifies} statut(s) mis à jour, ${s.exclus} compte(s) exclu(s).`;
  return s;
}
