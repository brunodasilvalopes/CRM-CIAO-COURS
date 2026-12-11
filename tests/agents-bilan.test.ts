import { describe, expect, it } from "vitest";
import { AGENTS } from "@/lib/agents/catalog";
import { bilanAgents } from "@/lib/data/agents";

describe("bilan des agents (/agents)", () => {
  it("compte propositions, attente, taux de validation, coût et dernier passage", () => {
    const m = bilanAgents([
      { agent: "prospection", statut: "proposee", cout_usd: 0.001, created_at: "2026-12-01T08:00:00Z" },
      { agent: "prospection", statut: "envoyee", cout_usd: 0.002, created_at: "2026-12-03T08:00:00Z" },
      { agent: "prospection", statut: "validee", cout_usd: 0.001, created_at: "2026-12-02T08:00:00Z" },
      { agent: "prospection", statut: "rejetee", cout_usd: 0, created_at: "2026-12-02T09:00:00Z" },
      { agent: "ops", statut: "proposee", cout_usd: 0.0005, created_at: "2026-12-04T08:00:00Z" },
    ]);
    const p = m.get("prospection")!;
    expect(p).toMatchObject({ actions: 4, enAttente: 1, validees: 2, rejetees: 1 });
    expect(p.tauxValidation).toBeCloseTo(2 / 3);
    expect(p.cout_usd).toBeCloseTo(0.004);
    expect(p.dernier?.toISOString()).toBe("2026-12-03T08:00:00.000Z");
    expect(m.get("ops")!.tauxValidation).toBeNull();
    expect(m.has("analyste")).toBe(false);
  });

  it("présente les 4 agents dans l'ordre du parcours client", () => {
    expect(AGENTS.map((a) => a.key)).toEqual(["prospection", "revenue", "ops", "analyste"]);
  });
});
