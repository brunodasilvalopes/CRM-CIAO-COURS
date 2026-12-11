import { describe, expect, it } from "vitest";
import { detectPublic1834, normalizePointDeVente, normalizeSegment } from "@/lib/rules/extraction";
import { handleLead } from "@/lib/agents/revenue";
import { clearParamsCache } from "@/lib/params";
import { fakeLlm, LEAD_CROSSFIT, revenueAnswer } from "./helpers/agents";
import { MemoryClient } from "./helpers/memory-client";

describe("normalisation des champs extraits par l'IA", () => {
  it.each([
    ["CrossFit", "crossfit"], ["box de crossfit", "crossfit"], ["Salle indépendante", "salle_independante"],
    ["studio de yoga", "studio"], ["bar étudiant", "lieu_18_34"], ["franchise", "franchise"], ["boulangerie", null], [null, null],
  ])("segment « %s » → %s", (v, k) => expect(normalizeSegment(v)).toBe(k));

  it.each([
    ["frigo à l'accueil", "frigo"], ["un réfrigérateur", "frigo"], ["comptoir", "comptoir"], ["à l'accueil", "comptoir"],
    ["distributeur automatique", "distributeur"], ["aucun", "aucun"], ["on verra", null], [null, null],
  ])("point de vente « %s » → %s", (v, k) => expect(normalizePointDeVente(v)).toBe(k));

  it.each([
    ["adhérents qui ont surtout 18-30 ans", true], ["entre 20 et 30 ans", true], ["beaucoup d'étudiants", true],
    ["un public de 40-60 ans", null], ["350 adhérents", null],
  ])("public « %s » → %s", (m, k) => expect(detectPublic1834(m)).toBe(k));
});

describe("agent revenue : le score utilise les champs normalisés", () => {
  it("« CrossFit », « frigo à l'accueil », « 18-30 ans », 350 adhérents → profil complet, classe A", async () => {
    clearParamsCache();
    const c = new MemoryClient();
    const base = revenueAnswer();
    const { llm } = fakeLlm({ ...base, champs_extraits: { ...base.champs_extraits, segment: "CrossFit", point_de_vente: "frigo à l'accueil", adherents_estimes: 350 } });
    const r = await handleLead({ ...LEAD_CROSSFIT, message: "Box CrossFit, 350 adhérents qui ont surtout 18-30 ans, frigo à l'accueil." }, c, {
      llm, env: { TEAM_USERS_JSON: JSON.stringify([{ email: "commercial@example.com", name: "C", role: "commercial", passwordHash: "x" }]) }, now: () => new Date("2026-12-10T09:00:00Z"),
    });
    expect(r).toMatchObject({ ok: true, outcome: "proposee" });
    expect(c.current("comptes")[0]).toMatchObject({ segment: "crossfit", point_de_vente: "frigo", public_18_34: true, score_profil: 60 });
  });
});

import { ensureOffre } from "@/lib/agents/revenue";
describe("offre pro garantie par le code (agent revenue)", () => {
  it("déjà présente : inchangé", () => {
    expect(ensureOffre("Bonjour,\n\nVoici {{OFFRE_PRO}}.")).toEqual({ corps: "Bonjour,\n\nVoici {{OFFRE_PRO}}.", ajoutee: false });
  });
  it("oubliée : insérée après le premier paragraphe", () => {
    const r = ensureOffre("Bonjour,\n\nMerci pour votre message.\n\nAppelons-nous : {{LIEN_APPEL}}\n\nBien à vous,");
    expect(r.ajoutee).toBe(true);
    expect(r.corps).toBe("Bonjour,\n\nMerci pour votre message.\n\nVoici {{OFFRE_PRO}}.\n\nAppelons-nous : {{LIEN_APPEL}}\n\nBien à vous,");
  });
});

import { fillPlaceholders } from "@/lib/agents/revenue";
describe("offre pro sans doublon", () => {
  it("« notre offre {{OFFRE_PRO}} » → une seule fois « notre offre pro »", () => {
    expect(fillPlaceholders("Nous vous présentons notre offre {{OFFRE_PRO}}.", "notre offre pro : 1 € HT", "")).toBe("Nous vous présentons notre offre pro : 1 € HT.");
    expect(fillPlaceholders("Voici {{OFFRE_PRO}}.", "notre offre pro : 1 € HT", "")).toBe("Voici notre offre pro : 1 € HT.");
    expect(fillPlaceholders("Je vous présente notre offre Ciao Pro : {{OFFRE_PRO}}.", "notre offre pro : 1 € HT", "")).toBe("Je vous présente notre offre pro : 1 € HT.");
  });
});
