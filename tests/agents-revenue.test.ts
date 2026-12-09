import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { insertVersion } from "@/lib/clickhouse";
import { fillPlaceholders, handleLead, offreProText, pickCommercial } from "@/lib/agents/revenue";
import { clearParamsCache, parseParams } from "@/lib/params";
import { MemoryClient } from "./helpers/memory-client";
import { fakeLlm, LEAD_CROSSFIT, revenueAnswer } from "./helpers/agents";

const NOW = new Date("2026-12-09T09:00:00Z");
const deps = (llm: ReturnType<typeof fakeLlm>["llm"] | null) => ({ llm, now: () => NOW, env: {} });

function compte(id: string, over: Record<string, unknown> = {}) {
  return {
    id, nom: "Salle Fictive", segment: "salle_independante", structure: "independante", ville: "Lyon", code_postal: "69001",
    zone: "", adherents_estimes: 500, public_18_34: true, mineurs: null, point_de_vente: "comptoir", exclusivite: null,
    prix_revente: null, statut: "qualifie", raison_perte: null, exclusion: null, responsable: null, score_profil: 0,
    score_signaux: 0, source: "prospection", parraine_par: null, created_at: NOW, updated_at: NOW, modifie_par: "test", ...over,
  };
}
function contact(compteId: string, email: string, opposition: boolean) {
  return {
    id: randomUUID(), compte_id: compteId, prenom: "Sam", nom: "", role: "gerant", email, telephone: null, principal: true,
    opposition, opposition_at: null, opposition_canal: null, created_at: NOW,
  };
}
const actions = (c: MemoryClient) => c.current("agent_actions");

beforeEach(() => clearParamsCache());

describe("agent revenue — séquence code → LLM → code", () => {
  it("lead CrossFit : 1 appel, compte + contact créés, action email_reponse en `proposee`, offre insérée par le code", async () => {
    const c = new MemoryClient();
    const { llm, calls } = fakeLlm(revenueAnswer());
    const r = await handleLead(LEAD_CROSSFIT, c, deps(llm));
    expect(r).toMatchObject({ ok: true, outcome: "proposee", llm_appele: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].prompt).toContain("CrossFit Fictif Nord");
    expect(calls[0].prompt).not.toMatch(/€/); // le LLM ne voit jamais de prix

    const acts = actions(c);
    expect(acts).toHaveLength(1);
    expect(acts[0]).toMatchObject({ agent: "revenue", type: "email_reponse", statut: "proposee", trace_id: "trace-simulee", tokens_in: 1000, tokens_out: 200, cout_usd: 0.002 });
    const p = JSON.parse(String(acts[0].payload));
    expect(p.corps).toContain(offreProText(parseParams([])));
    expect(p.corps).not.toContain("{{");
    expect(p.offre_incluse).toBe(true);
    expect(p.to).toBe(LEAD_CROSSFIT.email);

    const [compteRow] = c.current("comptes");
    expect(compteRow).toMatchObject({ nom: "CrossFit Fictif Nord", segment: "crossfit", point_de_vente: "comptoir", responsable: "commercial@example.com", exclusion: null, modifie_par: "agent:revenue" });
    expect(Number(compteRow.score_profil)).toBeGreaterThan(0);
    expect(c.current("contacts")[0]).toMatchObject({ email: LEAD_CROSSFIT.email, prenom: "Alex", opposition: false });
    expect(c.current("leads_entrants")[0]).toMatchObject({ categorie: "salle", compte_id: compteRow.id, responsable: "commercial@example.com", premiere_reponse_at: null });
  });

  it("email jetable → spam, 0 appel, aucune action", async () => {
    const c = new MemoryClient();
    const { llm, calls } = fakeLlm(revenueAnswer());
    const r = await handleLead({ ...LEAD_CROSSFIT, email: "x@yopmail.com" }, c, deps(llm));
    expect(r).toMatchObject({ ok: true, outcome: "spam", llm_appele: false });
    expect(calls).toHaveLength(0);
    expect(c.current("leads_entrants")[0].categorie).toBe("spam");
    expect(actions(c)).toHaveLength(0);
  });

  it("contacts du compte tous opposés → 0 appel, aucune action, aucun brouillon", async () => {
    const c = new MemoryClient();
    const id = randomUUID();
    await insertVersion(c, "comptes", [compte(id)]);
    await insertVersion(c, "contacts", [contact(id, LEAD_CROSSFIT.email, true), contact(id, "autre@example.com", true)]);
    const { llm, calls } = fakeLlm(revenueAnswer());
    const r = await handleLead(LEAD_CROSSFIT, c, deps(llm));
    expect(r).toMatchObject({ ok: true, outcome: "oppose", compte_id: id });
    expect(calls).toHaveLength(0);
    expect(actions(c)).toHaveLength(0);
  });

  it("expéditeur opposé (même si un autre contact ne l'est pas) → 0 appel", async () => {
    const c = new MemoryClient();
    const id = randomUUID();
    await insertVersion(c, "comptes", [compte(id)]);
    await insertVersion(c, "contacts", [contact(id, LEAD_CROSSFIT.email, true), contact(id, "autre@example.com", false)]);
    const { llm, calls } = fakeLlm(revenueAnswer());
    expect(await handleLead(LEAD_CROSSFIT, c, deps(llm))).toMatchObject({ outcome: "oppose" });
    expect(calls).toHaveLength(0);
  });

  it("compte existant exclu (mineurs) → 0 appel, pas de brouillon", async () => {
    const c = new MemoryClient();
    const id = randomUUID();
    await insertVersion(c, "comptes", [compte(id, { mineurs: true })]);
    await insertVersion(c, "contacts", [contact(id, LEAD_CROSSFIT.email, false)]);
    const { llm, calls } = fakeLlm(revenueAnswer());
    expect(await handleLead(LEAD_CROSSFIT, c, deps(llm))).toMatchObject({ outcome: "exclu", compte_id: id });
    expect(calls).toHaveLength(0);
    expect(actions(c)).toHaveLength(0);
  });

  it("exclusion détectée par le LLM (exclusivité) → compte exclu en code, aucun email proposé même si le LLM a rédigé", async () => {
    const c = new MemoryClient();
    const { llm } = fakeLlm(revenueAnswer({ exclusion_detectee: "exclusivite" }));
    const r = await handleLead(LEAD_CROSSFIT, c, deps(llm));
    expect(r).toMatchObject({ outcome: "exclu" });
    expect(c.current("comptes")[0]).toMatchObject({ exclusion: "exclusivite", score_profil: 0, score_signaux: 0 });
    expect(actions(c).map((a) => a.type)).toEqual(["alerte"]);
  });

  it("budget par run dépassé (estimation) → 0 appel + alerte", async () => {
    const c = new MemoryClient();
    await insertVersion(c, "parametres", [{ cle: "budget_ia_run_usd", valeur: "0.0001", hypothese: false, modifie_par: "t", updated_at: NOW }]);
    const { llm, calls } = fakeLlm(revenueAnswer());
    const r = await handleLead(LEAD_CROSSFIT, c, deps(llm));
    expect(r).toMatchObject({ outcome: "alerte", llm_appele: false });
    expect(calls).toHaveLength(0);
    const [a] = actions(c);
    expect(a).toMatchObject({ type: "alerte", statut: "proposee", cout_usd: 0 });
    expect(String(a.payload)).toContain("Budget par run");
  });

  it("budget du jour dépassé (déjà dépensé aujourd'hui + estimation) → 0 appel + alerte ; hier ne compte pas", async () => {
    const c = new MemoryClient();
    const spent = (at: Date, cout: number) => ({
      id: randomUUID(), agent: "revenue", trace_id: "", compte_id: null, lead_id: null, type: "alerte", payload: "{}", statut: "rejetee",
      decide_par: null, created_at: at, decided_at: null, modele: "m", tokens_in: 0, tokens_out: 0, cout_usd: cout,
    });
    await insertVersion(c, "agent_actions", [spent(new Date("2026-12-08T10:00:00Z"), 5)]); // hier : ignoré
    const ok = fakeLlm(revenueAnswer());
    expect(await handleLead(LEAD_CROSSFIT, c, deps(ok.llm))).toMatchObject({ outcome: "proposee" });
    expect(ok.calls).toHaveLength(1);

    await insertVersion(c, "agent_actions", [spent(new Date("2026-12-09T07:00:00Z"), 1.999)]);
    const ko = fakeLlm(revenueAnswer());
    const r = await handleLead({ ...LEAD_CROSSFIT, email: "autre@salle-fictive.example.com" }, c, deps(ko.llm));
    expect(r).toMatchObject({ outcome: "alerte", llm_appele: false });
    expect(ko.calls).toHaveLength(0);
    expect(r.ok && r.message).toContain("Budget du jour");
  });

  it("sans clé (LLM absent) → aucune exception, alerte « IA non configurée », aucune action proposée d'email", async () => {
    const c = new MemoryClient();
    const r = await handleLead(LEAD_CROSSFIT, c, deps(null));
    expect(r).toMatchObject({ ok: true, outcome: "alerte" });
    expect(actions(c).map((a) => a.type)).toEqual(["alerte"]);
    expect(String(actions(c)[0].payload)).toContain("IA non configurée");
  });

  it.each([
    ["prix « 2,50 € »", "Notre canette est à 2,50 € HT. {{OFFRE_PRO}}"],
    ["délai « livré en 3 jours »", "Vous serez livré en 3 jours. {{OFFRE_PRO}}"],
    ["remise « 10 % »", "Profitez de 10 % de remise. {{OFFRE_PRO}}"],
  ])("garde anti-prix revenue : %s → alerte, pas d'email proposé", async (_l, corps) => {
    const c = new MemoryClient();
    const { llm } = fakeLlm(revenueAnswer({ brouillon_email: { objet: "Ciao", corps } }));
    const r = await handleLead(LEAD_CROSSFIT, c, deps(llm));
    expect(r).toMatchObject({ outcome: "alerte" });
    expect(actions(c).map((a) => a.type)).toEqual(["alerte"]);
    expect(String(actions(c)[0].payload)).toContain("Garde anti-prix");
  });

  it("LLM qui jette une erreur → alerte, pas d'exception", async () => {
    const c = new MemoryClient();
    const r = await handleLead(LEAD_CROSSFIT, c, deps(async () => { throw new Error("panne simulée"); }));
    expect(r).toMatchObject({ outcome: "alerte", llm_appele: true });
    expect(String(actions(c)[0].payload)).toContain("panne simulée");
  });

  it("sortie hors schéma → alerte", async () => {
    const c = new MemoryClient();
    const { llm } = fakeLlm({ categorie: "inconnue" });
    expect(await handleLead(LEAD_CROSSFIT, c, deps(llm))).toMatchObject({ outcome: "alerte" });
  });

  it("particulier → réponse sans offre, sans destinataire (aucun envoi possible)", async () => {
    const c = new MemoryClient();
    const { llm } = fakeLlm(revenueAnswer({ categorie: "particulier", brouillon_email: { objet: "Merci", corps: "Merci ! Nos canettes sont en magasin." } }));
    expect(await handleLead({ ...LEAD_CROSSFIT, email: "fan@example.com" }, c, deps(llm))).toMatchObject({ outcome: "proposee" });
    expect(c.current("comptes")).toHaveLength(0);
    const p = JSON.parse(String(actions(c)[0].payload));
    expect(p.to).toBeNull();
  });

  it("entrée invalide → 400 sans écriture ; sans base → 503 explicite", async () => {
    const c = new MemoryClient();
    expect(await handleLead({ email: "pas-un-email", message: "x" }, c, deps(null))).toMatchObject({ ok: false, status: 400 });
    expect(await handleLead({ email: "a@b.fr" }, c, deps(null))).toMatchObject({ ok: false, status: 400 });
    expect(c.inserts).toHaveLength(0);
    expect(await handleLead(LEAD_CROSSFIT, null, deps(null))).toMatchObject({ ok: false, status: 503 });
  });
});

describe("revenue — fonctions pures", () => {
  it("pickCommercial : le moins chargé, puis l'ordre alphabétique ; aucun commercial → null", () => {
    expect(pickCommercial(["b@x.fr", "a@x.fr"], [])).toBe("a@x.fr");
    expect(pickCommercial(["b@x.fr", "a@x.fr"], ["a@x.fr", null, "ops@x.fr"])).toBe("b@x.fr");
    expect(pickCommercial([], ["a@x.fr"])).toBeNull();
  });
  it("fillPlaceholders refuse un champ inconnu", () => {
    expect(fillPlaceholders("A {{OFFRE_PRO}} B {{LIEN_APPEL}}", "o", "l")).toBe("A o B l");
    expect(fillPlaceholders("A {{PRIX}}", "o", "l")).toBeNull();
  });
});

describe("revenue — signaux contradictoires et garde-fous purs", () => {
  it("exclusion « mineurs » avec mineurs = false → exclu quand même (le doute exclut)", async () => {
    const c = new MemoryClient();
    const { llm } = fakeLlm(revenueAnswer({ exclusion_detectee: "mineurs" }));
    expect(await handleLead(LEAD_CROSSFIT, c, deps(llm))).toMatchObject({ outcome: "exclu" });
    expect(c.current("comptes")[0]).toMatchObject({ mineurs: true, exclusion: "mineurs" });
    expect(actions(c).some((a) => a.type === "email_reponse")).toBe(false);
  });
});
