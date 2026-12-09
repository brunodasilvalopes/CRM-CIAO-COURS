/**
 * Lignes lues en base → objets typés. Le client Postgres renvoie les timestamptz en Date, les nombres en number
 * (lib/db.ts), les dates calendaires en texte YYYY-MM-DD ; les faux clients des tests renvoient parfois du texte :
 * tout passe par ici.
 */
import type { Row } from "../db";
import { toDate } from "../rules/dates";
import type { ScoreInput } from "../rules/score";

export const str = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
export const strOrNull = (v: unknown): string | null => (v === null || v === undefined || v === "" ? null : String(v));
export const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
export const numOrNull = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
export const boolOrNull = (v: unknown): boolean | null =>
  v === null || v === undefined ? null : v === true || v === 1 || v === "1" || v === "true";

export type CompteRow = {
  id: string;
  nom: string;
  segment: string;
  structure: string;
  ville: string;
  code_postal: string;
  adherents_estimes: number | null;
  public_18_34: boolean | null;
  mineurs: boolean | null;
  point_de_vente: string;
  exclusivite: string | null;
  statut: string;
  raison_perte: string | null;
  exclusion: string | null;
  responsable: string | null;
  source: string;
  parraine_par: string | null;
  created_at: Date | null;
  updated_at: Date | null;
};

export function mapCompte(r: Row): CompteRow {
  return {
    id: str(r.id),
    nom: str(r.nom),
    segment: str(r.segment),
    structure: str(r.structure),
    ville: str(r.ville),
    code_postal: str(r.code_postal),
    adherents_estimes: numOrNull(r.adherents_estimes),
    public_18_34: boolOrNull(r.public_18_34),
    mineurs: boolOrNull(r.mineurs),
    point_de_vente: str(r.point_de_vente),
    exclusivite: strOrNull(r.exclusivite),
    statut: str(r.statut),
    raison_perte: strOrNull(r.raison_perte),
    exclusion: strOrNull(r.exclusion),
    responsable: strOrNull(r.responsable),
    source: str(r.source),
    parraine_par: strOrNull(r.parraine_par),
    created_at: toDate(r.created_at),
    updated_at: toDate(r.updated_at),
  };
}

const WRITTEN_SOURCES = ["formulaire", "email"];

export function scoreInput(c: CompteRow, nbCommandes: number, nbLeads: number): ScoreInput {
  return {
    mineurs: c.mineurs,
    exclusivite: c.exclusivite,
    point_de_vente: c.point_de_vente,
    public_18_34: c.public_18_34,
    adherents_estimes: c.adherents_estimes,
    segment: c.segment,
    nb_commandes: nbCommandes,
    nous_a_ecrit: nbLeads > 0 || WRITTEN_SOURCES.includes(c.source),
    created_at: c.created_at,
    source: c.source,
    parraine_par: c.parraine_par,
  };
}

export type ContactRow = {
  id: string;
  prenom: string;
  nom: string;
  role: string;
  email: string | null;
  telephone: string | null;
  principal: boolean;
  opposition: boolean;
};

export function mapContact(r: Row): ContactRow {
  return {
    id: str(r.id),
    prenom: str(r.prenom),
    nom: str(r.nom),
    role: str(r.role),
    email: strOrNull(r.email),
    telephone: strOrNull(r.telephone),
    principal: boolOrNull(r.principal) === true,
    opposition: boolOrNull(r.opposition) === true,
  };
}

export type CommandeRow = {
  id: string;
  compte_id: string;
  commande_at: Date;
  cartons: number;
  canettes: number;
  montant_ht: number;
  offre: string;
  livree_at: Date | null;
};

export function mapCommande(r: Row): CommandeRow | null {
  const at = toDate(r.commande_at);
  if (!at) return null;
  return {
    id: str(r.id),
    compte_id: str(r.compte_id),
    commande_at: at,
    cartons: num(r.cartons),
    canettes: num(r.canettes),
    montant_ht: num(r.montant_ht),
    offre: str(r.offre),
    livree_at: toDate(r.livree_at),
  };
}

export type ReleveRow = {
  id: string;
  compte_id: string;
  releve_at: Date;
  canettes_vendues: number;
  stock_restant: number;
  gout_top: string;
  saisi_par: string;
};

export function mapReleve(r: Row): ReleveRow | null {
  const at = toDate(r.releve_at);
  if (!at) return null;
  return {
    id: str(r.id),
    compte_id: str(r.compte_id),
    releve_at: at,
    canettes_vendues: num(r.canettes_vendues),
    stock_restant: num(r.stock_restant),
    gout_top: str(r.gout_top),
    saisi_par: str(r.saisi_par),
  };
}

export type ActiviteRow = {
  id: string;
  compte_id: string;
  at: Date;
  type: string;
  resultat: string;
  prochaine_action: string | null;
  prochaine_at: Date | null;
  auteur: string;
};

export function mapActivite(r: Row): ActiviteRow | null {
  const at = toDate(r.at);
  if (!at) return null;
  return {
    id: str(r.id),
    compte_id: str(r.compte_id),
    at,
    type: str(r.type),
    resultat: str(r.resultat),
    prochaine_action: strOrNull(r.prochaine_action),
    prochaine_at: toDate(r.prochaine_at),
    auteur: str(r.auteur),
  };
}

export function compact<T>(xs: (T | null)[]): T[] {
  return xs.filter((x): x is T => x !== null);
}
