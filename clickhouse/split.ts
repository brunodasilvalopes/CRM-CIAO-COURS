/**
 * Découpe un script SQL en instructions.
 * Les commentaires `-- …` sont retirés AVANT le découpage (le schéma contient un commentaire avec « ; »),
 * sans toucher au contenu des chaînes entre apostrophes ('' et \' gérés).
 */
export function splitSql(sql: string): string[] {
  const statements: string[] = [];
  let current = "";
  let i = 0;
  let inString = false;
  while (i < sql.length) {
    const ch = sql[i];
    if (inString) {
      current += ch;
      if (ch === "\\" && i + 1 < sql.length) {
        current += sql[i + 1];
        i += 2;
        continue;
      }
      if (ch === "'") {
        if (sql[i + 1] === "'") {
          current += "'";
          i += 2;
          continue;
        }
        inString = false;
      }
      i++;
      continue;
    }
    if (ch === "'") {
      inString = true;
      current += ch;
      i++;
      continue;
    }
    if (ch === "-" && sql[i + 1] === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
      continue;
    }
    if (ch === ";") {
      pushStatement(statements, current);
      current = "";
      i++;
      continue;
    }
    current += ch;
    i++;
  }
  if (inString) throw new Error("SQL invalide : chaîne non terminée");
  pushStatement(statements, current);
  return statements;
}

function pushStatement(list: string[], raw: string) {
  // Retire les espaces de fin de ligne laissés par les commentaires retirés.
  const s = raw
    .split("\n")
    .map((l) => l.replace(/\s+$/, ""))
    .filter((l) => l.trim() !== "")
    .join("\n")
    .trim();
  if (s) list.push(s);
}
