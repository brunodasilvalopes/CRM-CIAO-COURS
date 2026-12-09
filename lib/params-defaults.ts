/**
 * Valeurs par défaut des paramètres : SEULE copie dans le code de l'INSERT de db/schema.sql
 * (un test vérifie qu'elles sont identiques). Utilisées quand la base n'est pas configurée ou qu'une
 * valeur de la base est illisible.
 */
export const PARAM_DEFAULTS = {
  prix_pro_ht: { valeur: "1.00", hypothese: true },
  canettes_par_carton: { valeur: "24", hypothese: false },
  minimum_commande_cartons: { valeur: "2", hypothese: true },
  delai_livraison_jours: { valeur: "3", hypothese: true },
  securite_jours: { valeur: "3", hypothese: false },
  couverture_cible_jours: { valeur: "21", hypothese: true },
  suivi_sans_releve_jours: { valeur: "14", hypothese: false },
  seuil_a_risque_jours: { valeur: "45", hypothese: false },
  budget_ia_jour_usd: { valeur: "2.00", hypothese: false },
  budget_ia_run_usd: { valeur: "0.10", hypothese: false },
  score_poids: {
    valeur:
      '{"point_de_vente":20,"public_18_34":15,"sans_exclusivite":10,"plus_300":10,"segment_prioritaire":5,"deja_achete":15,"nous_a_ecrit":10,"recent_7j":10,"recommande":5}',
    hypothese: true,
  },
  score_seuils: { valeur: '{"A":70,"B":40}', hypothese: true },
  prospection_max_jour: { valeur: "20", hypothese: false },
  prospection_relance_jours: { valeur: "5", hypothese: false },
  prospection_appel_jours: { valeur: "12", hypothese: false },
  prospection_chaines_centralisees: { valeur: '["Basic-Fit","Neoness","CMG Sports Club"]', hypothese: true },
} as const;

export type ParamKey = keyof typeof PARAM_DEFAULTS;
