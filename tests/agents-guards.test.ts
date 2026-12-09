import { describe, expect, it } from "vitest";
import { allContactsOpposed, checkBudget, opsViolations, revenueViolations } from "@/lib/agents/guards";
import { costUsd, estimateMaxCost, tarifFor } from "@/lib/agents/pricing";

describe("garde anti-prix", () => {
  it.each(["2,50 € la canette", "1.20 euros", "livré en 3 jours", "sous 2 semaines", "10 % de remise", "une petite remise"])("revenue refuse « %s »", (t) => {
    expect(revenueViolations(t)).not.toEqual([]);
  });
  it.each(["Un appel de 10 minutes ?", "Merci pour votre message, voici {{OFFRE_PRO}}.", "Bonjour Alex"])("revenue accepte « %s »", (t) => {
    expect(revenueViolations(t)).toEqual([]);
  });
  it("ops : « 5 jours de stock » accepté, « 3 cartons » refusé, {{QUANTITE}} cartons accepté", () => {
    expect(opsViolations("il vous reste environ 5 jours de stock")).toEqual([]);
    expect(opsViolations("On vous remet {{QUANTITE}} cartons ?")).toEqual([]);
    expect(opsViolations("On vous remet 3 cartons ?")).toEqual(["quantité écrite en dur"]);
    expect(opsViolations("à 1,00 € HT")).not.toEqual([]);
  });
});

describe("garde anti-prix — formes courantes (retour testeur J3)", () => {
  it.each([
    "Livraison sous 48h.",
    "livré en 48 h",
    "livraison en 72h chrono",
    "livré en 24 hrs",
    "sous 1 mois",
    "deux euros la canette",
    "cinquante centimes de moins",
    "un euro la canette",
    "livré en trois jours",
    "sous quarante-huit heures",
    "sous une semaine",
    "en deux semaines",
  ])("revenue refuse « %s »", (t) => {
    expect(revenueViolations(t)).not.toEqual([]);
  });
  it.each(["Un appel de 10 minutes ?", "Un appel de dix minutes cette semaine ?", "Merci pour vos deux messages.", "Bonne journée !"])(
    "revenue accepte « %s »",
    (t) => {
      expect(revenueViolations(t)).toEqual([]);
    },
  );
  it.each(["On vous remet trois cartons ?", "on peut vous livrer 12 packs", "une palette ?", "deux caisses de pêche", "24 canettes de plus", "deux euros"])(
    "ops refuse « %s »",
    (t) => {
      expect(opsViolations(t)).not.toEqual([]);
    },
  );
  it.each(["il vous reste environ 5 jours de stock", "il vous reste deux jours de stock", "On vous remet {{QUANTITE}} cartons ?", "Un appel rapide de 5 minutes ?", "vos canettes partent bien"])(
    "ops accepte « %s »",
    (t) => {
      expect(opsViolations(t)).toEqual([]);
    },
  );
});

describe("opposition et budget", () => {
  it("allContactsOpposed : aucun contact = pas d'opposition ; tous opposés = oui", () => {
    expect(allContactsOpposed([])).toBe(false);
    expect(allContactsOpposed([{ opposition: true }, { opposition: false }])).toBe(false);
    expect(allContactsOpposed([{ opposition: true }, { opposition: true }])).toBe(true);
  });
  it("checkBudget : run puis jour, bornes", () => {
    expect(checkBudget({ estimate: 0.1, runBudget: 0.1, dayBudget: 2, spentToday: 1.9 })).toEqual({ ok: true });
    expect(checkBudget({ estimate: 0.1001, runBudget: 0.1, dayBudget: 2, spentToday: 0 }).ok).toBe(false);
    expect(checkBudget({ estimate: 0.05, runBudget: 0.1, dayBudget: 2, spentToday: 1.96 }).ok).toBe(false);
  });
  it("tarifs : estimation = entrée/4 + plafond de sortie ; modèle inconnu = tarif le plus cher", () => {
    expect(costUsd("anthropic:claude-haiku-5-5", 1_000_000, 0)).toBe(1);
    expect(estimateMaxCost("anthropic:claude-haiku-5-5", ["x".repeat(4000)], 1000)).toBeCloseTo((1000 * 1 + 1000 * 5) / 1e6);
    expect(tarifFor("anthropic:modele-inconnu").output).toBe(75);
  });
});
