/**
 * Lecture minimale de clickhouse/schema.sql (le DDL fait foi) : colonnes de chaque table et lignes
 * de l'INSERT des paramètres par défaut. Sert aux tests qui comparent le code au DDL.
 */
import { splitSql } from "./split";

/** { table: [colonnes dans l'ordre du DDL] } pour chaque CREATE TABLE. */
export function parseDdlTables(sql: string): Record<string, string[]> {
  const tables: Record<string, string[]> = {};
  for (const stmt of splitSql(sql)) {
    const m = /^CREATE TABLE IF NOT EXISTS\s+(?:\w+\.)?(\w+)\s*\(([\s\S]*)\)\s*ENGINE/i.exec(stmt);
    if (!m) continue;
    const cols: string[] = [];
    for (const line of m[2].split("\n")) {
      const t = line.trim();
      if (!t || /^(CONSTRAINT|INDEX|PROJECTION)\b/i.test(t)) continue;
      const c = /^(\w+)\s+\S/.exec(t);
      if (c) cols.push(c[1]);
    }
    tables[m[1]] = cols;
  }
  return tables;
}

export type ParamRow = { cle: string; valeur: string; hypothese: boolean };

/** Lignes de `INSERT INTO ciao_pro.parametres (...) VALUES (...)`, dans l'ordre. */
export function parseParametresInsert(sql: string): ParamRow[] {
  const stmt = splitSql(sql).find((s) => /^INSERT INTO\s+(?:\w+\.)?parametres\b/i.test(s));
  if (!stmt) return [];
  const rows: ParamRow[] = [];
  const re = /\(\s*'((?:[^'\\]|\\.|'')*)'\s*,\s*'((?:[^'\\]|\\.|'')*)'\s*,\s*(true|false)\s*,/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(stmt))) {
    rows.push({ cle: unquote(m[1]), valeur: unquote(m[2]), hypothese: m[3].toLowerCase() === "true" });
  }
  return rows;
}

function unquote(s: string): string {
  return s.replace(/''/g, "'").replace(/\\(.)/g, "$1");
}
