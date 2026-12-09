import { describe, expect, it } from "vitest";
import { langfuseTraceUrl, mapRun, statsByAgent } from "@/lib/data/agents";

const TRACE = "0af7651916cd43dd8448eb211c80319c";

describe("langfuseTraceUrl", () => {
  it("construit le lien projet/traces quand tout est configuré", () => {
    expect(langfuseTraceUrl(TRACE, { LANGFUSE_BASE_URL: "https://cloud.langfuse.com/", LANGFUSE_PROJECT_ID: "p1" })).toBe(
      `https://cloud.langfuse.com/project/p1/traces/${TRACE}`,
    );
  });
  it.each([
    ["", { LANGFUSE_BASE_URL: "https://x", LANGFUSE_PROJECT_ID: "p" }],
    [TRACE, { LANGFUSE_BASE_URL: "", LANGFUSE_PROJECT_ID: "p" }],
    [TRACE, { LANGFUSE_BASE_URL: "https://x" }],
    [TRACE, { LANGFUSE_BASE_URL: "javascript:alert(1)", LANGFUSE_PROJECT_ID: "p" }],
    ["trace-simulee", { LANGFUSE_BASE_URL: "https://x", LANGFUSE_PROJECT_ID: "p" }],
  ])("pas de lien si une pièce manque ou est invalide (%s)", (t, env) => {
    expect(langfuseTraceUrl(t, env)).toBeNull();
  });
});

describe("mapRun / statsByAgent", () => {
  it("lit titre et latence du payload ; latence absente → null", () => {
    const base = { id: "1", agent: "analyste", type: "reponse_analyste", statut: "envoyee", trace_id: TRACE, created_at: "2026-12-09 10:00:00.000", modele: "m", tokens_in: "100", tokens_out: 20, cout_usd: 0.01 };
    expect(mapRun({ ...base, payload: JSON.stringify({ titre: "Q", duree_ms: 1234 }) })).toMatchObject({ titre: "Q", duree_ms: 1234, tokens_in: 100 });
    expect(mapRun({ ...base, payload: JSON.stringify({ titre: "Q" }) }).duree_ms).toBeNull();
    expect(mapRun({ ...base, payload: "pas du json" }).duree_ms).toBeNull();
  });
  it("cumule runs, coût et tokens par agent", () => {
    const r = (agent: string, cout: number) => mapRun({ id: "x", agent, type: "t", statut: "s", trace_id: "", created_at: null, modele: "", tokens_in: 10, tokens_out: 5, cout_usd: cout, payload: "{}" });
    expect(statsByAgent([r("ops", 0.1), r("ops", 0.2), r("analyste", 0.05)])).toEqual([
      { agent: "analyste", runs: 1, cout_usd: 0.05, tokens: 15 },
      { agent: "ops", runs: 2, cout_usd: expect.closeTo(0.3, 10), tokens: 30 },
    ]);
  });
});
