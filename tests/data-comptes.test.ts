import { beforeEach, describe, expect, it } from "vitest";
import { clearParamsCache } from "@/lib/params";
import {
  addActivite,
  addCommande,
  addReleve,
  assignLead,
  changeStatut,
  createCompte,
  markLivree,
  saveParams,
} from "@/lib/data/comptes";
import { getCompteView } from "@/lib/data/read";
import { FakeClient } from "./helpers/fake-client";
import { MemoryClient } from "./helpers/memory-client";

const session = (role: string, email = `${role}@example.com`) => ({ user: { role, email } });
const NOW = new Date("2026-12-09T10:00:00Z");
const deps = { now: () => NOW };

beforeEach(() => clearParamsCache());

async function newCompte(client: MemoryClient, over: Record<string, unknown> = {}) {
  const r = await createCompte(
    session("commercial"),
    {
      nom: "Box Fictive Test",
      segment: "crossfit",
      ville: "Lyon",
      code_postal: "69003",
      point_de_vente: "frigo",
      public_18_34: "oui",
      adherents_estimes: "350",
      source: "formulaire",
      contact_prenom: "Lina",
      contact_nom: "Exemple",
      contact_email: "lina@example.com",
      ...over,
    },
    client,
    deps,
  );
  if (!r.ok) throw new Error(r.error);
  return r.id!;
}

describe("sans base / sans session", () => {
  it("client null → 503, base non configurée", async () => {
    const r = await createCompte(session("commercial"), { nom: "X", ville: "Y" }, null, deps);
    expect(r).toMatchObject({ ok: false, status: 503 });
  });
  it("sans session → 401 et aucune écriture", async () => {
    const c = new MemoryClient();
    const r = await createCompte(null, { nom: "X", ville: "Y" }, c, deps);
    expect(r).toMatchObject({ ok: false, status: 401 });
    expect(c.inserts).toHaveLength(0);
  });
  it("rôle direction ne peut pas créer de compte → 403", async () => {
    const c = new MemoryClient();
    const r = await createCompte(session("direction"), { nom: "X", ville: "Y" }, c, deps);
    expect(r).toMatchObject({ ok: false, status: 403 });
    expect(c.inserts).toHaveLength(0);
  });
});

describe("createCompte", () => {
  it("écrit le compte complet avec exclusion, score calculé, contact et activité", async () => {
    const c = new MemoryClient();
    const id = await newCompte(c);
    const [compte] = c.current("comptes");
    expect(compte.id).toBe(id);
    expect(compte.statut).toBe("nouveau");
    expect(compte.exclusion).toBeNull();
    // profil 60 (frigo, 18-34, sans exclusivité, 350, crossfit) ; signaux : écrit (formulaire) 10 + récent 10
    expect(compte.score_profil).toBe(60);
    expect(compte.score_signaux).toBe(20);
    expect(compte.responsable).toBe("commercial@example.com");
    expect(c.current("contacts")).toHaveLength(1);
    expect(c.current("contacts")[0]).toMatchObject({ compte_id: id, prenom: "Lina", email: "lina@example.com", principal: true, opposition: false });
    expect(c.rows("activites")).toHaveLength(1);
  });

  it("compte exclu (mineurs) → exclusion renseignée, score 0", async () => {
    const c = new MemoryClient();
    await newCompte(c, { mineurs: "oui" });
    expect(c.current("comptes")[0]).toMatchObject({ exclusion: "mineurs", score_profil: 0, score_signaux: 0 });
  });

  it("refuse les entrées invalides sans écrire : nom vide, segment inconnu, email jetable, adhérents négatifs", async () => {
    const c = new MemoryClient();
    for (const bad of [{ nom: "  " }, { segment: "boulangerie" }, { contact_email: "x@yopmail.com" }, { contact_email: "pas-un-email" }, { adherents_estimes: "-3" }]) {
      const r = await createCompte(session("commercial"), { nom: "Salle", ville: "Lyon", ...bad }, c, deps);
      expect(r.ok, JSON.stringify(bad)).toBe(false);
      if (!r.ok) expect(r.status).toBe(400);
    }
    expect(c.inserts).toHaveLength(0);
  });

  it("doublon nom + ville normalisés → 409", async () => {
    const c = new MemoryClient();
    await newCompte(c);
    const r = await createCompte(session("commercial"), { nom: "box fictive TEST", ville: "lyon" }, c, deps);
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(c.current("comptes")).toHaveLength(1);
  });
});

describe("commande → relevé → relance", () => {
  it("relevé ressaisi le même jour (erreur) → alerte ce jour-là, puis le relevé suivant un autre jour rétablit la relance", async () => {
    const c = new MemoryClient();
    const id = await newCompte(c);
    await addCommande(session("commercial"), { compte_id: id, cartons: "4", commande_le: "2026-11-20", livree_le: "2026-11-22" }, c, deps);
    const d1 = { now: () => new Date("2026-12-02T09:00:00Z") };
    const d1bis = { now: () => new Date("2026-12-02T09:05:00Z") };
    expect((await addReleve(session("ops"), { compte_id: id, canettes_vendues: "50", stock_restant: "40" }, c, d1)).ok).toBe(true);
    expect((await addReleve(session("ops"), { compte_id: id, canettes_vendues: "0", stock_restant: "4" }, c, d1bis)).ok).toBe(true);
    const sameDay = await getCompteView(c, id, new Date("2026-12-02T10:00:00Z"));
    expect(sameDay!.plan.action).toBe("alerte");

    expect((await addReleve(session("ops"), { compte_id: id, canettes_vendues: "28", stock_restant: "30" }, c, deps)).ok).toBe(true);
    const view = await getCompteView(c, id, NOW);
    // 2/12 → 9/12 : 7 jours, 4 canettes/jour, 7,5 jours de stock → 9/12 + 7 − 6 = 10/12
    expect(view!.plan.action).not.toBe("alerte");
    expect(view!.plan.jours_de_stock).toBe(7.5);
    expect(view!.plan.date_relance).toBe("2026-12-10");
  });

  it("une commande créée par la logique d'écriture + un relevé → date de relance non nulle", async () => {
    const c = new MemoryClient();
    const id = await newCompte(c);
    const cmd = await addCommande(
      session("commercial"),
      { compte_id: id, cartons: "4", commande_le: "2026-11-25", livree_le: "2026-11-28" },
      c,
      deps,
    );
    expect(cmd.ok).toBe(true);
    const rel = await addReleve(session("ops"), { compte_id: id, canettes_vendues: "66", stock_restant: "30" }, c, deps);
    expect(rel.ok).toBe(true);

    const view = await getCompteView(c, id, NOW);
    expect(view).not.toBeNull();
    // livrée le 28/11, relevé le 9/12 : 11 jours, 6 canettes/jour, 5 jours de stock → 9/12 + 5 − 6 = 8/12
    expect(view!.plan.date_relance).toBe("2026-12-08");
    expect(view!.plan.jours_de_stock).toBe(5);
    expect(view!.plan.action).toBe("email_relance");
    expect(view!.plan.quantite).toBe(6); // ceil(6 × 21 / 24) = 6
    // la frise contient la commande, le relevé et les activités, du plus récent au plus ancien
    const kinds = view!.timeline.map((e) => e.kind);
    expect(kinds).toContain("commande");
    expect(kinds).toContain("releve");
    expect(view!.timeline[0].at.getTime()).toBeGreaterThanOrEqual(view!.timeline[view!.timeline.length - 1].at.getTime());
  });

  it("commande : compte en premiere_commande, canettes et montant calculés depuis les paramètres, score « a déjà commandé »", async () => {
    const c = new MemoryClient();
    const id = await newCompte(c);
    await addCommande(session("commercial"), { compte_id: id, cartons: "3", commande_le: "2026-12-09", livree_le: "" }, c, deps);
    const [cmd] = c.current("commandes");
    expect(cmd).toMatchObject({ cartons: 3, canettes: 72, montant_ht: 72, offre: "grille_pro", livree_at: null });
    const compte = c.current("comptes")[0];
    expect(compte.statut).toBe("premiere_commande");
    expect(compte.score_signaux).toBe(35);
    await addCommande(session("commercial"), { compte_id: id, cartons: "2", commande_le: "2026-12-09" }, c, deps);
    expect(c.current("comptes")[0].statut).toBe("recommande");
    expect(c.rows("activites").filter((a) => a.type === "changement_statut")).toHaveLength(2);
  });

  it("commande refusée : livrée avant d'être commandée, livrée dans le futur, compte inconnu, 0 carton", async () => {
    const c = new MemoryClient();
    const id = await newCompte(c);
    const before = c.inserts.length;
    const bads = [
      { compte_id: id, cartons: "2", commande_le: "2026-12-05", livree_le: "2026-12-01" },
      { compte_id: id, cartons: "2", commande_le: "2026-12-05", livree_le: "2026-12-20" },
      { compte_id: id, cartons: "2", commande_le: "2026-12-20" },
      { compte_id: "00000000-0000-4000-8000-000000000000", cartons: "2" },
      { compte_id: id, cartons: "0" },
      { compte_id: id, cartons: "2.5" },
    ];
    for (const b of bads) expect((await addCommande(session("commercial"), b, c, deps)).ok, JSON.stringify(b)).toBe(false);
    expect(c.inserts.length).toBe(before);
  });

  it("marquer livrée : nouvelle version complète de la commande, relance calculable ensuite", async () => {
    const c = new MemoryClient();
    const id = await newCompte(c);
    await addCommande(session("commercial"), { compte_id: id, cartons: "4", commande_le: "2026-11-25" }, c, deps);
    const cmdId = c.current("commandes")[0].id as string;
    const r = await markLivree(session("ops"), { commande_id: cmdId, livree_le: "2026-11-28" }, c, deps);
    expect(r.ok).toBe(true);
    const cmd = c.current("commandes")[0];
    expect(cmd.cartons).toBe(4);
    expect(cmd.livree_at).toBe("2026-11-28T11:00:00.000Z");
    expect((await markLivree(session("ops"), { commande_id: cmdId, livree_le: "2026-11-20" }, c, deps)).ok).toBe(false);
  });

  it("relevé refusé : nombres négatifs ou décimaux, date future, compte inconnu", async () => {
    const c = new MemoryClient();
    const id = await newCompte(c);
    const before = c.inserts.length;
    for (const b of [
      { compte_id: id, canettes_vendues: "-1", stock_restant: "3" },
      { compte_id: id, canettes_vendues: "1.5", stock_restant: "3" },
      { compte_id: id, canettes_vendues: "", stock_restant: "3" },
      { compte_id: id, canettes_vendues: "1", stock_restant: "3", releve_le: "2026-12-10" },
      { compte_id: "00000000-0000-4000-8000-000000000000", canettes_vendues: "1", stock_restant: "3" },
      { compte_id: id, canettes_vendues: "1", stock_restant: "3", gout_top: "fraise_inconnue" },
    ]) {
      expect((await addReleve(session("ops"), b, c, deps)).ok, JSON.stringify(b)).toBe(false);
    }
    expect(c.inserts.length).toBe(before);
  });

  it("direction ne saisit pas de relevé (403)", async () => {
    const c = new MemoryClient();
    const id = await newCompte(c);
    expect(await addReleve(session("direction"), { compte_id: id, canettes_vendues: "1", stock_restant: "3" }, c, deps)).toMatchObject({ status: 403 });
  });
});

describe("activités et statuts", () => {
  it("ajoute une activité avec prochaine action", async () => {
    const c = new MemoryClient();
    const id = await newCompte(c);
    const r = await addActivite(
      session("commercial"),
      { compte_id: id, type: "appel", resultat: "Gérant intéressé", prochaine_action: "Rappeler", prochaine_le: "2026-12-12" },
      c,
      deps,
    );
    expect(r.ok).toBe(true);
    const a = c.rows("activites").find((x) => x.type === "appel")!;
    expect(a).toMatchObject({ resultat: "Gérant intéressé", prochaine_action: "Rappeler", auteur: "commercial@example.com" });
    expect(a.prochaine_at).toBe("2026-12-12T11:00:00.000Z");
    expect((await addActivite(session("commercial"), { compte_id: id, type: "fax", resultat: "x" }, c, deps)).ok).toBe(false);
    expect((await addActivite(session("commercial"), { compte_id: id, type: "note", resultat: " " }, c, deps)).ok).toBe(false);
  });

  it("perdu sans raison → 400 ; ops → 403 ; commercial avec raison → version complète + activité", async () => {
    const c = new MemoryClient();
    const id = await newCompte(c);
    expect(await changeStatut(session("commercial"), { compte_id: id, statut: "perdu" }, c, deps)).toMatchObject({ status: 400 });
    expect(await changeStatut(session("ops"), { compte_id: id, statut: "perdu", raison_perte: "prix" }, c, deps)).toMatchObject({ status: 403 });
    expect(await changeStatut(session("ops"), { compte_id: id, statut: " perdu ", raison_perte: "prix" }, c, deps)).toMatchObject({ status: 403 });
    expect(c.current("comptes")[0].statut).toBe("nouveau");
    const r = await changeStatut(session("commercial"), { compte_id: id, statut: "perdu", raison_perte: "prix" }, c, deps);
    expect(r.ok).toBe(true);
    const compte = c.current("comptes")[0];
    expect(compte).toMatchObject({ statut: "perdu", raison_perte: "prix", nom: "Box Fictive Test", modifie_par: "commercial@example.com" });
    expect(c.rows("activites").some((a) => a.type === "changement_statut")).toBe(true);
    // sortie de perdu : raison effacée
    await changeStatut(session("commercial"), { compte_id: id, statut: "qualifie" }, c, deps);
    expect(c.current("comptes")[0]).toMatchObject({ statut: "qualifie", raison_perte: null });
  });

  it("statut inconnu → 400 ; même statut → rien d'écrit", async () => {
    const c = new MemoryClient();
    const id = await newCompte(c);
    const n = c.inserts.length;
    expect(await changeStatut(session("commercial"), { compte_id: id, statut: "gagne" }, c, deps)).toMatchObject({ status: 400 });
    expect((await changeStatut(session("commercial"), { compte_id: id, statut: "nouveau" }, c, deps)).ok).toBe(true);
    expect(c.inserts.length).toBe(n);
  });
});

describe("saveParams (rôles côté serveur)", () => {
  it("ops → 403 et aucune écriture", async () => {
    const c = new FakeClient();
    const r = await saveParams(session("ops"), { minimum_commande_cartons: "5" }, c, deps);
    expect(r).toMatchObject({ ok: false, status: 403 });
    expect(c.inserts).toHaveLength(0);
  });

  it("direction → 403 ; sans session → 401", async () => {
    const c = new FakeClient();
    expect(await saveParams(session("direction"), { minimum_commande_cartons: "5" }, c, deps)).toMatchObject({ status: 403 });
    expect(await saveParams(null, { minimum_commande_cartons: "5" }, c, deps)).toMatchObject({ status: 401 });
    expect(c.inserts).toHaveLength(0);
  });

  it("admin → nouvelle version complète des seules clés modifiées", async () => {
    const c = new MemoryClient();
    const r = await saveParams(session("admin"), { minimum_commande_cartons: "5", hypothese_minimum_commande_cartons: "on", delai_livraison_jours: "3", hypothese_delai_livraison_jours: "on" }, c, deps);
    expect(r.ok).toBe(true);
    expect(c.inserts).toHaveLength(1);
    expect(c.inserts[0].table).toBe("ciao_pro.parametres");
    expect(c.inserts[0].values).toHaveLength(1);
    const row = c.inserts[0].values[0];
    expect(Object.keys(row).sort()).toEqual(["cle", "hypothese", "modifie_par", "updated_at", "valeur", "version"]);
    expect(row).toMatchObject({ cle: "minimum_commande_cartons", valeur: "5", hypothese: true, modifie_par: "admin@example.com" });
  });

  it("admin : valeur invalide → 400, rien d'écrit (même les clés valides)", async () => {
    const c = new MemoryClient();
    const r = await saveParams(session("admin"), { minimum_commande_cartons: "5", delai_livraison_jours: "trois" }, c, deps);
    expect(r).toMatchObject({ ok: false, status: 400 });
    expect(c.inserts).toHaveLength(0);
    expect(await saveParams(session("admin"), { cle_inconnue: "1" }, c, deps)).toMatchObject({ status: 400 });
    expect(await saveParams(session("admin"), { score_poids: '{"point_de_vente":20}' }, c, deps)).toMatchObject({ status: 400 });
  });

  it("admin : décocher « hypothèse » suffit à créer une version", async () => {
    const c = new MemoryClient();
    const r = await saveParams(session("admin"), { prix_pro_ht: "1.00" }, c, deps);
    expect(r.ok).toBe(true);
    expect(c.inserts[0].values[0]).toMatchObject({ cle: "prix_pro_ht", valeur: "1.00", hypothese: false });
  });
});

describe("assignLead", () => {
  it("attribue à un commercial connu ; refuse un inconnu ; ops → 403", async () => {
    const c = new MemoryClient();
    await c.insert({
      table: "ciao_pro.leads_entrants",
      values: [
        {
          id: "0b6f1f3e-3c7a-5d4e-9a51-1f2e3d4c5b6a", recu_at: NOW.toISOString(), canal: "formulaire", expediteur_email: "a@example.com",
          expediteur_nom: "A", contenu: "Bonjour", categorie: "salle", compte_id: null, responsable: null, premiere_reponse_at: null,
          version: 1, is_deleted: 0,
        },
      ],
    });
    const lead_id = "0b6f1f3e-3c7a-5d4e-9a51-1f2e3d4c5b6a";
    expect(await assignLead(session("ops"), { lead_id, responsable: "commercial@example.com" }, c, deps)).toMatchObject({ status: 403 });
    expect(await assignLead(session("commercial"), { lead_id, responsable: "inconnu@example.com" }, c, deps)).toMatchObject({ status: 400 });
    const r = await assignLead(session("commercial"), { lead_id, responsable: "commercial@example.com" }, c, deps);
    expect(r.ok).toBe(true);
    expect(c.current("leads_entrants")[0]).toMatchObject({ responsable: "commercial@example.com", contenu: "Bonjour" });
  });
});
