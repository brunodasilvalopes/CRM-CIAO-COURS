/**
 * Point d'accès unique à la base Postgres (Supabase, schéma ciao_pro).
 *
 * Règle : on ne modifie jamais une ligne en place. Une modification = une nouvelle version de la ligne
 * COMPLÈTE dans <table>_versions ; une suppression = une nouvelle version avec is_deleted = 1.
 * Les lectures passent par la vue <table> (dernière version non supprimée) : `FROM ciao_pro.comptes` lit
 * donc l'état courant. Les événements (releves, activites) sont des tables simples en ajout seul.
 *
 * Requêtes paramétrées : `{nom}` ou `{nom:type}` dans le SQL (ex. `{id:uuid}`, `{ids:uuid[]}`), valeurs dans
 * `query_params` ; le client les traduit en $1, $2… (avec `::type` si précisé).
 */
import postgres from "postgres";

export const DB = "ciao_pro";

type TableKind = "versioned" | "versioned_no_delete" | "event";
export type TableDef = { kind: TableKind; key: string; columns: readonly string[]; system: readonly string[] };

const VERSIONED_SYSTEM = ["version", "is_deleted"] as const;

/** Colonnes de chaque table, dans l'ordre du DDL (un test les compare à db/schema.sql). */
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
  salles: {
    kind: "versioned",
    key: "compte_id",
    system: VERSIONED_SYSTEM,
    columns: [
      "compte_id", "ref", "chaine", "type_salle", "decideur", "adresse", "telephone", "email", "site_web", "dirigeant",
      "entreprise", "siren", "id_data_es", "surface_m2", "sources", "collecte_at", "version", "is_deleted",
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
type Sql = ReturnType<typeof postgres>;

/** Table physique d'une insertion : `ciao_pro.comptes` → `ciao_pro.comptes_versions` pour une entité versionnée. */
export function physicalTable(table: string): string {
  const name = table.startsWith(`${DB}.`) ? table.slice(DB.length + 1) : table;
  const def = (TABLES as Record<string, TableDef | undefined>)[name];
  if (!def) throw new Error(`Table inconnue : ${table}`);
  return def.kind === "event" ? `${DB}.${name}` : `${DB}.${name}_versions`;
}

const PARAM_RE = /\{(\w+)(?::([A-Za-z_][\w ]*(?:\[\])?))?\}/g;

/** `{nom}` / `{nom:type}` → `$n` / `$n::type` (un même nom réutilise le même $n). */
export function toPositional(query: string, params: Record<string, unknown> = {}): { text: string; values: unknown[] } {
  const index = new Map<string, number>();
  const values: unknown[] = [];
  const text = query.replace(PARAM_RE, (_m, name: string, type: string | undefined) => {
    if (!(name in params)) throw new Error(`Paramètre SQL manquant : ${name}`);
    let n = index.get(name);
    if (n === undefined) {
      values.push(params[name]);
      n = values.length;
      index.set(name, n);
    }
    return type ? `$${n}::${type}` : `$${n}`;
  });
  return { text, values };
}

const INSERT_CHUNK = 500;

function wrap(sql: Sql): DbClient {
  return {
    async insert({ table, values }) {
      if (values.length === 0) return;
      const target = physicalTable(table);
      const cols = Object.keys(values[0]);
      // Événements : id déjà présent → ignoré (un seed relancé n'ajoute aucun doublon).
      const conflict = TABLES[target.slice(DB.length + 1) as TableName]?.kind === "event" ? " ON CONFLICT DO NOTHING" : "";
      for (let i = 0; i < values.length; i += INSERT_CHUNK) {
        const chunk = values.slice(i, i + INSERT_CHUNK);
        const flat: unknown[] = [];
        const tuples = chunk.map((row) => `(${cols.map((c) => (flat.push(row[c] ?? null), `$${flat.length}`)).join(", ")})`);
        await sql.unsafe(
          `INSERT INTO ${target} (${cols.map((c) => `"${c}"`).join(", ")}) VALUES ${tuples.join(", ")}${conflict}`,
          flat as never[],
        );
      }
    },
    async query<T = Row>({ query, query_params }: { query: string; query_params?: Record<string, unknown> }) {
      if (!query_params || Object.keys(query_params).length === 0) return (await sql.unsafe(query)) as unknown as T[];
      const { text, values } = toPositional(query, query_params);
      return (await sql.unsafe(text, values as never[])) as unknown as T[];
    },
    async command({ query }) {
      await sql.unsafe(query);
    },
    async ping() {
      try {
        const rows = await sql.unsafe("SELECT 1 AS ok");
        return Number(rows[0]?.ok) === 1;
      } catch {
        return false;
      }
    },
    async close() {
      await sql.end({ timeout: 5 });
    },
  };
}

function connect(url: string, max: number): Sql {
  return postgres(url, {
    prepare: false, // pooler Supavisor en mode transaction
    // Une requête à la fois par connexion : derrière le pooler en mode transaction, des requêtes envoyées en file
    // sur une même connexion restent sans réponse (constaté). Option lue par postgres 3.4, absente de ses types.
    ...({ max_pipeline: 0 } as object),
    ssl: /localhost|127\.0\.0\.1/.test(url) ? false : "require",
    max,
    idle_timeout: 20,
    connect_timeout: 10,
    onnotice: () => {},
    types: {
      // Nombres renvoyés en nombres JS (count, sum, numeric) ; dates calendaires en texte YYYY-MM-DD.
      int8: { to: 20, from: [20], serialize: (x: number) => String(x), parse: (x: string) => Number(x) },
      numeric: { to: 1700, from: [1700], serialize: (x: number) => String(x), parse: (x: string) => Number(x) },
      date: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x },
    },
  });
}

/** Client lecture/écriture, ou null si DATABASE_URL est absent (mode « base non configurée »). */
export function getClient(env: Env = process.env): DbClient | null {
  if (!env.DATABASE_URL) return null;
  return wrap(connect(env.DATABASE_URL, 5));
}

/** Client lecture seule (rôle `analyste`), ou null s'il n'est pas configuré. */
export function getReadonlyClient(env: Env = process.env): DbClient | null {
  if (!env.DATABASE_READONLY_URL) return null;
  return wrap(connect(env.DATABASE_READONLY_URL, 2));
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
    if (def.system.includes(k)) throw new Error(`${table} : la colonne système « ${k} » est gérée par lib/db.ts`);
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

/** Insère des événements (ajout seul ; un id déjà présent est ignoré). */
export async function insertEvent(client: DbClient, table: TableName, rows: Row[]): Promise<void> {
  if (TABLES[table].kind !== "event") throw new Error(`${table} est versionnée : utiliser insertVersion`);
  if (rows.length === 0) return;
  await client.insert({ table: `${DB}.${table}`, values: rows.map((r) => checkRow(table, r)) });
}

async function readCurrent(client: DbClient, table: TableName, key: string): Promise<Row> {
  const def: TableDef = TABLES[table];
  const rows = await select(client, `SELECT * FROM ${DB}.${table} WHERE ${def.key} = {key} LIMIT 1`, { key });
  if (rows.length === 0) throw new Error(`${table} : ligne ${key} introuvable`);
  const row: Row = {};
  for (const c of def.columns) if (!def.system.includes(c)) row[c] = rows[0][c];
  return row;
}

/**
 * Modifie une ligne versionnée : lit la version courante (vue), applique le patch et réinsère la ligne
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

/** SELECT paramétré (les vues donnent déjà la dernière version : pas de contrôle particulier). */
export async function select<T = Row>(client: DbClient, sql: string, params: Record<string, unknown> = {}): Promise<T[]> {
  return client.query<T>({ query: sql, query_params: params });
}
