/**
 * Qualité à l'entrée (leads du formulaire, emails collés, import CSV) : format d'email, domaines jetables,
 * dédoublonnage (email puis nom + ville normalisés), champs obligatoires (source, responsable, date).
 */

/** Domaines d'adresses jetables refusés (domaine exact ou sous-domaine). */
export const DISPOSABLE_DOMAINS = [
  "yopmail.com", "yopmail.fr", "yopmail.net",
  "trashmail.com", "trashmail.fr", "trashmail.net",
  "10minutemail.com", "10minutemail.net",
  "jetable.org", "jetable.com",
  "mailinator.com", "mailinator.net",
  "guerrillamail.com", "guerrillamail.net", "guerrillamail.org", "sharklasers.com",
  "temp-mail.org", "tempmail.com", "getnada.com", "maildrop.cc", "dispostable.com", "throwawaymail.com",
] as const;

const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i;

export function isValidEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const e = email.trim();
  if (e.length > 254 || e.includes("..")) return false;
  return EMAIL_RE.test(e);
}

export function emailDomain(email: string | null | undefined): string | null {
  if (!email) return null;
  const e = email.trim().toLowerCase();
  const at = e.lastIndexOf("@");
  if (at <= 0 || at === e.length - 1 || e.indexOf("@") !== at) return null;
  return e.slice(at + 1);
}

export function isDisposableEmail(email: string | null | undefined): boolean {
  const d = emailDomain(email);
  if (!d) return false;
  return DISPOSABLE_DOMAINS.some((x) => d === x || d.endsWith(`.${x}`));
}

/** Minuscules, sans accents, ponctuation remplacée par des espaces, espaces simples. */
export function normalizeText(s: string | null | undefined): string {
  return (s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Clé de dédoublonnage : email valide d'abord, sinon nom + ville normalisés ; null si rien d'exploitable. */
export function dedupeKey(lead: { email?: string | null; nom?: string | null; ville?: string | null }): string | null {
  if (isValidEmail(lead.email)) return `email:${lead.email!.trim().toLowerCase()}`;
  const nom = normalizeText(lead.nom);
  const ville = normalizeText(lead.ville);
  if (!nom || !ville) return null;
  return `nomville:${nom}|${ville}`;
}

/**
 * Préfixes de code postal des grandes villes françaises. « Ville incohérente » = ville connue de cette
 * table dont le code postal ne commence pas par l'un de ses préfixes, ou code postal mal formé
 * (décision notée dans DECISIONS.md). Une ville absente de la table n'est pas jugée.
 */
const CITY_POSTAL_PREFIXES: Record<string, string[]> = {
  paris: ["75"], lyon: ["69"], marseille: ["13"], lille: ["59"], bordeaux: ["33"], toulouse: ["31"],
  nantes: ["44"], nice: ["06"], strasbourg: ["67"], montpellier: ["34"], rennes: ["35"], grenoble: ["38"],
  "saint etienne": ["42"], toulon: ["83"], reims: ["51"], "le havre": ["76"], rouen: ["76"], dijon: ["21"],
  angers: ["49"], nimes: ["30"], "clermont ferrand": ["63"], "aix en provence": ["13"], brest: ["29"],
  tours: ["37"], amiens: ["80"], limoges: ["87"], metz: ["57"], nancy: ["54"], perpignan: ["66"],
  besancon: ["25"], orleans: ["45"], caen: ["14"], mulhouse: ["68"], annecy: ["74"], ajaccio: ["20"],
  bastia: ["20"],
};

export function isCityIncoherent(ville: string | null | undefined, codePostal: string | null | undefined): boolean {
  const v = normalizeText(ville);
  if (!v) return false;
  const prefixes = CITY_POSTAL_PREFIXES[v];
  if (!prefixes) return false;
  const cp = (codePostal ?? "").trim();
  if (!/^\d{5}$/.test(cp)) return true;
  return !prefixes.some((p) => cp.startsWith(p));
}

/** Date ISO (AAAA-MM-JJ…) ou française (JJ/MM/AAAA) ; null si illisible ou impossible (31/02). */
export function parseLeadDate(s: string | null | undefined): Date | null {
  const t = (s ?? "").trim();
  let y: number, m: number, d: number;
  let rest = "";
  const iso = /^(\d{4})-(\d{2})-(\d{2})(.*)$/.exec(t);
  const fr = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(t);
  if (iso) [y, m, d, rest] = [Number(iso[1]), Number(iso[2]), Number(iso[3]), iso[4]];
  else if (fr) [y, m, d] = [Number(fr[3]), Number(fr[2]), Number(fr[1])];
  else return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  if (rest) {
    const full = new Date(t);
    return Number.isNaN(full.getTime()) ? null : full;
  }
  return date;
}

export type QualityIssue =
  | "email_jetable"
  | "email_invalide"
  | "source_vide"
  | "responsable_vide"
  | "date_vide"
  | "date_invalide";

/** Contrôle d'un lead : jetable → rejeté ; le reste est signalé pour correction humaine. */
export function checkLeadQuality(lead: {
  email?: string | null;
  source?: string | null;
  responsable?: string | null;
  date?: string | null;
}): { rejected: boolean; issues: QualityIssue[] } {
  if (isValidEmail(lead.email) && isDisposableEmail(lead.email)) return { rejected: true, issues: ["email_jetable"] };
  const issues: QualityIssue[] = [];
  if (!isValidEmail(lead.email)) issues.push("email_invalide");
  if (!lead.source?.trim()) issues.push("source_vide");
  if (!lead.responsable?.trim()) issues.push("responsable_vide");
  if (!lead.date?.trim()) issues.push("date_vide");
  else if (!parseLeadDate(lead.date)) issues.push("date_invalide");
  return { rejected: false, issues };
}
