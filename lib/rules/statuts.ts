/**
 * Statuts des comptes. Automatiques : 1re commande → premiere_commande ; 2e → recommande ; aucune commande
 * depuis `seuil_a_risque_jours` jours (calendaires, Paris) → a_risque. `perdu` : toujours humain, avec raison.
 */
import { calendarDaysBetween } from "./dates";

export const STATUTS = ["nouveau", "contacte", "qualifie", "offre_envoyee", "premiere_commande", "recommande", "a_risque", "perdu"] as const;
export type Statut = (typeof STATUTS)[number];

export const STATUT_LABEL: Record<Statut, string> = {
  nouveau: "Nouveau",
  contacte: "Contacté",
  qualifie: "Qualifié",
  offre_envoyee: "Offre envoyée",
  premiere_commande: "1re commande",
  recommande: "Recommande",
  a_risque: "À risque",
  perdu: "Perdu",
};

/** Raisons de perte admises (commentaire du DDL de comptes.raison_perte). */
export const RAISONS_PERTE = ["prix", "exclusivite", "pas_de_place", "pas_de_reponse", "ventes_faibles"] as const;
export const RAISON_PERTE_LABEL: Record<(typeof RAISONS_PERTE)[number], string> = {
  prix: "Prix",
  exclusivite: "Exclusivité",
  pas_de_place: "Pas de place",
  pas_de_reponse: "Pas de réponse",
  ventes_faibles: "Ventes faibles",
};

export function isStatut(v: unknown): v is Statut {
  return typeof v === "string" && (STATUTS as readonly string[]).includes(v);
}

/** Nouveau statut automatique, ou null s'il ne change pas. `perdu` n'est jamais modifié automatiquement. */
export function autoStatut(s: { statut: string; commandes_at: Date[]; today: Date; seuil_a_risque_jours: number }): Statut | null {
  if (s.statut === "perdu" || s.commandes_at.length === 0) return null;
  const last = Math.max(...s.commandes_at.map((d) => d.getTime()));
  const target: Statut =
    calendarDaysBetween(new Date(last), s.today) >= s.seuil_a_risque_jours
      ? "a_risque"
      : s.commandes_at.length === 1
        ? "premiere_commande"
        : "recommande";
  return target === s.statut ? null : target;
}

/** Message d'erreur si le changement est invalide, sinon null. */
export function validateStatutChange(to: string, raison: string | null): string | null {
  if (!isStatut(to)) return `Statut inconnu : ${to}`;
  if (to === "perdu" && !(RAISONS_PERTE as readonly string[]).includes(raison ?? "")) {
    return "Une raison de perte est obligatoire pour passer un compte en perdu.";
  }
  return null;
}
