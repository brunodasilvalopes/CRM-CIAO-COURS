/**
 * `pnpm db:import <fichier.csv> [--dry-run]` : importe des leads (CSV) en comptes + contacts.
 * Contrôle qualité (lib/rules/quality.ts) : emails invalides marqués (non importés), domaines jetables
 * rejetés, doublons fusionnés (email puis nom + ville), sources vides et villes incohérentes signalées.
 * La colonne des goûts n'est jamais importée. Rapport : data/import-report.md.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getClient, insertVersion, selectFinal, type DbClient, type Row } from "../lib/clickhouse";
import { MISSING_URL, consoleIo, isMain, runMain, type Env, type Io } from "../lib/cli";
import {
  checkLeadQuality,
  dedupeKey,
  isCityIncoherent,
  isDisposableEmail,
  isValidEmail,
  normalizeText,
  parseLeadDate,
} from "../lib/rules/quality";
import { uuidv5 } from "../lib/uuid";

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

function normalizeHeader(h: string): string {
  return normalizeText(h).replace(/ /g, "_");
}

/** Parse un CSV (séparateur , ou ; détecté sur l'en-tête, guillemets RFC 4180, BOM). */
export function parseCsv(text: string): Record<string, string>[] {
  const src = text.replace(/^\uFEFF/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const records: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = "";
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else inQuotes = false;
      } else {
        if (ch === "\n") line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell === "") inQuotes = true;
    else if (ch === sep) {
      cells.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      cells.push(cell);
      records.push({ line: recordLine, cells });
      cells = [];
      cell = "";
      line++;
      recordLine = line;
    } else cell += ch;
  }
  if (inQuotes) throw new Error(`CSV invalide : guillemet non fermé (ligne ${recordLine})`);
  if (cell !== "" || cells.length) {
    cells.push(cell);
    records.push({ line: recordLine, cells });
  }
  const nonEmpty = records.filter((r) => r.cells.some((c) => c.trim() !== ""));
  if (nonEmpty.length === 0) return [];
  const headers = nonEmpty[0].cells.map(normalizeHeader);
  return nonEmpty.slice(1).map((r) => {
    if (r.cells.length !== headers.length) {
      throw new Error(`CSV invalide : ligne ${r.line} a ${r.cells.length} colonnes au lieu de ${headers.length}`);
    }
    const o: Record<string, string> = {};
    headers.forEach((h, i) => (o[h] = r.cells[i].trim()));
    Object.defineProperty(o, "__line", { value: r.line, enumerable: false });
    return o;
  });
}

// ---------------------------------------------------------------------------
// Analyse
// ---------------------------------------------------------------------------

const ALIASES: Record<string, string[]> = {
  nom: ["nom_lieu", "nom_du_lieu", "lieu", "etablissement", "salle", "nom", "societe", "entreprise"],
  contact_prenom: ["contact_prenom", "prenom", "prenom_contact"],
  contact_nom: ["contact_nom", "nom_contact", "contact"],
  email: ["email", "e_mail", "mail", "courriel", "adresse_email"],
  telephone: ["telephone", "tel", "portable"],
  ville: ["ville", "commune"],
  code_postal: ["code_postal", "cp", "codepostal"],
  segment: ["segment", "type", "categorie", "type_de_lieu"],
  source: ["source", "origine", "canal"],
  responsable: ["responsable", "commercial", "owner"],
  date: ["date_entree", "date", "date_d_entree", "cree_le", "created_at", "date_creation"],
};
const IGNORED = /^(gouts?|gouts?_.*|.*_gouts?|saveurs?|parfums?)$/;

const SEGMENTS = ["salle_independante", "crossfit", "franchise", "studio", "chaine", "distributeur_auto", "lieu_18_34", "autre"];
const SOURCES = ["formulaire", "email", "import_csv", "prospection", "parrainage", "salon"];

export type Lead = {
  line: number;
  nom: string;
  contact_prenom: string;
  contact_nom: string;
  email: string;
  telephone: string;
  ville: string;
  code_postal: string;
  segment: string;
  source: string;
  responsable: string;
  date: string;
  issues: string[];
};

export type Analysis = {
  total: number;
  kept: Lead[];
  invalidEmail: Lead[];
  disposable: Lead[];
  duplicates: (Lead & { mergedInto: number })[];
  emptySource: Lead[];
  incoherentCity: Lead[];
  nonPro: Lead[];
  ignoredColumns: string[];
};

function resolveColumns(headers: string[]): Record<string, string | undefined> {
  const map: Record<string, string | undefined> = {};
  for (const [field, aliases] of Object.entries(ALIASES)) {
    map[field] = aliases.find((a) => headers.includes(a) && !Object.values(map).includes(a));
  }
  return map;
}

export function analyzeLeads(rows: Record<string, string>[]): Analysis {
  const headers = rows.length ? Object.keys(rows[0]) : [];
  const cols = resolveColumns(headers);
  for (const required of ["email", "nom", "ville"]) {
    if (rows.length && !cols[required]) throw new Error(`Colonne obligatoire absente : ${required} (en-têtes : ${headers.join(", ")})`);
  }
  const used = new Set(Object.values(cols).filter(Boolean));
  const ignoredColumns = headers.filter((h) => IGNORED.test(h) || !used.has(h));

  const res: Analysis = {
    total: rows.length,
    kept: [],
    invalidEmail: [],
    disposable: [],
    duplicates: [],
    emptySource: [],
    incoherentCity: [],
    nonPro: [],
    ignoredColumns,
  };
  const seen = new Map<string, Lead>();

  rows.forEach((r, i) => {
    const get = (f: string) => (cols[f] ? (r[cols[f]!] ?? "").trim() : "");
    const line = (r as { __line?: number }).__line ?? i + 2;
    const lead: Lead = {
      line,
      nom: get("nom"),
      contact_prenom: get("contact_prenom"),
      contact_nom: get("contact_nom"),
      email: get("email").toLowerCase(),
      telephone: get("telephone"),
      ville: get("ville"),
      code_postal: get("code_postal"),
      segment: normalizeHeader(get("segment")),
      source: normalizeHeader(get("source")),
      responsable: get("responsable").toLowerCase(),
      date: get("date"),
      issues: [],
    };
    if (lead.segment === "particulier") {
      res.nonPro.push(lead);
      return;
    }
    if (!isValidEmail(lead.email)) {
      lead.issues.push("email_invalide");
      res.invalidEmail.push(lead);
      return;
    }
    if (isDisposableEmail(lead.email)) {
      lead.issues.push("email_jetable");
      res.disposable.push(lead);
      return;
    }
    const keys = [dedupeKey(lead), dedupeKey({ nom: lead.nom, ville: lead.ville })].filter((k): k is string => !!k);
    const original = keys.map((k) => seen.get(k)).find(Boolean);
    if (original) {
      for (const f of ["nom", "contact_prenom", "contact_nom", "telephone", "ville", "code_postal", "segment", "source", "responsable", "date"] as const) {
        if (!original[f] && lead[f]) original[f] = lead[f];
      }
      res.duplicates.push({ ...lead, mergedInto: original.line });
      return;
    }
    for (const k of keys) seen.set(k, lead);
    res.kept.push(lead);
  });

  for (const lead of res.kept) {
    const q = checkLeadQuality({ email: lead.email, source: lead.source, responsable: lead.responsable, date: lead.date });
    lead.issues.push(...q.issues);
    if (!lead.source) {
      res.emptySource.push(lead);
      lead.source = "import_csv";
    } else if (!SOURCES.includes(lead.source)) {
      lead.issues.push("source_inconnue");
      lead.source = "import_csv";
    }
    if (!SEGMENTS.includes(lead.segment)) {
      if (lead.segment) lead.issues.push("segment_inconnu");
      lead.segment = "autre";
    }
    if (isCityIncoherent(lead.ville, lead.code_postal)) {
      lead.issues.push("ville_incoherente");
      res.incoherentCity.push(lead);
    }
  }
  return res;
}

/** « gardés / emails invalides / jetables / doublons / sources vides / villes incohérentes ». */
export function summaryLine(a: Analysis): string {
  return [a.kept, a.invalidEmail, a.disposable, a.duplicates, a.emptySource, a.incoherentCity].map((x) => x.length).join(" / ");
}

export function formatReport(a: Analysis, file: string, at: Date, extra: string[] = []): string {
  const item = (l: Lead, detail = "") => `- ligne ${l.line} : ${l.nom || "(sans nom)"} — ${l.email || "(sans email)"}${detail}`;
  const section = (title: string, list: Lead[], fmt: (l: Lead) => string = (l) => item(l)) =>
    [`## ${title} (${list.length})`, "", ...(list.length ? list.map(fmt) : ["Aucun."]), ""];
  return [
    `# Rapport d'import des leads`,
    "",
    `Fichier : \`${file}\` — ${a.total} lignes — ${at.toISOString()}`,
    "",
    `**Résumé (gardés / emails invalides / jetables / doublons / sources vides / villes incohérentes) : ${summaryLine(a)}**`,
    "",
    ...extra.map((e) => `${e}\n`),
    `Colonnes ignorées (non importées) : ${a.ignoredColumns.length ? a.ignoredColumns.join(", ") : "aucune"}`,
    "",
    ...section("Pros gardés", a.kept, (l) => item(l, l.issues.length ? ` (${l.issues.join(", ")})` : "")),
    ...section("Emails invalides — à corriger, non importés", a.invalidEmail),
    ...section("Emails jetables — rejetés", a.disposable),
    ...section("Doublons fusionnés", a.duplicates, (l) => item(l, ` → fusionné dans la ligne ${(l as Lead & { mergedInto: number }).mergedInto}`)),
    ...section("Sources vides — signalées (source = import_csv)", a.emptySource),
    ...section("Villes incohérentes avec le code postal — signalées", a.incoherentCity, (l) => item(l, ` (${l.ville} ${l.code_postal})`)),
    ...section("Particuliers — écartés", a.nonPro),
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Lignes ClickHouse
// ---------------------------------------------------------------------------

const STRUCTURE: Record<string, string> = { franchise: "franchise", chaine: "chaine", distributeur_auto: "societe" };

export function buildImportRows(a: Analysis, now: Date): { comptes: Row[]; contacts: Row[] } {
  const comptes: Row[] = [];
  const contacts: Row[] = [];
  for (const l of a.kept) {
    const compteId = uuidv5(`import:compte:${l.email}`);
    const created = parseLeadDate(l.date) ?? now;
    comptes.push({
      id: compteId,
      nom: l.nom || l.email,
      segment: l.segment,
      structure: STRUCTURE[l.segment] ?? "independante",
      ville: l.ville,
      code_postal: l.code_postal,
      zone: "",
      adherents_estimes: null,
      public_18_34: null,
      mineurs: null,
      point_de_vente: "inconnu",
      exclusivite: null,
      prix_revente: null,
      statut: "nouveau",
      raison_perte: null,
      exclusion: null,
      responsable: l.responsable || null,
      score_profil: 0,
      score_signaux: 0,
      source: l.source,
      parraine_par: null,
      created_at: created,
      updated_at: now,
      modifie_par: "system:import",
    });
    contacts.push({
      id: uuidv5(`import:contact:${l.email}`),
      compte_id: compteId,
      prenom: l.contact_prenom,
      nom: l.contact_nom,
      role: "gerant",
      email: l.email,
      telephone: l.telephone || null,
      principal: true,
      opposition: false,
      opposition_at: null,
      opposition_canal: null,
      created_at: created,
    });
  }
  return { comptes, contacts };
}

// ---------------------------------------------------------------------------
// Commande
// ---------------------------------------------------------------------------

export const REPORT_PATH = path.join("data", "import-report.md");

type ImportIo = Io & { writeReport: (path: string, content: string) => void; client?: DbClient };

const defaultIo: ImportIo = {
  ...consoleIo,
  writeReport: (p, content) => {
    mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, content, "utf8");
  },
};

export async function runImport(args: string[], env: Env, io: ImportIo = defaultIo): Promise<number> {
  const dryRun = args.includes("--dry-run");
  const file = args.find((a) => !a.startsWith("--"));
  if (!file) {
    io.error("Usage : pnpm db:import <fichier.csv> [--dry-run]");
    return 1;
  }
  if (!existsSync(file)) {
    io.error(`Fichier introuvable : ${file}`);
    return 1;
  }
  if (!dryRun && !io.client && !env.CLICKHOUSE_URL) {
    io.error(MISSING_URL);
    return 1;
  }
  let analysis: Analysis;
  try {
    analysis = analyzeLeads(parseCsv(readFileSync(file, "utf8")));
  } catch (e) {
    io.error(e instanceof Error ? e.message : String(e));
    return 1;
  }
  const now = new Date();
  const extra: string[] = [dryRun ? "Mode --dry-run : rien n'a été écrit en base." : ""];
  let code = 0;

  if (!dryRun) {
    const client = io.client ?? getClient(env)!;
    try {
      const rows = buildImportRows(analysis, now);
      const emails = analysis.kept.map((l) => l.email);
      const existing = new Set(
        (
          await selectFinal<{ email: string }>(
            client,
            "SELECT lower(email) AS email FROM ciao_pro.contacts FINAL WHERE is_deleted = 0 AND lower(email) IN {emails:Array(String)}",
            { emails },
          )
        ).map((r) => r.email),
      );
      const keep = (i: number) => !existing.has(emails[i]);
      const comptes = rows.comptes.filter((_, i) => keep(i));
      const contacts = rows.contacts.filter((_, i) => keep(i));
      await insertVersion(client, "comptes", comptes);
      await insertVersion(client, "contacts", contacts);
      extra[0] = `Écrit en base : ${comptes.length} comptes et ${contacts.length} contacts ; ${existing.size} déjà présents (email connu), non modifiés.`;
      io.log(extra[0]);
    } catch (e) {
      io.error(`Import interrompu : ${e instanceof Error ? e.message : String(e)}`);
      code = 1;
    } finally {
      if (!io.client) await client.close();
    }
  }

  io.writeReport(REPORT_PATH, formatReport(analysis, file, now, extra.filter(Boolean)));
  io.log(`Résumé (gardés / emails invalides / jetables / doublons / sources vides / villes incohérentes) : ${summaryLine(analysis)}`);
  if (analysis.nonPro.length) io.log(`Particuliers écartés : ${analysis.nonPro.length}`);
  io.log(`Rapport : ${REPORT_PATH}${dryRun ? " (dry-run, rien écrit en base)" : ""}`);
  return code;
}

if (isMain(import.meta.url)) runMain(() => runImport(process.argv.slice(2), process.env));
