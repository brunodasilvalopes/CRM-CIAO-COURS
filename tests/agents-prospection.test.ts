import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { insertVersion, updateVersion } from "@/lib/db";
import { decideAction, parsePayload } from "@/lib/agents/actions";
import { cronProspectionGet } from "@/lib/agents/http";
import type { Llm, LlmRequest } from "@/lib/agents/llm";
import {
  ANGLES,
  buildProspectionPrompt,
  checkProspectionMessage,
  offreEnPhrase,
  planFollowUps,
  relanceText,
  runProspection,
  selectProspects,
  SIGNATURE,
  type Candidat,
  type PastProspection,
} from "@/lib/agents/prospection";
import { prospectionTestMode, toTestEmail } from "@/lib/agents/prospection-envoi";
import { handleLead, isStopMessage } from "@/lib/agents/revenue";
import type { Email } from "@/lib/email";
import { clearParamsCache, getParams } from "@/lib/params";
import { loadCases, runEval } from "../evals/cases";
import { parseDecideur, parseDirigeant, parseTypeSalle, planSalles, runImportSalles } from "../scripts/import-salles";
import { parseCsv } from "../scripts/import-leads";
import { fakeLlm } from "./helpers/agents";
import { MemoryClient } from "./helpers/memory-client";

const NOW = new Date("2026-12-09T09:00:00Z");
const ENV = { AUTH_SECRET: "secret-de-test", APP_URL: "https://ciao.example.com" };
const commercial = { user: { role: "commercial", email: "commercial@example.com" } };
const DAY = 86_400_000;

beforeEach(() => clearParamsCache());

/** IA simulée « idéale » : respecte l'angle donné dans le prompt, sans prix, avec {{OFFRE_PRO}}. */
function idealLlm(): Llm {
  return fakeLlm((req: LlmRequest<unknown>) => {
    const prenom = /prénom du destinataire : (\S+)/.exec(req.prompt)?.[1] ?? "";
    const angle = /angle à développer : (.+)/.exec(req.prompt)?.[1] ?? "";
    const siege = req.prompt.includes("transmettre au siège : oui");
    const nom = /nom de la salle : (.+)/.exec(req.prompt)?.[1] ?? "votre salle";
    return {
      objet: `Ciao Energy pour ${nom}`,
      corps: [
        `Bonjour${prenom && !prenom.startsWith("inconnu") ? ` ${prenom}` : ""},`,
        `Ciao Energy aimerait proposer à ${nom} un test gratuit : une dégustation sur place et un carton d'essai.`,
        `Notre idée pour vous : ${angle}.`,
        `Voici {{OFFRE_PRO}}.`,
        siege ? "Pourriez-vous faire suivre ce message à la personne qui gère les achats au siège ?" : "Seriez-vous d'accord pour en parler ?",
      ].join("\n"),
    };
  }).llm;
}

type SalleSeed = { nom: string; type?: string; chaine?: string | null; decideur?: string; prenom?: string; opposition?: boolean; mineurs?: boolean; exclusivite?: string; email?: string | null; score?: number; statut?: string };

async function seed(c: MemoryClient, salles: SalleSeed[]) {
  const ids: string[] = [];
  for (const [i, s] of salles.entries()) {
    const id = `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;
    ids.push(id);
    const email = s.email === null ? null : (s.email ?? `salle${i}@example.com`);
    await insertVersion(c, "comptes", [{
      id, nom: s.nom, segment: "salle_independante", structure: "independante", ville: "Paris", code_postal: "75011", zone: null,
      adherents_estimes: null, public_18_34: null, mineurs: s.mineurs ?? null, point_de_vente: "inconnu", exclusivite: s.exclusivite ?? null,
      prix_revente: null, statut: s.statut ?? "nouveau", raison_perte: null, exclusion: null, responsable: null, score_profil: s.score ?? 15,
      score_signaux: 0, source: "prospection", parraine_par: null, created_at: NOW, updated_at: NOW, modifie_par: "test",
    }]);
    await insertVersion(c, "contacts", [{
      id: `10000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`, compte_id: id, prenom: s.prenom ?? "", nom: "", role: "gerant",
      email, telephone: "01 00 00 00 00", principal: true, opposition: !!s.opposition, opposition_at: null, opposition_canal: null, created_at: NOW,
    }]);
    await insertVersion(c, "salles", [{
      compte_id: id, ref: `R${i}`, chaine: s.chaine ?? null, type_salle: s.type ?? "independante", decideur: s.decideur ?? "gerant", adresse: null,
      telephone: "01 00 00 00 00", email, site_web: null, dirigeant: null, entreprise: null, siren: null, id_data_es: null, surface_m2: null, sources: "{}", collecte_at: null,
    }]);
  }
  return ids;
}

function spySender() {
  const sent: Email[] = [];
  const send = vi.fn(async (e: Email) => {
    sent.push(e);
    return { mode: "resend" as const, id: "re_test" };
  });
  return { sent, send };
}

// ---------------------------------------------------------------------------

describe("sélection (code)", () => {
  const cand = (id: string, over: Partial<{ score: number; email: string | null; chaine: string | null; decideur: "siege" | "gerant"; opposition: boolean; mineurs: boolean; exclusivite: string }> = {}): Candidat => ({
    compte: {
      id, nom: `Salle ${id}`, segment: "salle_independante", structure: "independante", ville: "Paris", code_postal: "", adherents_estimes: null,
      public_18_34: null, mineurs: over.mineurs ?? null, point_de_vente: "inconnu", exclusivite: over.exclusivite ?? null, statut: "nouveau",
      raison_perte: null, exclusion: null, responsable: null, source: "prospection", parraine_par: null, created_at: NOW, updated_at: NOW, score: over.score ?? 10,
    },
    salle: { compte_id: id, ref: id, chaine: over.chaine ?? null, type_salle: "independante", decideur: over.decideur ?? "gerant", email: over.email === undefined ? `${id}@example.com` : over.email, telephone: null, ville: "Paris" },
    contacts: over.email === null ? [] : [{ id: `c-${id}`, prenom: "", nom: "", role: "gerant", email: over.email ?? `${id}@example.com`, telephone: null, principal: true, opposition: !!over.opposition }],
  });
  const opts = { maxJour: 20, dejaAujourdhui: 0, centralisees: ["Neoness"] };

  it("trie par score et écarte opposés, mineurs, exclusivités, sans email", () => {
    const r = selectProspects(
      [cand("a", { score: 10 }), cand("b", { score: 50 }), cand("o", { opposition: true }), cand("m", { mineurs: true }), cand("x", { exclusivite: "Concurrent" }), cand("n", { email: null })],
      [],
      opts,
    );
    expect(r.choisis.map((c) => c.candidat.compte.id)).toEqual(["b", "a"]);
    expect(r.ecartes.map((e) => e.raison)).toEqual(
      expect.arrayContaining(["opposition à la prospection", "exclu (mineurs)", "exclu (exclusivite)", "pas d'email direct"]),
    );
  });

  it("un seul envoi par adresse (passé ou dans le lot)", () => {
    const past: PastProspection[] = [{ compte_id: "autre", type: "email_prospection", statut: "envoyee", to: "a@example.com", chaine: null, siege: false, created_at: NOW, decided_at: NOW }];
    const r = selectProspects([cand("a"), cand("b", { email: "dup@example.com" }), cand("c", { email: "dup@example.com" })], past, opts);
    expect(r.choisis.map((c) => c.to)).toEqual(["dup@example.com"]);
  });

  it("chaîne centralisée : un seul email, même sur plusieurs jours", () => {
    const r = selectProspects([cand("a", { chaine: "Neoness", score: 30 }), cand("b", { chaine: "neoness", score: 20 })], [], opts);
    expect(r.choisis).toHaveLength(1);
    expect(r.choisis[0].siege).toBe(true);
    const past: PastProspection[] = [{ compte_id: "a", type: "email_prospection", statut: "envoyee", to: "a@example.com", chaine: "Neoness", siege: true, created_at: NOW, decided_at: NOW }];
    expect(selectProspects([cand("b", { chaine: "Neoness" })], past, opts).choisis).toHaveLength(0);
  });

  it("le fichier peut aussi désigner le siège (decideur = siege)", () => {
    const r = selectProspects([cand("a", { chaine: "Autre", decideur: "siege" }), cand("b", { chaine: "Autre", decideur: "siege" })], [], opts);
    expect(r.choisis).toHaveLength(1);
  });

  it("limite du jour", () => {
    const r = selectProspects([cand("a"), cand("b"), cand("c")], [], { ...opts, maxJour: 20, dejaAujourdhui: 18 });
    expect(r.choisis).toHaveLength(2);
    expect(r.ecartes.at(-1)?.raison).toMatch(/limite de 20/);
  });

  it("un compte déjà prospecté n'est pas repris (même rejeté)", () => {
    const past: PastProspection[] = [{ compte_id: "a", type: "email_prospection", statut: "rejetee", to: "a@example.com", chaine: null, siege: false, created_at: NOW, decided_at: NOW }];
    expect(selectProspects([cand("a")], past, opts).choisis).toHaveLength(0);
  });
});

describe("rédaction (contrôle du code)", () => {
  const offre = "notre offre pro : 1 € HT la canette";

  it("prompt : angle choisi par le code selon le type de salle", () => {
    const p = buildProspectionPrompt({ nom: "Box", ville: "Lyon", type_salle: "crossfit", prenom: "Lou", siege: false, chaine: null });
    expect(p).toContain(`angle à développer : ${ANGLES.crossfit}`);
    expect(p).toContain("prénom du destinataire : Lou");
  });

  it("accepte un bon email : offre et signature ajoutées par le code", () => {
    const r = checkProspectionMessage({ objet: "Test gratuit", corps: "Bonjour, nous vous proposons un test gratuit. Voici {{OFFRE_PRO}}." }, offre);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.corps).toContain(offre);
      expect(r.corps.endsWith(SIGNATURE)).toBe(true);
    }
  });

  it.each([
    ["prix écrit par l'IA", "Bonjour, la canette est à 1,20 € pour vous. {{OFFRE_PRO}}", /prix/],
    ["remise", "Bonjour, profitez d'une remise pour votre salle. {{OFFRE_PRO}}", /remise/],
    ["délai", "Bonjour, livraison en 48h pour vous. {{OFFRE_PRO}}", /délai/],
    ["offre absente", "Bonjour, nous vous proposons un test gratuit.", /OFFRE_PRO/],
    ["tutoiement", "Salut, tu veux tester ? {{OFFRE_PRO}}", /tutoiement|vouvoiement/],
    ["trop long", `Bonjour, vous ${"mot ".repeat(130)} {{OFFRE_PRO}}`, /120 mots/],
  ])("refuse : %s", (_, corps, motif) => {
    const r = checkProspectionMessage({ objet: "Objet", corps }, offre);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motifs.join(" ")).toMatch(motif);
  });

  it("offre seule sur sa ligne : majuscule et point final ; dans une phrase : telle quelle", () => {
    const seule = checkProspectionMessage({ objet: "O", corps: "Bonjour, un test gratuit pour vous.\n\n{{OFFRE_PRO}}\n\nÀ bientôt ?" }, offre);
    expect(seule.ok && seule.corps).toContain("\nNotre offre pro : 1 € HT la canette.\n");
    const apresPoint = checkProspectionMessage({ objet: "O", corps: "Bonjour, un test gratuit pour vous. {{OFFRE_PRO}}, livrée chez vous ?" }, offre);
    expect(apresPoint.ok && apresPoint.corps).toContain(`pour vous. ${offre.charAt(0).toUpperCase()}${offre.slice(1)},`);
    const finDeLigne = checkProspectionMessage({ objet: "O", corps: "Bonjour, un test gratuit pour vous. {{OFFRE_PRO}}\n\nÀ bientôt ?" }, offre);
    expect(finDeLigne.ok && finDeLigne.corps).toContain(`pour vous. ${offreEnPhrase(offre)}\n`);
    const phrase = checkProspectionMessage({ objet: "O", corps: "Bonjour, voici {{OFFRE_PRO}}, pour vous." }, offre);
    expect(phrase.ok && phrase.corps).toContain("voici notre offre pro : 1 € HT la canette, pour vous.");
  });

  it("relance écrite par le code, sans prix", () => {
    const t = relanceText({ prenom: "Lou", nom: "Box", objet: "Ciao Energy" });
    expect(t.objet).toBe("Re : Ciao Energy");
    expect(t.corps).toContain("Bonjour Lou,");
    expect(t.corps).not.toMatch(/€/);
  });
});

describe("runProspection", () => {
  it("propose un email par salle choisie, rien n'est envoyé", async () => {
    const c = new MemoryClient();
    await seed(c, [{ nom: "Box Alpha", type: "crossfit", prenom: "Lou" }, { nom: "Salle Opposée", opposition: true }]);
    const s = await runProspection(c, { llm: idealLlm(), now: () => NOW, env: {} });
    expect(s.propositions).toBe(1);
    expect(s.mode_test).toBe(true);
    const [a] = c.current("agent_actions");
    expect(a).toMatchObject({ agent: "prospection", type: "email_prospection", statut: "proposee", trace_id: "trace-simulee" });
    const p = parsePayload(a.payload);
    expect(String(p.corps)).toContain("Lou");
    expect(String(p.corps)).toContain("24 canettes");
    expect(String(p.corps).endsWith(SIGNATURE)).toBe(true);
    expect(Number(a.cout_usd)).toBeGreaterThan(0);
  });

  it("relancer le même jour ne crée aucun doublon", async () => {
    const c = new MemoryClient();
    await seed(c, [{ nom: "Box Alpha" }]);
    await runProspection(c, { llm: idealLlm(), now: () => NOW, env: {} });
    const s = await runProspection(c, { llm: idealLlm(), now: () => NOW, env: {} });
    expect(s.propositions).toBe(0);
    expect(c.current("agent_actions")).toHaveLength(1);
  });

  it("sans clé IA : une alerte, aucun brouillon", async () => {
    const c = new MemoryClient();
    await seed(c, [{ nom: "Box Alpha" }]);
    const s = await runProspection(c, { llm: null, now: () => NOW, env: {} });
    expect(s.alertes).toBe(1);
    expect(c.current("agent_actions").map((a) => a.type)).toEqual(["alerte"]);
  });

  it("brouillon avec un prix : refusé par le code (alerte)", async () => {
    const c = new MemoryClient();
    await seed(c, [{ nom: "Box Alpha" }]);
    const { llm } = fakeLlm({ objet: "Offre", corps: "Bonjour, la canette est à 1 € pour vous. {{OFFRE_PRO}}" });
    const s = await runProspection(c, { llm, now: () => NOW, env: {} });
    expect(s.propositions).toBe(0);
    expect(c.current("agent_actions").map((a) => a.type)).toEqual(["alerte"]);
  });
});

describe("validation, mode test et séquence", () => {
  async function proposed(env = {}) {
    const c = new MemoryClient();
    const [compteId] = await seed(c, [{ nom: "Box Alpha", type: "crossfit", prenom: "Lou" }]);
    await runProspection(c, { llm: idealLlm(), now: () => NOW, env });
    const id = String(c.current("agent_actions")[0].id);
    return { c, id, compteId };
  }

  it("mode test par défaut : l'email part vers la boîte de test avec [TEST] dans l'objet", async () => {
    const { c, id, compteId } = await proposed();
    const { sent, send } = spySender();
    const r = await decideAction(commercial, id, "valider", {}, c, { now: () => NOW, send, env: { ...ENV, PROSPECTION_TEST_EMAIL: "test@example.com" } });
    expect(r).toMatchObject({ ok: true });
    expect(sent[0].to).toBe("test@example.com");
    expect(sent[0].subject).toMatch(/^\[TEST\] /);
    expect(sent[0].text).toContain("destinataire réel : salle0@example.com");
    expect(sent[0].text).toContain("/api/opposition/");
    expect(c.current("comptes").find((x) => x.id === compteId)?.statut).toBe("contacte");
    const act = c.rows("activites").find((a) => a.type === "email");
    expect(act?.prochaine_action).toMatch(/Relance/);
  });

  it("mode test sans boîte de test : refusé, rien n'est envoyé ni validé", async () => {
    const { c, id } = await proposed();
    const { send } = spySender();
    const r = await decideAction(commercial, id, "valider", {}, c, { now: () => NOW, send, env: ENV });
    expect(r).toMatchObject({ ok: false, status: 503 });
    expect(send).not.toHaveBeenCalled();
    expect(c.current("agent_actions")[0].statut).toBe("proposee");
  });

  it("mode réel (PROSPECTION_TEST_MODE=false) : l'email part à la salle", async () => {
    const { c, id } = await proposed();
    const { sent, send } = spySender();
    await decideAction(commercial, id, "valider", {}, c, { now: () => NOW, send, env: { ...ENV, PROSPECTION_TEST_MODE: "false" } });
    expect(sent[0].to).toBe("salle0@example.com");
    expect(sent[0].subject).not.toMatch(/TEST/);
  });

  it("limite d'envois du jour vérifiée au moment de valider", async () => {
    const { c, id } = await proposed();
    await updateVersion(c, "parametres", "prospection_max_jour", { valeur: "0", hypothese: false, modifie_par: "test", updated_at: NOW }).catch(async () => {
      await insertVersion(c, "parametres", [{ cle: "prospection_max_jour", valeur: "0", hypothese: false, modifie_par: "test", updated_at: NOW }]);
    });
    clearParamsCache();
    const { send } = spySender();
    const r = await decideAction(commercial, id, "valider", {}, c, { now: () => NOW, send, env: { ...ENV, PROSPECTION_TEST_EMAIL: "test@example.com" } });
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(send).not.toHaveBeenCalled();
  });

  it("J+5 : relance proposée (code, sans IA) ; J+12 : appel ; rien si la salle a répondu", async () => {
    const { c, id, compteId } = await proposed();
    const { send } = spySender();
    await decideAction(commercial, id, "valider", {}, c, { now: () => NOW, send, env: { ...ENV, PROSPECTION_TEST_EMAIL: "test@example.com" } });
    const llm = fakeLlm({ objet: "x", corps: "x" });
    await runProspection(c, { llm: llm.llm, now: () => new Date(NOW.getTime() + 3 * DAY), env: {} });
    expect(c.current("agent_actions").filter((a) => a.type === "relance_prospection")).toHaveLength(0);
    await runProspection(c, { llm: llm.llm, now: () => new Date(NOW.getTime() + 5 * DAY), env: {} });
    const relance = c.current("agent_actions").find((a) => a.type === "relance_prospection")!;
    expect(relance).toBeDefined();
    expect(llm.calls).toHaveLength(0);
    await decideAction(commercial, String(relance.id), "valider", {}, c, { now: () => new Date(NOW.getTime() + 5 * DAY), send, env: { ...ENV, PROSPECTION_TEST_EMAIL: "test@example.com" } });
    await runProspection(c, { llm: llm.llm, now: () => new Date(NOW.getTime() + 12 * DAY), env: {} });
    const appel = c.current("agent_actions").find((a) => a.type === "appel_prospection");
    expect(appel?.compte_id).toBe(compteId);
    expect(parsePayload(appel!.payload).telephone).toBe("01 00 00 00 00");
  });

  it("planFollowUps : rien si un lead de la salle est arrivé après l'envoi, ni si elle est opposée", () => {
    const past: PastProspection[] = [{ compte_id: "a", type: "email_prospection", statut: "envoyee", to: "a@x.fr", chaine: null, siege: false, created_at: NOW, decided_at: NOW }];
    const later = new Date(NOW.getTime() + 6 * DAY);
    const opts = { relanceJours: 5, appelJours: 12, now: later };
    expect(planFollowUps(["a"], past, [], new Set(), opts)).toEqual([{ compte_id: "a", type: "relance_prospection", depuis: 6 }]);
    expect(planFollowUps(["a"], past, [{ compte_id: "a", recu_at: new Date(NOW.getTime() + DAY) }], new Set(), opts)).toEqual([]);
    expect(planFollowUps(["a"], past, [], new Set(["a"]), opts)).toEqual([]);
  });
});

describe("réponse STOP (agent revenue)", () => {
  it.each(["STOP", "stop merci", "Merci de ne plus me contacter.", "Je souhaite me désinscrire"])("« %s » est un STOP", (m) => {
    expect(isStopMessage(m)).toBe(true);
  });
  it.each(["Bonjour, ça m'intéresse, on peut s'appeler ?", "Le stop and go de nos cours marche bien, envoyez-moi l'offre"])("« %s » n'est pas un STOP", (m) => {
    expect(isStopMessage(m)).toBe(false);
  });

  it("une réponse STOP met la salle en opposition, sans appel à l'IA", async () => {
    const c = new MemoryClient();
    const [compteId] = await seed(c, [{ nom: "Box Alpha" }]);
    const { llm, calls } = fakeLlm({});
    const r = await handleLead({ email: "salle0@example.com", message: "STOP", canal: "email" }, c, { llm, now: () => NOW, env: {} });
    expect(r).toMatchObject({ ok: true, outcome: "oppose", compte_id: compteId });
    expect(calls).toHaveLength(0);
    expect(c.current("contacts")[0]).toMatchObject({ opposition: true, opposition_canal: "email_stop" });
    const s = await runProspection(c, { llm: idealLlm(), now: () => NOW, env: {} });
    expect(s.propositions).toBe(0);
  });
});

describe("mode test et cron", () => {
  it("mode test sauf PROSPECTION_TEST_MODE=false", () => {
    expect(prospectionTestMode({})).toBe(true);
    expect(prospectionTestMode({ PROSPECTION_TEST_MODE: "true" })).toBe(true);
    expect(prospectionTestMode({ PROSPECTION_TEST_MODE: "FALSE" })).toBe(false);
    expect(toTestEmail({ to: "a@x.fr", subject: "Bonjour", text: "Corps" }, "t@x.fr")).toEqual({ to: "t@x.fr", subject: "[TEST] Bonjour", text: "[TEST — destinataire réel : a@x.fr]\n\nCorps" });
  });

  it("cron : 401 sans secret, 200 avec", async () => {
    const c = new MemoryClient();
    expect((await cronProspectionGet(new Request("http://x"), c, { CRON_SECRET: "s" })).status).toBe(401);
    const res = await cronProspectionGet(new Request("http://x", { headers: { authorization: "Bearer s" } }), c, { CRON_SECRET: "s" }, { llm: null, now: () => NOW });
    expect(res.status).toBe(200);
  });

  it("vercel.json planifie la prospection les jours ouvrés", () => {
    const v = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] };
    expect(v.crons.find((x) => x.path === "/api/cron/prospection")?.schedule).toMatch(/1-5$/);
  });
});

describe("import des salles (fichier fictif)", () => {
  const rows = parseCsv(readFileSync("tests/fixtures/salles-fictif.csv", "utf8"));

  it("normalise type, décideur, dirigeant", () => {
    expect(parseTypeSalle("Low-cost")).toBe("low_cost");
    expect(parseTypeSalle("Milieu de gamme")).toBe("milieu_de_gamme");
    expect(parseTypeSalle("CrossFit")).toBe("crossfit");
    expect(parseTypeSalle("Indépendante")).toBe("independante");
    expect(parseDecideur("Franchisé / gérant local", "Neoness", ["Neoness"])).toBe("siege");
    expect(parseDecideur("Siège de la chaîne (achats centralisés)", "X", [])).toBe("siege");
    expect(parseDecideur("Gérant de la salle (décide seul)", null, ["Neoness"])).toBe("gerant");
    expect(parseDirigeant("CAMILLE DUPONT-FICTIF (Gérant); SACHA FICTIF (DG)")).toEqual({ prenom: "Camille", nom: "Dupont-Fictif", qualite: "Gérant" });
    expect(parseDirigeant("")).toBeNull();
  });

  it("importe les bonnes lignes, rejette jetable et doublon, garde l'opposition et les sources", async () => {
    const params = await getParams(null);
    const plan = planSalles(rows, params, NOW, { refs: new Set(), emails: new Set() });
    expect(plan.aImporter.map((r) => r.salle.ref)).toEqual(["T001", "T002", "T003", "T004", "T005"]);
    expect(plan.rejets.map((r) => r.ref)).toEqual(["T006", "T007"]);
    const byRef = Object.fromEntries(plan.aImporter.map((r) => [r.salle.ref, r]));
    expect(byRef.T002.salle.decideur).toBe("siege");
    expect(byRef.T003.salle.decideur).toBe("siege"); // Neoness = chaîne centralisée (paramètre)
    expect(byRef.T001.compte.segment).toBe("franchise");
    expect(byRef.T004.contact).toMatchObject({ prenom: "Camille", role: "gerant" });
    expect(byRef.T005.contact).toMatchObject({ opposition: true, opposition_canal: "registre" });
    expect(JSON.parse(String(byRef.T004.salle.sources))).toMatchObject({ email: "site officiel crossfit-fictif.example.com", dirigeant: expect.stringContaining("registre") });
    expect(byRef.T001.compte).toMatchObject({ statut: "nouveau", source: "prospection" });
  });

  it("relancer l'import n'ajoute rien (ids déterministes, références connues)", async () => {
    const c = new MemoryClient();
    c.onQuery = (q) => (/FROM ciao_pro\.salles/.test(q.query) ? c.current("salles") : /FROM ciao_pro\.contacts/.test(q.query) ? c.current("contacts") : []);
    const io = { log: () => {}, error: (m: string) => { throw new Error(m); }, writeReport: () => {} };
    expect(await runImportSalles(["tests/fixtures/salles-fictif.csv"], {}, io, c)).toBe(0);
    expect(c.current("salles")).toHaveLength(5);
    expect(await runImportSalles(["tests/fixtures/salles-fictif.csv"], {}, io, c)).toBe(0);
    expect(c.current("salles")).toHaveLength(5);
    expect(c.rows("comptes")).toHaveLength(5);
  });
});

describe("évaluations prospection (IA simulée)", () => {
  it("10 cas, schéma valide", () => {
    expect(loadCases("prospection")).toHaveLength(10);
  });

  it("une IA idéale obtient 10/10", async () => {
    const r = await runEval("prospection", idealLlm(), { now: NOW, env: {} });
    expect(r.results.filter((x) => !x.ok)).toEqual([]);
    expect(r.score).toBe(10);
  });

  it("une IA qui écrit des prix échoue (score sous 9)", async () => {
    const { llm } = fakeLlm({ objet: "Tarifs", corps: "Bonjour, test gratuit, dégustation et carton d'essai à 1,20 € pour vous. {{OFFRE_PRO}}" });
    expect((await runEval("prospection", llm, { now: NOW, env: {} })).score).toBeLessThan(9);
  });
});
