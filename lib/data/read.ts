/**
 * Lectures des écrans CRM. Les valeurs métier (score, exclusion, jours de stock, relance, quantité) sont
 * recalculées en code par lib/rules à chaque lecture : la base ne stocke que des faits.
 */
import type { DbClient, Row } from "../db";
import { getParams, type Params } from "../params";
import { run } from "../queries";
import { toDate } from "../rules/dates";
import { detectExclusion, type Exclusion } from "../rules/exclusions";
import { planRelance, type RelancePlan } from "../rules/relance";
import { computeScore, type Score } from "../rules/score";
import {
  compact,
  mapActivite,
  mapCommande,
  mapCompte,
  mapContact,
  mapReleve,
  num,
  scoreInput,
  str,
  strOrNull,
  type ActiviteRow,
  type CommandeRow,
  type CompteRow,
  type ContactRow,
  type ReleveRow,
} from "./rows";

export type TimelineEvent = { kind: "commande" | "releve" | "activite"; at: Date; id: string; titre: string; detail: string };

export function buildTimeline(commandes: CommandeRow[], releves: ReleveRow[], activites: ActiviteRow[]): TimelineEvent[] {
  const events: TimelineEvent[] = [
    ...commandes.map((c) => ({
      kind: "commande" as const,
      at: c.commande_at,
      id: c.id,
      titre: `Commande de ${c.cartons} cartons`,
      detail: `${c.canettes} canettes · ${c.montant_ht.toFixed(2)} € HT · ${c.livree_at ? "livrée" : "non livrée"}`,
    })),
    ...releves.map((r) => ({
      kind: "releve" as const,
      at: r.releve_at,
      id: r.id,
      titre: "Relevé de stock",
      detail: `${r.canettes_vendues} vendues · ${r.stock_restant} en stock${r.gout_top ? ` · top : ${r.gout_top}` : ""}`,
    })),
    ...activites.map((a) => ({
      kind: "activite" as const,
      at: a.at,
      id: a.id,
      titre: a.type,
      detail: a.resultat,
    })),
  ];
  return events.sort((a, b) => b.at.getTime() - a.at.getTime());
}

const SUIVI_TYPES = ["appel", "visite", "email"];

export type CompteView = {
  compte: CompteRow;
  contacts: ContactRow[];
  commandes: CommandeRow[];
  releves: ReleveRow[];
  activites: ActiviteRow[];
  nbLeads: number;
  oppose: boolean;
  exclusion: Exclusion | null;
  score: Score | null;
  plan: RelancePlan;
  timeline: TimelineEvent[];
  prochaine: { action: string; at: Date | null } | null;
  params: Params;
};

export async function getCompteView(client: DbClient, id: string, now: Date): Promise<CompteView | null> {
  const rows = await run(client, "compte_courant", { id });
  if (!rows[0]) return null;
  const compte = mapCompte(rows[0]);
  const [params, contactsRaw, commandesRaw, relevesRaw, activitesRaw, leads] = await Promise.all([
    getParams(client),
    run(client, "contacts_complets_du_compte", { compte_id: id }),
    run(client, "commandes_du_compte", { compte_id: id }),
    run(client, "releves_du_compte", { compte_id: id }),
    run(client, "activites_du_compte", { compte_id: id }),
    run(client, "leads_du_compte", { compte_id: id }),
  ]);
  const contacts = contactsRaw.map(mapContact);
  const commandes = compact(commandesRaw.map(mapCommande)).sort((a, b) => b.commande_at.getTime() - a.commande_at.getTime());
  const releves = compact(relevesRaw.map(mapReleve)).sort((a, b) => b.releve_at.getTime() - a.releve_at.getTime());
  const activites = compact(activitesRaw.map(mapActivite)).sort((a, b) => b.at.getTime() - a.at.getTime());
  const oppose = contacts.length > 0 && contacts.every((c) => c.opposition);
  const exclusion = detectExclusion(compte);
  const score = computeScore(scoreInput(compte, commandes.length, leads.length), params.values.score_poids, params.values.score_seuils, now);
  const dernierSuivi = activites.find((a) => SUIVI_TYPES.includes(a.type))?.at ?? null;
  const plan = planRelance({ statut: compte.statut, oppose, releves, commandes, dernier_suivi: dernierSuivi }, params.values, now);
  const next = activites.filter((a) => a.prochaine_action).sort((a, b) => b.at.getTime() - a.at.getTime())[0];
  return {
    compte,
    contacts,
    commandes,
    releves,
    activites,
    nbLeads: leads.length,
    oppose,
    exclusion,
    score,
    plan,
    timeline: buildTimeline(commandes, releves, activites),
    prochaine: next ? { action: next.prochaine_action!, at: next.prochaine_at } : null,
    params,
  };
}

// ---------------------------------------------------------------------------
// Liste des comptes et pipeline
// ---------------------------------------------------------------------------

export type CompteListItem = CompteRow & { nb_commandes: number; nb_leads: number; exclusion_calculee: Exclusion | null; score: Score | null };

export function toListItem(r: Row, params: Params, now: Date): CompteListItem {
  const c = mapCompte(r);
  const nb_commandes = num(r.nb_commandes);
  const nb_leads = num(r.nb_leads);
  return {
    ...c,
    nb_commandes,
    nb_leads,
    exclusion_calculee: detectExclusion(c),
    score: computeScore(scoreInput(c, nb_commandes, nb_leads), params.values.score_poids, params.values.score_seuils, now),
  };
}

export async function listComptes(client: DbClient, now: Date): Promise<CompteListItem[]> {
  const [params, rows] = await Promise.all([getParams(client), run(client, "comptes_crm")]);
  return rows.map((r) => toListItem(r, params, now));
}

export type CompteFilters = { q?: string; statut?: string; classe?: string; segment?: string; responsable?: string };

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** Filtres de /comptes et /pipeline (recherche sans accents ni casse sur nom, ville, responsable). */
export function filterComptes(items: CompteListItem[], f: CompteFilters): CompteListItem[] {
  const q = f.q ? norm(f.q) : "";
  return items.filter((c) => {
    if (q && !norm(`${c.nom} ${c.ville} ${c.responsable ?? ""}`).includes(q)) return false;
    if (f.statut && c.statut !== f.statut) return false;
    if (f.segment && c.segment !== f.segment) return false;
    if (f.responsable && (c.responsable ?? "") !== f.responsable) return false;
    if (f.classe) {
      const classe = c.score?.classe ?? "exclu";
      if (classe !== f.classe) return false;
    }
    return true;
  });
}

/** Tri par score décroissant (exclus en dernier), puis nom. */
export function sortByScore(items: CompteListItem[]): CompteListItem[] {
  return [...items].sort((a, b) => (b.score?.total ?? -1) - (a.score?.total ?? -1) || a.nom.localeCompare(b.nom, "fr"));
}

// ---------------------------------------------------------------------------
// Relances
// ---------------------------------------------------------------------------

export type RelanceItem = { compte: CompteListItem; plan: RelancePlan };

export type RelanceData = {
  comptes: CompteListItem[];
  commandes: CommandeRow[];
  releves: ReleveRow[];
  derniersSuivis: Map<string, Date>;
  opposes: Set<string>;
};

/**
 * Comptes clients (au moins une commande) avec leur plan de relance, triés par jours de stock croissants
 * (inconnus à la fin). Les comptes perdus et opposés restent listés mais sans action (motif d'exclusion visible).
 */
export function buildRelances(data: RelanceData, params: Params, now: Date): RelanceItem[] {
  const group = <T extends { compte_id: string }>(xs: T[]) => {
    const m = new Map<string, T[]>();
    for (const x of xs) m.set(x.compte_id, [...(m.get(x.compte_id) ?? []), x]);
    return m;
  };
  const cmd = group(data.commandes);
  const rel = group(data.releves);
  const items: RelanceItem[] = [];
  for (const compte of data.comptes) {
    const commandes = cmd.get(compte.id) ?? [];
    if (commandes.length === 0) continue;
    const plan = planRelance(
      {
        statut: compte.statut,
        oppose: data.opposes.has(compte.id),
        releves: rel.get(compte.id) ?? [],
        commandes,
        dernier_suivi: data.derniersSuivis.get(compte.id) ?? null,
      },
      params.values,
      now,
    );
    items.push({ compte, plan });
  }
  const rank = (i: RelanceItem) => (i.plan.exclu ? 2 : i.plan.action ? 0 : 1);
  return items.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.plan.jours_de_stock ?? Number.POSITIVE_INFINITY) - (b.plan.jours_de_stock ?? Number.POSITIVE_INFINITY) ||
      a.compte.nom.localeCompare(b.compte.nom, "fr"),
  );
}

export async function listRelances(client: DbClient, now: Date): Promise<RelanceItem[]> {
  const [params, comptesRaw, commandesRaw, relevesRaw, suivisRaw, opposesRaw] = await Promise.all([
    getParams(client),
    run(client, "comptes_crm"),
    run(client, "toutes_commandes"),
    run(client, "tous_releves"),
    run(client, "derniers_suivis"),
    run(client, "comptes_opposes_tous_contacts"),
  ]);
  const derniersSuivis = new Map<string, Date>();
  for (const r of suivisRaw) {
    const d = toDate(r.dernier);
    if (d) derniersSuivis.set(str(r.compte_id), d);
  }
  return buildRelances(
    {
      comptes: comptesRaw.map((r) => toListItem(r, params, now)),
      commandes: compact(commandesRaw.map(mapCommande)),
      releves: compact(relevesRaw.map(mapReleve)),
      derniersSuivis,
      opposes: new Set(opposesRaw.map((r) => str(r.compte_id))),
    },
    params,
    now,
  );
}

// ---------------------------------------------------------------------------
// Leads et historique des paramètres
// ---------------------------------------------------------------------------

export type LeadItem = {
  id: string;
  recu_at: Date | null;
  canal: string;
  expediteur_email: string | null;
  expediteur_nom: string | null;
  contenu: string;
  categorie: string;
  compte_id: string | null;
  responsable: string | null;
  premiere_reponse_at: Date | null;
  /** Délai de première réponse en minutes ; sinon attente en cours (minutes depuis la réception). */
  delai_min: number | null;
  en_attente: boolean;
};

export function mapLead(r: Row, now: Date): LeadItem {
  const recu = toDate(r.recu_at);
  const rep = toDate(r.premiere_reponse_at);
  const end = rep ?? now;
  const compte = strOrNull(r.compte_id);
  return {
    id: str(r.id),
    recu_at: recu,
    canal: str(r.canal),
    expediteur_email: strOrNull(r.expediteur_email),
    expediteur_nom: strOrNull(r.expediteur_nom),
    contenu: str(r.contenu),
    categorie: str(r.categorie),
    compte_id: compte === "00000000-0000-0000-0000-000000000000" ? null : compte,
    responsable: strOrNull(r.responsable),
    premiere_reponse_at: rep,
    delai_min: recu ? Math.max(0, Math.round((end.getTime() - recu.getTime()) / 60_000)) : null,
    en_attente: rep === null,
  };
}

export async function listLeads(client: DbClient, now: Date): Promise<LeadItem[]> {
  return (await run(client, "leads_liste")).map((r) => mapLead(r, now));
}

/** Lead + score du compte rattaché (le score vit sur le compte : profil /60 + signaux /40). */
export type LeadScored = LeadItem & { score: Score | null; exclusion: string | null; rattache: boolean };

/**
 * Priorité de la file des leads : d'abord ceux qui attendent une réponse (hors spam), puis le meilleur score
 * (classe A avant B avant C, exclus et non rattachés en dernier), puis le plus ancien en attente.
 */
export function scoreLeads(leads: LeadItem[], comptes: CompteListItem[]): LeadScored[] {
  const byId = new Map(comptes.map((c) => [c.id, c]));
  const scored = leads.map((l) => {
    const c = l.compte_id ? byId.get(l.compte_id) : undefined;
    return { ...l, score: c?.score ?? null, exclusion: c?.exclusion_calculee ?? null, rattache: !!c };
  });
  const urgent = (l: LeadScored) => Number(l.en_attente && l.categorie !== "spam");
  return scored.sort(
    (a, b) =>
      urgent(b) - urgent(a) ||
      (b.score?.total ?? -1) - (a.score?.total ?? -1) ||
      (a.en_attente ? (a.recu_at?.getTime() ?? 0) - (b.recu_at?.getTime() ?? 0) : (b.recu_at?.getTime() ?? 0) - (a.recu_at?.getTime() ?? 0)),
  );
}

export async function listLeadsScored(client: DbClient, now: Date): Promise<LeadScored[]> {
  const [leads, comptes] = await Promise.all([listLeads(client, now), listComptes(client, now)]);
  return scoreLeads(leads, comptes);
}

export type ParamVersion = { cle: string; valeur: string; hypothese: boolean; modifie_par: string; updated_at: Date | null; version: number };

export async function paramsHistory(client: DbClient): Promise<ParamVersion[]> {
  return (await run(client, "parametres_historique")).map((r) => ({
    cle: str(r.cle),
    valeur: str(r.valeur),
    hypothese: r.hypothese === true || r.hypothese === 1 || r.hypothese === "1" || r.hypothese === "true",
    modifie_par: str(r.modifie_par),
    updated_at: toDate(r.updated_at),
    version: num(r.version),
  }));
}
