import { describe, expect, it } from "vitest";
import { detectExclusion, normalizeExclusivite } from "@/lib/rules/exclusions";

describe("exclusivité niée", () => {
  it.each(["aucun contrat d'exclusivité", "Aucune exclusivité", "non", "pas d'exclusivité boisson", "sans exclusivité", "—"])("« %s » → pas d'exclusivité", (v) => {
    expect(normalizeExclusivite(v)).toBeNull();
    expect(detectExclusion({ mineurs: false, exclusivite: v, point_de_vente: "frigo" })).toBeNull();
  });
  it.each(["Red Bull", "non précisée", "contrat d'exclusivité avec Monster", "exclusivité Coca-Cola jusqu'en 2027"])("« %s » → exclusivité", (v) => {
    expect(normalizeExclusivite(v)).toBe(v);
    expect(detectExclusion({ mineurs: false, exclusivite: v, point_de_vente: "frigo" })).toBe("exclusivite");
  });
});
