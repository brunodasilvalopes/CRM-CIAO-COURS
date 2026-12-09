/**
 * Outils de l'agent analyste : describe_schema() et run_readonly_sql(sql).
 * La garde SQL est en CODE (règle 1) et s'ajoute aux droits du rôle Postgres `analyste` (transactions en lecture
 * seule, statement_timeout 10 s, SELECT sur la seule liste blanche) : une seule instruction, SELECT ou WITH, aucun
 * mot-clé d'écriture/DDL, objets en liste blanche, aucun schéma système ni fonction d'accès au serveur, LIMIT 200
 * ajouté s'il manque au niveau principal, délai de 10 s, 200 lignes au plus.
 */
import { TABLES, type DbClient } from "../db";
import { SEGMENTS } from "../domain";

/** Tous les objets du schéma ciao_pro (vues d'entités, tables *_versions, vues métier) : un nom de CTE ne peut pas les masquer. */
const DB_OBJECTS = new Set<string>([
  ...Object.keys(TABLES),
  ...Object.keys(TABLES).map((t) => `${t}_versions`),
  "v_comptes", "v_rythme", "v_relances", "v_kpi_semaine",
]);

export const ALLOWED_OBJECTS = [
  "v_comptes",
  "v_rythme",
  "v_relances",
  "v_kpi_semaine",
  "commandes",
  "releves",
  "activites",
  "agent_actions",
  "parametres",
  "leads_entrants",
] as const;

export const SQL_ROW_LIMIT = 200;
export const SQL_TIMEOUT_MS = 10_000;

const FORBIDDEN = new Set([
  "insert", "update", "delete", "alter", "drop", "create", "truncate", "rename", "grant", "revoke", "set", "reset",
  "into", "copy", "do", "call", "execute", "prepare", "deallocate", "lock", "vacuum", "analyze", "cluster", "reindex",
  "refresh", "listen", "notify", "unlisten", "discard", "comment", "security", "load", "import", "merge", "begin",
  "commit", "rollback", "savepoint", "table", "system", "settings", "format", "outfile",
]);

/**
 * Identifiants refusés partout dans la requête : entités hors liste blanche, tables *_versions, schémas système ou
 * Supabase, fonctions qui lisent le serveur ou exécutent du SQL passé en texte. Tout identifiant `pg_…` est refusé.
 */
const DENIED_IDENTIFIERS = new Set([
  "contacts", "comptes", "information_schema", "public", "auth", "storage", "extensions", "vault", "realtime",
  "graphql", "graphql_public", "net", "supabase_functions", "supabase_migrations", "cron", "pgsodium", "pgbouncer",
  "dblink", "lo_import", "lo_export", "lo_get", "lo_open", "lo_from_bytea", "query_to_xml", "query_to_xmlschema",
  "query_to_xml_and_xmlschema", "table_to_xml", "table_to_xmlschema", "table_to_xml_and_xmlschema", "cursor_to_xml",
  "schema_to_xml", "database_to_xml", "current_setting", "set_config", "inet_server_addr", "inet_server_port",
]);

function deniedIdentifier(w: string): boolean {
  return DENIED_IDENTIFIERS.has(w) || w.startsWith("pg_") || w.startsWith("dblink") || w.endsWith("_versions");
}

/** Mots qui terminent une référence de table (après le nom, un mot hors de cette liste est un alias). */
const CLAUSE = new Set([
  "where", "group", "order", "limit", "having", "join", "left", "right", "inner", "full", "cross", "any", "all", "array",
  "union", "on", "using", "prewhere", "sample", "final", "global", "asof", "semi", "anti", "outer", "intersect",
  "except", "window", "qualify", "offset", "paste", "natural", "tablesample", "fetch", "for",
]);

type Tok = { kind: "word" | "qword" | "string" | "number" | "punct"; text: string; start: number; end: number };

function tokenize(sql: string): { ok: true; toks: Tok[] } | { ok: false; raison: string } {
  const toks: Tok[] = [];
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    // Des caractères Unicode (guillemets typographiques, espaces insécables que \s de JS prend pour des blancs…)
    // n'ont pas forcément la même lecture ici et dans la base : hors chaîne, ASCII seulement. Ce contrôle passe
    // avant celui des blancs.
    if (c.charCodeAt(0) > 0x7f) {
      return { ok: false, raison: "Caractère non ASCII interdit hors d'une chaîne : utilise ' pour les chaînes et \" pour les identifiants." };
    }
    // Barre oblique inverse : échappement dans E'…' et U&'…' mais pas dans '…' ; refusée pour que la lecture des
    // chaînes soit la même ici et dans Postgres. U&"…" (identifiant écrit en codes Unicode) : refusé aussi.
    if (c === "\\") return { ok: false, raison: "Caractère \\ interdit (chaînes d'échappement E'…' ou U&'…' non permises)." };
    if (c === "&" && (sql[i + 1] === "'" || sql[i + 1] === '"')) {
      return { ok: false, raison: "Chaînes et identifiants Unicode U&'…' interdits." };
    }
    if (c === "`") return { ok: false, raison: "Caractère ` interdit : utilise \" pour les identifiants." };
    if (c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f" || c === "\v") {
      i++;
      continue;
    }
    if ((c === "-" && sql[i + 1] === "-") || (c === "/" && sql[i + 1] === "*") || c === "#") {
      return { ok: false, raison: "Commentaires interdits : retire-les de la requête." };
    }
    // Postgres lit « $tag$…$tag$ » comme une chaîne et accepte $ dans les identifiants ($1 = paramètre) :
    // on refuse tout $ hors chaîne plutôt que de risquer une lecture différente de celle de la base.
    if (c === "$") return { ok: false, raison: "Caractère $ interdit hors d'une chaîne entre apostrophes (chaînes $…$ non permises)." };
    if (c === "'" || c === '"') {
      // '' (ou "") à l'intérieur = caractère doublé : lu ici comme deux jetons accolés, mêmes bornes que Postgres.
      let j = i + 1;
      while (j < sql.length && sql[j] !== c) j++;
      if (j >= sql.length) return { ok: false, raison: "Chaîne ou identifiant non fermé." };
      if (sql.slice(i + 1, j).includes("\\")) return { ok: false, raison: "Caractère \\ interdit (chaînes d'échappement E'…' ou U&'…' non permises)." };
      toks.push({ kind: c === "'" ? "string" : "qword", text: sql.slice(i + 1, j), start: i, end: j + 1 });
      i = j + 1;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (j < sql.length && /[A-Za-z0-9_]/.test(sql[j])) j++;
      toks.push({ kind: "word", text: sql.slice(i, j), start: i, end: j });
      i = j;
      continue;
    }
    if (/[0-9]/.test(c)) {
      let j = i + 1;
      while (j < sql.length && /[0-9.eE_xXa-fA-F]/.test(sql[j])) j++;
      toks.push({ kind: "number", text: sql.slice(i, j), start: i, end: j });
      i = j;
      continue;
    }
    toks.push({ kind: "punct", text: c, start: i, end: i + 1 });
    i++;
  }
  return { ok: true, toks };
}

const isWord = (t: Tok | undefined, w?: string) => !!t && t.kind === "word" && (w === undefined || t.text.toLowerCase() === w);
const isPunct = (t: Tok | undefined, p: string) => !!t && t.kind === "punct" && t.text === p;
const isName = (t: Tok | undefined) => !!t && (t.kind === "word" || t.kind === "qword");

export type SqlGuard = { ok: true; sql: string; tables: string[] } | { ok: false; raison: string };

const LISTE = ALLOWED_OBJECTS.join(", ");

/** Contrôle une requête proposée par le LLM. Renvoie la requête à exécuter (LIMIT ajouté) ou la raison du refus. */
export function guardSql(input: string): SqlGuard {
  const raw = String(input ?? "").trim();
  if (!raw) return { ok: false, raison: "Requête vide." };
  const t = tokenize(raw);
  if (!t.ok) return t;
  const toks = t.toks;
  while (toks.length && toks[toks.length - 1].kind === "punct" && toks[toks.length - 1].text === ";") toks.pop();
  if (toks.length === 0) return { ok: false, raison: "Requête vide." };
  if (toks.some((x) => x.kind === "punct" && x.text === ";")) {
    return { ok: false, raison: "Une seule instruction par requête (point-virgule interdit au milieu)." };
  }
  if (!isWord(toks[0], "select") && !isWord(toks[0], "with")) {
    return { ok: false, raison: "Seules les lectures SELECT ou WITH sont permises." };
  }
  for (const x of toks) {
    if (x.kind === "word" && FORBIDDEN.has(x.text.toLowerCase())) {
      return { ok: false, raison: `Mot-clé interdit en lecture seule : ${x.text.toUpperCase()}.` };
    }
  }

  // Parenthèses : appariement et parenthèse ouvrante qui encadre chaque jeton (-1 au niveau principal).
  const match = new Array<number>(toks.length).fill(-1);
  const frameOf = new Array<number>(toks.length).fill(-1);
  const stack: number[] = [];
  for (let i = 0; i < toks.length; i++) {
    frameOf[i] = stack.length ? stack[stack.length - 1] : -1;
    if (isPunct(toks[i], "(")) stack.push(i);
    else if (isPunct(toks[i], ")")) {
      const open = stack.pop();
      if (open === undefined) return { ok: false, raison: "Parenthèses déséquilibrées." };
      match[open] = i;
      match[i] = open;
    }
  }
  if (stack.length) return { ok: false, raison: "Parenthèses déséquilibrées." };
  const startsQuery = (t: Tok | undefined) => isWord(t, "select") || isWord(t, "with") || isWord(t, "from");
  /** FROM d'une fonction (EXTRACT(DAY FROM x), trim(BOTH ' ' FROM x), SUBSTRING(x FROM n)) : pas une table. */
  const inFunctionCall = (i: number) => {
    const open = frameOf[i];
    if (open <= 0) return false;
    return toks[open - 1].kind === "word" && !startsQuery(toks[open + 1]) && !isPunct(toks[open + 1], "(");
  };

  // Noms de CTE : « nom AS ( ». Leur portée n'est pas suivie : un nom de CTE ne peut donc pas être celui d'un
  // objet de la base, sinon un FROM hors de sa portée lirait la vraie table en passant pour la CTE.
  const ctes = new Set<string>();
  for (let i = 0; i + 2 < toks.length; i++) {
    if (isName(toks[i]) && isWord(toks[i + 1], "as") && isPunct(toks[i + 2], "(")) {
      const name = toks[i].text.toLowerCase();
      if (DB_OBJECTS.has(name)) return { ok: false, raison: `Nom de CTE interdit : ${name} est un objet de la base. Choisis un autre nom.` };
      ctes.add(name);
    }
  }

  const tables = new Set<string>();
  /** Après une référence : alias éventuel (« AS x » ou « x »), puis « , autre_reference ». */
  const readAlias = (j: number) => {
    if (isWord(toks[j], "as")) return j + (isName(toks[j + 1]) ? 2 : 1);
    if (isName(toks[j]) && !CLAUSE.has(toks[j].text.toLowerCase())) return j + 1;
    return j;
  };
  /** Lit une référence de table à partir de i ; renvoie l'index suivant ou une raison de refus. */
  const readRef = (i: number): number | string => {
    const first = toks[i];
    if (isPunct(first, "(")) {
      // Sous-requête (analysée par la boucle principale) ; on saute à sa fin pour lire alias et virgule.
      let k = i;
      while (isPunct(toks[k], "(")) k++;
      if (!startsQuery(toks[k])) return "Référence entre parenthèses interdite : écris une sous-requête (SELECT …) ou un nom de la liste.";
      const j = readAlias(match[i] + 1);
      return isPunct(toks[j], ",") ? readRef(j + 1) : j;
    }
    if (!isName(first)) return "Référence de table illisible.";
    let name = first.text.toLowerCase();
    let j = i + 1;
    if (toks[j]?.kind === "punct" && toks[j].text === "." && isName(toks[j + 1])) {
      const db = name;
      name = toks[j + 1].text.toLowerCase();
      j += 2;
      if (db !== "ciao_pro") return `Base non autorisée : ${db}. Objets permis : ${LISTE}.`;
    } else if (ctes.has(name)) {
      if (isPunct(toks[j], "(")) return `Fonction de table interdite : ${name}().`;
      j = readAlias(j);
      return isPunct(toks[j], ",") ? readRef(j + 1) : j;
    }
    if (toks[j]?.kind === "punct" && toks[j].text === "(") return `Fonction de table interdite : ${name}().`;
    if (!(ALLOWED_OBJECTS as readonly string[]).includes(name)) return `Objet non autorisé : ${name}. Objets permis : ${LISTE}.`;
    tables.add(name);
    j = readAlias(j);
    if (toks[j]?.kind === "punct" && toks[j].text === ",") return readRef(j + 1);
    return j;
  };

  for (let i = 0; i < toks.length; i++) {
    const w = toks[i];
    if (isWord(w, "join") && isWord(toks[i - 1], "array")) continue; // ARRAY JOIN porte sur une colonne
    if (isWord(w, "from") && inFunctionCall(i)) continue;
    if (isWord(w, "from") || isWord(w, "join")) {
      const r = readRef(i + 1);
      if (typeof r === "string") return { ok: false, raison: r };
    }
  }

  // Toute virgule du niveau FROM (même cadre de parenthèses, entre FROM et la clause suivante) introduit une
  // référence de table (« JOIN t ON cond, autre ») : on la lit aussi.
  const FROM_END = new Set([
    "where", "prewhere", "group", "order", "limit", "having", "union", "intersect", "except", "window", "qualify",
    "select", "interpolate", "offset", "fetch", "for",
  ]);
  for (let i = 0; i < toks.length; i++) {
    if (!isWord(toks[i], "from") || inFunctionCall(i)) continue;
    const frame = frameOf[i];
    let arrayJoin = false;
    for (let k = i + 1; k < toks.length; k++) {
      const x = toks[k];
      if (frame !== -1 && isPunct(x, ")") && match[k] === frame) break; // fin de la sous-requête
      if (frameOf[k] !== frame) continue;
      if (x.kind === "word") {
        const w = x.text.toLowerCase();
        if (FROM_END.has(w)) break;
        if (w === "join") arrayJoin = isWord(toks[k - 1], "array");
      }
      if (isPunct(x, ",") && !arrayJoin) {
        const r = readRef(k + 1);
        if (typeof r === "string") return { ok: false, raison: r };
      }
    }
  }

  // LIMIT principal : un LIMIT au niveau 0 qui n'est pas un « LIMIT n [, m | OFFSET m] BY … ».
  // Ceinture : quel que soit l'endroit (alias, fonction…), aucun identifiant ne peut nommer un objet hors liste
  // blanche, un schéma système ou une fonction d'accès au serveur. Les droits du rôle Postgres analyste restent
  // la vraie barrière ; ceci ferme les contournements de l'analyse.
  for (const t of toks) {
    if (t.kind !== "word" && t.kind !== "qword") continue;
    if (deniedIdentifier(t.text.toLowerCase())) return { ok: false, raison: `Objet non autorisé : ${t.text}.` };
  }

  // Avec UNION/INTERSECT/EXCEPT au niveau 0, un LIMIT final ne borne que le dernier SELECT : on enveloppe.
  let topLimit = false;
  let setOp = false;
  for (let i = 0; i < toks.length; i++) {
    if (frameOf[i] !== -1) continue;
    const x = toks[i];
    if (isWord(x, "union") || isWord(x, "intersect") || isWord(x, "except")) setOp = true;
    if (isWord(x, "fetch")) topLimit = true; // FETCH FIRST n ROWS ONLY
    if (!isWord(x, "limit")) continue;
    let k = i + 1;
    while (k < toks.length && (toks[k].kind === "number" || isPunct(toks[k], ",") || isWord(toks[k], "offset"))) k++;
    if (!isWord(toks[k], "by")) topLimit = true;
  }
  const body = raw.slice(0, toks[toks.length - 1].end);
  const sql = setOp
    ? `SELECT * FROM (${body}) AS q LIMIT ${SQL_ROW_LIMIT}`
    : topLimit
      ? body
      : `${body} LIMIT ${SQL_ROW_LIMIT}`;
  return { ok: true, sql, tables: [...tables] };
}

// ---------------------------------------------------------------------------
// describe_schema
// ---------------------------------------------------------------------------

export type SchemaObject = { nom: string; description: string; colonnes: { nom: string; description: string }[] };

const c = (nom: string, description = "") => ({ nom, description });

const SCHEMA: SchemaObject[] = [
  {
    nom: "v_comptes",
    description: "Dernier état de chaque compte (vue), avec score et classe A/B/C.",
    colonnes: [
      c("id"), c("nom"), c("segment", Object.keys(SEGMENTS).join(" | ")), c("ville"), c("zone"),
      c("adherents_estimes", "taille du lieu : nombre estimé d'adhérents ou de clients par semaine (aucune donnée sur les adhérents eux-mêmes : ni âge, ni profil)"), c("point_de_vente"), c("exclusivite"), c("mineurs"),
      c("statut", "nouveau | qualifie | offre_envoyee | premiere_commande | recommande | a_risque | perdu"),
      c("raison_perte"), c("exclusion"), c("responsable", "email du commercial"), c("source"), c("created_at"),
      c("score", "0-100"), c("classe", "A | B | C"),
    ],
  },
  {
    nom: "v_rythme",
    description: "Rythme de vente par compte client : dernier relevé, jours de stock, date de relance (vue).",
    colonnes: [
      c("compte_id"), c("dernier_releve_at"), c("stock_restant", "canettes"), c("gout_top"), c("jours_entre"),
      c("canettes_par_jour"), c("jours_de_stock"), c("date_relance", "date"),
    ],
  },
  {
    nom: "v_relances",
    description: "Comptes à relancer aujourd'hui (vue) : motif stock ou suivi_sans_releve ; opposés et perdus exclus.",
    colonnes: [c("compte_id"), c("nom"), c("responsable"), c("statut"), c("jours_de_stock"), c("date_relance"), c("gout_top"), c("motif")],
  },
  {
    nom: "v_kpi_semaine",
    description: "Une ligne : KPI de la semaine (vue).",
    colonnes: [
      c("delai_median_reponse_min"), c("part_leads_sans_responsable"), c("taux_deuxieme_commande"),
      c("part_sans_commande_45j"), c("ca_ht_30j", "€ HT"), c("comptes_actifs"), c("cout_ia_7j_usd", "USD"),
    ],
  },
  {
    nom: "commandes",
    description: "Commandes (état courant de chaque commande).",
    colonnes: [c("id"), c("compte_id"), c("commande_at"), c("cartons"), c("canettes"), c("montant_ht", "€ HT"), c("offre"), c("livree_at")],
  },
  {
    nom: "releves",
    description: "Relevés de stock en salle (événements).",
    colonnes: [c("id"), c("compte_id"), c("releve_at"), c("canettes_vendues", "depuis le relevé précédent"), c("stock_restant"), c("gout_top")],
  },
  {
    nom: "activites",
    description: "Appels, emails, visites, notes (événements).",
    colonnes: [c("id"), c("compte_id"), c("at"), c("type", "appel | email | visite | note | changement_statut"), c("resultat"), c("prochaine_action"), c("prochaine_at")],
  },
  {
    nom: "agent_actions",
    description: "Actions et runs des agents (état courant). Coûts IA en USD.",
    colonnes: [
      c("id"), c("agent", "revenue | ops | analyste | prospection"), c("trace_id"), c("compte_id"), c("lead_id"),
      c("type", "email_reponse | email_relance | appel_suivi | alerte | reponse_analyste | email_prospection | relance_prospection | appel_prospection"),
      c("statut", "proposee | validee | rejetee | envoyee | erreur"), c("created_at"), c("decided_at"), c("modele"),
      c("tokens_in"), c("tokens_out"), c("cout_usd"),
    ],
  },
  {
    nom: "parametres",
    description: "Paramètres métier (valeur courante). hypothese = true → valeur à signaler comme hypothèse.",
    colonnes: [c("cle"), c("valeur", "texte ou JSON"), c("hypothese"), c("updated_at")],
  },
  {
    nom: "leads_entrants",
    description: "Leads entrants (état courant). Sans email, nom ni contenu (colonnes non accessibles : ne fais pas SELECT *).",
    colonnes: [
      c("id"), c("recu_at"), c("canal"), c("categorie", "salle | distributeur_auto | autre_pro | particulier | spam"),
      c("compte_id"), c("responsable"), c("premiere_reponse_at"),
    ],
  },
];

export function describeSchema(): SchemaObject[] {
  return SCHEMA;
}

// ---------------------------------------------------------------------------
// run_readonly_sql
// ---------------------------------------------------------------------------

export type SqlResult =
  | { ok: true; sql: string; colonnes: string[]; lignes: unknown[][]; tronque: boolean }
  | { ok: false; sql?: string; raison: string };

export async function runReadonlySql(client: DbClient, sql: string, opts: { timeoutMs?: number } = {}): Promise<SqlResult> {
  const g = guardSql(sql);
  if (!g.ok) return { ok: false, raison: `Requête refusée : ${g.raison}` };
  const timeoutMs = opts.timeoutMs ?? SQL_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const rows = await Promise.race([
      client.query<Record<string, unknown>>({ query: g.sql }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`délai dépassé (${Math.round(timeoutMs / 1000)} s)`)), timeoutMs);
      }),
    ]);
    const colonnes = rows.length ? Object.keys(rows[0]) : [];
    const kept = rows.slice(0, SQL_ROW_LIMIT);
    return { ok: true, sql: g.sql, colonnes, lignes: kept.map((r) => colonnes.map((k) => r[k] ?? null)), tronque: rows.length > SQL_ROW_LIMIT };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, sql: g.sql, raison: /délai/.test(msg) ? `Requête interrompue : ${msg}.` : `Erreur SQL : ${msg.slice(0, 300)}` };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
