/**
 * Garde-fous des agents, en code, AVANT ou APRÈS le LLM :
 * - opposition (avant) : tous les contacts d'un compte opposés → aucun appel ;
 * - budgets (avant) : estimation max du run et cumul du jour ;
 * - anti-prix (après) : propre à chaque agent, sur le texte écrit par le LLM (avant remplacement des {{…}}).
 */
export type ContactLike = { opposition: boolean };

/** Vrai si le compte a au moins un contact et qu'ils sont TOUS opposés (comme v_relances : min(opposition) = 1). */
export function allContactsOpposed(contacts: ContactLike[]): boolean {
  return contacts.length > 0 && contacts.every((c) => c.opposition);
}

export type BudgetCheck = { ok: true } | { ok: false; raison: string };

export function checkBudget(b: { estimate: number; runBudget: number; dayBudget: number; spentToday: number }): BudgetCheck {
  if (b.estimate > b.runBudget) {
    return {
      ok: false,
      raison: `Budget par run dépassé : estimation ${b.estimate.toFixed(4)} $ > ${b.runBudget.toFixed(2)} $ (budget_ia_run_usd).`,
    };
  }
  if (b.spentToday + b.estimate > b.dayBudget) {
    return {
      ok: false,
      raison: `Budget du jour dépassé : ${b.spentToday.toFixed(4)} $ déjà dépensés + ${b.estimate.toFixed(4)} $ estimés > ${b.dayBudget.toFixed(2)} $ (budget_ia_jour_usd).`,
    };
  }
  return { ok: true };
}

type Rule = { motif: string; re: RegExp };

/** Bornes « hors lettre » (accents compris), à la place de \b qui ignore é, è… */
const L = "(?<!\\p{L})";
const R = "(?!\\p{L})";
const WORD_NUMBERS = "une?|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|treize|quatorze|quinze|seize|vingt|trente|quarante|cinquante|soixante|cent|mille";
/** Un nombre écrit en chiffres (« 48 », « 2,50 ») ou en lettres (« trois », « quarante-huit », « vingt et un »). */
const NUM = `(?:\\d+(?:[.,]\\d+)?|${L}(?:${WORD_NUMBERS})(?:[-\\s](?:et[-\\s])?(?:${WORD_NUMBERS}))*)`;
const unit = (motif: string, units: string): Rule => ({ motif, re: new RegExp(`${NUM}\\s*(?:${units})${R}`, "iu") });

const PRIX: Rule[] = [
  { motif: "prix (symbole €)", re: /€/ },
  unit("prix (euros)", "euros?|eur|centimes?"),
  { motif: "montant chiffré", re: /\b\d+[.,]\d{1,2}\b/ },
  { motif: "remise en %", re: /\d\s*%|\bpour\s*cent\b/i },
  { motif: "remise", re: /\b(?:remise|réduction|rabais|promo(?:tion)?)\b/i },
];

/**
 * Revenue : ni prix, ni remise, ni délai chiffré (l'offre et les délais viennent de {{OFFRE_PRO}}).
 * Délai : chiffres ou lettres, unités longues ou abrégées (« 48h », « 3 j », « trois jours », « une semaine »).
 */
const REVENUE_RULES: Rule[] = [...PRIX, unit("délai chiffré", "jours?|j|semaines?|mois|heures?|hrs?|h")];

/**
 * Ops : ni prix, ni remise, ni quantité en dur, en chiffres ou en lettres (seul {{QUANTITE}} est permis) ;
 * « 5 jours de stock » est autorisé (c'est une valeur calculée par le code et donnée au LLM).
 */
const OPS_RULES: Rule[] = [...PRIX, unit("quantité écrite en dur", "cartons?|packs?|palettes?|caisses?|canettes?|fardeaux|fardeau|lots?")];

function violations(text: string, rules: Rule[]): string[] {
  return rules.filter((r) => r.re.test(text)).map((r) => r.motif);
}

export function revenueViolations(text: string): string[] {
  return violations(text, REVENUE_RULES);
}

export function opsViolations(text: string): string[] {
  return violations(text, OPS_RULES);
}

/** Prospection : ni prix, ni remise, ni délai chiffré (l'offre vient de {{OFFRE_PRO}}, écrite par le code). */
export function prospectionViolations(text: string): string[] {
  return violations(text, REVENUE_RULES);
}

export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}
