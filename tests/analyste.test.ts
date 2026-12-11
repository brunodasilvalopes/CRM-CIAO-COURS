import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { insertVersion } from "@/lib/db";
import { ANALYSTE_MAX_STEPS, askAnalyste, type AnalysteStep } from "@/lib/agents/analyste";
import { analystePost } from "@/lib/agents/http";
import { LLM_MISSING, LlmCallError, type Llm } from "@/lib/agents/llm";
import { clearParamsCache } from "@/lib/params";
import { FakeClient } from "./helpers/fake-client";
import { fakeLlm } from "./helpers/agents";
import { MemoryClient } from "./helpers/memory-client";

const NOW = new Date("2026-12-09T09:00:00Z");
const step = (s: Partial<AnalysteStep>): AnalysteStep => ({ action: "repondre", sql: null, reponse: null, graphique: null, ...s });

/** LLM simulé qui joue une suite d'étapes (la dernière se répète). */
function script(steps: AnalysteStep[], usage?: { tokensIn: number; tokensOut: number; costUsd: number }) {
  let i = 0;
  return fakeLlm(() => steps[Math.min(i++, steps.length - 1)], usage);
}

function readonlyWith(rows: Record<string, unknown>[]) {
  const ro = new FakeClient();
  ro.onQuery = () => rows;
  return ro;
}

const actions = (c: MemoryClient) => c.current("agent_actions");

beforeEach(() => clearParamsCache());

describe("askAnalyste — garde-fous avant le LLM", () => {
  it("sans clé : « IA non configurée », aucune requête, aucune écriture, pas d'exception", async () => {
    const client = new MemoryClient();
    const ro = new FakeClient();
    const r = await askAnalyste({ question: "Quel CA est à risque cette semaine ?" }, { client, readonly: ro, llm: null, now: () => NOW });
    expect(r).toEqual({ ok: false, status: 503, error: LLM_MISSING });
    expect(ro.queries).toHaveLength(0);
    expect(client.inserts).toHaveLength(0);
  });

  it("sans utilisateur lecture seule : 503 explicite, 0 appel", async () => {
    const f = fakeLlm(step({}));
    const r = await askAnalyste({ question: "Combien de comptes ?" }, { client: new MemoryClient(), readonly: null, llm: f.llm, now: () => NOW });
    expect(r).toMatchObject({ ok: false, status: 503 });
    expect(!r.ok && r.error).toMatch(/lecture seule|DATABASE_READONLY_URL/);
    expect(f.calls).toHaveLength(0);
  });

  it.each([{}, { question: "" }, { question: "  " }, { question: 42 }, { question: "x".repeat(1001) }, null])("question invalide %j → 400", async (body) => {
    const f = fakeLlm(step({}));
    const r = await askAnalyste(body, { client: new MemoryClient(), readonly: new FakeClient(), llm: f.llm, now: () => NOW });
    expect(r).toMatchObject({ ok: false, status: 400 });
    // message en français, jamais le texte brut de Zod (testeur J4)
    expect(!r.ok && r.error).toMatch(/^Question (manquante|trop courte|trop longue)/);
    expect(!r.ok && r.error).not.toMatch(/Invalid|expected|received/i);
    expect(f.calls).toHaveLength(0);
  });

  it("budget du jour déjà consommé : 429, 0 appel", async () => {
    const client = new MemoryClient();
    await insertVersion(client, "agent_actions", [
      {
        id: randomUUID(), agent: "revenue", trace_id: "", compte_id: null, lead_id: null, type: "alerte", payload: "{}", statut: "rejetee",
        decide_par: null, created_at: new Date("2026-12-09T07:00:00Z"), decided_at: null, modele: "m", tokens_in: 0, tokens_out: 0, cout_usd: 1.999,
      },
    ]);
    const f = fakeLlm(step({}));
    const r = await askAnalyste({ question: "Combien de comptes ?" }, { client, readonly: new FakeClient(), llm: f.llm, now: () => NOW });
    expect(r).toMatchObject({ ok: false, status: 429 });
    expect(!r.ok && r.error).toMatch(/Budget du jour/);
    expect(f.calls).toHaveLength(0);
  });
});

describe("askAnalyste — boucle d'outils", () => {
  it("SQL puis réponse : tableau = vrai résultat de la requête, SQL gardé (LIMIT 200), run tracé dans agent_actions", async () => {
    const client = new MemoryClient();
    const ro = readonlyWith([
      { nom: "Salle Fictive A", ca: 120.5 },
      { nom: "Salle Fictive B", ca: 80 },
    ]);
    const f = script(
      [
        step({ action: "run_readonly_sql", sql: "SELECT nom, sum(montant_ht) AS ca FROM commandes GROUP BY nom" }),
        step({ action: "repondre", reponse: "Deux comptes portent 200,50 € HT.", graphique: { type: "bar", x: "nom", y: "ca" } }),
      ],
      { tokensIn: 1000, tokensOut: 100, costUsd: 0.004 },
    );
    const r = await askAnalyste({ question: "Quel CA par compte ?" }, { client, readonly: ro, llm: f.llm, now: () => NOW, user: "direction@example.com" });
    expect(r).toMatchObject({
      ok: true,
      reponse: "Deux comptes portent 200,50 € HT.",
      tableau: { colonnes: ["nom", "ca"], lignes: [["Salle Fictive A", 120.5], ["Salle Fictive B", 80]] },
      graphique: { type: "bar", x: "nom", y: "ca" },
      etapes: 2,
      incomplet: false,
    });
    expect(r.ok && r.requetes).toEqual(["SELECT nom, sum(montant_ht) AS ca FROM commandes GROUP BY nom LIMIT 200"]);
    expect(ro.queries[0].query).toMatch(/LIMIT 200$/);
    // le résultat de la requête est renvoyé au modèle à l'étape suivante
    expect(f.calls[1].prompt).toContain("Salle Fictive A");
    expect(f.calls[0].model).toBe("openai:gpt-5.4");
    const a = actions(client);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ agent: "analyste", type: "reponse_analyste", statut: "envoyee", trace_id: "trace-simulee", tokens_in: 2000, tokens_out: 200 });
    expect(Number(a[0].cout_usd)).toBeCloseTo(0.008, 6);
    const payload = JSON.parse(String(a[0].payload));
    expect(payload).toMatchObject({ question: "Quel CA par compte ?", demande_par: "direction@example.com", etapes: 2 });
    expect(typeof payload.duree_ms).toBe("number");
  });

  it("une requête refusée n'est jamais exécutée : la raison revient au modèle, qui corrige", async () => {
    const ro = readonlyWith([{ n: 3 }]);
    const f = script([
      step({ action: "run_readonly_sql", sql: "SELECT count() AS n FROM ciao_pro.contacts" }),
      step({ action: "run_readonly_sql", sql: "SELECT count() AS n FROM v_comptes" }),
      step({ action: "repondre", reponse: "Il y a 3 comptes." }),
    ]);
    const r = await askAnalyste({ question: "Combien de comptes ?" }, { client: new MemoryClient(), readonly: ro, llm: f.llm, now: () => NOW });
    expect(ro.queries).toHaveLength(1);
    expect(ro.queries[0].query).toContain("v_comptes");
    expect(f.calls[1].prompt).toMatch(/refusée[\s\S]*contacts/);
    expect(r.ok && r.requetes).toEqual(["SELECT count() AS n FROM v_comptes LIMIT 200"]);
  });

  it("describe_schema renvoie le schéma des objets autorisés au modèle", async () => {
    const f = script([step({ action: "describe_schema" }), step({ action: "repondre", reponse: "Voici." })]);
    await askAnalyste({ question: "Quelles tables ?" }, { client: new MemoryClient(), readonly: new FakeClient(), llm: f.llm, now: () => NOW });
    expect(f.calls[1].prompt).toContain("v_kpi_semaine");
    expect(f.calls[1].prompt).toContain("taux_deuxieme_commande");
  });

  it(`au plus ${8} étapes, puis réponse honnête « pas pu conclure »`, async () => {
    expect(ANALYSTE_MAX_STEPS).toBe(8);
    const f = script([step({ action: "describe_schema" })], { tokensIn: 10, tokensOut: 10, costUsd: 0 });
    const r = await askAnalyste({ question: "Boucle ?" }, { client: new MemoryClient(), readonly: new FakeClient(), llm: f.llm, now: () => NOW });
    expect(f.calls).toHaveLength(8);
    expect(r).toMatchObject({ ok: true, incomplet: true, etapes: 8 });
    expect(r.ok && r.reponse).toMatch(/pas pu conclure/i);
  });

  it("le budget par run arrête la boucle en cours de route (coût réel cumulé + estimation)", async () => {
    const f = script([step({ action: "describe_schema" })], { tokensIn: 1000, tokensOut: 100, costUsd: 0.045 });
    const client = new MemoryClient();
    const r = await askAnalyste({ question: "Boucle chère ?" }, { client, readonly: new FakeClient(), llm: f.llm, now: () => NOW });
    expect(f.calls).toHaveLength(2);
    expect(r).toMatchObject({ ok: true, incomplet: true });
    expect(r.ok && r.reponse).toMatch(/budget/i);
    expect(Number(actions(client)[0].cout_usd)).toBeCloseTo(0.09, 6);
  });

  it("graphique sur une colonne absente ou non numérique → pas de graphique", async () => {
    const ro = readonlyWith([{ nom: "A", ville: "Lille" }]);
    const f = script([
      step({ action: "run_readonly_sql", sql: "SELECT nom, ville FROM v_comptes" }),
      step({ action: "repondre", reponse: "Un compte.", graphique: { type: "bar", x: "nom", y: "ville" } }),
    ]);
    const r = await askAnalyste({ question: "Comptes ?" }, { client: new MemoryClient(), readonly: ro, llm: f.llm, now: () => NOW });
    expect(r.ok && r.graphique).toBeNull();
    const f2 = script([
      step({ action: "run_readonly_sql", sql: "SELECT nom, ville FROM v_comptes" }),
      step({ action: "repondre", reponse: "Un compte.", graphique: { type: "bar", x: "nom", y: "inexistante" } }),
    ]);
    const r2 = await askAnalyste({ question: "Comptes ?" }, { client: new MemoryClient(), readonly: readonlyWith([{ nom: "A", ville: "Lille" }]), llm: f2.llm, now: () => NOW });
    expect(r2.ok && r2.graphique).toBeNull();
  });

  it("réponse vide du modèle : renvoyée comme erreur au modèle, pas affichée", async () => {
    const f = script([
      step({ action: "run_readonly_sql", sql: "SELECT nom FROM v_comptes" }),
      step({ action: "repondre", reponse: "  " }),
      step({ action: "repondre", reponse: "Réponse." }),
    ]);
    const r = await askAnalyste({ question: "Q ?" }, { client: new MemoryClient(), readonly: new FakeClient(), llm: f.llm, now: () => NOW });
    expect(r).toMatchObject({ ok: true, reponse: "Réponse.", etapes: 3 });
  });

  it("réponse avant toute requête : refusée en code, le modèle doit d'abord interroger la base", async () => {
    const f = script([
      step({ action: "repondre", reponse: "Je peux maintenant vous donner le montant." }),
      step({ action: "run_readonly_sql", sql: "SELECT nom FROM v_comptes" }),
      step({ action: "repondre", reponse: "Aucun compte à risque." }),
    ]);
    const r = await askAnalyste({ question: "Q ?" }, { client: new MemoryClient(), readonly: new FakeClient(), llm: f.llm, now: () => NOW });
    expect(r).toMatchObject({ ok: true, reponse: "Aucun compte à risque.", etapes: 3 });
    expect(f.calls[1].prompt).toContain("refusé : tu n'as exécuté aucune requête");
  });

  it("échec de l'appel LLM : statut erreur avec coût et trace, 502 sans exception", async () => {
    const client = new MemoryClient();
    const llm: Llm = async () => {
      throw new LlmCallError("panne simulée", "trace-x", { tokensIn: 500, tokensOut: 0, costUsd: 0.0015 });
    };
    const r = await askAnalyste({ question: "Q ?" }, { client, readonly: new FakeClient(), llm, now: () => NOW });
    expect(r).toMatchObject({ ok: false, status: 502 });
    expect(actions(client)[0]).toMatchObject({ agent: "analyste", type: "reponse_analyste", statut: "erreur", trace_id: "trace-x", tokens_in: 500, cout_usd: 0.0015 });
  });
});

describe("POST /api/analyste", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("sans session → 401, sans lire le corps ni appeler le LLM", async () => {
    const f = fakeLlm(step({}));
    const req = new Request("http://x/api/analyste", { method: "POST", body: JSON.stringify({ question: "Q ?" }) });
    const res = await analystePost(req, null, { client: new MemoryClient(), readonly: new FakeClient(), llm: f.llm });
    expect(res.status).toBe(401);
    expect(f.calls).toHaveLength(0);
  });

  it("le vrai fichier de route renvoie 401 sans session", async () => {
    vi.doMock("@/lib/auth", () => ({ auth: async () => null }));
    const { POST } = await import("@/app/api/analyste/route");
    const res = await POST(new Request("http://x/api/analyste", { method: "POST", body: JSON.stringify({ question: "Q ?" }) }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ ok: false, error: "Connexion requise." });
    vi.doUnmock("@/lib/auth");
  });

  it("avec session mais sans clé ni base : 503 JSON, jamais de 500", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", ""); vi.stubEnv("OPENAI_API_KEY", "");
    const req = new Request("http://x/api/analyste", { method: "POST", body: JSON.stringify({ question: "Q ?" }) });
    const res = await analystePost(req, { user: { role: "direction", email: "d@example.com" } }, { client: null, readonly: null });
    expect(res.status).toBe(503);
  });

  it("corps JSON invalide → 400", async () => {
    const req = new Request("http://x/api/analyste", { method: "POST", body: "{" });
    const res = await analystePost(req, { user: { role: "ops" } }, { client: new MemoryClient(), readonly: new FakeClient(), llm: null });
    expect(res.status).toBe(400);
  });
});
