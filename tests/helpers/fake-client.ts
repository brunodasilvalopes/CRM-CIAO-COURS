import type { DbClient } from "@/lib/clickhouse";

export type RecordedInsert = { table: string; values: Record<string, unknown>[] };
export type RecordedQuery = { query: string; params: Record<string, unknown> | undefined };

/**
 * Faux client ClickHouse : enregistre les insertions, requêtes et commandes.
 * `onQuery` décide des lignes renvoyées par chaque SELECT.
 */
export class FakeClient implements DbClient {
  inserts: RecordedInsert[] = [];
  queries: RecordedQuery[] = [];
  commands: string[] = [];
  onQuery: (q: RecordedQuery) => Record<string, unknown>[] = () => [];
  pingResult = true;

  async insert(args: { table: string; values: Record<string, unknown>[] }): Promise<void> {
    this.inserts.push({ table: args.table, values: args.values.map((v) => ({ ...v })) });
  }

  async query<T = Record<string, unknown>>(args: {
    query: string;
    query_params?: Record<string, unknown>;
  }): Promise<T[]> {
    const q = { query: args.query, params: args.query_params };
    this.queries.push(q);
    return this.onQuery(q) as T[];
  }

  async command(args: { query: string }): Promise<void> {
    this.commands.push(args.query);
  }

  async ping(): Promise<boolean> {
    return this.pingResult;
  }

  async close(): Promise<void> {}
}
