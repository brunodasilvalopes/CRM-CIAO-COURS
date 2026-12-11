/** Exclusions, calculées AVANT le score : un compte exclu n'a ni score ni brouillon commercial. */
export type Exclusion = "mineurs" | "exclusivite" | "pas_de_point_de_vente";

export type ExclusionInput = {
  mineurs: boolean | null;
  exclusivite: string | null;
  point_de_vente: string | null;
};

/**
 * « aucun contrat d'exclusivité », « non », « pas d'exclusivité »… disent qu'il n'y a PAS d'exclusivité :
 * ces valeurs ne doivent jamais exclure un compte. Renvoie null pour une absence, sinon le texte nettoyé.
 */
export function normalizeExclusivite(v: string | null | undefined): string | null {
  const t = (v ?? "").trim();
  if (!t) return null;
  if (/^(non|aucune?|pas|sans|none|n\/?a|néant|null|rien|-|—)\.?$/i.test(t)) return null;
  if (/(^|\s)(aucune?|pas d[e'’]|sans|ni)\s*(contrat\s+d['’]\s*)?exclusivit/i.test(t)) return null;
  return t;
}

export function detectExclusion(c: ExclusionInput): Exclusion | null {
  if (c.mineurs === true) return "mineurs";
  if (normalizeExclusivite(c.exclusivite) !== null) return "exclusivite";
  if (c.point_de_vente === "aucun") return "pas_de_point_de_vente";
  return null;
}

export const EXCLUSION_LABEL: Record<Exclusion, string> = {
  mineurs: "Public surtout mineur",
  exclusivite: "Exclusivité avec une autre boisson",
  pas_de_point_de_vente: "Pas de point de vente",
};
