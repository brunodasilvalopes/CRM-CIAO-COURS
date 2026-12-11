/**
 * Normalisation, en code, des champs extraits par l'IA : elle écrit en clair (« CrossFit », « frigo à l'accueil »),
 * le score attend des valeurs fixées (`crossfit`, `frigo`). Une valeur non reconnue reste inconnue (0 point).
 */
const fold = (v: string) => v.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

export type SegmentKey = "salle_independante" | "crossfit" | "franchise" | "studio" | "chaine" | "distributeur_auto" | "lieu_18_34" | "autre";
export type PointDeVenteKey = "comptoir" | "frigo" | "distributeur" | "aucun";

export function normalizeSegment(v: string | null | undefined): SegmentKey | null {
  if (!v?.trim()) return null;
  const t = fold(v);
  if (/cross\s*-?\s*fit|\bbox\b/.test(t)) return "crossfit";
  if (/distributeur|vending/.test(t)) return "distributeur_auto";
  if (/franchis/.test(t)) return "franchise";
  if (/chaine|reseau|enseigne/.test(t)) return "chaine";
  if (/studio|yoga|pilates|boxing|cycling/.test(t)) return "studio";
  if (/\bbar\b|cave|food\s*truck|etudiant|campus|cafe/.test(t)) return "lieu_18_34";
  if (/salle|gym|fitness|musculation|club/.test(t)) return "salle_independante";
  return null;
}

export function normalizePointDeVente(v: string | null | undefined): PointDeVenteKey | null {
  if (!v?.trim()) return null;
  const t = fold(v);
  if (/^(aucun|aucune|non|pas de point de vente|rien)\b/.test(t)) return "aucun";
  if (/frigo|refrigerat|vitrine refrig/.test(t)) return "frigo";
  if (/distributeur|automate|vending/.test(t)) return "distributeur";
  if (/comptoir|accueil|bar\b|caisse|boutique|snack/.test(t)) return "comptoir";
  return null;
}

/**
 * Public 18–34 ans dit dans le message : tranche d'âge comprise dans 16–35 ans (« 18-30 ans », « 20 à 30 ans »),
 * ou mots explicites (étudiants, jeunes actifs). Sinon null (inconnu, 0 point) — jamais false par défaut.
 */
export function detectPublic1834(message: string): true | null {
  const t = fold(message);
  for (const m of t.matchAll(/\b(\d{2})\s*(?:-|–|a|et)\s*(\d{2})\s*ans\b/g)) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a >= 16 && a <= 25 && b >= 22 && b <= 35 && b > a) return true;
  }
  if (/\b(etudiants?|jeunes actifs|18\s*-\s*34)\b/.test(t)) return true;
  return null;
}
