import { describe, expect, it } from "vitest";
import { findIncoherentSameDay, computeRythme, type ReleveInput } from "@/lib/rules/stock";
import { planRelance, suggestQuantity, suiviDue } from "@/lib/rules/relance";
import { autoStatut, validateStatutChange } from "@/lib/rules/statuts";

const P = { delai_livraison_jours: 3, securite_jours: 3 };
const d = (iso: string) => new Date(iso);
const rel = (iso: string, vendues: number, stock: number, gout = "pomme_rhubarbe"): ReleveInput => ({
  releve_at: d(iso),
  canettes_vendues: vendues,
  stock_restant: stock,
  gout_top: gout,
});

describe("computeRythme (même formule que v_rythme)", () => {
  it("sans relevé → sans_releve", () => {
    expect(computeRythme([], d("2026-12-01T10:00:00Z"), P).kind).toBe("sans_releve");
  });

  it("un relevé, référence = dernière livraison (10 jours) ; jours de stock et date de relance", () => {
    const r = computeRythme([rel("2026-12-11T10:00:00Z", 100, 50)], d("2026-12-01T10:00:00Z"), P);
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    expect(r.jours_entre).toBe(10);
    expect(r.canettes_par_jour).toBe(10);
    expect(r.jours_de_stock).toBe(5);
    // 11 déc + floor(5) − 3 − 3 = 10 déc
    expect(r.date_relance).toBe("2026-12-10");
    expect(r.gout_top).toBe("pomme_rhubarbe");
  });

  it("deux relevés après la livraison : référence = relevé précédent", () => {
    const r = computeRythme(
      [rel("2026-12-05T10:00:00Z", 40, 80), rel("2026-12-09T10:00:00Z", 40, 30)],
      d("2026-12-01T10:00:00Z"),
      P,
    );
    if (r.kind !== "ok") throw new Error(r.kind);
    expect(r.jours_entre).toBe(4);
    expect(r.canettes_par_jour).toBe(10);
    expect(r.jours_de_stock).toBe(3);
    expect(r.date_relance).toBe("2026-12-06");
  });

  it("relevé précédent avant la dernière livraison : référence = livraison", () => {
    const r = computeRythme(
      [rel("2026-11-20T10:00:00Z", 40, 10), rel("2026-12-08T10:00:00Z", 70, 50)],
      d("2026-12-01T10:00:00Z"),
      P,
    );
    if (r.kind !== "ok") throw new Error(r.kind);
    expect(r.jours_entre).toBe(7);
  });

  it("ordre des relevés indifférent (triés par date)", () => {
    const a = computeRythme([rel("2026-12-09T10:00:00Z", 40, 30), rel("2026-12-05T10:00:00Z", 40, 80)], null, P);
    if (a.kind !== "ok") throw new Error(a.kind);
    expect(a.jours_entre).toBe(4);
  });

  it("max(jours, 1) : relevé le jour même de la livraison → 1 jour", () => {
    const r = computeRythme([rel("2026-12-01T17:00:00Z", 12, 60)], d("2026-12-01T08:00:00Z"), P);
    if (r.kind !== "ok") throw new Error(r.kind);
    expect(r.jours_entre).toBe(1);
    expect(r.canettes_par_jour).toBe(12);
  });

  it("bornes calendaires Paris : livraison 23 h, relevé 1 h le lendemain → 1 jour", () => {
    const r = computeRythme([rel("2026-12-02T00:00:00Z", 10, 50)], d("2026-12-01T22:00:00Z"), P);
    if (r.kind !== "ok") throw new Error(r.kind);
    expect(r.jours_entre).toBe(1);
  });

  it("aucune vente → jours de stock et date de relance nuls (comme la vue)", () => {
    const r = computeRythme([rel("2026-12-09T10:00:00Z", 0, 50)], d("2026-12-01T10:00:00Z"), P);
    if (r.kind !== "ok") throw new Error(r.kind);
    expect(r.canettes_par_jour).toBe(0);
    expect(r.jours_de_stock).toBeNull();
    expect(r.date_relance).toBeNull();
  });

  it("ni livraison ni relevé précédent → pas de référence, pas de calcul", () => {
    expect(computeRythme([rel("2026-12-09T10:00:00Z", 10, 50)], null, P).kind).toBe("sans_reference");
  });

  it("date de relance = jour du relevé à Paris (relevé à 0 h 30 Paris = 23 h 30 UTC la veille)", () => {
    const r = computeRythme([rel("2026-12-10T23:30:00Z", 100, 100)], d("2026-12-01T10:00:00Z"), P);
    if (r.kind !== "ok") throw new Error(r.kind);
    expect(r.jours_entre).toBe(10); // 1er → 11 déc à Paris
    expect(r.jours_de_stock).toBe(10);
    expect(r.date_relance).toBe("2026-12-15"); // 11 + 10 − 6
  });

  it("2 relevés le même jour aux stocks incohérents → alerte, pas de calcul", () => {
    const releves = [rel("2026-12-05T08:00:00Z", 50, 40), rel("2026-12-05T16:00:00Z", 55, 25)];
    const r = computeRythme(releves, d("2026-12-01T10:00:00Z"), P);
    expect(r.kind).toBe("alerte");
    if (r.kind === "alerte") expect(r.motif).toMatch(/incohérent/);
  });

  it("2 relevés le même jour cohérents (stock = stock − vendues) → calcul normal", () => {
    const releves = [rel("2026-12-05T08:00:00Z", 50, 40), rel("2026-12-05T16:00:00Z", 15, 25)];
    expect(findIncoherentSameDay(releves)).toBeNull();
    expect(computeRythme(releves, d("2026-12-01T10:00:00Z"), P).kind).toBe("ok");
  });

  it("une paire incohérente ancienne, suivie d'un relevé propre un autre jour → plus d'alerte (calcul normal)", () => {
    // Saisie erronée corrigée le 3/12 (stock 40 au lieu de 4, ressaisi à 4), puis relevé normal le 8/12.
    const releves = [
      rel("2026-12-03T08:00:00Z", 10, 40),
      rel("2026-12-03T08:05:00Z", 0, 4),
      rel("2026-12-08T10:00:00Z", 20, 25),
    ];
    expect(findIncoherentSameDay(releves)).toBeNull();
    const r = computeRythme(releves, d("2026-11-28T10:00:00Z"), P);
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    expect(r.jours_entre).toBe(5); // 3/12 → 8/12
    expect(r.canettes_par_jour).toBe(4);
    expect(r.date_relance).toBe("2026-12-08"); // 8/12 + floor(25/4)=6 − 6
  });

  it("l'incohérence du jour du dernier relevé déclenche l'alerte même après des jours propres", () => {
    const releves = [
      rel("2026-12-01T08:00:00Z", 10, 60),
      rel("2026-12-08T08:00:00Z", 20, 40),
      rel("2026-12-08T16:00:00Z", 0, 45),
    ];
    expect(findIncoherentSameDay(releves)?.jour).toBe("2026-12-08");
    expect(computeRythme(releves, null, P).kind).toBe("alerte");
  });

  it("3 relevés le jour du dernier relevé : une paire incohérente au milieu suffit pour alerter", () => {
    const releves = [
      rel("2026-12-08T08:00:00Z", 0, 40),
      rel("2026-12-08T09:00:00Z", 0, 4),
      rel("2026-12-08T17:00:00Z", 2, 2),
    ];
    expect(findIncoherentSameDay(releves)?.jour).toBe("2026-12-08");
  });
});

describe("quantité suggérée", () => {
  const q = { couverture_cible_jours: 21, canettes_par_carton: 24, minimum_commande_cartons: 2 };
  it("ceil(cpj × couverture ÷ canettes par carton)", () => {
    // 10 × 21 / 24 = 8,75 → 9
    expect(suggestQuantity({ canettes_par_jour: 10, derniere_commande_cartons: null }, q)).toBe(9);
    // 8 × 21 / 24 = 7 exactement → 7
    expect(suggestQuantity({ canettes_par_jour: 8, derniere_commande_cartons: null }, q)).toBe(7);
  });
  it("jamais sous le minimum", () => {
    expect(suggestQuantity({ canettes_par_jour: 1, derniere_commande_cartons: null }, q)).toBe(2);
    expect(suggestQuantity({ canettes_par_jour: 0, derniere_commande_cartons: null }, q)).toBe(2);
    expect(suggestQuantity({ canettes_par_jour: null, derniere_commande_cartons: 1 }, q)).toBe(2);
  });
  it("sans relevé = dernière commande", () => {
    expect(suggestQuantity({ canettes_par_jour: null, derniere_commande_cartons: 5 }, q)).toBe(5);
  });
  it("ni relevé ni commande = minimum", () => {
    expect(suggestQuantity({ canettes_par_jour: null, derniere_commande_cartons: null }, q)).toBe(2);
  });
});

describe("suivi sans relevé (14 j après livraison, puis tous les 14 j)", () => {
  const base = { derniere_livraison: d("2026-11-25T10:00:00Z"), dernier_releve: null, dernier_suivi: null, suivi_sans_releve_jours: 14 };
  it("13 jours → non ; 14 jours → oui", () => {
    expect(suiviDue({ ...base, today: d("2026-12-08T10:00:00Z") })).toBe(false);
    expect(suiviDue({ ...base, today: d("2026-12-09T10:00:00Z") })).toBe(true);
  });
  it("un relevé après la livraison → pas de suivi", () => {
    expect(suiviDue({ ...base, dernier_releve: d("2026-11-30T10:00:00Z"), today: d("2026-12-20T10:00:00Z") })).toBe(false);
  });
  it("un relevé antérieur à la livraison ne compte pas", () => {
    expect(suiviDue({ ...base, dernier_releve: d("2026-11-01T10:00:00Z"), today: d("2026-12-09T10:00:00Z") })).toBe(true);
  });
  it("suivi fait il y a 13 jours → non ; il y a 14 jours → oui (tous les 14 jours)", () => {
    expect(suiviDue({ ...base, dernier_suivi: d("2026-12-10T10:00:00Z"), today: d("2026-12-23T10:00:00Z") })).toBe(false);
    expect(suiviDue({ ...base, dernier_suivi: d("2026-12-10T10:00:00Z"), today: d("2026-12-24T10:00:00Z") })).toBe(true);
  });
  it("suivi antérieur à la livraison ignoré", () => {
    expect(suiviDue({ ...base, dernier_suivi: d("2026-11-20T10:00:00Z"), today: d("2026-12-09T10:00:00Z") })).toBe(true);
  });
  it("sans livraison → jamais", () => {
    expect(suiviDue({ ...base, derniere_livraison: null, today: d("2026-12-30T10:00:00Z") })).toBe(false);
  });
});

describe("planRelance", () => {
  const params = {
    delai_livraison_jours: 3,
    securite_jours: 3,
    couverture_cible_jours: 21,
    canettes_par_carton: 24,
    minimum_commande_cartons: 2,
    suivi_sans_releve_jours: 14,
  };
  const ctx = {
    statut: "recommande",
    oppose: false,
    releves: [rel("2026-12-11T10:00:00Z", 100, 50)],
    commandes: [{ commande_at: d("2026-11-28T10:00:00Z"), livree_at: d("2026-12-01T10:00:00Z"), cartons: 4 }],
    dernier_suivi: null,
  };

  it("date de relance atteinte → email_relance, motif stock, quantité du code", () => {
    const p = planRelance(ctx, params, d("2026-12-10T08:00:00Z"));
    expect(p.action).toBe("email_relance");
    expect(p.motif).toBe("stock");
    expect(p.quantite).toBe(9);
    expect(p.date_relance).toBe("2026-12-10");
    expect(p.jours_de_stock).toBe(5);
  });

  it("relevé sans aucune date de livraison (sans_reference) → raison qui explique qu'il manque « livrée le »", () => {
    const p = planRelance(
      { ...ctx, commandes: [{ commande_at: d("2026-11-28T10:00:00Z"), livree_at: null, cartons: 4 }] },
      params,
      d("2026-12-12T08:00:00Z"),
    );
    expect(p.rythme.kind).toBe("sans_reference");
    expect(p.date_relance).toBeNull();
    expect(p.raison).toMatch(/livr/i);
  });

  it("date de relance pas encore atteinte → pas d'action, mais valeurs calculées", () => {
    const p = planRelance(ctx, params, d("2026-12-09T08:00:00Z"));
    expect(p.action).toBeNull();
    expect(p.date_relance).toBe("2026-12-10");
  });

  it("perdu ou opposé → exclu", () => {
    expect(planRelance({ ...ctx, statut: "perdu" }, params, d("2026-12-20T08:00:00Z")).action).toBeNull();
    expect(planRelance({ ...ctx, oppose: true }, params, d("2026-12-20T08:00:00Z")).exclu).toBe("opposition");
  });

  it("relevés incohérents → alerte", () => {
    const p = planRelance(
      { ...ctx, releves: [rel("2026-12-05T08:00:00Z", 50, 40), rel("2026-12-05T16:00:00Z", 55, 25)] },
      params,
      d("2026-12-20T08:00:00Z"),
    );
    expect(p.action).toBe("alerte");
    expect(p.date_relance).toBeNull();
  });

  it("14 jours sans relevé après livraison → appel_suivi, quantité = dernière commande", () => {
    const p = planRelance({ ...ctx, releves: [] }, params, d("2026-12-15T08:00:00Z"));
    expect(p.action).toBe("appel_suivi");
    expect(p.motif).toBe("suivi_sans_releve");
    expect(p.quantite).toBe(4);
  });

  it("dernier relevé antérieur à la dernière livraison et 14 j écoulés → appel_suivi", () => {
    const p = planRelance(
      { ...ctx, releves: [rel("2026-11-20T10:00:00Z", 30, 40)], commandes: [{ ...ctx.commandes[0] }, { commande_at: d("2026-11-10T10:00:00Z"), livree_at: d("2026-11-12T10:00:00Z"), cartons: 3 }] },
      params,
      d("2026-12-16T08:00:00Z"),
    );
    expect(p.action).toBe("appel_suivi");
  });

  it("pas de commande livrée ni relevé → rien", () => {
    const p = planRelance({ ...ctx, releves: [], commandes: [] }, params, d("2026-12-15T08:00:00Z"));
    expect(p.action).toBeNull();
    expect(p.quantite).toBe(2);
  });
});

describe("statuts automatiques", () => {
  const today = d("2026-12-09T10:00:00Z");
  const base = { seuil_a_risque_jours: 45, today };
  it("1re commande → premiere_commande ; 2e → recommande", () => {
    expect(autoStatut({ ...base, statut: "offre_envoyee", commandes_at: [d("2026-12-01T10:00:00Z")] })).toBe("premiere_commande");
    expect(autoStatut({ ...base, statut: "premiere_commande", commandes_at: [d("2026-11-01T10:00:00Z"), d("2026-12-01T10:00:00Z")] })).toBe("recommande");
  });
  it("aucune commande depuis 45 jours → a_risque ; 44 jours → non", () => {
    expect(autoStatut({ ...base, statut: "recommande", commandes_at: [d("2026-10-25T10:00:00Z")] })).toBe("a_risque");
    expect(autoStatut({ ...base, statut: "premiere_commande", commandes_at: [d("2026-10-26T10:00:00Z")] })).toBeNull();
  });
  it("a_risque qui recommande → recommande", () => {
    expect(autoStatut({ ...base, statut: "a_risque", commandes_at: [d("2026-09-01T10:00:00Z"), d("2026-12-08T10:00:00Z")] })).toBe("recommande");
  });
  it("perdu : jamais changé automatiquement ; sans commande : inchangé", () => {
    expect(autoStatut({ ...base, statut: "perdu", commandes_at: [d("2026-12-08T10:00:00Z")] })).toBeNull();
    expect(autoStatut({ ...base, statut: "qualifie", commandes_at: [] })).toBeNull();
  });
  it("statut déjà juste → null (pas de nouvelle version inutile)", () => {
    expect(autoStatut({ ...base, statut: "recommande", commandes_at: [d("2026-11-01T10:00:00Z"), d("2026-12-01T10:00:00Z")] })).toBeNull();
  });

  it("perdu exige une raison connue", () => {
    expect(validateStatutChange("perdu", null)).toMatch(/raison/i);
    expect(validateStatutChange("perdu", "n_importe_quoi")).toMatch(/raison/i);
    expect(validateStatutChange("perdu", "prix")).toBeNull();
    expect(validateStatutChange("qualifie", null)).toBeNull();
    expect(validateStatutChange("inexistant", null)).toMatch(/statut/i);
  });
});
