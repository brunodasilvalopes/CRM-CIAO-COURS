/**
 * Toutes les requêtes SQL des écrans et des agents, avec des paramètres d'exemple.
 * `pnpm db:check` les exécute une par une contre la vraie base (OK/KO) : enrichir à chaque jalon.
 */
import { selectFinal, type DbClient, type Row } from "./clickhouse";

/** `allVersions` : lecture volontaire de TOUTES les versions (historique), donc sans FINAL. */
export type NamedQuery = { name: string; sql: string; params: Record<string, unknown>; allVersions?: true };

const EX_ID = "00000000-0000-4000-8000-000000000000";

export const QUERIES: NamedQuery[] = [
  {
    name: "parametres_courants",
    sql: "SELECT cle, valeur, hypothese, modifie_par, updated_at FROM ciao_pro.parametres FINAL ORDER BY cle",
    params: {},
  },
  {
    name: "comptes_liste",
    sql: `SELECT id, nom, segment, ville, statut, responsable, score, classe, exclusion
          FROM ciao_pro.v_comptes
          ORDER BY score DESC, nom
          LIMIT {limit:UInt32}`,
    params: { limit: 100 },
  },
  {
    name: "compte_par_id",
    sql: "SELECT * FROM ciao_pro.v_comptes WHERE id = {id:UUID}",
    params: { id: "00000000-0000-4000-8000-000000000000" },
  },
  {
    name: "contacts_du_compte",
    sql: `SELECT id, prenom, nom, role, email, telephone, principal, opposition
          FROM ciao_pro.contacts FINAL
          WHERE compte_id = {compte_id:UUID} AND is_deleted = 0
          ORDER BY principal DESC, prenom`,
    params: { compte_id: "00000000-0000-4000-8000-000000000000" },
  },
  {
    name: "rythme_comptes",
    sql: "SELECT compte_id, dernier_releve_at, stock_restant, gout_top, jours_entre, canettes_par_jour, jours_de_stock, date_relance FROM ciao_pro.v_rythme",
    params: {},
  },
  {
    name: "relances_du_jour",
    sql: "SELECT compte_id, nom, responsable, statut, jours_de_stock, date_relance, gout_top, motif FROM ciao_pro.v_relances ORDER BY jours_de_stock",
    params: {},
  },
  {
    name: "kpi_semaine",
    sql: "SELECT * FROM ciao_pro.v_kpi_semaine",
    params: {},
  },
  {
    name: "comptes_opposes",
    sql: `SELECT compte_id FROM ciao_pro.contacts FINAL
          WHERE is_deleted = 0
          GROUP BY compte_id
          HAVING min(opposition) = 1`,
    params: {},
  },
  // --- J2 : CRM cœur (lib/data) ---
  {
    name: "compte_courant",
    sql: "SELECT * FROM ciao_pro.comptes FINAL WHERE id = {id:UUID} AND is_deleted = 0 LIMIT 1",
    params: { id: EX_ID },
  },
  {
    name: "comptes_noms_villes",
    sql: "SELECT toString(id) AS id, nom, ville FROM ciao_pro.comptes FINAL WHERE is_deleted = 0",
    params: {},
  },
  {
    name: "comptes_crm",
    sql: `SELECT c.id AS id, c.nom AS nom, c.segment AS segment, c.structure AS structure, c.ville AS ville,
                 c.code_postal AS code_postal, c.adherents_estimes AS adherents_estimes, c.public_18_34 AS public_18_34,
                 c.mineurs AS mineurs, c.point_de_vente AS point_de_vente, c.exclusivite AS exclusivite,
                 c.statut AS statut, c.raison_perte AS raison_perte, c.exclusion AS exclusion,
                 c.responsable AS responsable, c.source AS source, c.parraine_par AS parraine_par,
                 c.created_at AS created_at, c.updated_at AS updated_at,
                 o.n AS nb_commandes, l.n AS nb_leads
          FROM ciao_pro.v_comptes AS c
          LEFT JOIN (SELECT compte_id, count() AS n FROM ciao_pro.commandes FINAL WHERE is_deleted = 0 GROUP BY compte_id) AS o
                 ON o.compte_id = c.id
          LEFT JOIN (SELECT assumeNotNull(compte_id) AS compte_id, count() AS n FROM ciao_pro.leads_entrants FINAL
                      WHERE is_deleted = 0 AND compte_id IS NOT NULL GROUP BY compte_id) AS l
                 ON l.compte_id = c.id
          ORDER BY c.nom
          LIMIT 5000`,
    params: {},
  },
  {
    name: "contacts_complets_du_compte",
    sql: "SELECT * FROM ciao_pro.contacts FINAL WHERE compte_id = {compte_id:UUID} AND is_deleted = 0",
    params: { compte_id: EX_ID },
  },
  {
    name: "commandes_du_compte",
    sql: "SELECT * FROM ciao_pro.commandes FINAL WHERE compte_id = {compte_id:UUID} AND is_deleted = 0",
    params: { compte_id: EX_ID },
  },
  {
    name: "commande_courante",
    sql: "SELECT * FROM ciao_pro.commandes FINAL WHERE id = {id:UUID} AND is_deleted = 0 LIMIT 1",
    params: { id: EX_ID },
  },
  {
    name: "releves_du_compte",
    sql: "SELECT * FROM ciao_pro.releves WHERE compte_id = {compte_id:UUID}",
    params: { compte_id: EX_ID },
  },
  {
    name: "activites_du_compte",
    sql: "SELECT * FROM ciao_pro.activites WHERE compte_id = {compte_id:UUID}",
    params: { compte_id: EX_ID },
  },
  {
    name: "leads_du_compte",
    sql: "SELECT toString(id) AS id FROM ciao_pro.leads_entrants FINAL WHERE compte_id = {compte_id:UUID} AND is_deleted = 0",
    params: { compte_id: EX_ID },
  },
  {
    name: "toutes_commandes",
    sql: "SELECT * FROM ciao_pro.commandes FINAL WHERE is_deleted = 0",
    params: {},
  },
  {
    name: "tous_releves",
    sql: "SELECT * FROM ciao_pro.releves",
    params: {},
  },
  {
    name: "derniers_suivis",
    sql: `SELECT toString(compte_id) AS compte_id, max(at) AS dernier FROM ciao_pro.activites
          WHERE type IN ('appel', 'visite', 'email') GROUP BY compte_id`,
    params: {},
  },
  {
    name: "comptes_opposes_tous_contacts",
    sql: `SELECT toString(compte_id) AS compte_id FROM ciao_pro.contacts FINAL
          WHERE is_deleted = 0 GROUP BY compte_id HAVING min(opposition) = 1`,
    params: {},
  },
  {
    name: "leads_liste",
    sql: `SELECT toString(id) AS id, recu_at, canal, expediteur_email, expediteur_nom, contenu, categorie,
                 toString(compte_id) AS compte_id, responsable, premiere_reponse_at
          FROM ciao_pro.leads_entrants FINAL
          WHERE is_deleted = 0
          ORDER BY recu_at DESC
          LIMIT 200`,
    params: {},
  },
  {
    name: "lead_courant",
    sql: "SELECT * FROM ciao_pro.leads_entrants FINAL WHERE id = {id:UUID} AND is_deleted = 0 LIMIT 1",
    params: { id: EX_ID },
  },
  // --- J3 : agents revenue et ops ---
  {
    name: "contact_par_email",
    sql: "SELECT * FROM ciao_pro.contacts FINAL WHERE email = {email:String} AND is_deleted = 0",
    params: { email: "gerant@example.com" },
  },
  {
    name: "contact_courant",
    sql: "SELECT * FROM ciao_pro.contacts FINAL WHERE id = {id:UUID} AND is_deleted = 0 LIMIT 1",
    params: { id: EX_ID },
  },
  {
    name: "couts_ia_depuis",
    sql: `SELECT cout_usd, created_at FROM ciao_pro.agent_actions FINAL
          WHERE is_deleted = 0 AND created_at >= parseDateTime64BestEffort({debut:String}, 3, 'Europe/Paris')`,
    params: { debut: "2026-01-01T00:00:00.000Z" },
  },
  {
    name: "action_courante",
    sql: "SELECT * FROM ciao_pro.agent_actions FINAL WHERE id = {id:UUID} AND is_deleted = 0 LIMIT 1",
    params: { id: EX_ID },
  },
  {
    name: "actions_par_statut",
    sql: `SELECT * FROM ciao_pro.agent_actions FINAL
          WHERE is_deleted = 0 AND statut = {statut:String}
          ORDER BY created_at DESC
          LIMIT 500`,
    params: { statut: "proposee" },
  },
  {
    name: "actions_ops_depuis",
    sql: `SELECT toString(compte_id) AS compte_id, type, statut, created_at FROM ciao_pro.agent_actions FINAL
          WHERE is_deleted = 0 AND agent = 'ops' AND created_at >= parseDateTime64BestEffort({debut:String}, 3, 'Europe/Paris')`,
    params: { debut: "2026-01-01T00:00:00.000Z" },
  },
  {
    name: "leads_responsables",
    sql: "SELECT responsable FROM ciao_pro.leads_entrants FINAL WHERE is_deleted = 0 AND responsable IS NOT NULL",
    params: {},
  },
  {
    name: "parametres_historique",
    sql: `SELECT cle, valeur, hypothese, modifie_par, updated_at, version
          FROM ciao_pro.parametres
          ORDER BY version DESC
          LIMIT 50`,
    params: {},
    allVersions: true,
  },
  // --- J4 : tableau de bord et /agents ---
  {
    name: "couts_ia_total",
    sql: "SELECT sum(cout_usd) AS total FROM ciao_pro.agent_actions FINAL WHERE is_deleted = 0",
    params: {},
  },
  {
    name: "agent_runs",
    sql: `SELECT toString(id) AS id, agent, type, statut, trace_id, toString(compte_id) AS compte_id, created_at,
                 decided_at, modele, tokens_in, tokens_out, cout_usd, payload
          FROM ciao_pro.agent_actions FINAL
          WHERE is_deleted = 0
          ORDER BY created_at DESC
          LIMIT 200`,
    params: {},
  },
];

const BY_NAME = new Map(QUERIES.map((q) => [q.name, q]));

export function getQuery(name: string): NamedQuery {
  const q = BY_NAME.get(name);
  if (!q) throw new Error(`Requête inconnue : ${name}`);
  return q;
}

/** Exécute une requête nommée : contrôle FINAL, sauf historique volontaire (`allVersions`). */
export async function runQuery<T = Row>(client: DbClient, q: NamedQuery, params: Record<string, unknown> = q.params): Promise<T[]> {
  if (q.allVersions) return client.query<T>({ query: q.sql, query_params: params });
  return selectFinal<T>(client, q.sql, params);
}

/** Raccourci : exécute la requête `name` avec ses paramètres. */
export function run<T = Row>(client: DbClient, name: string, params: Record<string, unknown> = {}): Promise<T[]> {
  return runQuery<T>(client, getQuery(name), params);
}

/** Noms des paramètres {nom:Type} présents dans une requête (sans doublon, dans l'ordre). */
export function placeholders(sql: string): string[] {
  const names: string[] = [];
  for (const m of sql.matchAll(/\{\s*(\w+)\s*:/g)) if (!names.includes(m[1])) names.push(m[1]);
  return names;
}
