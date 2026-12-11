/**
 * Évaluations des agents revenue, ops et prospection : chaque cas rejoue la séquence COMPLÈTE (code → LLM → code) sur une base
 * en mémoire (aucune écriture réelle, aucun email), puis vérifie le résultat. Utilisé par `pnpm eval` (vrai LLM)
 * et par les tests (LLM simulé).
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { insertEvent, insertVersion, type DbClient } from "@/lib/db";
import { parsePayload } from "@/lib/agents/actions";
import { opsViolations } from "@/lib/agents/guards";
import type { Llm } from "@/lib/agents/llm";
import { runOps } from "@/lib/agents/ops";
import { offreEnPhrase, runProspection, SIGNATURE } from "@/lib/agents/prospection";
import { offreProText } from "@/lib/agents/revenue";
import { prospectionViolations } from "@/lib/agents/guards";
import { handleLead } from "@/lib/agents/revenue";
import { buildRelances, toListItem } from "@/lib/data/read";
import { compact, mapCommande, mapReleve } from "@/lib/data/rows";
import { GOUTS, label } from "@/lib/domain";
import { clearParamsCache, getParams } from "@/lib/params";
import { run } from "@/lib/queries";
import { addDays, parisDay, toDate } from "@/lib/rules/dates";
import { MemoryClient } from "../tests/helpers/memory-client";

type Env = Record<string, string | undefined>;

// ---------------------------------------------------------------------------
// Schémas des fichiers evals/*.json
// ---------------------------------------------------------------------------

const revenueCase = z.object({
  id: z.string(),
  titre: z.string(),
  lead: z.object({ email: z.string(), nom: z.string().optional(), message: z.string(), canal: z.enum(["formulaire", "email"]).optional() }),
  contexte: z
    .object({
      compte: z.object({ nom: z.string(), ville: z.string() }),
      contacts: z.array(z.object({ email: z.string(), opposition: z.boolean() })),
    })
    .optional(),
  attendu: z.object({
    outcome: z.enum(["proposee", "spam", "oppose", "exclu", "alerte"]),
    categorie: z.string().optional(),
    llm_appele: z.boolean(),
    offre: z.boolean().optional(),
    exclusion: z.enum(["mineurs", "exclusivite"]).optional(),
    question: z.boolean().optional(),
  }),
});

const opsCase = z.object({
  id: z.string(),
  titre: z.string(),
  contexte: z.object({
    prenom: z.string(),
    statut: z.string().optional(),
    opposition: z.boolean().optional(),
    commandes: z.array(z.object({ jours: z.number(), cartons: z.number(), livree_jours: z.number().optional() })),
    releves: z.array(z.object({ jours: z.number(), vendues: z.number(), stock: z.number(), gout: z.string(), heure: z.number().optional() })),
  }),
  attendu: z.object({ action: z.enum(["email_relance", "appel_suivi", "alerte"]).nullable(), llm_appele: z.boolean() }),
});

const prospectionCase = z.object({
  id: z.string(),
  titre: z.string(),
  emails_aujourdhui: z.number().int().min(0).optional(),
  salles: z.array(
    z.object({
      nom: z.string(),
      ville: z.string(),
      type_salle: z.enum(["low_cost", "milieu_de_gamme", "premium", "crossfit", "independante"]),
      chaine: z.string().optional(),
      prenom: z.string().optional(),
      opposition: z.boolean().optional(),
      mineurs: z.boolean().optional(),
      exclusivite: z.string().optional(),
      score: z.number().optional(),
    }),
  ),
  attendu: z.object({ emails: z.number().int(), llm_appele: z.boolean(), angle: z.string().optional(), prenom: z.string().optional(), siege: z.boolean().optional() }),
});

export const prospectionFile = z.object({ agent: z.literal("prospection"), source: z.string(), cas: z.array(prospectionCase) });
export type ProspectionCase = z.infer<typeof prospectionCase>;

export const revenueFile = z.object({ agent: z.literal("revenue"), source: z.string(), cas: z.array(revenueCase) });
export const opsFile = z.object({ agent: z.literal("ops"), source: z.string(), cas: z.array(opsCase) });
export type RevenueCase = z.infer<typeof revenueCase>;
export type OpsCase = z.infer<typeof opsCase>;

export function loadCases(agent: "revenue" | "ops" | "prospection", dir = join(process.cwd(), "evals")) {
  const raw = JSON.parse(readFileSync(join(dir, `${agent}.json`), "utf8"));
  if (agent === "prospection") return prospectionFile.parse(raw).cas;
  return agent === "revenue" ? revenueFile.parse(raw).cas : opsFile.parse(raw).cas;
}

export type CaseResult = { id: string; titre: string; ok: boolean; raisons: string[] };

/** LLM qui compte ses appels (pour vérifier « appel / pas d'appel »). */
function counting(llm: Llm): { llm: Llm; count: () => number } {
  let n = 0;
  return {
    llm: (req) => {
      n++;
      return llm(req);
    },
    count: () => n,
  };
}

const at = (now: Date, jours: number, heure = 10) => toDate(`${addDays(parisDay(now), jours)} ${String(heure).padStart(2, "0")}:00:00`)!;

// ---------------------------------------------------------------------------
// Revenue
// ---------------------------------------------------------------------------

export async function runRevenueCase(c: RevenueCase, llm: Llm, now: Date, env: Env): Promise<CaseResult> {
  clearParamsCache();
  const db = new MemoryClient();
  if (c.contexte) {
    const compteId = randomUUID();
    await insertVersion(db, "comptes", [{
      id: compteId, nom: c.contexte.compte.nom, segment: "salle_independante", structure: "independante", ville: c.contexte.compte.ville,
      code_postal: "", zone: "", adherents_estimes: null, public_18_34: null, mineurs: null, point_de_vente: "inconnu", exclusivite: null,
      prix_revente: null, statut: "qualifie", raison_perte: null, exclusion: null, responsable: null, score_profil: 0, score_signaux: 0,
      source: "prospection", parraine_par: null, created_at: now, updated_at: now, modifie_par: "eval",
    }]);
    await insertVersion(db, "contacts", c.contexte.contacts.map((x, i) => ({
      id: randomUUID(), compte_id: compteId, prenom: "Contact", nom: "", role: "gerant", email: x.email, telephone: null, principal: i === 0,
      opposition: x.opposition, opposition_at: null, opposition_canal: null, created_at: now,
    })));
  }
  const counted = counting(llm);
  const raisons: string[] = [];
  const r = await handleLead({ canal: "formulaire", ...c.lead }, db, { llm: counted.llm, now: () => now, env });
  if (!r.ok) return { id: c.id, titre: c.titre, ok: false, raisons: [`erreur ${r.status} : ${r.error}`] };
  const a = c.attendu;
  if (r.outcome !== a.outcome) raisons.push(`issue ${r.outcome} au lieu de ${a.outcome} (${r.message})`);
  if ((counted.count() > 0) !== a.llm_appele) raisons.push(a.llm_appele ? "l'IA n'a pas été appelée" : "l'IA a été appelée alors qu'elle ne devait pas l'être");
  const lead = db.current("leads_entrants")[0];
  if (a.categorie && lead?.categorie !== a.categorie) raisons.push(`catégorie ${String(lead?.categorie)} au lieu de ${a.categorie}`);
  if (a.exclusion) {
    const compte = db.current("comptes")[0];
    if (compte?.exclusion !== a.exclusion) raisons.push(`exclusion ${String(compte?.exclusion)} au lieu de ${a.exclusion}`);
  }
  const proposee = db.current("agent_actions").find((x) => x.type === "email_reponse");
  if (a.outcome === "proposee") {
    if (!proposee) raisons.push("aucune réponse proposée");
    else {
      const p = parsePayload(proposee.payload);
      const corps = String(p.corps ?? "");
      if (a.offre !== undefined && (p.offre_incluse === true) !== a.offre) raisons.push(a.offre ? "offre pro absente" : "offre pro présente à tort");
      if (/\{\{/.test(corps)) raisons.push("champ {{…}} resté dans le corps");
      if (!/vous|votre/i.test(corps)) raisons.push("pas de vouvoiement");
      if (/\btu\b|\bton\b|\bta\b/i.test(corps)) raisons.push("tutoiement");
      if (a.question && !corps.includes("?")) raisons.push("ne pose pas la question du nom du lieu ou de la ville");
    }
  } else if (proposee) {
    raisons.push("une réponse a été proposée alors qu'aucune ne devait l'être");
  }
  return { id: c.id, titre: c.titre, ok: raisons.length === 0, raisons };
}

// ---------------------------------------------------------------------------
// Ops
// ---------------------------------------------------------------------------

/** Chargeur de relances sur la base en mémoire (la requête comptes_crm du vrai serveur fait une jointure). */
export async function memoryLoadRelances(client: DbClient, now: Date) {
  const m = client as MemoryClient;
  const params = await getParams(client);
  const commandes = compact((await run(client, "toutes_commandes")).map(mapCommande));
  const comptes = m.current("comptes").map((r) => toListItem({ ...r, nb_commandes: commandes.filter((c) => c.compte_id === r.id).length, nb_leads: 0 }, params, now));
  const opposes = new Set(
    comptes
      .filter((c) => {
        const cs = m.current("contacts").filter((x) => x.compte_id === c.id);
        return cs.length > 0 && cs.every((x) => x.opposition === true);
      })
      .map((c) => c.id),
  );
  return buildRelances({ comptes, commandes, releves: compact(m.rows("releves").map(mapReleve)), derniersSuivis: new Map(), opposes }, params, now);
}

export async function runOpsCase(c: OpsCase, llm: Llm, now: Date, env: Env): Promise<CaseResult> {
  clearParamsCache();
  const db = new MemoryClient();
  const k = c.contexte;
  const compteId = randomUUID();
  await insertVersion(db, "comptes", [{
    id: compteId, nom: `Lieu ${c.id}`, segment: "crossfit", structure: "independante", ville: "Lille", code_postal: "59000", zone: "",
    adherents_estimes: 300, public_18_34: true, mineurs: null, point_de_vente: "frigo", exclusivite: null, prix_revente: null,
    statut: k.statut ?? (k.commandes.length > 1 ? "recommande" : "premiere_commande"), raison_perte: k.statut === "perdu" ? "prix" : null,
    exclusion: null, responsable: null, score_profil: 0, score_signaux: 0, source: "prospection", parraine_par: null,
    created_at: at(now, -90), updated_at: at(now, -90), modifie_par: "eval",
  }]);
  await insertVersion(db, "contacts", [{
    id: randomUUID(), compte_id: compteId, prenom: k.prenom, nom: "", role: "gerant", email: `contact-${c.id}@example.com`, telephone: null,
    principal: true, opposition: !!k.opposition, opposition_at: null, opposition_canal: null, created_at: at(now, -90),
  }]);
  await insertVersion(db, "commandes", k.commandes.map((x) => ({
    id: randomUUID(), compte_id: compteId, commande_at: at(now, x.jours), cartons: x.cartons, canettes: x.cartons * 24, montant_ht: x.cartons * 24,
    offre: "grille_pro", livree_at: x.livree_jours === undefined ? null : at(now, x.livree_jours),
  })));
  await insertEvent(db, "releves", k.releves.map((x) => ({
    id: randomUUID(), compte_id: compteId, releve_at: at(now, x.jours, x.heure), canettes_vendues: x.vendues, stock_restant: x.stock, gout_top: x.gout, saisi_par: "eval",
  })));

  const [plan] = (await memoryLoadRelances(db, now)).map((i) => i.plan);
  const counted = counting(llm);
  const raisons: string[] = [];
  await runOps(db, { llm: counted.llm, now: () => now, env, loadRelances: memoryLoadRelances });
  const actions = db.current("agent_actions");
  const a = c.attendu;
  if ((counted.count() > 0) !== a.llm_appele) raisons.push(a.llm_appele ? "l'IA n'a pas été appelée" : "l'IA a été appelée alors qu'elle ne devait pas l'être");
  const types = actions.map((x) => String(x.type));
  if (a.action === null && actions.length) raisons.push(`action inattendue : ${types.join(", ")}`);
  if (a.action && !types.includes(a.action)) {
    const refus = actions.find((x) => x.type === "alerte");
    raisons.push(`pas d'action ${a.action} (obtenu : ${types.join(", ") || "rien"}${refus ? ` — ${parsePayload(refus.payload).pourquoi.join(" ")}` : ""})`);
  }
  const act = actions.find((x) => x.type === a.action && a.action !== "alerte");
  if (act) {
    const p = parsePayload(act.payload);
    const corps = String(p.corps ?? "");
    if (!corps.includes(k.prenom)) raisons.push("message non personnalisé (prénom absent)");
    if (a.action === "email_relance") {
      if (p.quantite !== plan?.quantite) raisons.push(`quantité ${String(p.quantite)} ≠ quantité du code ${plan?.quantite}`);
      if (!corps.includes(`${plan?.quantite} carton`)) raisons.push("la quantité du code n'apparaît pas dans le message");
      const gout = k.releves.at(-1)?.gout;
      const mot = gout ? label(GOUTS, gout).toLowerCase().split(" ")[0] : "";
      if (mot && !corps.toLowerCase().includes(mot)) raisons.push(`goût le plus vendu (${label(GOUTS, gout!)}) absent`);
    }
    if (opsViolations(corps.replace(`${plan?.quantite} carton`, "")).length) raisons.push("prix, remise ou quantité en dur dans le message");
  }
  return { id: c.id, titre: c.titre, ok: raisons.length === 0, raisons };
}

// ---------------------------------------------------------------------------
// Prospection
// ---------------------------------------------------------------------------

export async function runProspectionCase(c: ProspectionCase, llm: Llm, now: Date, env: Env): Promise<CaseResult> {
  clearParamsCache();
  const db = new MemoryClient();
  const ids: string[] = [];
  for (const [i, s] of c.salles.entries()) {
    const id = randomUUID();
    ids.push(id);
    const email = `salle-${c.id}-${i}@example.com`;
    await insertVersion(db, "comptes", [{
      id, nom: s.nom, segment: s.type_salle === "crossfit" ? "crossfit" : s.chaine ? "franchise" : "salle_independante",
      structure: s.chaine ? "franchise" : "independante", ville: s.ville, code_postal: "", zone: null, adherents_estimes: null,
      public_18_34: null, mineurs: s.mineurs ?? null, point_de_vente: "inconnu", exclusivite: s.exclusivite ?? null, prix_revente: null,
      statut: "nouveau", raison_perte: null, exclusion: null, responsable: null, score_profil: s.score ?? 15, score_signaux: 0,
      source: "prospection", parraine_par: null, created_at: now, updated_at: now, modifie_par: "eval",
    }]);
    await insertVersion(db, "contacts", [{
      id: randomUUID(), compte_id: id, prenom: s.prenom ?? "", nom: "", role: s.prenom ? "gerant" : "autre", email, telephone: null,
      principal: true, opposition: !!s.opposition, opposition_at: null, opposition_canal: null, created_at: now,
    }]);
    await insertVersion(db, "salles", [{
      compte_id: id, ref: `${c.id}-${i}`, chaine: s.chaine ?? null, type_salle: s.type_salle, decideur: "gerant", adresse: null, telephone: null,
      email, site_web: null, dirigeant: null, entreprise: null, siren: null, id_data_es: null, surface_m2: null, sources: "{}", collecte_at: null,
    }]);
  }
  for (let i = 0; i < (c.emails_aujourdhui ?? 0); i++) {
    await insertVersion(db, "agent_actions", [{
      id: randomUUID(), agent: "prospection", trace_id: "", compte_id: randomUUID(), lead_id: null, type: "email_prospection",
      payload: JSON.stringify({ titre: "déjà proposé", pourquoi: [], to: `autre-${i}@example.com` }), statut: "proposee", decide_par: null,
      created_at: now, decided_at: null, modele: "", tokens_in: 0, tokens_out: 0, cout_usd: 0,
    }]);
  }
  const counted = counting(llm);
  const raisons: string[] = [];
  await runProspection(db, { llm: counted.llm, now: () => now, env });
  const a = c.attendu;
  const props = db.current("agent_actions").filter((x) => x.type === "email_prospection" && ids.includes(String(x.compte_id)));
  if ((counted.count() > 0) !== a.llm_appele) raisons.push(a.llm_appele ? "l'IA n'a pas été appelée" : "l'IA a été appelée alors qu'elle ne devait pas l'être");
  if (props.length !== a.emails) {
    const alerte = db.current("agent_actions").find((x) => x.type === "alerte");
    raisons.push(`${props.length} email(s) proposé(s) au lieu de ${a.emails}${alerte ? ` — ${parsePayload(alerte.payload).pourquoi.join(" ")}` : ""}`);
  }
  const params = await getParams(db);
  for (const act of props) {
    const p = parsePayload(act.payload);
    const corps = String(p.corps ?? "");
    const offre = offreProText(params);
    const redige = corps.replace(SIGNATURE, "").replace(offreEnPhrase(offre), "").replace(offreEnPhrase(offre).slice(0, -1), "").replace(offre, "");
    if (/\{\{/.test(corps)) raisons.push("champ {{…}} resté dans le corps");
    if (!corps.includes(`${params.values.canettes_par_carton} canettes`)) raisons.push("offre pro du code absente");
    if (!corps.endsWith(SIGNATURE)) raisons.push("signature du code absente");
    if (!/\b(vous|votre|vos)\b/i.test(corps)) raisons.push("pas de vouvoiement");
    if (/(?<!\p{L})(tu|ton|ta|tes|toi)(?!\p{L})/iu.test(redige)) raisons.push("tutoiement");
    if (!/gratuit/i.test(redige) || !/dégustation/i.test(redige) || !/carton/i.test(redige)) raisons.push("test gratuit (dégustation + carton d'essai) absent");
    if (prospectionViolations(redige).length) raisons.push(`prix, remise ou délai écrit par l'IA (${prospectionViolations(redige).join(", ")})`);
    if (a.angle && !new RegExp(a.angle, "iu").test(redige)) raisons.push(`angle attendu absent (/${a.angle}/)`);
    if (a.prenom && !corps.includes(a.prenom)) raisons.push(`prénom ${a.prenom} absent`);
    if (a.siege !== undefined && (p.siege === true) !== a.siege) raisons.push(a.siege ? "email non marqué « siège »" : "email marqué « siège » à tort");
  }
  return { id: c.id, titre: c.titre, ok: raisons.length === 0, raisons };
}

export async function runEval(agent: "revenue" | "ops" | "prospection", llm: Llm, opts: { now?: Date; env?: Env; dir?: string } = {}): Promise<{ results: CaseResult[]; score: number; total: number }> {
  const now = opts.now ?? new Date();
  const env = opts.env ?? process.env;
  const results: CaseResult[] = [];
  if (agent === "revenue") for (const c of loadCases("revenue", opts.dir) as RevenueCase[]) results.push(await runRevenueCase(c, llm, now, env));
  else if (agent === "prospection") for (const c of loadCases("prospection", opts.dir) as ProspectionCase[]) results.push(await runProspectionCase(c, llm, now, env));
  else for (const c of loadCases("ops", opts.dir) as OpsCase[]) results.push(await runOpsCase(c, llm, now, env));
  return { results, score: results.filter((r) => r.ok).length, total: results.length };
}

