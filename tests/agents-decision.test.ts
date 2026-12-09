import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TABLES, updateVersion } from "@/lib/db";
import { decideAction } from "@/lib/agents/actions";
import { cronAuthorized, cronOpsGet, decisionPost, leadsPost, oppositionGet, oppositionPost } from "@/lib/agents/http";
import { ANALYSTE_SYSTEM, OPS_SYSTEM, PROSPECTION_SYSTEM, REVENUE_SYSTEM } from "@/lib/agents/prompts";
import { buildEmail, getSender, oppositionToken, verifyOppositionToken, type Email } from "@/lib/email";
import { handleLead } from "@/lib/agents/revenue";
import { clearParamsCache } from "@/lib/params";
import { MemoryClient } from "./helpers/memory-client";
import { fakeLlm, LEAD_CROSSFIT, revenueAnswer } from "./helpers/agents";

const NOW = new Date("2026-12-09T09:00:00Z");
const ENV = { AUTH_SECRET: "secret-de-test", APP_URL: "https://ciao.example.com" };
const commercial = { user: { role: "commercial", email: "commercial@example.com" } };

function spySender() {
  const sent: Email[] = [];
  const send = vi.fn(async (e: Email) => {
    sent.push(e);
    return { mode: "simule" as const };
  });
  return { sent, send };
}

/** Un lead traité par l'agent revenue → une action proposée. */
async function proposed() {
  const c = new MemoryClient();
  const { llm } = fakeLlm(revenueAnswer());
  const r = await handleLead(LEAD_CROSSFIT, c, { llm, now: () => NOW, env: {} });
  if (!r.ok || !r.action_id) throw new Error("préparation ratée");
  return { c, id: r.action_id, compteId: r.compte_id!, leadId: r.lead_id };
}

const req = (body?: unknown) => new Request("http://x/api", { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });

beforeEach(() => clearParamsCache());

describe("validation humaine", () => {
  it("l'agent ne fait que proposer : aucune action envoyee, aucun envoi avant Valider", async () => {
    const { c } = await proposed();
    expect(c.current("agent_actions").map((a) => a.statut)).toEqual(["proposee"]);
  });

  it.each(["valider", "rejeter"] as const)("POST %s sans session → 401, aucune écriture, aucun envoi", async (d) => {
    const { c, id } = await proposed();
    const inserts = c.inserts.length;
    const queries = c.queries.length;
    const { send } = spySender();
    const res = await decisionPost(req({ corps: "x" }), id, d, null, c, { send, env: ENV });
    expect(res.status).toBe(401);
    expect(c.inserts.length).toBe(inserts);
    expect(c.queries.length).toBe(queries);
    expect(send).not.toHaveBeenCalled();
    expect(await decideAction(undefined, id, d, {}, c, { send })).toMatchObject({ ok: false, status: 401 });
    expect(c.inserts.length).toBe(inserts);
  });

  it("rôle direction → 403 sans écriture", async () => {
    const { c, id } = await proposed();
    const n = c.inserts.length;
    const { send } = spySender();
    expect(await decideAction({ user: { role: "direction", email: "d@x.fr" } }, id, "valider", {}, c, { send })).toMatchObject({ status: 403 });
    expect(c.inserts.length).toBe(n);
    expect(send).not.toHaveBeenCalled();
  });

  it("rejeter → `rejetee`, jamais d'envoi, puis plus rien n'est possible", async () => {
    const { c, id } = await proposed();
    const { send } = spySender();
    expect(await decideAction(commercial, id, "rejeter", {}, c, { send, now: () => NOW })).toMatchObject({ ok: true });
    expect(c.current("agent_actions")[0]).toMatchObject({ statut: "rejetee", decide_par: "commercial@example.com" });
    expect(await decideAction(commercial, id, "valider", {}, c, { send })).toMatchObject({ ok: false, status: 409 });
    expect(send).not.toHaveBeenCalled();
  });

  it("valider → `validee` écrit AVANT l'envoi, un seul envoi, lien d'opposition dans le corps, suites métier", async () => {
    const { c, id, compteId, leadId } = await proposed();
    const order: string[] = [];
    const send = vi.fn(async (e: Email) => {
      order.push(`send:${c.current("agent_actions")[0].statut}`);
      expect(e.text).toContain("https://ciao.example.com/api/opposition/");
      return { mode: "resend" as const, id: "re_simule" };
    });
    const r = await decideAction(commercial, id, "valider", { corps: "Bonjour Alex, texte modifié par l'humain." }, c, { send, env: ENV, now: () => NOW });
    expect(r).toMatchObject({ ok: true, message: "Email envoyé." });
    expect(order).toEqual(["send:validee"]);
    expect(send).toHaveBeenCalledTimes(1);
    const sent = send.mock.calls[0][0];
    expect(sent.text.startsWith("Bonjour Alex, texte modifié par l'humain.")).toBe(true);
    const token = sent.text.match(/\/api\/opposition\/(\S+)/)![1];
    const [contact] = c.current("contacts");
    expect(verifyOppositionToken(token, ENV)).toBe(contact.id);

    expect(c.current("agent_actions")[0].statut).toBe("envoyee");
    expect(c.current("leads_entrants").find((l) => l.id === leadId)!.premiere_reponse_at).not.toBeNull();
    expect(c.current("comptes").find((x) => x.id === compteId)!.statut).toBe("offre_envoyee");
    expect(c.rows("activites").some((a) => a.type === "email" && a.compte_id === compteId)).toBe(true);

    // Un 2e clic ne renvoie rien.
    expect(await decideAction(commercial, id, "valider", {}, c, { send, env: ENV })).toMatchObject({ status: 409 });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("lead sur un compte existant : le contact n'est créé qu'au « Valider » humain, puis l'email part avec son lien d'opposition", async () => {
    const c = new MemoryClient();
    const compteId = "11111111-2222-4333-8444-555555555555";
    await (await import("@/lib/db")).insertVersion(c, "comptes", [{
      id: compteId, nom: "Salle Fictive", segment: "crossfit", structure: "independante", ville: "Lyon", code_postal: "", zone: "",
      adherents_estimes: 400, public_18_34: true, mineurs: false, point_de_vente: "comptoir", exclusivite: null, prix_revente: null,
      statut: "qualifie", raison_perte: null, exclusion: null, responsable: null, score_profil: 0, score_signaux: 0, source: "test",
      parraine_par: null, created_at: NOW, updated_at: NOW, modifie_par: "test",
    }]);
    const { llm } = fakeLlm(revenueAnswer());
    const r = await handleLead({ email: "nouveau@salle.example.com", nom_lieu: "Salle Fictive", ville: "Lyon", message: "Bonjour, intéressé." }, c, { llm, now: () => NOW, env: {} });
    if (!r.ok || !r.action_id) throw new Error("préparation ratée");
    expect(c.current("contacts")).toHaveLength(0);

    // Rejeter : aucun contact créé.
    const { send } = spySender();
    const rejected = await handleLead({ email: "autre@salle.example.com", nom_lieu: "Salle Fictive", ville: "Lyon", message: "Bonjour." }, c, { llm, now: () => NOW, env: {} });
    if (!rejected.ok || !rejected.action_id) throw new Error("préparation ratée");
    await decideAction(commercial, rejected.action_id, "rejeter", {}, c, { send, env: ENV, now: () => NOW });
    expect(c.current("contacts")).toHaveLength(0);

    expect(await decideAction(commercial, r.action_id, "valider", {}, c, { send, env: ENV, now: () => NOW })).toMatchObject({ ok: true });
    const contacts = c.current("contacts");
    expect(contacts).toHaveLength(1);
    expect(contacts[0]).toMatchObject({ compte_id: compteId, email: "nouveau@salle.example.com", opposition: false });
    expect(send).toHaveBeenCalledTimes(1);
    const token = send.mock.calls[0][0].text.match(/\/api\/opposition\/(\S+)/)![1];
    expect(verifyOppositionToken(token, ENV)).toBe(contacts[0].id);
    expect(JSON.parse(String(c.current("agent_actions").find((a) => a.id === r.action_id)!.payload)).contact_id).toBe(contacts[0].id);
  });

  it("contact à créer dont l'email s'est opposé entre-temps → 409, pas d'envoi ni de nouveau contact", async () => {
    const c = new MemoryClient();
    const compteId = "11111111-2222-4333-8444-555555555556";
    const { insertVersion } = await import("@/lib/db");
    await insertVersion(c, "comptes", [{
      id: compteId, nom: "Salle Bis", segment: "crossfit", structure: "independante", ville: "Lyon", code_postal: "", zone: "",
      adherents_estimes: 400, public_18_34: true, mineurs: false, point_de_vente: "comptoir", exclusivite: null, prix_revente: null,
      statut: "qualifie", raison_perte: null, exclusion: null, responsable: null, score_profil: 0, score_signaux: 0, source: "test",
      parraine_par: null, created_at: NOW, updated_at: NOW, modifie_par: "test",
    }]);
    const { llm } = fakeLlm(revenueAnswer());
    const r = await handleLead({ email: "x@salle.example.com", nom_lieu: "Salle Bis", ville: "Lyon", message: "Bonjour." }, c, { llm, now: () => NOW, env: {} });
    if (!r.ok || !r.action_id) throw new Error("préparation ratée");
    await insertVersion(c, "contacts", [{
      id: "11111111-2222-4333-8444-000000000001", compte_id: compteId, prenom: "", nom: "", role: "autre", email: "x@salle.example.com",
      telephone: null, principal: true, opposition: true, opposition_at: NOW, opposition_canal: "lien", created_at: NOW,
    }]);
    const { send } = spySender();
    expect(await decideAction(commercial, r.action_id, "valider", {}, c, { send, env: ENV, now: () => NOW })).toMatchObject({ ok: false, status: 409 });
    expect(send).not.toHaveBeenCalled();
    expect(c.current("contacts")).toHaveLength(1);
  });

  it("sans RESEND_API_KEY : envoi simulé, action `validee` (jamais `envoyee`)", async () => {
    const { c, id } = await proposed();
    const r = await decideAction(commercial, id, "valider", {}, c, { env: ENV, now: () => NOW });
    expect(r).toMatchObject({ ok: true });
    expect(r.ok && r.message).toContain("simulé");
    expect(c.current("agent_actions")[0].statut).toBe("validee");
  });

  it("contact opposé entre la proposition et la validation → 409, pas d'envoi", async () => {
    const { c, id } = await proposed();
    await updateVersion(c, "contacts", String(c.current("contacts")[0].id), { opposition: true });
    const { send } = spySender();
    expect(await decideAction(commercial, id, "valider", {}, c, { send, env: ENV })).toMatchObject({ status: 409 });
    expect(send).not.toHaveBeenCalled();
  });

  it("Resend en erreur → statut `erreur`, message clair", async () => {
    const { c, id } = await proposed();
    const r = await decideAction(commercial, id, "valider", {}, c, { send: async () => { throw new Error("quota"); }, env: ENV });
    expect(r).toMatchObject({ ok: false, status: 503 });
    expect(c.current("agent_actions")[0].statut).toBe("erreur");
  });
});

describe("lien d'opposition", () => {
  it("buildEmail ajoute toujours le lien signé ; jeton falsifié refusé", () => {
    const id = "11111111-2222-4333-8444-555555555555";
    const e = buildEmail({ to: "a@b.fr", objet: "o", corps: "c", contactId: id }, ENV);
    expect(e.text).toContain(`https://ciao.example.com/api/opposition/${oppositionToken(id, ENV)}`);
    const t = oppositionToken(id, ENV);
    expect(verifyOppositionToken(t, ENV)).toBe(id);
    expect(verifyOppositionToken(t, { AUTH_SECRET: "autre" })).toBeNull();
    expect(verifyOppositionToken(`${id}.AAAA`, ENV)).toBeNull();
    expect(verifyOppositionToken(t.replace(/^1/, "2"), ENV)).toBeNull();
    expect(verifyOppositionToken("n'importe-quoi", ENV)).toBeNull();
  });

  it("jeton falsifié → 400 en GET et en POST, sans écriture", async () => {
    const c = new MemoryClient();
    expect(oppositionGet("11111111-2222-4333-8444-555555555555.faux", ENV).status).toBe(400);
    expect((await oppositionPost("faux", c, ENV)).status).toBe(400);
    expect(c.inserts).toHaveLength(0);
  });

  it("GET n'écrit rien (ni requête), POST écrit une version COMPLÈTE du contact", async () => {
    const { c } = await proposed();
    const contact = c.current("contacts")[0];
    const token = oppositionToken(String(contact.id), ENV);
    const n = c.inserts.length;
    const q = c.queries.length;
    const get = oppositionGet(token, ENV);
    expect(get.status).toBe(200);
    expect(await get.text()).toContain('method="post"');
    expect(c.inserts.length).toBe(n);
    expect(c.queries.length).toBe(q);

    const post = await oppositionPost(token, c, ENV, () => NOW);
    expect(post.status).toBe(200);
    const after = c.current("contacts")[0];
    const business = TABLES.contacts.columns.filter((k) => !TABLES.contacts.system.includes(k));
    for (const k of business) expect(after).toHaveProperty(k);
    expect(after).toMatchObject({ id: contact.id, email: contact.email, prenom: contact.prenom, opposition: true, opposition_canal: "lien_email" });
    // Les agents ne l'appellent plus.
    const { llm, calls } = fakeLlm(revenueAnswer());
    expect(await handleLead(LEAD_CROSSFIT, c, { llm, now: () => NOW, env: {} })).toMatchObject({ outcome: "oppose" });
    expect(calls).toHaveLength(0);
  });
});

describe("cron et routes", () => {
  it.each([
    [null, undefined],
    ["Bearer undefined", undefined],
    ["Bearer ", ""],
    ["Bearer mauvais", "bon"],
    ["bon", "bon"],
  ])("cronAuthorized(%s, secret=%s) → false", (h, s) => {
    expect(cronAuthorized(h, s)).toBe(false);
  });

  it("cron : 401 sans secret configuré, 503 explicite sans base, 200 avec le bon secret", async () => {
    const r = (h?: string) => new Request("http://x/api/cron/ops", { headers: h ? { authorization: h } : {} });
    expect((await cronOpsGet(r("Bearer undefined"), new MemoryClient(), {})).status).toBe(401);
    expect((await cronOpsGet(r(), new MemoryClient(), { CRON_SECRET: "s" })).status).toBe(401);
    const noDb = await cronOpsGet(r("Bearer s"), null, { CRON_SECRET: "s" });
    expect(noDb.status).toBe(503);
    expect(await noDb.json()).toMatchObject({ ok: false });
    const ok = await cronOpsGet(r("Bearer s"), new MemoryClient(), { CRON_SECRET: "s" }, { llm: null, loadRelances: async () => [] });
    expect(ok.status).toBe(200);
  });

  it("POST /api/leads : JSON invalide → 400, sans base → 503 JSON, erreur imprévue → 503 JSON (jamais 500)", async () => {
    expect((await leadsPost(new Request("http://x", { method: "POST", body: "{" }), null)).status).toBe(400);
    const noDb = await leadsPost(req(LEAD_CROSSFIT), null);
    expect(noDb.status).toBe(503);
    expect((await noDb.json()).error).toContain("Base non configurée");
    const broken = new MemoryClient();
    broken.insert = async () => { throw new Error("Base injoignable"); };
    const r = await leadsPost(req(LEAD_CROSSFIT), broken, { llm: null });
    expect(r.status).toBe(503);
    expect(await r.json()).toMatchObject({ ok: false });
  });

  it.each([["tableau", [1, 2]], ["nombre", 3], ["chaîne", "x"]])("POST /api/leads avec un %s JSON → 400 en français", async (_l, body) => {
    const res = await leadsPost(req(body), new MemoryClient());
    expect(res.status).toBe(400);
    const { error } = await res.json();
    expect(error).toBe("Le corps doit être un objet JSON avec au moins email et message.");
  });

  it("POST /api/leads en formulaire HTML (urlencoded) : lu comme les champs JSON", async () => {
    const c = new MemoryClient();
    const body = new URLSearchParams({ email: LEAD_CROSSFIT.email, message: LEAD_CROSSFIT.message, nom: "Alex" });
    const res = await leadsPost(new Request("http://x", { method: "POST", body }), c, { llm: null, env: {}, now: () => NOW });
    expect(res.status).toBe(201);
    expect(c.current("leads_entrants")[0]).toMatchObject({ expediteur_email: LEAD_CROSSFIT.email, expediteur_nom: "Alex" });
    const bad = await leadsPost(new Request("http://x", { method: "POST", body: new URLSearchParams({ message: "x" }) }), c, { llm: null });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe("L'email est obligatoire.");
  });

  it("getSender : sans clé simulé, avec clé appel Resend (faux fetch) et erreur si refus", async () => {
    const mail = { to: "a@b.fr", subject: "s", text: "t" };
    expect(await getSender({})(mail)).toEqual({ mode: "simule" });
    const fake = vi.fn(async () => new Response(JSON.stringify({ id: "abc" }), { status: 200 }));
    expect(await getSender({ RESEND_API_KEY: "k", EMAIL_FROM: "onboarding@resend.dev" }, fake as unknown as typeof fetch)(mail)).toEqual({ mode: "resend", id: "abc" });
    const refuse = async () => new Response(JSON.stringify({ message: "non" }), { status: 422 });
    await expect(getSender({ RESEND_API_KEY: "k", EMAIL_FROM: "x@y.fr" }, refuse as unknown as typeof fetch)(mail)).rejects.toThrow(/422/);
  });
});

describe("prompts", () => {
  it("identiques aux blocs du CLAUDE.md", () => {
    const md = readFileSync("CLAUDE.md", "utf8");
    const blocks = [...md.matchAll(/Prompt système :\n```\n([\s\S]*?)\n```/g)].map((m) => m[1]);
    expect(blocks[0]).toBe(REVENUE_SYSTEM);
    expect(blocks[1]).toBe(OPS_SYSTEM);
    expect(blocks[2]).toBe(ANALYSTE_SYSTEM);
    expect(blocks[3]).toBe(PROSPECTION_SYSTEM);
  });
});
