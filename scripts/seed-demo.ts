/**
 * `pnpm db:seed` : données de démo FICTIVES (30 comptes, 3 mois de commandes, relevés et activités).
 * Ids UUID v5 déterministes : relancer le seed n'insère que les lignes absentes (aucun doublon, et les
 * modifications faites dans l'app sur les comptes de démo ne sont pas écrasées).
 * Logique pure dans buildDemoData(today) ; dates relatives au jour du seed.
 */
import { getClient, insertEvent, insertVersion, selectFinal, type DbClient, type Row, type TableName } from "../lib/clickhouse";
import { MISSING_URL, consoleIo, isMain, runMain, type Env, type Io } from "../lib/cli";
import { uuidv5 } from "../lib/uuid";

export { uuidv5 };

const DAY = 86_400_000;
const CANETTES_PAR_CARTON = 24;
const PRIX_PRO_HT = 1.0;
const GOUTS = ["pomme_rhubarbe", "coco_citron_vert", "kiwi_concombre", "peche_blanche", "abricot_framboise", "double_litchi"];
const PRENOMS = ["Lina", "Malo", "Inès", "Yanis", "Jade", "Noé", "Rose", "Hugo", "Mila", "Léo", "Zoé", "Tom", "Lou", "Sacha", "Nina"];
const NOMS = ["Exemple", "Fictif", "Modèle", "Essai", "Démo", "Maquette", "Gabarit", "Croquis"];
const VILLES: [string, string, string][] = [
  ["Paris", "75011", "paris_est"], ["Paris", "75018", "paris_nord"], ["Montreuil", "93100", "paris_est"],
  ["Lyon", "69003", "lyon"], ["Villeurbanne", "69100", "lyon"], ["Lille", "59000", "lille"],
];

type Scenario =
  | "recommande" | "en_cours" | "rupture" | "sans_releve" | "a_risque" | "oppose" | "perdu" | "incoherent"
  | "premiere" | "premiere_sans_releve_recent" | "mineurs" | "exclusivite" | "parraine"
  | "nouveau" | "qualifie" | "offre";

type Spec = { nom: string; segment: string; scenario: Scenario };

/** Les 30 comptes de démo. Le suffixe entre parenthèses signale le cas illustré. */
const SPECS: Spec[] = [
  { nom: "Box Fictive Alpha", segment: "crossfit", scenario: "recommande" },
  { nom: "Studio Fictif Beta", segment: "studio", scenario: "recommande" },
  { nom: "CrossFit Fictif Gamma", segment: "crossfit", scenario: "recommande" },
  { nom: "Salle Fictive Delta", segment: "salle_independante", scenario: "recommande" },
  { nom: "Club Fictif Epsilon (commande en cours)", segment: "franchise", scenario: "en_cours" },
  { nom: "Salle Fictive Zeta (rupture)", segment: "salle_independante", scenario: "rupture" },
  { nom: "Box Fictive Eta (sans relevé)", segment: "crossfit", scenario: "sans_releve" },
  { nom: "Studio Fictif Theta (à risque)", segment: "studio", scenario: "a_risque" },
  { nom: "Salle Fictive Iota (à risque)", segment: "chaine", scenario: "a_risque" },
  { nom: "Club Fictif Kappa (opposé)", segment: "salle_independante", scenario: "oppose" },
  { nom: "Salle Fictive Lambda (perdu)", segment: "salle_independante", scenario: "perdu" },
  { nom: "Box Fictive Mu (relevés incohérents)", segment: "crossfit", scenario: "incoherent" },
  { nom: "Studio Fictif Nu", segment: "studio", scenario: "premiere" },
  { nom: "Salle Fictive Xi", segment: "salle_independante", scenario: "premiere_sans_releve_recent" },
  { nom: "Lieu Fictif Omicron (mineurs)", segment: "lieu_18_34", scenario: "mineurs" },
  { nom: "Salle Fictive Pi (exclusivité)", segment: "salle_independante", scenario: "exclusivite" },
  { nom: "CrossFit Fictif Rho (parrainé)", segment: "crossfit", scenario: "parraine" },
  { nom: "Studio Fictif Sigma", segment: "studio", scenario: "nouveau" },
  { nom: "Salle Fictive Tau", segment: "salle_independante", scenario: "nouveau" },
  { nom: "Distributeur Fictif Upsilon", segment: "distributeur_auto", scenario: "qualifie" },
  { nom: "Lieu Fictif Phi", segment: "lieu_18_34", scenario: "qualifie" },
  { nom: "Box Fictive Chi", segment: "crossfit", scenario: "offre" },
  { nom: "Salle Fictive Psi", segment: "salle_independante", scenario: "offre" },
  { nom: "Studio Fictif Omega", segment: "studio", scenario: "offre" },
  { nom: "Club Fictif Aurore", segment: "franchise", scenario: "recommande" },
  { nom: "Salle Fictive Boréale", segment: "salle_independante", scenario: "recommande" },
  { nom: "Box Fictive Cirrus", segment: "crossfit", scenario: "premiere" },
  { nom: "Studio Fictif Dune", segment: "studio", scenario: "nouveau" },
  { nom: "Salle Fictive Écume", segment: "chaine", scenario: "qualifie" },
  { nom: "Lieu Fictif Falaise", segment: "autre", scenario: "nouveau" },
];

const STATUT: Record<Scenario, string> = {
  recommande: "recommande", en_cours: "recommande", rupture: "recommande", sans_releve: "premiere_commande",
  a_risque: "a_risque", oppose: "recommande", perdu: "perdu", incoherent: "recommande", premiere: "premiere_commande",
  premiere_sans_releve_recent: "premiere_commande", mineurs: "nouveau", exclusivite: "qualifie", parraine: "nouveau",
  nouveau: "nouveau", qualifie: "qualifie", offre: "offre_envoyee",
};

export type DemoData = {
  comptes: (Row & { id: string; nom: string; statut: string })[];
  contacts: (Row & { id: string; compte_id: string })[];
  commandes: (Row & { id: string; compte_id: string })[];
  releves: (Row & { id: string; compte_id: string })[];
  activites: (Row & { id: string; compte_id: string })[];
  leads_entrants: (Row & { id: string })[];
};

export function buildDemoData(today: Date): DemoData {
  // Jour J à 10 h UTC ; dayAt(n, h) = il y a n jours à h heures (UTC).
  const base = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const dayAt = (n: number, h = 10) => new Date(base - n * DAY + h * 3_600_000);
  const id = (kind: string, ...parts: (string | number)[]) => uuidv5(`demo:${kind}:${parts.join(":")}`);

  const data: DemoData = { comptes: [], contacts: [], commandes: [], releves: [], activites: [], leads_entrants: [] };
  const parrainId = id("compte", 0);

  SPECS.forEach((spec, i) => {
    const compteId = id("compte", i);
    const [ville, cp, zone] = VILLES[i % VILLES.length];
    const client = !["mineurs", "exclusivite", "parraine", "nouveau", "qualifie", "offre"].includes(spec.scenario);
    const createdDaysAgo = client ? 88 - (i % 5) : spec.scenario === "nouveau" || spec.scenario === "parraine" ? 2 + (i % 4) : 20 + i;
    const created = dayAt(createdDaysAgo, 9);
    const responsable = i % 2 === 0 ? "commercial@example.com" : "commercial2@example.com";

    data.comptes.push({
      id: compteId,
      nom: spec.nom,
      segment: spec.segment,
      structure: spec.segment === "franchise" ? "franchise" : spec.segment === "chaine" ? "chaine" : spec.segment === "distributeur_auto" ? "societe" : "independante",
      ville,
      code_postal: cp,
      zone,
      adherents_estimes: spec.segment === "distributeur_auto" ? null : 150 + ((i * 37) % 400),
      public_18_34: spec.scenario === "mineurs" ? false : i % 7 === 3 ? null : true,
      mineurs: spec.scenario === "mineurs",
      point_de_vente: spec.segment === "distributeur_auto" ? "distributeur" : i % 3 === 0 ? "frigo" : i % 3 === 1 ? "comptoir" : i % 10 === 2 ? "inconnu" : "frigo",
      exclusivite: spec.scenario === "exclusivite" ? "Boisson Concurrente Fictive" : null,
      prix_revente: client ? 2.5 : null,
      statut: STATUT[spec.scenario],
      raison_perte: spec.scenario === "perdu" ? "ventes_faibles" : null,
      exclusion: spec.scenario === "mineurs" ? "mineurs" : spec.scenario === "exclusivite" ? "exclusivite" : null,
      responsable,
      // Scores recalculés par les règles (lib/rules/score.ts, jalon J2) : 0 au seed.
      score_profil: 0,
      score_signaux: 0,
      source: spec.scenario === "parraine" ? "parrainage" : ["formulaire", "salon", "prospection", "email"][i % 4],
      parraine_par: spec.scenario === "parraine" ? parrainId : null,
      created_at: created,
      updated_at: created,
      modifie_par: "system:seed",
    });

    // Contacts (fictifs, emails en example.com). Le compte opposé en a deux, tous opposés.
    const nContacts = spec.scenario === "oppose" ? 2 : 1;
    for (let k = 0; k < nContacts; k++) {
      const prenom = PRENOMS[(i + k * 5) % PRENOMS.length];
      const opposed = spec.scenario === "oppose";
      data.contacts.push({
        id: id("contact", i, k),
        compte_id: compteId,
        prenom,
        nom: NOMS[(i + k) % NOMS.length],
        role: k === 0 ? "gerant" : "acheteur",
        email: `contact${String(i + 1).padStart(2, "0")}-${k + 1}@example.com`,
        telephone: null,
        principal: k === 0,
        opposition: opposed,
        opposition_at: opposed ? dayAt(10) : null,
        opposition_canal: opposed ? "lien_email" : null,
        created_at: created,
      });
    }

    data.activites.push({
      id: id("activite", i, "creation"),
      compte_id: compteId,
      at: created,
      type: "note",
      resultat: "Compte créé (données de démo fictives).",
      prochaine_action: client ? null : "Appeler le gérant",
      prochaine_at: client ? null : dayAt(-2),
      auteur: "system:seed",
    });

    // Commandes et relevés selon le cas.
    const orders: { daysAgo: number; cartons: number; delivered: boolean }[] = [];
    const releves: { daysAgo: number; hour?: number; vendues: number; stock: number }[] = [];
    const gout = GOUTS[i % GOUTS.length];
    switch (spec.scenario) {
      case "recommande":
      case "oppose":
        orders.push({ daysAgo: 84, cartons: 4, delivered: true }, { daysAgo: 56, cartons: 5, delivered: true }, { daysAgo: 28, cartons: 5, delivered: true });
        releves.push({ daysAgo: 70, vendues: 60, stock: 36 }, { daysAgo: 42, vendues: 80, stock: 40 }, { daysAgo: 12, vendues: 70, stock: 50 });
        break;
      case "en_cours":
        orders.push({ daysAgo: 60, cartons: 4, delivered: true }, { daysAgo: 30, cartons: 4, delivered: true }, { daysAgo: 1, cartons: 6, delivered: false });
        releves.push({ daysAgo: 45, vendues: 60, stock: 36 }, { daysAgo: 6, vendues: 90, stock: 6 });
        break;
      case "rupture":
        orders.push({ daysAgo: 70, cartons: 3, delivered: true }, { daysAgo: 35, cartons: 4, delivered: true });
        releves.push({ daysAgo: 50, vendues: 50, stock: 22 }, { daysAgo: 3, vendues: 96, stock: 0 });
        break;
      case "sans_releve":
        orders.push({ daysAgo: 25, cartons: 3, delivered: true });
        break;
      case "a_risque":
        orders.push({ daysAgo: 85, cartons: 3, delivered: true }, { daysAgo: 60, cartons: 2, delivered: true });
        releves.push({ daysAgo: 70, vendues: 40, stock: 32 }, { daysAgo: 48, vendues: 30, stock: 18 });
        break;
      case "perdu":
        orders.push({ daysAgo: 85, cartons: 2, delivered: true });
        releves.push({ daysAgo: 70, vendues: 10, stock: 38 });
        break;
      case "incoherent":
        orders.push({ daysAgo: 60, cartons: 4, delivered: true }, { daysAgo: 30, cartons: 4, delivered: true });
        releves.push({ daysAgo: 45, vendues: 60, stock: 36 }, { daysAgo: 4, hour: 9, vendues: 50, stock: 40 }, { daysAgo: 4, hour: 17, vendues: 55, stock: 25 });
        break;
      case "premiere":
        orders.push({ daysAgo: 20, cartons: 3, delivered: true });
        releves.push({ daysAgo: 5, vendues: 30, stock: 42 });
        break;
      case "premiere_sans_releve_recent":
        orders.push({ daysAgo: 9, cartons: 2, delivered: true });
        break;
      default:
        break;
    }

    orders.forEach((o, k) => {
      const at = dayAt(o.daysAgo);
      const canettes = o.cartons * CANETTES_PAR_CARTON;
      data.commandes.push({
        id: id("commande", i, k),
        compte_id: compteId,
        commande_at: at,
        cartons: o.cartons,
        canettes,
        montant_ht: Math.round(canettes * PRIX_PRO_HT * 100) / 100,
        offre: k === 0 ? "essai" : "grille_pro",
        livree_at: o.delivered ? dayAt(o.daysAgo - 3) : null,
      });
      data.activites.push({
        id: id("activite", i, "commande", k),
        compte_id: compteId,
        at,
        type: "appel",
        resultat: `Commande de ${o.cartons} cartons.`,
        prochaine_action: null,
        prochaine_at: null,
        auteur: responsable,
      });
    });

    releves.forEach((r, k) => {
      data.releves.push({
        id: id("releve", i, k),
        compte_id: compteId,
        releve_at: dayAt(r.daysAgo, r.hour ?? 11),
        canettes_vendues: r.vendues,
        stock_restant: r.stock,
        gout_top: gout,
        saisi_par: "ops@example.com",
      });
    });

    if (spec.scenario === "perdu") {
      data.activites.push({
        id: id("activite", i, "perdu"),
        compte_id: compteId,
        at: dayAt(40),
        type: "changement_statut",
        resultat: "Passé en perdu : ventes faibles.",
        prochaine_action: null,
        prochaine_at: null,
        auteur: responsable,
      });
    }
  });

  // Quelques leads entrants (fictifs).
  const leads: [string, number, string, string, string, number | null][] = [
    ["formulaire", 0.02, "gerant-lead1@example.com", "Gérant fictif", "Bonjour, je gère une box CrossFit fictive à Lyon, 350 adhérents. Vous livrez ?", 16],
    ["email", 2, "contact-lead2@example.com", "Studio fictif", "Bonjour, nous avons un frigo à l'accueil, intéressés par vos canettes.", 17],
    ["formulaire", 5, "pub@example.com", "Promo", "Gagnez des followers !!!", null],
  ];
  leads.forEach(([canal, daysAgo, email, nom, contenu, compteIdx], k) => {
    const recu = new Date(base + 10 * 3_600_000 - daysAgo * DAY);
    data.leads_entrants.push({
      id: id("lead", k),
      recu_at: recu,
      canal,
      expediteur_email: email,
      expediteur_nom: nom,
      contenu,
      categorie: k === 2 ? "spam" : "a_classer",
      compte_id: compteIdx === null ? null : id("compte", compteIdx),
      responsable: k === 1 ? "commercial2@example.com" : null,
      premiere_reponse_at: null,
    });
  });

  return data;
}

const ORDER: TableName[] = ["comptes", "contacts", "commandes", "releves", "activites", "leads_entrants"];

/** Insère les lignes de démo absentes (ids déterministes) ; renvoie le nombre inséré par table. */
export async function seedDemo(client: DbClient, today: Date): Promise<{ inserted: Record<string, number> }> {
  const data = buildDemoData(today);
  const inserted: Record<string, number> = {};
  for (const table of ORDER) {
    const rows = data[table as keyof DemoData] as Row[];
    const ids = rows.map((r) => r.id as string);
    const final = table === "releves" || table === "activites" ? "" : " FINAL";
    const existing = new Set(
      (await selectFinal<{ id: string }>(client, `SELECT toString(id) AS id FROM ciao_pro.${table}${final} WHERE id IN {ids:Array(UUID)}`, { ids })).map(
        (r) => r.id,
      ),
    );
    const missing = rows.filter((r) => !existing.has(r.id as string));
    if (final) await insertVersion(client, table, missing);
    else await insertEvent(client, table, missing);
    inserted[table] = missing.length;
  }
  return { inserted };
}

export async function runSeed(env: Env, io: Io = consoleIo, client?: DbClient): Promise<number> {
  if (!client && !env.CLICKHOUSE_URL) {
    io.error(MISSING_URL);
    return 1;
  }
  const c = client ?? getClient(env)!;
  try {
    const { inserted } = await seedDemo(c, new Date());
    io.log(`Seed de démo : ${Object.entries(inserted).map(([t, n]) => `${t} +${n}`).join(", ")}`);
    return 0;
  } catch (e) {
    io.error(`Seed interrompu : ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  } finally {
    if (!client) await c.close();
  }
}

if (isMain(import.meta.url)) runMain(() => runSeed(process.env));
