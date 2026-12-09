/**
 * Point d'accès unique à ClickHouse.
 *
 * Règle : jamais de mise à jour ni de suppression SQL. Une modification = une nouvelle version de la ligne
 * COMPLÈTE (ReplacingMergeTree), une suppression = une nouvelle version avec is_deleted = 1.
 * Les lectures de tables versionnées se font avec FINAL (vérifié par selectFinal).
 */
import { ClickHouseLogLevel, createClient, type ClickHouseClient } from "@clickhouse/client";

export const DB = "ciao_pro";

type TableKind = "versioned" | "versioned_no_delete" | "event";
export type TableDef = { kind: TableKind; key: string; columns: readonly string[]; system: readonly string[] };

const VERSIONED_SYSTEM = ["version", "is_deleted"] as const;

/** Colonnes de chaque table, dans l'ordre du DDL (un test les compare à clickhouse/schema.sql). */
const TABLE_DEFS = {
  comptes: {
    kind: "versioned",
    key: "id",
    system: VERSIONED_SYSTEM,
    columns: [
      "id", "nom", "segment", "structure", "ville", "code_postal", "zone", "adherents_estimes", "public_18_34",
      "mineurs", "point_de_vente", "exclusivite", "prix_revente", "statut", "raison_perte", "exclusion",
      "responsable", "score_profil", "score_signaux", "source", "parraine_par", "created_at", "updated_at",
      "modifie_par", "version", "is_deleted",
    ],
  },
  contacts: {
    kind: "versioned",
    key: "id",
    system: VERSIONED_SYSTEM,
    columns: [
      "id", "compte_id", "prenom", "nom", "role", "email", "telephone", "principal", "opposition", "opposition_at",
      "opposition_canal", "created_at", "version", "is_deleted",
    ],
  },
  leads_entrants: {
    kind: "versioned",
    key: "id",
    system: VERSIONED_SYSTEM,
    columns: [
      "id", "recu_at", "canal", "expediteur_email", "expediteur_nom", "contenu", "categorie", "compte_id",
      "responsable", "premiere_reponse_at", "version", "is_deleted",
    ],
  },
  commandes: {
    kind: "versioned",
    key: "id",
    system: VERSIONED_SYSTEM,
    columns: ["id", "compte_id", "commande_at", "cartons", "canettes", "montant_ht", "offre", "livree_at", "version", "is_deleted"],
  },
  agent_actions: {
    kind: "versioned",
    key: "id",
    system: VERSIONED_SYSTEM,
    columns: [
      "id", "agent", "trace_id", "compte_id", "lead_id", "type", "payload", "statut", "decide_par", "created_at",
      "decided_at", "modele", "tokens_in", "tokens_out", "cout_usd", "version", "is_deleted",
    ],
  },
  parametres: {
    kind: "versioned_no_delete",
    key: "cle",
    system: ["version"],
    columns: ["cle", "valeur", "hypothese", "modifie_par", "updated_at", "version"],
  },
  releves: {
    kind: "event",
    key: "id",
    system: [],
    columns: ["id", "compte_id", "releve_at", "canettes_vendues", "stock_restant", "gout_top", "saisi_par"],
  },
  activites: {
    kind: "event",
    key: "id",
    system: [],
    columns: ["id", "compte_id", "at", "type", "resultat", "prochaine_action", "prochaine_at", "auteur"],
  },
} as const satisfies Record<string, TableDef>;

export type TableName = keyof typeof TABLE_DEFS;
export const TABLES: Record<TableName, TableDef> = TABLE_DEFS;

export type Row = Record<string, unknown>;
export const VERSIONED_TABLES = (Object.keys(TABLES) as TableName[]).filter((t) => TABLES[t].kind !== "event");

/** Interface minimale du client : le vrai client est enveloppé, les tests utilisent un faux client. */
export interface DbClient {
  insert(args: { table: string; values: Row[] }): Promise<void>;
  query<T = Row>(args: { query: string; query_params?: Record<string, unknown> }): Promise<T[]>;
  command(args: { query: string }): Promise<void>;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

type Env = Record<string, string | undefined>;

function wrap(ch: ClickHouseClient): DbClient {
  return {
    async insert({ table, values }) {
      await ch.insert({
        table,
        values,
        format: "JSONEachRow",
        clickhouse_settings: { date_time_input_format: "best_effort" },
      });
    },
    async query<T = Row>({ query, query_params }: { query: string; query_params?: Record<string, unknown> }) {
      const rs = await ch.query({ query, query_params, format: "JSONEachRow" });
      return rs.json<T>();
    },
    async command({ query }) {
      await ch.command({ query });
    },
    // Pas ch.ping() : /ping de ClickHouse ne vérifie ni l'identifiant, ni le mot de passe, ni la base.
    // Une vraie requête authentifiée sur la base configurée échoue si l'un des trois est faux.
    async ping() {
      try {
        const rs = await ch.query({ query: "SELECT 1 AS ok", format: "JSONEachRow" });
        const rows = await rs.json<{ ok: number }>();
        return Number(rows[0]?.ok) === 1;
      } catch {
        return false;
      }
    },
    async close() {
      await ch.close();
    },
  };
}

/** Client lecture/écriture, ou null si CLICKHOUSE_URL est absent (mode « base non configurée »). */
export function getClient(env: Env = process.env): DbClient | null {
  if (!env.CLICKHOUSE_URL) return null;
  return wrap(
    createClient({
      url: env.CLICKHOUSE_URL,
      ...(env.CLICKHOUSE_PATHNAME ? { pathname: env.CLICKHOUSE_PATHNAME } : {}),
      username: env.CLICKHOUSE_USER || "default",
      password: env.CLICKHOUSE_PASSWORD || "",
      database: env.CLICKHOUSE_DATABASE || DB,
      request_timeout: 15_000,
      clickhouse_settings: { prefer_column_name_to_alias: 1 },
      // Les erreurs sont rapportées par l'appelant en une ligne (pas de trace de pile dans les scripts).
      log: { level: ClickHouseLogLevel.OFF },
    }),
  );
}

/** Client lecture seule (utilisateur `analyste`), ou null s'il n'est pas configuré. */
export function getReadonlyClient(env: Env = process.env): DbClient | null {
  if (!env.CLICKHOUSE_URL || !env.CLICKHOUSE_READONLY_PASSWORD) return null;
  return wrap(
    createClient({
      url: env.CLICKHOUSE_URL,
      ...(env.CLICKHOUSE_PATHNAME ? { pathname: env.CLICKHOUSE_PATHNAME } : {}),
      username: env.CLICKHOUSE_READONLY_USER || "analyste",
      password: env.CLICKHOUSE_READONLY_PASSWORD,
      database: env.CLICKHOUSE_DATABASE || DB,
      request_timeout: 10_000,
            // Les erreurs sont rapportées par l'appelant en une ligne (pas de trace de pile dans les scripts).
      log: { level: ClickHouseLogLevel.OFF },
    }),
  );
}

let shared: DbClient | null | undefined;
/** Client partagé par le serveur Next (un seul pool). */
export function db(): DbClient | null {
  if (shared === undefined) shared = getClient();
  return shared;
}

let sharedReadonly: DbClient | null | undefined;
/** Client lecture seule partagé (utilisateur `analyste`), pour l'agent analyste. */
export function dbReadonly(): DbClient | null {
  if (sharedReadonly === undefined) sharedReadonly = getReadonlyClient();
  return sharedReadonly;
}

// ---------------------------------------------------------------------------
// Écritures
// ---------------------------------------------------------------------------

let lastVersion = 0;
/** Date.now(), strictement croissant dans le processus (deux versions dans la même ms restent ordonnées). */
export function nextVersion(): number {
  lastVersion = Math.max(Date.now(), lastVersion + 1);
  return lastVersion;
}

function serialize(v: unknown): unknown {
  return v instanceof Date ? v.toISOString() : v;
}

function checkRow(table: TableName, row: Row): Row {
  const def: TableDef = TABLES[table];
  const business = def.columns.filter((c) => !def.system.includes(c));
  for (const k of Object.keys(row)) {
    if (def.system.includes(k)) throw new Error(`${table} : la colonne système « ${k} » est gérée par lib/clickhouse.ts`);
    if (!def.columns.includes(k)) throw new Error(`${table} : colonne inconnue « ${k} »`);
  }
  const missing = business.filter((c) => !(c in row) || row[c] === undefined);
  if (missing.length) throw new Error(`${table} : ligne incomplète, colonnes manquantes : ${missing.join(", ")}`);
  const out: Row = {};
  for (const c of business) out[c] = serialize(row[c]);
  return out;
}

/** Insère de nouvelles versions de lignes complètes (tables versionnées). */
export async function insertVersion(client: DbClient, table: TableName, rows: Row[]): Promise<void> {
  await writeVersions(client, table, rows, 0);
}

async function writeVersions(client: DbClient, table: TableName, rows: Row[], isDeleted: 0 | 1): Promise<void> {
  const def: TableDef = TABLES[table];
  if (def.kind === "event") throw new Error(`${table} est une table d'événements : utiliser insertEvent`);
  if (rows.length === 0) return;
  const values = rows.map((r) => {
    const v: Row = { ...checkRow(table, r), version: nextVersion() };
    if (def.kind === "versioned") v.is_deleted = isDeleted;
    return v;
  });
  await client.insert({ table: `${DB}.${table}`, values });
}

/** Insère des événements (MergeTree, append-only). */
export async function insertEvent(client: DbClient, table: TableName, rows: Row[]): Promise<void> {
  if (TABLES[table].kind !== "event") throw new Error(`${table} est versionnée : utiliser insertVersion`);
  if (rows.length === 0) return;
  await client.insert({ table: `${DB}.${table}`, values: rows.map((r) => checkRow(table, r)) });
}

async function readCurrent(client: DbClient, table: TableName, key: string): Promise<Row> {
  const def: TableDef = TABLES[table];
  const deletedFilter = def.kind === "versioned" ? " AND is_deleted = 0" : "";
  const rows = await selectFinal(
    client,
    `SELECT * FROM ${DB}.${table} FINAL WHERE ${def.key} = {key:${def.key === "id" ? "UUID" : "String"}}${deletedFilter} LIMIT 1`,
    { key },
  );
  if (rows.length === 0) throw new Error(`${table} : ligne ${key} introuvable`);
  const row: Row = {};
  for (const c of def.columns) if (!def.system.includes(c)) row[c] = rows[0][c];
  return row;
}

/**
 * Modifie une ligne versionnée : lit la version courante (FINAL), applique le patch et réinsère la ligne
 * complète. Toute modification passe par là : jamais d'insertion partielle.
 */
export async function updateVersion(client: DbClient, table: TableName, key: string, patch: Row): Promise<Row> {
  const def: TableDef = TABLES[table];
  if (def.kind === "event") throw new Error(`${table} est une table d'événements : pas de modification`);
  for (const k of Object.keys(patch)) {
    if (k === def.key) throw new Error(`${table} : la clé « ${k} » ne se modifie pas`);
    if (def.system.includes(k)) throw new Error(`${table} : la colonne système « ${k} » ne se modifie pas`);
    if (!def.columns.includes(k)) throw new Error(`${table} : colonne inconnue « ${k} »`);
  }
  const current = await readCurrent(client, table, key);
  const next: Row = { ...current, ...patch };
  if (def.columns.includes("updated_at") && !("updated_at" in patch)) next.updated_at = new Date();
  await insertVersion(client, table, [next]);
  return next;
}

/** Suppression logique : nouvelle version complète avec is_deleted = 1. */
export async function softDelete(client: DbClient, table: TableName, key: string): Promise<void> {
  const def: TableDef = TABLES[table];
  if (def.kind !== "versioned") throw new Error(`${table} : suppression logique impossible (pas de colonne is_deleted)`);
  const current = await readCurrent(client, table, key);
  await writeVersions(client, table, [current], 1);
}

// ---------------------------------------------------------------------------
// Lectures
// ---------------------------------------------------------------------------

const VERSIONED_RE = new RegExp(
  `\\b(?:FROM|JOIN)\\s+(?:${DB}\\.)?(${VERSIONED_TABLES.join("|")})\\b((?:\\s+\\w+){0,3})`,
  "gi",
);
const NOT_ALIAS = /^(WHERE|GROUP|ORDER|LIMIT|PREWHERE|JOIN|LEFT|RIGHT|INNER|FULL|CROSS|ON|USING|UNION|SETTINGS|HAVING|FORMAT|ARRAY|GLOBAL|ANY|ALL|SAMPLE)$/i;

/** Lève une erreur si une table versionnée est lue sans FINAL. */
export function assertFinal(sql: string): void {
  for (const m of sql.matchAll(VERSIONED_RE)) {
    const tokens = m[2].trim().split(/\s+/).filter(Boolean);
    let i = 0;
    if (tokens[i]?.toUpperCase() === "AS") i += 2;
    else if (tokens[i] && tokens[i].toUpperCase() !== "FINAL" && !NOT_ALIAS.test(tokens[i])) i += 1;
    if (tokens[i]?.toUpperCase() !== "FINAL") {
      throw new Error(`Lecture de la table versionnée « ${m[1]} » sans FINAL`);
    }
  }
}

/** SELECT avec contrôle FINAL sur les tables versionnées. */
export async function selectFinal<T = Row>(client: DbClient, sql: string, params: Record<string, unknown> = {}): Promise<T[]> {
  assertFinal(sql);
  return client.query<T>({ query: sql, query_params: params });
}
