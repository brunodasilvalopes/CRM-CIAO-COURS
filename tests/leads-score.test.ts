import { describe, expect, it } from "vitest";
import { scoreLeads, type CompteListItem, type LeadItem } from "@/lib/data/read";

const lead = (id: string, compte_id: string | null, en_attente: boolean, recu: string): LeadItem => ({
  id, recu_at: new Date(recu), canal: "formulaire", expediteur_email: null, expediteur_nom: id, contenu: "", categorie: "salle",
  compte_id, responsable: null, premiere_reponse_at: en_attente ? null : new Date(recu), delai_min: 0, en_attente,
});
const compte = (id: string, total: number | null): CompteListItem =>
  ({ id, nom: id, exclusion_calculee: total === null ? "mineurs" : null,
     score: total === null ? null : { profil: 0, signaux: 0, total, classe: total >= 70 ? "A" : total >= 40 ? "B" : "C", details: [] } }) as unknown as CompteListItem;

describe("score des leads (/leads)", () => {
  it("rattache le score du compte, met en tête les leads en attente du meilleur score", () => {
    const out = scoreLeads(
      [
        lead("repondu-A", "c1", false, "2026-12-10T08:00:00Z"),
        lead("attente-C", "c3", true, "2026-12-10T07:00:00Z"),
        lead("attente-A", "c1", true, "2026-12-10T09:00:00Z"),
        lead("attente-sans-compte", null, true, "2026-12-10T06:00:00Z"),
        lead("attente-exclu", "c4", true, "2026-12-10T05:00:00Z"),
        { ...lead("spam", null, true, "2026-12-10T04:00:00Z"), categorie: "spam" },
      ],
      [compte("c1", 85), compte("c3", 20), compte("c4", null)],
    );
    expect(out.map((l) => l.id)).toEqual(["attente-A", "attente-C", "attente-exclu", "attente-sans-compte", "repondu-A", "spam"]);
    expect(out[0]).toMatchObject({ rattache: true, score: { total: 85, classe: "A" } });
    expect(out.find((l) => l.id === "attente-exclu")).toMatchObject({ rattache: true, score: null, exclusion: "mineurs" });
    expect(out.find((l) => l.id === "attente-sans-compte")).toMatchObject({ rattache: false, score: null });
  });
});
