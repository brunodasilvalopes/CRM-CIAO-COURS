/**
 * Toutes les requêtes SQL des écrans et des agents, avec des paramètres d'exemple.
 * `pnpm db:check` les exécute une par une contre la vraie base (OK/KO) : enrichir à chaque jalon.
 */
export type NamedQuery = { name: string; sql: string; params: Record<string, unknown> };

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
];

/** Noms des paramètres {nom:Type} présents dans une requête (sans doublon, dans l'ordre). */
export function placeholders(sql: string): string[] {
  const names: string[] = [];
  for (const m of sql.matchAll(/\{\s*(\w+)\s*:/g)) if (!names.includes(m[1])) names.push(m[1]);
  return names;
}
