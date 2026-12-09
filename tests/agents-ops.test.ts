import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { insertEvent, insertVersion, updateVersion, type DbClient } from "@/lib/clickhouse";
import { checkOpsMessage, runOps, type OpsContext } from "@/lib/agents/ops";
import { buildRelances, toListItem } from "@/lib/data/read";
import { compact, mapCommande, mapReleve } from "@/lib/data/rows";
import { clearParamsCache, getParams } from "@/lib/params";
import { run } from "@/lib/queries";
import { MemoryClient } from "./helpers/memory-client";
import { fakeLlm } from "./helpers/agents";

const NOW = new Date("2026-12-09T08:00:00Z");
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);

/** Chargeur de relances sur le faux client (la vraie requête comptes_crm fait une jointure). */
async function loadRelances(client: DbClient, now: Date) {
  const m = client as MemoryClient;
  const params = await getParams(client);
  const commandes = compact((await run(client, "toutes_commandes")).map(mapCommande));
  const comptes = m.current("comptes").map((r) => toListItem({ ...r, nb_commandes: commandes.filter((c) => c.compte_id === r.id).length, nb_leads: 0 }, params, now));
  const opposes = new Set(
    comptes.filter((c) => {
      const cs = m.current("contacts").filter((x) => x.compte_id === c.id);
      return cs.length > 0 && cs.every((x) => x.opposition === true);
    }).map((c) => c.id),
  );
  return buildRelances({ comptes, commandes, releves: compact(m.rows("releves").map(mapReleve)), derniersSuivis: new Map(), opposes }, params, now);
}

async function addCompte(c: MemoryClient, nom: string, o: { statut?: string; opposition?: boolean; releves?: boolean; email?: string | null } = {}) {
  const id = randomUUID();
  await insertVersion(c, "comptes", [{
    id, nom, segment: "crossfit", structure: "independante", ville: "Lille", code_postal: "59000", zone: "", adherents_estimes: 300,
    public_18_34: true, mineurs: null, point_de_vente: "frigo", exclusivite: null, prix_revente: null, statut: o.statut ?? "premiere_commande",
    raison_perte: o.statut === "perdu" ? "prix" : null, exclusion: null, responsable: null, score_profil: 0, score_signaux: 0,
    source: "prospection", parraine_par: null, created_at: day(-60), updated_at: day(-60), modifie_par: "test",
  }]);
  await insertVersion(c, "contacts", [{
    id: randomUUID(), compte_id: id, prenom: "Lou", nom: "", role: "gerant", email: o.email === undefined ? `lou-${nom.replace(/\W/g, "")}@example.com` : o.email,
    telephone: null, principal: true, opposition: !!o.opposition, opposition_at: null, opposition_canal: null, created_at: day(-60),
  }]);
  await insertVersion(c, "commandes", [{ id: randomUUID(), compte_id: id, commande_at: day(-20), cartons: 4, canettes: 96, montant_ht: 96, offre: "grille_pro", livree_at: day(-18) }]);
  if (o.releves !== false) {
    // 90 canettes vendues en 16 jours, 12 restantes → ~2 jours de stock : relance due.
    await insertEvent(c, "releves", [{ id: randomUUID(), compte_id: id, releve_at: day(-2), canettes_vendues: 90, stock_restant: 12, gout_top: "peche_blanche", saisi_par: "test" }]);
  }
  return id;
}

const GOOD_STOCK = { objet: "Réassort", corps: "Bonjour Lou, il vous reste environ 2 jours de stock et la pêche blanche part bien. On vous remet {{QUANTITE}} cartons ?" };
const GOOD_SUIVI = { objet: "Petit point", corps: "Bonjour Lou, comment se vendent les canettes ? Un appel rapide de 5 minutes cette semaine ?" };
const answer = (req: { prompt: string }) => (req.prompt.includes("motif : stock") ? GOOD_STOCK : GOOD_SUIVI);

beforeEach(() => clearParamsCache());

describe("agent ops — cron", () => {
  it("relance stock : action email_relance `proposee`, quantité du code inchangée et absente du prompt", async () => {
    const c = new MemoryClient();
    const id = await addCompte(c, "Box Fictive");
    const { llm, calls } = fakeLlm(answer);
    const s = await runOps(c, { llm, now: () => NOW, env: {}, loadRelances });
    expect(s).toMatchObject({ propositions: 1, appels_llm: 1 });
    const [item] = await loadRelances(c, NOW);
    const q = item.plan.quantite;
    expect(q).toBeGreaterThanOrEqual(2);
    expect(calls[0].prompt).toContain("{{QUANTITE}}");
    expect(calls[0].prompt).not.toMatch(new RegExp(`\\b${q} cartons`));
    const [a] = c.current("agent_actions");
    expect(a).toMatchObject({ agent: "ops", type: "email_relance", statut: "proposee", compte_id: id, trace_id: "trace-simulee" });
    const p = JSON.parse(String(a.payload));
    expect(p).toMatchObject({ quantite: q, motif: "stock" });
    expect(p.corps).toContain(`${q} cartons`);
    expect(p.corps).not.toContain("{{");
  });

  it("suivi sans relevé : action appel_suivi, aucune commande proposée", async () => {
    const c = new MemoryClient();
    await addCompte(c, "Studio Fictif", { releves: false });
    const { llm, calls } = fakeLlm(answer);
    const s = await runOps(c, { llm, now: () => NOW, env: {}, loadRelances });
    expect(s.propositions).toBe(1);
    expect(calls[0].prompt).toContain("motif : suivi_sans_releve");
    expect(calls[0].prompt).not.toContain("{{QUANTITE}}");
    const [a] = c.current("agent_actions");
    expect(a.type).toBe("appel_suivi");
    expect(JSON.parse(String(a.payload)).quantite).toBeNull();
  });

  it("compte perdu et compte dont tous les contacts sont opposés → 0 appel, aucune action", async () => {
    const c = new MemoryClient();
    await addCompte(c, "Perdu Fictif", { statut: "perdu" });
    await addCompte(c, "Oppose Fictif", { opposition: true });
    const { llm, calls } = fakeLlm(answer);
    const s = await runOps(c, { llm, now: () => NOW, env: {}, loadRelances });
    expect(calls).toHaveLength(0);
    expect(s.exclus).toBe(2);
    expect(c.current("agent_actions")).toHaveLength(0);
  });

  it("« 3 cartons » écrit en dur par le LLM → refusé (alerte) ; « 5 jours de stock » accepté", async () => {
    const c = new MemoryClient();
    await addCompte(c, "Box Fictive");
    const { llm } = fakeLlm({ objet: "Réassort", corps: "Bonjour Lou, il vous reste 5 jours de stock. On vous remet 3 cartons ?" });
    const s = await runOps(c, { llm, now: () => NOW, env: {}, loadRelances });
    expect(s).toMatchObject({ propositions: 0, alertes: 1 });
    const [a] = c.current("agent_actions");
    expect(a.type).toBe("alerte");
    expect(String(a.payload)).toContain("quantité écrite en dur");
  });

  it("relancer le cron ne crée pas de doublon", async () => {
    const c = new MemoryClient();
    await addCompte(c, "Box Fictive");
    const { llm, calls } = fakeLlm(answer);
    await runOps(c, { llm, now: () => NOW, env: {}, loadRelances });
    const s2 = await runOps(c, { llm, now: () => NOW, env: {}, loadRelances });
    expect(s2).toMatchObject({ propositions: 0, deja_proposees: 1 });
    expect(calls).toHaveLength(1);
  });

  it("relance traitée (rejetée) : pas reproposée le lendemain ; un nouveau relevé la relance", async () => {
    const c = new MemoryClient();
    const id = await addCompte(c, "Box Fictive");
    const { llm, calls } = fakeLlm(answer);
    await runOps(c, { llm, now: () => NOW, env: {}, loadRelances });
    const [a] = c.current("agent_actions");
    await updateVersion(c, "agent_actions", String(a.id), { statut: "rejetee", decide_par: "ops@example.com", decided_at: NOW });
    const demain = day(1);
    expect(await runOps(c, { llm, now: () => demain, env: {}, loadRelances })).toMatchObject({ propositions: 0, deja_proposees: 1 });
    await insertEvent(c, "releves", [{ id: randomUUID(), compte_id: id, releve_at: new Date(demain.getTime() - 3_600_000), canettes_vendues: 10, stock_restant: 2, gout_top: "peche_blanche", saisi_par: "test" }]);
    expect(await runOps(c, { llm, now: () => demain, env: {}, loadRelances })).toMatchObject({ propositions: 1 });
    expect(calls).toHaveLength(2);
  });

  it("suivi sans relevé rejeté : pas reproposé avant 14 jours, reproposé ensuite", async () => {
    const c = new MemoryClient();
    await addCompte(c, "Studio Fictif", { releves: false });
    const { llm } = fakeLlm(answer);
    await runOps(c, { llm, now: () => NOW, env: {}, loadRelances });
    const [a] = c.current("agent_actions");
    await updateVersion(c, "agent_actions", String(a.id), { statut: "rejetee" });
    expect((await runOps(c, { llm, now: () => day(13), env: {}, loadRelances })).propositions).toBe(0);
    expect((await runOps(c, { llm, now: () => day(15), env: {}, loadRelances })).propositions).toBe(1);
  });

  it("budget du jour dépassé → 0 appel + alerte", async () => {
    const c = new MemoryClient();
    await addCompte(c, "Box Fictive");
    await insertVersion(c, "parametres", [{ cle: "budget_ia_jour_usd", valeur: "0", hypothese: false, modifie_par: "t", updated_at: NOW }]);
    const { llm, calls } = fakeLlm(answer);
    const s = await runOps(c, { llm, now: () => NOW, env: {}, loadRelances });
    expect(calls).toHaveLength(0);
    expect(s.alertes).toBe(1);
    expect(String(c.current("agent_actions")[0].payload)).toContain("Budget du jour");
  });

  it("budget du jour dépassé, N comptes, cron relancé : UNE alerte de budget tant qu'elle attend, listant les comptes", async () => {
    const c = new MemoryClient();
    await addCompte(c, "A Fictif");
    await addCompte(c, "B Fictif");
    await addCompte(c, "C Fictif");
    await insertVersion(c, "parametres", [{ cle: "budget_ia_jour_usd", valeur: "0", hypothese: false, modifie_par: "t", updated_at: NOW }]);
    const { llm, calls } = fakeLlm(answer);
    const s1 = await runOps(c, { llm, now: () => NOW, env: {}, loadRelances });
    const s2 = await runOps(c, { llm, now: () => NOW, env: {}, loadRelances });
    const s3 = await runOps(c, { llm, now: () => day(1), env: {}, loadRelances });
    expect(calls).toHaveLength(0);
    expect([s1.alertes, s2.alertes, s3.alertes]).toEqual([1, 0, 0]);
    const alertes = c.current("agent_actions").filter((a) => a.type === "alerte");
    expect(alertes).toHaveLength(1);
    const p = JSON.parse(String(alertes[0].payload));
    expect(p.comptes).toEqual(["A Fictif", "B Fictif", "C Fictif"]);
    // Une fois l'alerte traitée par un humain, un nouveau blocage la recrée.
    await updateVersion(c, "agent_actions", String(alertes[0].id), { statut: "rejetee" });
    expect((await runOps(c, { llm, now: () => day(2), env: {}, loadRelances })).alertes).toBe(1);
  });

  it("sans clé, cron relancé : l'alerte « IA non configurée » n'est pas répétée tant qu'elle attend", async () => {
    const c = new MemoryClient();
    await addCompte(c, "A Fictif");
    await runOps(c, { llm: null, now: () => NOW, env: {}, loadRelances });
    await runOps(c, { llm: null, now: () => day(1), env: {}, loadRelances });
    expect(c.current("agent_actions").filter((a) => a.type === "alerte")).toHaveLength(1);
  });

  it("sans clé → aucune exception, une seule alerte, aucune action envoyee", async () => {
    const c = new MemoryClient();
    await addCompte(c, "A Fictif");
    await addCompte(c, "B Fictif");
    const s = await runOps(c, { llm: null, now: () => NOW, env: {}, loadRelances });
    expect(s).toMatchObject({ propositions: 0, alertes: 1 });
    expect(c.current("agent_actions").every((a) => a.statut === "proposee" && a.type === "alerte")).toBe(true);
  });

  it("statuts automatiques : à risque après 45 jours sans commande (perdu jamais touché)", async () => {
    const c = new MemoryClient();
    const id = await addCompte(c, "Vieux Fictif", { releves: false });
    const perdu = await addCompte(c, "Perdu Fictif", { statut: "perdu" });
    const later = new Date(NOW.getTime() + 30 * 86_400_000);
    const s = await runOps(c, { llm: null, now: () => later, env: {}, loadRelances });
    expect(s.statuts_modifies).toBe(1);
    const statuts = Object.fromEntries(c.current("comptes").map((r) => [r.id, r.statut]));
    expect(statuts[id]).toBe("a_risque");
    expect(statuts[perdu]).toBe("perdu");
  });
});

describe("checkOpsMessage", () => {
  const ctx: OpsContext = { prenom: "Lou", nom_lieu: "Box", motif: "stock", jours_de_stock: 5, gout_top: "Pêche blanche", quantite: 7 };
  it("accepte les jours de stock, insère la quantité du code", () => {
    expect(checkOpsMessage({ objet: "Réassort", corps: "Il vous reste environ 5 jours de stock : {{QUANTITE}} cartons ?" }, ctx)).toEqual({
      ok: true, objet: "Réassort", corps: "Il vous reste environ 5 jours de stock : 7 cartons ?",
    });
  });
  it.each([
    ["3 cartons en dur", "On vous remet 3 cartons ?"],
    ["prix", "{{QUANTITE}} cartons à 1,00 € la canette"],
    ["remise", "{{QUANTITE}} cartons avec 10 % de remise"],
    ["quantité absente", "Il vous reste 5 jours de stock."],
    ["trop long", `{{QUANTITE}} cartons ${"mot ".repeat(90)}`],
  ])("refuse : %s", (_l, corps) => {
    expect(checkOpsMessage({ objet: "x", corps }, ctx).ok).toBe(false);
  });
  it("suivi : refuse une commande proposée", () => {
    expect(checkOpsMessage({ objet: "x", corps: "Reprenez {{QUANTITE}} cartons" }, { ...ctx, motif: "suivi_sans_releve" }).ok).toBe(false);
  });
});

describe("agent ops — coût d'un appel en échec", () => {
  it("échec avec usage → alerte avec coût, et ce coût compte pour les comptes suivants du même run", async () => {
    const { LlmCallError } = await import("@/lib/agents/llm");
    const c = new MemoryClient();
    await addCompte(c, "A Fictif");
    await addCompte(c, "B Fictif");
    // Budget du jour juste au-dessus d'un échec : le 2e compte doit être bloqué.
    await insertVersion(c, "parametres", [{ cle: "budget_ia_jour_usd", valeur: "0.05", hypothese: false, modifie_par: "t", updated_at: NOW }]);
    let n = 0;
    const llm = async () => {
      n++;
      throw new LlmCallError("sortie illisible", "", { tokensIn: 1000, tokensOut: 400, costUsd: 0.049 });
    };
    const s = await runOps(c, { llm: llm as never, now: () => NOW, env: {}, loadRelances });
    expect(n).toBe(1);
    const err = c.current("agent_actions").find((a) => String(a.payload).includes("sortie illisible"))!;
    expect(err).toMatchObject({ cout_usd: 0.049, tokens_in: 1000 });
    expect(String(c.current("agent_actions").map((a) => a.payload).join(" "))).toContain("budget IA");
    expect(s.alertes).toBe(2);
  });
});
