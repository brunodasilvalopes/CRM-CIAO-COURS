import { describe, expect, it } from "vitest";
import { parseParams } from "@/lib/params";
import { QUERIES, placeholders, runQuery } from "@/lib/queries";
import { buildRelances, filterComptes, mapLead, sortByScore, toListItem, type CompteListItem } from "@/lib/data/read";
import type { CommandeRow, ReleveRow } from "@/lib/data/rows";
import { buildDemoData } from "@/scripts/seed-demo";
import { FakeClient } from "./helpers/fake-client";

const params = parseParams([]);
const NOW = new Date("2026-12-09T09:00:00Z");

function compteRow(over: Record<string, unknown>) {
  return {
    id: "c1", nom: "Salle", segment: "crossfit", structure: "independante", ville: "Lyon", code_postal: "69003",
    adherents_estimes: 350, public_18_34: true, mineurs: false, point_de_vente: "frigo", exclusivite: null,
    statut: "recommande", raison_perte: null, exclusion: null, responsable: "commercial@example.com",
    source: "prospection", parraine_par: null, created_at: "2026-09-01 10:00:00.000", updated_at: "2026-09-01 10:00:00.000",
    nb_commandes: "2", nb_leads: "0",
    ...over,
  };
}

describe("toListItem / filtres / tri", () => {
  const items: CompteListItem[] = [
    toListItem(compteRow({ id: "a", nom: "Box Élan", ville: "Lyon" }), params, NOW),
    toListItem(compteRow({ id: "b", nom: "Studio Zen", ville: "Paris", segment: "studio", statut: "nouveau", nb_commandes: "0", point_de_vente: "inconnu" }), params, NOW),
    toListItem(compteRow({ id: "c", nom: "Club Mineur", mineurs: true }), params, NOW),
  ];

  it("score calculé en code, exclu sans score, compteurs JSON en texte lus", () => {
    expect(items[0].nb_commandes).toBe(2);
    expect(items[0].score?.total).toBe(75);
    expect(items[0].score?.classe).toBe("A");
    expect(items[2].score).toBeNull();
    expect(items[2].exclusion_calculee).toBe("mineurs");
  });

  it("recherche sans accents ni casse, filtres statut/segment/classe/responsable", () => {
    expect(filterComptes(items, { q: "elan" }).map((c) => c.id)).toEqual(["a"]);
    expect(filterComptes(items, { q: "PARIS" }).map((c) => c.id)).toEqual(["b"]);
    expect(filterComptes(items, { statut: "nouveau" }).map((c) => c.id)).toEqual(["b"]);
    expect(filterComptes(items, { segment: "crossfit" }).map((c) => c.id)).toEqual(["a", "c"]);
    expect(filterComptes(items, { classe: "exclu" }).map((c) => c.id)).toEqual(["c"]);
    expect(filterComptes(items, { classe: "A" }).map((c) => c.id)).toEqual(["a"]);
    expect(filterComptes(items, { responsable: "autre@example.com" })).toEqual([]);
  });

  it("tri : score décroissant, exclus à la fin", () => {
    expect(sortByScore(items).map((c) => c.id)).toEqual(["a", "b", "c"]);
  });
});

describe("buildRelances", () => {
  const comptes = [
    toListItem(compteRow({ id: "stock" , nom: "A stock" }), params, NOW),
    toListItem(compteRow({ id: "suivi", nom: "B suivi" }), params, NOW),
    toListItem(compteRow({ id: "perdu", nom: "C perdu", statut: "perdu" }), params, NOW),
    toListItem(compteRow({ id: "prospect", nom: "D prospect", statut: "nouveau" }), params, NOW),
  ];
  const cmd = (compte_id: string, livree: string): CommandeRow => ({
    id: `cmd-${compte_id}`, compte_id, commande_at: new Date("2026-11-20T10:00:00Z"), cartons: 4, canettes: 96, montant_ht: 96, offre: "grille_pro", livree_at: new Date(livree),
  });
  const releves: ReleveRow[] = [
    { id: "r1", compte_id: "stock", releve_at: new Date("2026-12-08T10:00:00Z"), canettes_vendues: 60, stock_restant: 20, gout_top: "double_litchi", saisi_par: "ops@example.com" },
  ];

  it("ne garde que les clients, met les actions en tête, exclut perdu et opposés sans les cacher", () => {
    const items = buildRelances(
      {
        comptes,
        commandes: [cmd("stock", "2026-11-28T10:00:00Z"), cmd("suivi", "2026-11-22T10:00:00Z"), cmd("perdu", "2026-11-22T10:00:00Z")],
        releves,
        derniersSuivis: new Map(),
        opposes: new Set(["suivi"]),
      },
      params,
      NOW,
    );
    // action d'abord, puis exclus (par nom) ; le prospect sans commande n'apparaît pas
    expect(items.map((i) => i.compte.id)).toEqual(["stock", "suivi", "perdu"]);
    const stock = items.find((i) => i.compte.id === "stock")!;
    // 28/11 → 8/12 = 10 j, 6/j, 20/6 = 3,33 j → 8/12 + 3 − 6 = 5/12 ≤ 9/12
    expect(stock.plan.action).toBe("email_relance");
    expect(stock.plan.quantite).toBe(6);
    expect(items.find((i) => i.compte.id === "suivi")!.plan.exclu).toBe("opposition");
    expect(items.find((i) => i.compte.id === "perdu")!.plan.exclu).toBe("perdu");
    expect(items.some((i) => i.compte.id === "prospect")).toBe(false);
  });

  it("sans opposition : 14 j sans relevé → appel_suivi", () => {
    const items = buildRelances(
      { comptes, commandes: [cmd("suivi", "2026-11-22T10:00:00Z")], releves: [], derniersSuivis: new Map(), opposes: new Set() },
      params,
      NOW,
    );
    expect(items[0].plan.action).toBe("appel_suivi");
  });

  it("démo du seed : rupture → relance stock ; incohérent → alerte ; sans relevé → appel_suivi ; perdu exclu", () => {
    const demo = buildDemoData(NOW);
    const list = demo.comptes.map((c) => toListItem({ ...c, created_at: (c.created_at as Date).toISOString(), updated_at: (c.updated_at as Date).toISOString(), nb_commandes: demo.commandes.filter((o) => o.compte_id === c.id).length, nb_leads: 0 }, params, NOW));
    const toCmd = (o: Record<string, unknown>): CommandeRow => ({ id: String(o.id), compte_id: String(o.compte_id), commande_at: o.commande_at as Date, cartons: Number(o.cartons), canettes: Number(o.canettes), montant_ht: Number(o.montant_ht), offre: String(o.offre), livree_at: (o.livree_at as Date | null) ?? null });
    const toRel = (r: Record<string, unknown>): ReleveRow => ({ id: String(r.id), compte_id: String(r.compte_id), releve_at: r.releve_at as Date, canettes_vendues: Number(r.canettes_vendues), stock_restant: Number(r.stock_restant), gout_top: String(r.gout_top), saisi_par: "" });
    const opposes = new Set(demo.contacts.filter((c) => c.opposition).map((c) => c.compte_id));
    const items = buildRelances({ comptes: list, commandes: demo.commandes.map(toCmd), releves: demo.releves.map(toRel), derniersSuivis: new Map(), opposes }, params, NOW);
    const by = (frag: string) => items.find((i) => i.compte.nom.includes(frag))!.plan;
    expect(by("(rupture)").action).toBe("email_relance");
    expect(by("(relevés incohérents)").action).toBe("alerte");
    expect(by("(sans relevé)").action).toBe("appel_suivi");
    expect(by("(perdu)").exclu).toBe("perdu");
    expect(by("(opposé)").exclu).toBe("opposition");
  });
});

describe("mapLead", () => {
  it("délai de réponse en minutes ; en attente sinon ; compte nul ClickHouse → null", () => {
    const l = mapLead({ id: "l", recu_at: "2026-12-09 09:00:00.000", premiere_reponse_at: "2026-12-09 09:45:00.000", compte_id: "00000000-0000-0000-0000-000000000000" }, NOW);
    expect(l.delai_min).toBe(45);
    expect(l.en_attente).toBe(false);
    expect(l.compte_id).toBeNull();
    const w = mapLead({ id: "w", recu_at: "2026-12-09 08:00:00.000", premiere_reponse_at: null }, NOW);
    expect(w.en_attente).toBe(true);
    expect(w.delai_min).toBe(120); // 8 h Paris = 7 h UTC, NOW = 9 h UTC
  });
});

describe("requêtes nommées", () => {
  it("toutes ont des paramètres d'exemple complets ; seul l'historique des paramètres lit toutes les versions", () => {
    for (const q of QUERIES) expect(Object.keys(q.params).sort(), q.name).toEqual(placeholders(q.sql).sort());
    expect(QUERIES.filter((q) => q.allVersions).map((q) => q.name)).toEqual(["parametres_historique"]);
  });
  it("runQuery refuse une table versionnée sans FINAL (hors historique)", async () => {
    const c = new FakeClient();
    await expect(runQuery(c, { name: "x", sql: "SELECT * FROM ciao_pro.comptes", params: {} })).rejects.toThrow(/FINAL/);
    await runQuery(c, QUERIES.find((q) => q.allVersions)!);
    expect(c.queries).toHaveLength(1);
  });
});
