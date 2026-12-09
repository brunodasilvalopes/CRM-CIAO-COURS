import { describe, expect, it } from "vitest";
import { buildDashboard, costPerSignedAccount, mapKpi, objectif2027, type DashboardInput } from "@/lib/data/dashboard";
import type { CompteListItem, LeadItem, RelanceItem } from "@/lib/data/read";
import type { CommandeRow } from "@/lib/data/rows";
import type { RelancePlan } from "@/lib/rules/relance";

const NOW = new Date("2026-12-09T09:00:00Z");

describe("costPerSignedAccount", () => {
  it("coût IA total ÷ comptes signés (au moins une commande)", () => {
    expect(costPerSignedAccount(1.5, 3)).toBeCloseTo(0.5, 10);
  });
  it("aucun compte signé → null (jamais de division par zéro ni d'Infinity)", () => {
    expect(costPerSignedAccount(1.5, 0)).toBeNull();
    expect(costPerSignedAccount(0, 0)).toBeNull();
  });
  it("coût nul et comptes signés → 0", () => {
    expect(costPerSignedAccount(0, 4)).toBe(0);
  });
});

describe("objectif2027", () => {
  it.each([
    ["2026-12-09T09:00:00Z", "T1", 40],
    ["2027-03-31T21:00:00Z", "T1", 40], // 31/03 23 h à Paris : encore T1
    ["2027-03-31T22:30:00Z", "T2", 90], // 1er avril 0 h 30 à Paris
    ["2027-06-30T12:00:00Z", "T2", 90],
    ["2027-07-01T12:00:00Z", "T3", 160],
    ["2027-10-01T12:00:00Z", "T4", 250],
    ["2028-02-01T12:00:00Z", "T4", 250],
  ])("%s → %s (%i comptes)", (iso, t, cible) => {
    const o = objectif2027(new Date(iso), 20);
    expect(o.trimestre).toBe(t);
    expect(o.cible).toBe(cible);
    expect(o.progression).toBeCloseTo(20 / cible, 10);
  });
  it("progression plafonnée à 1", () => {
    expect(objectif2027(NOW, 400).progression).toBe(1);
  });
});

describe("mapKpi", () => {
  it("convertit la ligne de v_kpi_semaine (UInt64 en texte, NULL, nan)", () => {
    const k = mapKpi({
      delai_median_reponse_min: "nan",
      part_leads_sans_responsable: 0.25,
      taux_deuxieme_commande: "0.5",
      part_sans_commande_45j: 0,
      ca_ht_30j: null,
      comptes_actifs: "12",
      cout_ia_7j_usd: 0.42,
    });
    expect(k).toEqual({
      delai_median_reponse_min: null,
      part_leads_sans_responsable: 0.25,
      taux_deuxieme_commande: 0.5,
      part_sans_commande_45j: 0,
      ca_ht_30j: null,
      comptes_actifs: 12,
      cout_ia_7j_usd: 0.42,
    });
  });
});

// ---------------------------------------------------------------------------

function compte(id: string, statut: string): CompteListItem {
  return { id, nom: `Salle ${id}`, statut } as unknown as CompteListItem;
}
function cmd(compte_id: string, iso: string, montant: number): CommandeRow {
  return { id: `${compte_id}-${iso}`, compte_id, commande_at: new Date(iso), cartons: 2, canettes: 48, montant_ht: montant, offre: "grille_pro", livree_at: null };
}
function relance(c: CompteListItem, plan: Partial<RelancePlan>): RelanceItem {
  return { compte: c, plan: { action: null, motif: null, exclu: null, jours_de_stock: null, ...plan } as RelancePlan };
}
function lead(over: Partial<LeadItem>): LeadItem {
  return { id: "l", recu_at: NOW, canal: "formulaire", expediteur_email: null, expediteur_nom: null, contenu: "", categorie: "salle", compte_id: null, responsable: null, premiere_reponse_at: null, delai_min: 0, en_attente: true, ...over };
}

describe("buildDashboard", () => {
  const a = compte("a", "a_risque");
  const b = compte("b", "recommande");
  const c = compte("c", "premiere_commande");
  const d = compte("d", "perdu");
  const input: DashboardInput = {
    now: NOW,
    kpi: null,
    comptes: [a, b, c, d],
    commandes: [cmd("a", "2026-09-01T10:00:00Z", 50), cmd("a", "2026-10-01T10:00:00Z", 70), cmd("b", "2026-11-01T10:00:00Z", 100), cmd("b", "2026-11-20T10:00:00Z", 120), cmd("c", "2026-11-25T10:00:00Z", 30), cmd("d", "2026-06-01T10:00:00Z", 999)],
    relances: [
      relance(b, { jours_de_stock: 4, action: "email_relance", motif: "stock" }), // rupture imminente (seuil 6)
      relance(a, { jours_de_stock: 2, action: "email_relance", motif: "stock" }), // déjà compté à risque
      relance(c, { jours_de_stock: 30 }),
      relance(d, { jours_de_stock: 1, exclu: "perdu" }), // perdu : pas une fuite
    ],
    leads: [
      lead({ id: "l1", delai_min: 2000 }), // pro sans réponse > 24 h
      lead({ id: "l2", delai_min: 2000, categorie: "particulier" }),
      lead({ id: "l3", delai_min: 30 }),
      lead({ id: "l4", delai_min: 3000, en_attente: false }),
    ],
    coutIaTotal: 0.9,
    seuilRupture: 6,
  };

  it("CA à risque = dernière commande des comptes à risque + des clients en rupture imminente (sans doublon, perdus exclus)", () => {
    const r = buildDashboard(input);
    const byKey = Object.fromEntries(r.fuites.map((f) => [f.cle, f]));
    expect(byKey.a_risque).toMatchObject({ nb: 1, ca_ht: 70 });
    expect(byKey.rupture).toMatchObject({ nb: 1, ca_ht: 120 });
    expect(byKey.relances_dues).toMatchObject({ nb: 2 });
    expect(byKey.leads_sans_reponse).toMatchObject({ nb: 1 });
    expect(r.caARisque).toBe(190);
  });

  it("coût IA par compte signé : comptes avec au moins une commande (perdus compris)", () => {
    expect(buildDashboard(input).coutIa).toEqual({ total: 0.9, signes: 4, parCompte: 0.9 / 4 });
  });

  it("sans KPI de la vue : comptes actifs et taux de 2e commande recalculés depuis les données", () => {
    const r = buildDashboard(input);
    expect(r.comptesActifs).toBe(3);
    expect(r.deuxiemeCommande.taux).toBeCloseTo(2 / 4, 10); // a et b ont 2 commandes, c et d une
    expect(r.deuxiemeCommande).toMatchObject({ depart: 0.4, cible: 0.6 });
    expect(r.objectif).toMatchObject({ trimestre: "T1", cible: 40 });
  });

  it("avec KPI : la vue fait foi pour comptes actifs et taux", () => {
    const r = buildDashboard({ ...input, kpi: mapKpi({ comptes_actifs: 7, taux_deuxieme_commande: 0.55 }) });
    expect(r.comptesActifs).toBe(7);
    expect(r.deuxiemeCommande.taux).toBe(0.55);
  });

  it("base vide : aucune fuite, coût par compte signé null", () => {
    const r = buildDashboard({ ...input, comptes: [], commandes: [], relances: [], leads: [], coutIaTotal: 0 });
    expect(r.fuites.every((f) => f.nb === 0)).toBe(true);
    expect(r.coutIa.parCompte).toBeNull();
    expect(r.caARisque).toBe(0);
  });
});
