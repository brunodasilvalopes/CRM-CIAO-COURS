/**
 * Tarifs des modèles en USD par million de tokens : HYPOTHÈSE (non vérifiée sur la grille officielle, à confirmer
 * avec la clé, prérequis P3). Un modèle inconnu prend le tarif le plus cher de la table : le budget reste prudent.
 */
export type Tarif = { input: number; output: number };

export const TARIFS: Record<string, Tarif> = {
  "claude-haiku-5-5": { input: 1, output: 5 },
  "claude-sonnet-5-5": { input: 3, output: 15 },
  "claude-opus-5-5": { input: 15, output: 75 },
  "gpt-5.4-mini": { input: 0.75, output: 4.5 },
  "gpt-5.4": { input: 2.5, output: 15 },
};

export const TARIFS_HYPOTHESE = true;

const FALLBACK: Tarif = Object.values(TARIFS).reduce((a, b) => (b.output > a.output ? b : a));

/** « anthropic:claude-haiku-5-5 » → « claude-haiku-5-5 ». */
export function modelName(model: string): string {
  const i = model.indexOf(":");
  return i >= 0 ? model.slice(i + 1) : model;
}

export function tarifFor(model: string): Tarif {
  return TARIFS[modelName(model)] ?? FALLBACK;
}

export function costUsd(model: string, tokensIn: number, tokensOut: number): number {
  const t = tarifFor(model);
  return (Math.max(0, tokensIn) * t.input + Math.max(0, tokensOut) * t.output) / 1_000_000;
}

/** Tokens d'entrée estimés : longueur / 4 (arrondi au-dessus), système + message. */
export function estimateInputTokens(...texts: string[]): number {
  return Math.ceil(texts.reduce((n, t) => n + t.length, 0) / 4);
}

/** Coût maximal estimé AVANT l'appel : entrée estimée + plafond de sortie. */
export function estimateMaxCost(model: string, inputTexts: string[], maxOutputTokens: number): number {
  return costUsd(model, estimateInputTokens(...inputTexts), maxOutputTokens);
}
