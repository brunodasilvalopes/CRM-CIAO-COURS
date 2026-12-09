/** Exclusions, calculées AVANT le score : un compte exclu n'a ni score ni brouillon commercial. */
export type Exclusion = "mineurs" | "exclusivite" | "pas_de_point_de_vente";

export type ExclusionInput = {
  mineurs: boolean | null;
  exclusivite: string | null;
  point_de_vente: string | null;
};

export function detectExclusion(c: ExclusionInput): Exclusion | null {
  if (c.mineurs === true) return "mineurs";
  if (c.exclusivite !== null && c.exclusivite.trim() !== "") return "exclusivite";
  if (c.point_de_vente === "aucun") return "pas_de_point_de_vente";
  return null;
}

export const EXCLUSION_LABEL: Record<Exclusion, string> = {
  mineurs: "Public surtout mineur",
  exclusivite: "Exclusivité avec une autre boisson",
  pas_de_point_de_vente: "Pas de point de vente",
};
