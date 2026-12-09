import { describe, expect, it } from "vitest";
import { parseParams } from "@/lib/params";
import { detectExclusion } from "@/lib/rules/exclusions";
import { classify, computeScore, type ScoreInput } from "@/lib/rules/score";

const { score_poids: poids, score_seuils: seuils } = parseParams([]).values;
const NOW = new Date("2026-12-09T10:00:00Z");

/** Compte au profil maximal, sans signal. */
function input(over: Partial<ScoreInput> = {}): ScoreInput {
  return {
    mineurs: false,
    exclusivite: null,
    point_de_vente: "frigo",
    public_18_34: true,
    adherents_estimes: 350,
    segment: "crossfit",
    nb_commandes: 0,
    nous_a_ecrit: false,
    created_at: new Date("2026-10-01T10:00:00Z"),
    source: "prospection",
    parraine_par: null,
    ...over,
  };
}

describe("exclusions (avant le score)", () => {
  it("mineurs = true → mineurs", () => {
    expect(detectExclusion({ mineurs: true, exclusivite: "X", point_de_vente: "aucun" })).toBe("mineurs");
  });
  it("exclusivité non nulle → exclusivite", () => {
    expect(detectExclusion({ mineurs: false, exclusivite: "Marque", point_de_vente: "aucun" })).toBe("exclusivite");
  });
  it("exclusivité vide ou blanche = pas d'exclusivité", () => {
    expect(detectExclusion({ mineurs: null, exclusivite: "  ", point_de_vente: "frigo" })).toBeNull();
  });
  it("point_de_vente = aucun → pas_de_point_de_vente", () => {
    expect(detectExclusion({ mineurs: null, exclusivite: null, point_de_vente: "aucun" })).toBe("pas_de_point_de_vente");
  });
  it("point de vente inconnu n'exclut pas", () => {
    expect(detectExclusion({ mineurs: null, exclusivite: null, point_de_vente: "inconnu" })).toBeNull();
  });
});

describe("score", () => {
  it("profil complet = 60, sans signal", () => {
    const s = computeScore(input(), poids, seuils, NOW);
    expect(s).not.toBeNull();
    expect(s!.profil).toBe(60);
    expect(s!.signaux).toBe(0);
    expect(s!.total).toBe(60);
    expect(s!.classe).toBe("B");
  });

  it("tous les signaux = 40 ; total 100 → A", () => {
    const s = computeScore(
      input({ nb_commandes: 2, nous_a_ecrit: true, created_at: new Date("2026-12-05T10:00:00Z"), source: "parrainage" }),
      poids,
      seuils,
      NOW,
    )!;
    expect(s.signaux).toBe(40);
    expect(s.total).toBe(100);
    expect(s.classe).toBe("A");
    expect(s.details.filter((d) => d.points > 0)).toHaveLength(9);
  });

  it("compte exclu → pas de score (null)", () => {
    expect(computeScore(input({ mineurs: true }), poids, seuils, NOW)).toBeNull();
    expect(computeScore(input({ exclusivite: "Concurrent" }), poids, seuils, NOW)).toBeNull();
    expect(computeScore(input({ point_de_vente: "aucun" }), poids, seuils, NOW)).toBeNull();
  });

  it("champ inconnu = 0 point (point de vente inconnu, public null, adhérents null, segment autre)", () => {
    const s = computeScore(
      input({ point_de_vente: "inconnu", public_18_34: null, adherents_estimes: null, segment: "autre" }),
      poids,
      seuils,
      NOW,
    )!;
    expect(s.profil).toBe(10); // reste seulement « pas d'exclusivité »
    for (const c of ["point_de_vente", "public_18_34", "plus_300", "segment_prioritaire"]) {
      expect(s.details.find((d) => d.critere === c)?.points, c).toBe(0);
    }
  });

  it("chaque point de vente comptoir/frigo/distributeur rapporte ses points", () => {
    for (const pdv of ["comptoir", "frigo", "distributeur"]) {
      expect(computeScore(input({ point_de_vente: pdv }), poids, seuils, NOW)!.profil).toBe(60);
    }
  });

  it("plus de 300 : 300 ne compte pas, 301 compte", () => {
    expect(computeScore(input({ adherents_estimes: 300 }), poids, seuils, NOW)!.profil).toBe(50);
    expect(computeScore(input({ adherents_estimes: 301 }), poids, seuils, NOW)!.profil).toBe(60);
  });

  it("segment salle_independante prioritaire, franchise non", () => {
    expect(computeScore(input({ segment: "salle_independante" }), poids, seuils, NOW)!.profil).toBe(60);
    expect(computeScore(input({ segment: "franchise" }), poids, seuils, NOW)!.profil).toBe(55);
  });

  it("arrivé il y a moins de 7 jours (calendaires, Paris) : 6 jours oui, 7 jours non", () => {
    const six = computeScore(input({ created_at: new Date("2026-12-03T10:00:00Z") }), poids, seuils, NOW)!;
    const sept = computeScore(input({ created_at: new Date("2026-12-02T10:00:00Z") }), poids, seuils, NOW)!;
    expect(six.signaux).toBe(10);
    expect(sept.signaux).toBe(0);
  });

  it("parrainage : source parrainage ou parraine_par renseigné", () => {
    expect(computeScore(input({ parraine_par: "0b6f1f3e-3c7a-5d4e-9a51-1f2e3d4c5b6a" }), poids, seuils, NOW)!.signaux).toBe(5);
    expect(computeScore(input({ source: "parrainage" }), poids, seuils, NOW)!.signaux).toBe(5);
  });

  it("date de création absente : pas de point « récent »", () => {
    expect(computeScore(input({ created_at: null }), poids, seuils, NOW)!.signaux).toBe(0);
  });

  it("poids lus dans les paramètres (pas en dur)", () => {
    const s = computeScore(input(), { ...poids, point_de_vente: 30 }, seuils, NOW)!;
    expect(s.profil).toBe(70);
    expect(s.classe).toBe("A");
  });
});

describe("classes A/B/C aux bornes", () => {
  it.each([
    [39, "C"],
    [40, "B"],
    [69, "B"],
    [70, "A"],
    [0, "C"],
    [100, "A"],
  ] as const)("%i → %s", (total, classe) => {
    expect(classify(total, seuils)).toBe(classe);
  });

  it("seuils lus dans les paramètres", () => {
    expect(classify(60, { A: 60, B: 30 })).toBe("A");
    expect(classify(29, { A: 60, B: 30 })).toBe("C");
  });
});
