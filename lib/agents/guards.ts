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

const PRIX: Rule[] = [
  { motif: "prix (symbole €)", re: /€/ },
  { motif: "prix (euros)", re: /\d\s*(?:euros?|eur)\b/i },
  { motif: "montant chiffré", re: /\b\d+[.,]\d{1,2}\b/ },
  { motif: "remise en %", re: /\d\s*%|\bpour\s*cent\b/i },
  { motif: "remise", re: /\b(?:remise|réduction|rabais|promo(?:tion)?)\b/i },
];

/** Revenue : ni prix, ni remise, ni délai chiffré (l'offre et les délais viennent de {{OFFRE_PRO}}). */
const REVENUE_RULES: Rule[] = [...PRIX, { motif: "délai chiffré", re: /\b\d+\s*(?:jours?|semaines?|heures?|j)\b/i }];

/**
 * Ops : ni prix, ni remise, ni quantité en dur (seul {{QUANTITE}} est permis) ; « 5 jours de stock » est autorisé
 * (c'est une valeur calculée par le code et donnée au LLM).
 */
const OPS_RULES: Rule[] = [...PRIX, { motif: "quantité écrite en dur", re: /\b\d+\s*cartons?\b/i }];

function violations(text: string, rules: Rule[]): string[] {
  return rules.filter((r) => r.re.test(text)).map((r) => r.motif);
}

export function revenueViolations(text: string): string[] {
  return violations(text, REVENUE_RULES);
}

export function opsViolations(text: string): string[] {
  return violations(text, OPS_RULES);
}

export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}
