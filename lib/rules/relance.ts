/**
 * Relances : quantité suggérée, suivi sans relevé, et plan de relance d'un compte client.
 * Tout est calculé ici (jamais par le LLM) ; les paramètres viennent de la table `parametres`.
 */
import type { ParamValues } from "../params";
import { calendarDaysBetween, parisDay } from "./dates";
import { computeRythme, type ReleveInput, type Rythme } from "./stock";

export type QuantityParams = Pick<ParamValues, "couverture_cible_jours" | "canettes_par_carton" | "minimum_commande_cartons">;
export type RelanceParams = QuantityParams &
  Pick<ParamValues, "delai_livraison_jours" | "securite_jours" | "suivi_sans_releve_jours">;

/**
 * ceil(canettes_par_jour × couverture_cible_jours ÷ canettes_par_carton), jamais sous le minimum.
 * Sans rythme connu (pas de relevé) : la dernière commande (ou le minimum s'il n'y en a pas).
 */
export function suggestQuantity(
  r: { canettes_par_jour: number | null; derniere_commande_cartons: number | null },
  p: QuantityParams,
): number {
  const q =
    r.canettes_par_jour !== null
      ? Math.ceil((r.canettes_par_jour * p.couverture_cible_jours) / p.canettes_par_carton - 1e-9)
      : (r.derniere_commande_cartons ?? 0);
  return Math.max(q, p.minimum_commande_cartons);
}

/**
 * Appel de suivi dû : livré depuis au moins `suivi_sans_releve_jours` jours calendaires, aucun relevé depuis
 * la livraison, et aucun suivi depuis la livraison dans les `suivi_sans_releve_jours` derniers jours
 * (donc 14 j après la livraison, puis tous les 14 j).
 */
export function suiviDue(s: {
  derniere_livraison: Date | null;
  dernier_releve: Date | null;
  dernier_suivi: Date | null;
  today: Date;
  suivi_sans_releve_jours: number;
}): boolean {
  const livraison = s.derniere_livraison;
  if (!livraison) return false;
  if (s.dernier_releve && s.dernier_releve.getTime() >= livraison.getTime()) return false;
  if (calendarDaysBetween(livraison, s.today) < s.suivi_sans_releve_jours) return false;
  if (s.dernier_suivi && s.dernier_suivi.getTime() >= livraison.getTime()) {
    return calendarDaysBetween(s.dernier_suivi, s.today) >= s.suivi_sans_releve_jours;
  }
  return true;
}

export type CommandeInput = { commande_at: Date; livree_at: Date | null; cartons: number };

export type RelanceContext = {
  statut: string;
  /** Tous les contacts du compte sont opposés. */
  oppose: boolean;
  releves: ReleveInput[];
  commandes: CommandeInput[];
  /** Dernier appel/visite/email de suivi (activités). */
  dernier_suivi: Date | null;
};

export type RelancePlan = {
  action: "email_relance" | "appel_suivi" | "alerte" | null;
  motif: "stock" | "suivi_sans_releve" | null;
  exclu: "perdu" | "opposition" | null;
  rythme: Rythme;
  /** Le dernier relevé précède la dernière livraison : stock périmé, pas de calcul de relance. */
  releve_perime: boolean;
  jours_de_stock: number | null;
  date_relance: string | null;
  canettes_par_jour: number | null;
  quantite: number;
  derniere_livraison: Date | null;
  raison: string;
};

function latest(dates: (Date | null)[]): Date | null {
  let best: Date | null = null;
  for (const d of dates) if (d && (!best || d.getTime() > best.getTime())) best = d;
  return best;
}

export function planRelance(ctx: RelanceContext, p: RelanceParams, today: Date): RelancePlan {
  const derniere_livraison = latest(ctx.commandes.map((c) => c.livree_at));
  const derniereCommande = [...ctx.commandes].sort((a, b) => b.commande_at.getTime() - a.commande_at.getTime())[0];
  const dernier_releve = latest(ctx.releves.map((r) => r.releve_at));
  const rythme = computeRythme(ctx.releves, derniere_livraison, p);
  const releve_perime =
    rythme.kind === "ok" && derniere_livraison !== null && rythme.dernier_releve_at.getTime() < derniere_livraison.getTime();
  const ok = rythme.kind === "ok" && !releve_perime ? rythme : null;

  const plan: RelancePlan = {
    action: null,
    motif: null,
    exclu: ctx.statut === "perdu" ? "perdu" : ctx.oppose ? "opposition" : null,
    rythme,
    releve_perime,
    jours_de_stock: ok?.jours_de_stock ?? null,
    date_relance: ok?.date_relance ?? null,
    canettes_par_jour: ok?.canettes_par_jour ?? null,
    quantite: suggestQuantity(
      { canettes_par_jour: ok?.canettes_par_jour ?? null, derniere_commande_cartons: derniereCommande?.cartons ?? null },
      p,
    ),
    derniere_livraison,
    raison: "",
  };

  if (plan.exclu) {
    plan.raison = plan.exclu === "perdu" ? "Compte perdu : aucune relance." : "Tous les contacts sont opposés : aucune relance.";
    return plan;
  }
  if (rythme.kind === "alerte") {
    plan.action = "alerte";
    plan.raison = rythme.motif;
    return plan;
  }
  if (ok?.date_relance && ok.date_relance <= parisDay(today)) {
    plan.action = "email_relance";
    plan.motif = "stock";
    plan.raison = `Date de relance atteinte (${ok.date_relance}) : environ ${Math.floor(ok.jours_de_stock ?? 0)} jours de stock.`;
    return plan;
  }
  if (
    suiviDue({
      derniere_livraison,
      dernier_releve,
      dernier_suivi: ctx.dernier_suivi,
      today,
      suivi_sans_releve_jours: p.suivi_sans_releve_jours,
    })
  ) {
    plan.action = "appel_suivi";
    plan.motif = "suivi_sans_releve";
    plan.raison = `Aucun relevé depuis la livraison du ${parisDay(derniere_livraison!)}.`;
    return plan;
  }
  if (rythme.kind === "sans_reference") {
    plan.raison =
      "Pas de date de relance : aucune commande n'a de date de livraison (« livrée le ») pour calculer le rythme de vente.";
    return plan;
  }
  plan.raison = ok?.date_relance ? `Prochaine relance le ${ok.date_relance}.` : "Rien à faire pour l'instant.";
  return plan;
}
