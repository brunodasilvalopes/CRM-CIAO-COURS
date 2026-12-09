/**
 * Rythme de vente, jours de stock et date de relance d'un compte client.
 *
 * Même formule que la vue ciao_pro.v_rythme (db/schema.sql) :
 *   reference         = CASE WHEN prev IS NULL OR prev.releve_at < l.livree_at THEN l.livree_at ELSE prev.releve_at END
 *   jours_entre       = greatest(jour_paris(cur.releve_at) - jour_paris(reference), 1)   (NULL sans référence)
 *   canettes_par_jour = cur.canettes_vendues / jours_entre
 *   jours_de_stock    = CASE WHEN canettes_par_jour > 0 THEN cur.stock_restant / canettes_par_jour END
 *   date_relance      = jour_paris(cur.releve_at) + floor(jours_de_stock) - delai - securite
 * où cur = dernier relevé, prev = l'avant-dernier, l = dernière livraison. les jours sont des dates
 * calendaires à Paris (x AT TIME ZONE 'Europe/Paris')::date : voir ./dates.ts.
 * En plus de la vue : deux relevés le jour du dernier relevé aux stocks incohérents → « alerte », aucun calcul.
 */
import { addDays, calendarDaysBetween, parisDay } from "./dates";

export type ReleveInput = { releve_at: Date; canettes_vendues: number; stock_restant: number; gout_top: string };
export type StockParams = { delai_livraison_jours: number; securite_jours: number };

export type Rythme =
  | { kind: "sans_releve" }
  | { kind: "sans_reference"; dernier_releve_at: Date }
  | { kind: "alerte"; motif: string; jour: string }
  | {
      kind: "ok";
      dernier_releve_at: Date;
      stock_restant: number;
      gout_top: string;
      jours_entre: number;
      canettes_par_jour: number;
      jours_de_stock: number | null;
      /** Jour YYYY-MM-DD (Paris) ou null si aucune vente. */
      date_relance: string | null;
    };

const byDate = (a: ReleveInput, b: ReleveInput) => a.releve_at.getTime() - b.releve_at.getTime();

/**
 * Deux relevés consécutifs le même jour (Paris) sont cohérents si le stock du second = stock du premier −
 * canettes vendues entre les deux. Sinon, renvoie le jour et un motif lisible.
 * Seul le jour du DERNIER relevé est contrôlé : `releves` est en ajout seul (aucune correction possible),
 * donc une saisie erronée ancienne ne doit pas bloquer le compte en alerte pour toujours ; le premier relevé
 * propre d'un autre jour lève l'alerte (le calcul ne lit que les deux derniers relevés).
 */
export function findIncoherentSameDay(releves: ReleveInput[]): { jour: string; motif: string } | null {
  const sorted = [...releves].sort(byDate);
  if (sorted.length < 2) return null;
  const jour = parisDay(sorted[sorted.length - 1].releve_at);
  for (let i = sorted.length - 1; i >= 1; i--) {
    const a = sorted[i - 1];
    const b = sorted[i];
    if (parisDay(a.releve_at) !== jour) break;
    if (b.stock_restant !== a.stock_restant - b.canettes_vendues) {
      return {
        jour,
        motif: `Relevés incohérents le ${jour} : stock ${a.stock_restant} puis ${b.stock_restant} avec ${b.canettes_vendues} canettes vendues entre les deux.`,
      };
    }
  }
  return null;
}

export function computeRythme(releves: ReleveInput[], derniereLivraison: Date | null, p: StockParams): Rythme {
  if (releves.length === 0) return { kind: "sans_releve" };
  const incoherent = findIncoherentSameDay(releves);
  if (incoherent) return { kind: "alerte", ...incoherent };

  const sorted = [...releves].sort(byDate);
  const cur = sorted[sorted.length - 1];
  const prev = sorted.length > 1 ? sorted[sorted.length - 2] : null;
  const reference =
    prev === null || (derniereLivraison !== null && prev.releve_at.getTime() < derniereLivraison.getTime())
      ? derniereLivraison
      : prev.releve_at;
  if (reference === null) return { kind: "sans_reference", dernier_releve_at: cur.releve_at };

  const jours_entre = Math.max(calendarDaysBetween(reference, cur.releve_at), 1);
  const canettes_par_jour = cur.canettes_vendues / jours_entre;
  const jours_de_stock = canettes_par_jour > 0 ? cur.stock_restant / canettes_par_jour : null;
  const date_relance =
    jours_de_stock === null
      ? null
      : addDays(parisDay(cur.releve_at), Math.floor(jours_de_stock) - p.delai_livraison_jours - p.securite_jours);
  return {
    kind: "ok",
    dernier_releve_at: cur.releve_at,
    stock_restant: cur.stock_restant,
    gout_top: cur.gout_top,
    jours_entre,
    canettes_par_jour,
    jours_de_stock,
    date_relance,
  };
}
