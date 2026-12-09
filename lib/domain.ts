/** Valeurs admises (commentaires du DDL clickhouse/schema.sql) et leurs libellés français. */
export const SEGMENTS = {
  salle_independante: "Salle indépendante",
  crossfit: "CrossFit",
  franchise: "Franchise",
  studio: "Studio",
  chaine: "Chaîne",
  distributeur_auto: "Distributeur automatique",
  lieu_18_34: "Lieu 18–34 ans",
  autre: "Autre",
} as const;

export const POINTS_DE_VENTE = {
  inconnu: "Inconnu",
  comptoir: "Comptoir",
  frigo: "Frigo",
  distributeur: "Distributeur",
  aucun: "Aucun",
} as const;

export const SOURCES = {
  prospection: "Prospection",
  formulaire: "Formulaire",
  email: "Email",
  import_csv: "Import CSV",
  parrainage: "Parrainage",
  salon: "Salon",
} as const;

export const CONTACT_ROLES = { gerant: "Gérant", acheteur: "Acheteur", commercial: "Commercial", coach: "Coach", autre: "Autre" } as const;

export const OFFRES = { grille_pro: "Grille pro", essai: "Essai", parrainage: "Parrainage", prix_public: "Prix public" } as const;

export const GOUTS = {
  pomme_rhubarbe: "Pomme rhubarbe",
  coco_citron_vert: "Coco citron vert",
  kiwi_concombre: "Kiwi concombre",
  peche_blanche: "Pêche blanche",
  abricot_framboise: "Abricot framboise",
  double_litchi: "Double litchi",
} as const;

/** Types d'activité saisis par un humain (changement_statut est écrit par le code). */
export const ACTIVITE_TYPES = { appel: "Appel", email: "Email", visite: "Visite", note: "Note" } as const;

export const LEAD_CATEGORIES = {
  a_classer: "À classer",
  salle: "Salle",
  distributeur_auto: "Distributeur auto",
  autre_pro: "Autre pro",
  particulier: "Particulier",
  spam: "Spam",
} as const;

export function keysOf<T extends Record<string, string>>(o: T): [keyof T & string, ...(keyof T & string)[]] {
  return Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
}

export function label(map: Record<string, string>, key: string | null | undefined): string {
  if (!key) return "—";
  return map[key] ?? key;
}
