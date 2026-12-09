/**
 * Tableau de bord : KPI de v_kpi_semaine, objectifs 2027, fuites de revenu, coût IA par compte signé.
 * Tout est calculé en code (fonctions pures testées) à partir des lectures existantes.
 */
import type { DbClient, Row } from "../clickhouse";
import { getParams } from "../params";
import { run } from "../queries";
import { parisDay } from "../rules/dates";
import { listComptes, listLeads, listRelances, type CompteListItem, type LeadItem, type RelanceItem } from "./read";
import { compact, mapCommande, type CommandeRow } from "./rows";

export type Kpi = {
  delai_median_reponse_min: number | null;
  part_leads_sans_responsable: number | null;
  taux_deuxieme_commande: number | null;
  part_sans_commande_45j: number | null;
  ca_ht_30j: number | null;
  comptes_actifs: number | null;
  cout_ia_7j_usd: number | null;
};

const KPI_KEYS: (keyof Kpi)[] = [
  "delai_median_reponse_min",
  "part_leads_sans_responsable",
  "taux_deuxieme_commande",
  "part_sans_commande_45j",
  "ca_ht_30j",
  "comptes_actifs",
  "cout_ia_7j_usd",
];

const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Ligne de v_kpi_semaine → nombres (UInt64 renvoyés en texte, nan/inf/NULL → null). */
export function mapKpi(r: Row): Kpi {
  return Object.fromEntries(KPI_KEYS.map((k) => [k, numOrNull(r[k])])) as Kpi;
}

/** Coût IA total ÷ comptes signés ; null si aucun compte signé. */
export function costPerSignedAccount(totalUsd: number, signes: number): number | null {
  return signes > 0 ? totalUsd / signes : null;
}

export const OBJECTIFS_2027 = [
  { trimestre: "T1", cible: 40 },
  { trimestre: "T2", cible: 90 },
  { trimestre: "T3", cible: 160 },
  { trimestre: "T4", cible: 250 },
] as const;

export const DEUXIEME_COMMANDE = { depart: 0.4, cible: 0.6 } as const;

/** Objectif du trimestre en cours (jour calendaire à Paris) ; avant 2027 → T1, après → T4. */
export function objectif2027(now: Date, comptesActifs: number): { trimestre: string; cible: number; actuel: number; progression: number } {
  const [y, m] = parisDay(now).split("-").map(Number);
  const q = y < 2027 ? 0 : y > 2027 ? 3 : Math.floor((m - 1) / 3);
  const o = OBJECTIFS_2027[q];
  return { trimestre: o.trimestre, cible: o.cible, actuel: comptesActifs, progression: Math.min(1, comptesActifs / o.cible) };
}

export type Fuite = { cle: "a_risque" | "rupture" | "relances_dues" | "leads_sans_reponse"; titre: string; nb: number; ca_ht: number | null; detail: string; lien: string };

export type DashboardInput = {
  now: Date;
  kpi: Kpi | null;
  comptes: CompteListItem[];
  commandes: CommandeRow[];
  relances: RelanceItem[];
  leads: LeadItem[];
  coutIaTotal: number;
  /** delai_livraison_jours + securite_jours : en dessous, le client risque la rupture avant livraison. */
  seuilRupture: number;
};

const ACTIFS = new Set(["premiere_commande", "recommande", "a_risque"]);
const LEADS_PRO = new Set(["salle", "distributeur_auto", "autre_pro"]);

export function buildDashboard(d: DashboardInput) {
  const derniere = new Map<string, CommandeRow>();
  const nbCommandes = new Map<string, number>();
  for (const c of d.commandes) {
    nbCommandes.set(c.compte_id, (nbCommandes.get(c.compte_id) ?? 0) + 1);
    const prev = derniere.get(c.compte_id);
    if (!prev || c.commande_at.getTime() > prev.commande_at.getTime()) derniere.set(c.compte_id, c);
  }
  const lastAmount = (id: string) => derniere.get(id)?.montant_ht ?? 0;

  const aRisque = d.comptes.filter((c) => c.statut === "a_risque");
  const rupture = d.relances.filter(
    (r) => !r.plan.exclu && r.compte.statut !== "perdu" && r.compte.statut !== "a_risque" && r.plan.jours_de_stock !== null && r.plan.jours_de_stock <= d.seuilRupture,
  );
  const dues = d.relances.filter((r) => r.plan.action && !r.plan.exclu);
  const leadsOublies = d.leads.filter((l) => LEADS_PRO.has(l.categorie) && l.en_attente && (l.delai_min ?? 0) > 24 * 60);

  const caRisque = aRisque.reduce((s, c) => s + lastAmount(c.id), 0);
  const caRupture = rupture.reduce((s, r) => s + lastAmount(r.compte.id), 0);
  const fuites: Fuite[] = [
    { cle: "a_risque", titre: "Clients à risque", nb: aRisque.length, ca_ht: caRisque, detail: "Aucune commande depuis le seuil à risque.", lien: "/comptes?statut=a_risque" },
    { cle: "rupture", titre: "Rupture avant livraison", nb: rupture.length, ca_ht: caRupture, detail: `Stock ≤ ${d.seuilRupture} jours (délai de livraison + sécurité).`, lien: "/relances" },
    { cle: "relances_dues", titre: "Relances dues", nb: dues.length, ca_ht: null, detail: "Relances ou suivis à faire aujourd'hui.", lien: "/relances" },
    { cle: "leads_sans_reponse", titre: "Leads pros sans réponse > 24 h", nb: leadsOublies.length, ca_ht: null, detail: "Chaque heure d'attente fait baisser la conversion.", lien: "/leads" },
  ];

  const signes = nbCommandes.size;
  const comptesActifs = d.kpi?.comptes_actifs ?? d.comptes.filter((c) => ACTIFS.has(c.statut)).length;
  const tauxCalcule = signes > 0 ? [...nbCommandes.values()].filter((n) => n >= 2).length / signes : null;
  return {
    kpi: d.kpi,
    comptesActifs,
    objectif: objectif2027(d.now, comptesActifs),
    deuxiemeCommande: { taux: d.kpi?.taux_deuxieme_commande ?? tauxCalcule, ...DEUXIEME_COMMANDE },
    fuites,
    caARisque: caRisque + caRupture,
    coutIa: { total: d.coutIaTotal, signes, parCompte: costPerSignedAccount(d.coutIaTotal, signes) },
  };
}

export type Dashboard = ReturnType<typeof buildDashboard>;

export async function loadDashboard(client: DbClient, now: Date): Promise<{ dashboard: Dashboard; hypotheseCa: boolean }> {
  const [params, comptes, commandesRaw, relances, leads, kpiRows, couts] = await Promise.all([
    getParams(client),
    listComptes(client, now),
    run(client, "toutes_commandes"),
    listRelances(client, now),
    listLeads(client, now),
    run(client, "kpi_semaine"),
    run(client, "couts_ia_total"),
  ]);
  const dashboard = buildDashboard({
    now,
    kpi: kpiRows[0] ? mapKpi(kpiRows[0]) : null,
    comptes,
    commandes: compact(commandesRaw.map(mapCommande)),
    relances,
    leads,
    coutIaTotal: numOrNull(couts[0]?.total) ?? 0,
    seuilRupture: params.values.delai_livraison_jours + params.values.securite_jours,
  });
  return { dashboard, hypotheseCa: params.hypothese.delai_livraison_jours || params.hypothese.prix_pro_ht };
}
