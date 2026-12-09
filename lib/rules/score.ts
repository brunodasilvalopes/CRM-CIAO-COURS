/**
 * Score d'un compte : profil /60 + signaux /40 (poids lus dans parametres.score_poids), classe A/B/C
 * (seuils dans parametres.score_seuils). Champ inconnu = 0 point. Compte exclu = pas de score (null).
 */
import type { ParamValues } from "../params";
import { calendarDaysBetween } from "./dates";
import { detectExclusion, type ExclusionInput } from "./exclusions";

export type Poids = ParamValues["score_poids"];
export type Seuils = ParamValues["score_seuils"];
export type Classe = "A" | "B" | "C";

export type ScoreInput = ExclusionInput & {
  public_18_34: boolean | null;
  adherents_estimes: number | null;
  segment: string | null;
  nb_commandes: number;
  /** Le compte nous a écrit (lead entrant rattaché, ou source formulaire/email). */
  nous_a_ecrit: boolean;
  created_at: Date | null;
  source: string | null;
  parraine_par: string | null;
};

export type ScoreDetail = { critere: keyof Poids; label: string; points: number; max: number; groupe: "profil" | "signaux" };
export type Score = { profil: number; signaux: number; total: number; classe: Classe; details: ScoreDetail[] };

const POINTS_DE_VENTE = ["comptoir", "frigo", "distributeur"];
const SEGMENTS_PRIORITAIRES = ["salle_independante", "crossfit"];

export function classify(total: number, seuils: Seuils): Classe {
  if (total >= seuils.A) return "A";
  if (total >= seuils.B) return "B";
  return "C";
}

export function computeScore(c: ScoreInput, poids: Poids, seuils: Seuils, now: Date): Score | null {
  if (detectExclusion(c)) return null;
  const recent = c.created_at !== null && calendarDaysBetween(c.created_at, now) < 7;
  const criteres: [keyof Poids, string, "profil" | "signaux", boolean][] = [
    ["point_de_vente", "Point de vente comptoir, frigo ou distributeur", "profil", POINTS_DE_VENTE.includes(c.point_de_vente ?? "")],
    ["public_18_34", "Public 18–34 ans", "profil", c.public_18_34 === true],
    ["sans_exclusivite", "Pas d'exclusivité", "profil", true], // exclusivité non nulle = compte exclu (plus haut)
    ["plus_300", "Plus de 300 adhérents ou clients/semaine", "profil", (c.adherents_estimes ?? 0) > 300],
    ["segment_prioritaire", "Salle indépendante ou CrossFit", "profil", SEGMENTS_PRIORITAIRES.includes(c.segment ?? "")],
    ["deja_achete", "A déjà commandé", "signaux", c.nb_commandes > 0],
    ["nous_a_ecrit", "Nous a écrit", "signaux", c.nous_a_ecrit],
    ["recent_7j", "Arrivé il y a moins de 7 jours", "signaux", recent],
    ["recommande", "Venu par parrainage", "signaux", c.source === "parrainage" || !!c.parraine_par],
  ];
  const details: ScoreDetail[] = criteres.map(([critere, label, groupe, ok]) => ({
    critere,
    label,
    groupe,
    max: poids[critere],
    points: ok ? poids[critere] : 0,
  }));
  const sum = (g: "profil" | "signaux") => details.filter((d) => d.groupe === g).reduce((s, d) => s + d.points, 0);
  const profil = sum("profil");
  const signaux = sum("signaux");
  const total = profil + signaux;
  return { profil, signaux, total, classe: classify(total, seuils), details };
}
