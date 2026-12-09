/**
 * `pnpm db:import-salles <fichier.csv> [--dry-run]` : importe la base des salles à prospecter (export CSV du
 * tableur « Ciao Energy - Salles avec leur propre email ») en comptes + contacts + fiche `salles`, avec la source
 * de chaque information. Le fichier contient des données réelles (emails, dirigeants) : il reste dans data/
 * (ignoré par git) et n'est jamais commité.
 *
 * Règles (code, testées) :
 * - email obligatoire, au bon format, domaine non jetable ; un email déjà connu (autre contact) n'est pas réimporté ;
 * - jamais d'email deviné : seul l'email du fichier (lu sur le site de la salle) est utilisé ;
 * - opposition_prospection = oui → contact `opposition = true` (canal `registre`) : l'agent ne l'écrira jamais ;
 * - type de salle et décideur normalisés ; une chaîne de `prospection_chaines_centralisees` → décideur `siege` ;
 * - ids déterministes (UUID v5 de la référence) : relancer l'import n'ajoute rien.
 * Rapport : data/import-salles-report.md.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getClient, insertVersion, select, type DbClient, type Row } from "../lib/db";
import { MISSING_URL, consoleIo, isMain, runMain, type Env, type Io } from "../lib/cli";
import { getParams, type Params } from "../lib/params";
import { isDisposableEmail, isValidEmail, normalizeText } from "../lib/rules/quality";
import { computeScore } from "../lib/rules/score";
import { uuidv5 } from "../lib/uuid";
import { parseCsv } from "./import-leads";

export const TYPES_SALLE = {
  low_cost: "Low-cost",
  milieu_de_gamme: "Milieu de gamme",
  premium: "Premium",
  crossfit: "CrossFit",
  independante: "Indépendante",
} as const;
export type TypeSalle = keyof typeof TYPES_SALLE;

/** « Low-cost », « Milieu de gamme », « CrossFit »… → clé ; null si inconnu. */
export function parseTypeSalle(raw: string): TypeSalle | null {
  const t = normalizeText(raw);
  if (t.includes("crossfit")) return "crossfit";
  if (t.includes("low")) return "low_cost";
  if (t.includes("milieu")) return "milieu_de_gamme";
  if (t.includes("premium")) return "premium";
  if (t.includes("independ")) return "independante";
  return null;
}

/** Le siège décide si le fichier le dit ou si la chaîne est dans la liste des chaînes à achats centralisés. */
export function parseDecideur(raw: string, chaine: string | null, centralisees: string[]): "siege" | "gerant" {
  if (chaine && centralisees.some((c) => normalizeText(c) === normalizeText(chaine))) return "siege";
  return /^\s*si[eè]ge/i.test(raw) ? "siege" : "gerant";
}

/** « CAMILLE FICTIF (Gérant); … » → premier dirigeant { prenom: "Camille", nom: "Fictif", qualite: "Gérant" }. */
export function parseDirigeant(raw: string): { prenom: string; nom: string; qualite: string } | null {
  const first = raw.split(";")[0]?.trim();
  if (!first) return null;
  const m = /^(.*?)\s*(?:\(([^)]*)\))?$/.exec(first);
  const words = (m?.[1] ?? "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const cap = (w: string) => w.toLowerCase().replace(/(^|[-'])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
  return { prenom: cap(words[0]), nom: words.slice(1).map(cap).join(" "), qualite: (m?.[2] ?? "").trim() };
}

export function segmentFor(type: TypeSalle, chaine: string | null, decideur: "siege" | "gerant"): { segment: string; structure: string } {
  if (type === "crossfit") return { segment: "crossfit", structure: chaine ? "franchise" : "independante" };
  if (!chaine) return { segment: "salle_independante", structure: "independante" };
  return decideur === "siege" ? { segment: "chaine", structure: "chaine" } : { segment: "franchise", structure: "franchise" };
}

const SOURCE_RE = /source\s*:\s*(.+)$/i;

export type SalleRecord = { compte: Row; contact: Row; salle: Row };
export type Rejet = { ref: string; nom: string; raison: string };

/** Transforme une ligne du CSV en compte + contact + fiche salle, ou en rejet motivé. */
export function toRecord(r: Record<string, string>, params: Params, now: Date): SalleRecord | Rejet {
  const ref = (r.salle_id ?? "").trim();
  const nom = (r.nom ?? "").trim();
  const email = (r.email ?? "").trim().toLowerCase();
  if (!ref || !nom) return { ref: ref || "?", nom: nom || "?", raison: "référence ou nom manquant" };
  if (!isValidEmail(email)) return { ref, nom, raison: `email invalide : « ${email} »` };
  if (isDisposableEmail(email)) return { ref, nom, raison: `domaine jetable : ${email}` };
  const type = parseTypeSalle(r.type_salle ?? "");
  if (!type) return { ref, nom, raison: `type de salle inconnu : « ${r.type_salle} »` };
  const chaineRaw = (r.chaine ?? "").trim();
  const chaine = chaineRaw && !/^ind[eé]pendante$/i.test(chaineRaw) ? chaineRaw : null;
  const decideur = parseDecideur(r.decideur ?? "", chaine, params.values.prospection_chaines_centralisees);
  const { segment, structure } = segmentFor(type, chaine, decideur);
  const opposition = /^oui$/i.test((r.opposition_prospection ?? "").trim());
  const collecte = /^\d{4}-\d{2}-\d{2}$/.test((r.date_collecte ?? "").trim()) ? r.date_collecte.trim() : null;
  const dirigeant = decideur === "gerant" ? parseDirigeant(r.dirigeant ?? "") : null;
  const compteId = uuidv5(`salle:${ref}`);
  const contactId = uuidv5(`salle-contact:${ref}`);
  const emailSource = SOURCE_RE.exec(r.email_type ?? "")?.[1]?.trim() || (r.source ?? "").trim() || "fichier des salles";
  const sources: Record<string, string> = {
    nom: (r.source ?? "").trim() || "fichier des salles",
    email: emailSource,
    type_salle: "fichier des salles (classement Ciao)",
    decideur: chaine && decideur === "siege" ? "paramètre prospection_chaines_centralisees ou fichier" : "fichier des salles",
  };
  if (r.telephone?.trim()) sources.telephone = (r.source ?? "").trim() || "fichier des salles";
  if (r.dirigeant?.trim()) sources.dirigeant = "registre des entreprises (recherche-entreprises.api.gouv.fr)";
  if (r.siren?.trim()) sources.siren = "registre des entreprises (recherche-entreprises.api.gouv.fr)";
  if (r.id_data_es?.trim()) sources.id_data_es = "Data ES (ministère des Sports)";
  if (r.opposition_prospection?.trim()) sources.opposition = "registre des entreprises (opposition à la prospection)";

  const compte: Row = {
    id: compteId,
    nom,
    segment,
    structure,
    ville: (r.ville ?? "").trim(),
    code_postal: (r.code_postal ?? "").trim(),
    zone: null,
    adherents_estimes: null,
    public_18_34: null,
    mineurs: null,
    point_de_vente: "inconnu",
    exclusivite: null,
    prix_revente: null,
    statut: "nouveau",
    raison_perte: null,
    exclusion: null,
    responsable: null,
    score_profil: 0,
    score_signaux: 0,
    source: "prospection",
    parraine_par: null,
    created_at: now,
    updated_at: now,
    modifie_par: "import:salles",
  };
  const score = computeScore(
    { mineurs: null, exclusivite: null, point_de_vente: "inconnu", public_18_34: null, adherents_estimes: null, segment, nb_commandes: 0, nous_a_ecrit: false, created_at: now, source: "prospection", parraine_par: null },
    params.values.score_poids,
    params.values.score_seuils,
    now,
  );
  compte.score_profil = score?.profil ?? 0;
  compte.score_signaux = score?.signaux ?? 0;

  const contact: Row = {
    id: contactId,
    compte_id: compteId,
    prenom: dirigeant?.prenom ?? "",
    nom: dirigeant?.nom ?? "",
    role: dirigeant ? "gerant" : "autre",
    email,
    telephone: (r.telephone ?? "").trim() || null,
    principal: true,
    opposition,
    opposition_at: opposition ? now : null,
    opposition_canal: opposition ? "registre" : null,
    created_at: now,
  };
  const surface = Number.parseInt((r.surface_m2 ?? "").trim(), 10);
  const salle: Row = {
    compte_id: compteId,
    ref,
    chaine,
    type_salle: type,
    decideur,
    adresse: (r.adresse ?? "").trim() || null,
    telephone: (r.telephone ?? "").trim() || null,
    email,
    site_web: (r.site_web ?? "").trim() || null,
    dirigeant: (r.dirigeant ?? "").trim() || null,
    entreprise: (r.entreprise ?? "").trim() || null,
    siren: (r.siren ?? "").trim() || null,
    id_data_es: (r.id_data_es ?? "").trim() || null,
    surface_m2: Number.isFinite(surface) ? surface : null,
    sources: JSON.stringify(sources),
    collecte_at: collecte,
  };
  return { compte, contact, salle };
}

export type SallesPlan = { aImporter: SalleRecord[]; dejaLa: string[]; rejets: Rejet[] };

/** Sépare les lignes à importer, déjà importées (même référence ou même email) et rejetées. */
export function planSalles(rows: Record<string, string>[], params: Params, now: Date, known: { refs: Set<string>; emails: Set<string> }): SallesPlan {
  const plan: SallesPlan = { aImporter: [], dejaLa: [], rejets: [] };
  const seenEmails = new Set<string>();
  const seenRefs = new Set<string>();
  for (const r of rows) {
    const rec = toRecord(r, params, now);
    if ("raison" in rec) {
      plan.rejets.push(rec);
      continue;
    }
    const ref = String(rec.salle.ref);
    const email = String(rec.salle.email);
    if (known.refs.has(ref) || known.emails.has(email)) {
      plan.dejaLa.push(ref);
      continue;
    }
    if (seenRefs.has(ref) || seenEmails.has(email)) {
      plan.rejets.push({ ref, nom: String(rec.compte.nom), raison: "doublon dans le fichier (même référence ou même email)" });
      continue;
    }
    seenRefs.add(ref);
    seenEmails.add(email);
    plan.aImporter.push(rec);
  }
  return plan;
}

export function renderReport(plan: SallesPlan, fichier: string, now: Date, dryRun: boolean): string {
  const count = <T,>(xs: T[], key: (x: T) => string) => {
    const m = new Map<string, number>();
    for (const x of xs) m.set(key(x), (m.get(key(x)) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `| ${k} | ${n} |`).join("\n");
  };
  const imp = plan.aImporter;
  return [
    `# Import des salles — ${now.toISOString().slice(0, 10)}${dryRun ? " (essai à blanc, rien n'est écrit)" : ""}`,
    "",
    `Fichier : \`${path.basename(fichier)}\``,
    "",
    `- À importer : **${imp.length}**`,
    `- Déjà en base (même référence ou même email) : ${plan.dejaLa.length}`,
    `- Rejetées : ${plan.rejets.length}`,
    `- Contacts en opposition (jamais prospectés) : ${imp.filter((r) => r.contact.opposition === true).length}`,
    `- Décideur siège (un seul email par chaîne) : ${imp.filter((r) => r.salle.decideur === "siege").length}`,
    "",
    "## Par type de salle",
    "",
    "| Type | Salles |",
    "|---|---|",
    count(imp, (r) => TYPES_SALLE[r.salle.type_salle as TypeSalle]),
    "",
    "## Par chaîne",
    "",
    "| Chaîne | Salles |",
    "|---|---|",
    count(imp, (r) => String(r.salle.chaine ?? "Indépendante")),
    "",
    "## Rejets",
    "",
    plan.rejets.length ? ["| Réf. | Nom | Raison |", "|---|---|---|", ...plan.rejets.map((x) => `| ${x.ref} | ${x.nom} | ${x.raison} |`)].join("\n") : "Aucun.",
    "",
  ].join("\n");
}

export type ImportSallesIo = Io & { writeReport?: (content: string) => void };

const REPORT_PATH = path.join(process.cwd(), "data", "import-salles-report.md");

export async function runImportSalles(args: string[], env: Env, io: ImportSallesIo = consoleIo, client?: DbClient): Promise<number> {
  const file = args.find((a) => !a.startsWith("--"));
  const dryRun = args.includes("--dry-run");
  if (!file) {
    io.error("Usage : pnpm db:import-salles <fichier.csv> [--dry-run]");
    return 1;
  }
  if (!dryRun && !client && !env.DATABASE_URL) {
    io.error(MISSING_URL);
    return 1;
  }
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    io.error(`Fichier illisible : ${file}`);
    return 1;
  }
  const rows = parseCsv(text);
  const c = client ?? (env.DATABASE_URL ? getClient(env) : null);
  try {
    const params = await getParams(c);
    const now = new Date();
    const known = { refs: new Set<string>(), emails: new Set<string>() };
    if (c) {
      for (const r of await select<{ ref: string }>(c, "SELECT ref FROM ciao_pro.salles")) known.refs.add(String(r.ref));
      for (const r of await select<{ email: string | null }>(c, "SELECT email FROM ciao_pro.contacts WHERE email IS NOT NULL")) {
        if (r.email) known.emails.add(String(r.email).toLowerCase());
      }
    }
    const plan = planSalles(rows, params, now, known);
    const report = renderReport(plan, file, now, dryRun);
    if (io.writeReport) io.writeReport(report);
    else {
      mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
      writeFileSync(REPORT_PATH, report);
    }
    if (!dryRun && c && plan.aImporter.length) {
      await insertVersion(c, "comptes", plan.aImporter.map((r) => r.compte));
      await insertVersion(c, "contacts", plan.aImporter.map((r) => r.contact));
      await insertVersion(c, "salles", plan.aImporter.map((r) => r.salle));
    }
    io.log(
      `${dryRun ? "Essai à blanc : " : ""}${plan.aImporter.length} salle(s) ${dryRun ? "à importer" : "importée(s)"}, ` +
        `${plan.dejaLa.length} déjà en base, ${plan.rejets.length} rejetée(s). Rapport : data/import-salles-report.md`,
    );
    return 0;
  } catch (e) {
    io.error(`Import interrompu : ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  } finally {
    if (!client) await c?.close();
  }
}

if (isMain(import.meta.url)) runMain(() => runImportSalles(process.argv.slice(2), process.env));
