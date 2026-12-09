import { TABLES, type TableName } from "@/lib/db";
import { FakeClient, type RecordedQuery } from "./fake-client";

/**
 * Faux client « mémoire » : garde les lignes insérées et répond aux SELECT simples sur UNE table
 * (`FROM ciao_pro.<table> WHERE …`) en filtrant par les paramètres `id`, `key`, `compte_id`, `cle`.
 * Comme les vues Postgres : `<table>` = dernière version par clé, lignes supprimées (is_deleted = 1) retirées ;
 * `<table>_versions` = toutes les versions. Suffisant pour les requêtes de lib/data (une table par requête) ;
 * les requêtes à jointure renvoient [].
 */
export class MemoryClient extends FakeClient {
  constructor() {
    super();
    this.onQuery = (q) => this.answer(q);
  }

  rows(table: TableName): Record<string, unknown>[] {
    return this.inserts.filter((i) => i.table === `ciao_pro.${table}`).flatMap((i) => i.values);
  }

  /** Lignes courantes (dernière version, non supprimées). */
  current(table: TableName): Record<string, unknown>[] {
    const def = TABLES[table];
    const all = this.rows(table);
    if (def.kind === "event") return all;
    const byKey = new Map<unknown, Record<string, unknown>>();
    for (const r of all) {
      const prev = byKey.get(r[def.key]);
      if (!prev || Number(r.version) > Number(prev.version)) byKey.set(r[def.key], r);
    }
    return [...byKey.values()].filter((r) => r.is_deleted !== 1);
  }

  private answer(q: RecordedQuery): Record<string, unknown>[] {
    if (/\bJOIN\b/i.test(q.query)) return [];
    const m = /FROM\s+ciao_pro\.(\w+?)(_versions)?\b/i.exec(q.query);
    if (!m || !(m[1] in TABLES)) return [];
    const table = m[1] as TableName;
    let rows = m[2] ? this.rows(table) : this.current(table);
    const def = TABLES[table];
    for (const [p, v] of Object.entries(q.params ?? {})) {
      const col = p === "key" ? def.key : p;
      if (def.columns.includes(col)) rows = rows.filter((r) => r[col] === v);
    }
    return rows.map((r) => ({ ...r }));
  }
}
