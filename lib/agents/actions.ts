/**
 * Actions d'agents (table agent_actions) : création en `proposee` ou `alerte`, puis décision HUMAINE.
 * Seul `decideAction(…, "valider")` peut envoyer un email, et seulement après avoir écrit la version `validee`.
 * Ordre des contrôles : session (401) → rôle (403) → base (503) → entrée (400) → existence (404) → état (409).
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { insertEvent, insertVersion, updateVersion, type DbClient, type Row } from "../db";
import { DB_MISSING, type SessionLike, type WriteResult } from "../data/comptes";
import { mapCompte, mapContact, str } from "../data/rows";
import { buildEmail, getSender, type Sender } from "../email";
import { getParams } from "../params";
import { run } from "../queries";
import { can, isRole } from "../roles";
import { isValidEmail } from "../rules/quality";
import { addDays, parisDateToInstant, parisDay, toDate } from "../rules/dates";
import { nextStep, PROSPECTION_EMAIL_TYPES, prospectionTestMode, TEST_EMAIL_MISSING, toTestEmail } from "./prospection-envoi";

export type Agent = "revenue" | "ops" | "analyste" | "prospection";
export type ActionType =
  | "email_reponse"
  | "email_relance"
  | "appel_suivi"
  | "alerte"
  | "reponse_analyste"
  | "email_prospection"
  | "relance_prospection"
  | "appel_prospection";
export type ActionStatut = "proposee" | "validee" | "rejetee" | "envoyee" | "erreur";

/** Contenu JSON de agent_actions.payload. `to`/`contact_id` présents = un email partira après validation. */
export type ActionPayload = {
  titre: string;
  pourquoi: string[];
  to?: string | null;
  contact_id?: string | null;
  objet?: string;
  corps?: string;
  [k: string]: unknown;
};

export type LlmUsage = { modele: string; tokens_in: number; tokens_out: number; cout_usd: number; trace_id: string };

const NO_LLM: LlmUsage = { modele: "", tokens_in: 0, tokens_out: 0, cout_usd: 0, trace_id: "" };

export function actionRow(a: {
  agent: Agent;
  type: ActionType;
  statut?: ActionStatut;
  compte_id?: string | null;
  lead_id?: string | null;
  payload: ActionPayload;
  now: Date;
  llm?: LlmUsage;
}): Row {
  const llm = a.llm ?? NO_LLM;
  return {
    id: randomUUID(),
    agent: a.agent,
    trace_id: llm.trace_id,
    compte_id: a.compte_id ?? null,
    lead_id: a.lead_id ?? null,
    type: a.type,
    payload: JSON.stringify(a.payload),
    statut: a.statut ?? "proposee",
    decide_par: null,
    created_at: a.now,
    decided_at: null,
    modele: llm.modele,
    tokens_in: llm.tokens_in,
    tokens_out: llm.tokens_out,
    cout_usd: llm.cout_usd,
  };
}

/** Ligne complète d'un nouveau contact (jamais opposé à la création). */
export function newContactRow(c: { id: string; compte_id: string; prenom: string; role: string; email: string; principal: boolean; now: Date }): Row {
  return {
    id: c.id,
    compte_id: c.compte_id,
    prenom: c.prenom,
    nom: "",
    role: c.role,
    email: c.email,
    telephone: null,
    principal: c.principal,
    opposition: false,
    opposition_at: null,
    opposition_canal: null,
    created_at: c.now,
  };
}

/** Crée une action (toujours `proposee` : une alerte attend aussi qu'un humain la voie). */
export async function createAction(client: DbClient, a: Parameters<typeof actionRow>[0]): Promise<string> {
  const row = actionRow({ ...a, statut: "proposee" });
  await insertVersion(client, "agent_actions", [row]);
  return String(row.id);
}

export async function createAlerte(
  client: DbClient,
  a: { agent: Agent; titre: string; raison: string; compte_id?: string | null; lead_id?: string | null; now: Date; llm?: LlmUsage; extra?: Record<string, unknown> },
): Promise<string> {
  return createAction(client, {
    agent: a.agent,
    type: "alerte",
    compte_id: a.compte_id,
    lead_id: a.lead_id,
    now: a.now,
    llm: a.llm,
    payload: { titre: a.titre, pourquoi: [a.raison], ...(a.extra ?? {}) },
  });
}

/** Coût IA déjà engagé aujourd'hui (jour calendaire Paris), somme de agent_actions.cout_usd. */
export async function spentToday(client: DbClient, now: Date): Promise<number> {
  const today = parisDay(now);
  const debut = toDate(`${today} 00:00:00`) ?? now;
  const rows = await run<{ cout_usd: unknown; created_at: unknown }>(client, "couts_ia_depuis", { debut: debut.toISOString() });
  return rows
    .filter((r) => {
      const d = toDate(r.created_at);
      return !!d && parisDay(d) === today;
    })
    .reduce((sum, r) => sum + (Number(r.cout_usd) || 0), 0);
}

export function parsePayload(raw: unknown): ActionPayload {
  try {
    const p = JSON.parse(String(raw ?? "{}"));
    return p && typeof p === "object" ? (p as ActionPayload) : { titre: "", pourquoi: [] };
  } catch {
    return { titre: "", pourquoi: [] };
  }
}

// ---------------------------------------------------------------------------
// Décision humaine
// ---------------------------------------------------------------------------

export type DecideDeps = { now?: () => Date; send?: Sender; env?: Record<string, string | undefined> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const editSchema = z.object({
  objet: z.string().trim().min(1, "L'objet ne peut pas être vide.").max(200).optional(),
  corps: z.string().trim().min(1, "Le message ne peut pas être vide.").max(5000).optional(),
});

const contactACreerSchema = z.object({ compte_id: z.string(), email: z.string().email(), prenom: z.string(), role: z.string() });

/** Verrou en mémoire : deux clics simultanés sur la même action ne déclenchent pas deux envois (même instance). */
const inFlight = new Set<string>();

export async function decideAction(
  session: SessionLike,
  id: string,
  decision: "valider" | "rejeter",
  input: unknown,
  client: DbClient | null,
  deps: DecideDeps = {},
): Promise<WriteResult> {
  if (!session?.user) return { ok: false, status: 401, error: "Connexion requise." };
  const role = session.user.role;
  if (!isRole(role) || !can(role, "actions:decider")) return { ok: false, status: 403, error: "Action non autorisée pour votre rôle." };
  if (!client) return { ok: false, status: 503, error: DB_MISSING };
  if (!UUID_RE.test(id)) return { ok: false, status: 400, error: "Identifiant d'action invalide." };
  const edits = editSchema.safeParse(input ?? {});
  if (!edits.success) return { ok: false, status: 400, error: edits.error.issues[0]?.message ?? "Entrée invalide." };
  const key = id.toLowerCase();
  if (inFlight.has(key)) return { ok: false, status: 409, error: "Cette action est déjà en cours de traitement." };
  inFlight.add(key);
  try {
    return await decide(client, key, decision, edits.data, session.user.email ?? "inconnu", deps);
  } finally {
    inFlight.delete(key);
  }
}

async function decide(
  client: DbClient,
  id: string,
  decision: "valider" | "rejeter",
  edits: { objet?: string; corps?: string },
  who: string,
  deps: DecideDeps,
): Promise<WriteResult> {
  const now = (deps.now ?? (() => new Date()))();
  const rows = await run(client, "action_courante", { id });
  const action = rows[0];
  if (!action) return { ok: false, status: 404, error: "Action introuvable." };
  if (str(action.statut) !== "proposee") {
    return { ok: false, status: 409, error: `Action déjà traitée (statut : ${str(action.statut)}).` };
  }
  const payload = parsePayload(action.payload);
  const decided = { decide_par: who, decided_at: now };

  if (decision === "rejeter") {
    await updateVersion(client, "agent_actions", id, { statut: "rejetee", ...decided });
    return { ok: true, id, message: "Action rejetée : rien n'a été envoyé." };
  }

  if (edits.objet) payload.objet = edits.objet;
  if (edits.corps) payload.corps = edits.corps;
  if (edits.objet || edits.corps) payload.modifie_par_humain = true;

  const compteId = action.compte_id ? str(action.compte_id) : null;

  // Lead sur un compte existant d'un expéditeur inconnu : son contact n'est créé qu'ici, sur le « Valider » humain.
  const pending = contactACreerSchema.safeParse(payload.contact_a_creer);
  if (!payload.contact_id && pending.success && compteId && pending.data.compte_id === compteId && payload.to && str(action.type) !== "alerte") {
    const sameEmail = (await run(client, "contact_par_email", { email: pending.data.email })).map((r) => ({ ...mapContact(r), compte_id: str(r.compte_id) }));
    if (sameEmail.some((c) => c.opposition)) {
      return { ok: false, status: 409, error: "Cette adresse s'est opposée à la prospection : rejetez cette action." };
    }
    const existing = sameEmail.find((c) => c.compte_id === compteId);
    if (existing) {
      payload.contact_id = existing.id;
    } else {
      const others = await run(client, "contacts_complets_du_compte", { compte_id: compteId });
      const contactId = randomUUID();
      await insertVersion(client, "contacts", [
        newContactRow({ id: contactId, compte_id: compteId, prenom: pending.data.prenom, role: pending.data.role, email: pending.data.email, principal: others.length === 0, now }),
      ]);
      payload.contact_id = contactId;
    }
    payload.contact_a_creer = null;
  }

  const isEmail = !!payload.to && !!payload.contact_id && !!payload.corps && !!payload.objet && str(action.type) !== "alerte";

  if (!isEmail) {
    await updateVersion(client, "agent_actions", id, { statut: "validee", payload: JSON.stringify(payload), ...decided });
    if (compteId) await logActivite(client, compteId, now, "note", `Action validée : ${payload.titre || str(action.type)}.`, who);
    return { ok: true, id, message: "Action validée (aucun email à envoyer)." };
  }

  // Le contact a pu s'opposer depuis la proposition : on vérifie juste avant d'envoyer.
  const contact = (await run(client, "contact_courant", { id: String(payload.contact_id) }))[0];
  if (!contact || mapContact(contact).opposition) {
    return { ok: false, status: 409, error: "Le contact s'est opposé à la prospection (ou n'existe plus) : rejetez cette action." };
  }

  let email;
  try {
    email = buildEmail({ to: String(payload.to), objet: String(payload.objet), corps: String(payload.corps), contactId: String(payload.contact_id) }, deps.env);
  } catch (e) {
    return { ok: false, status: 503, error: e instanceof Error ? e.message : "Lien d'opposition impossible à construire." };
  }

  // Prospection : limite d'envois par jour et mode test (boîte de test, [TEST] dans l'objet), vérifiés AVANT le oui.
  const agent = str(action.agent);
  if (agent === "prospection") {
    const env = deps.env ?? process.env;
    const params = await getParams(client);
    const today = parisDay(now);
    const sentToday = (await run(client, "actions_de_l_agent", { agent: "prospection" })).filter((r) => {
      const d = toDate(r.decided_at);
      return (PROSPECTION_EMAIL_TYPES as readonly string[]).includes(str(r.type)) && ["validee", "envoyee"].includes(str(r.statut)) && !!d && parisDay(d) === today;
    }).length;
    if (sentToday >= params.values.prospection_max_jour) {
      return { ok: false, status: 409, error: `Limite de ${params.values.prospection_max_jour} emails de prospection par jour atteinte : validez demain.` };
    }
    if (prospectionTestMode(env)) {
      const box = (env.PROSPECTION_TEST_EMAIL ?? "").trim();
      if (!isValidEmail(box)) return { ok: false, status: 503, error: TEST_EMAIL_MISSING };
      email = toTestEmail(email, box);
      payload.mode_test = true;
    }
  }

  // 1. Le oui humain est écrit AVANT tout envoi.
  await updateVersion(client, "agent_actions", id, { statut: "validee", payload: JSON.stringify(payload), ...decided });

  // 2. Envoi (réel ou simulé).
  const send = deps.send ?? getSender(deps.env);
  let sent;
  try {
    sent = await send(email);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await updateVersion(client, "agent_actions", id, { statut: "erreur", payload: JSON.stringify({ ...payload, erreur_envoi: msg }) });
    return { ok: false, status: 503, error: `Envoi en échec : ${msg}` };
  }
  const final = { ...payload, envoi: sent, email_envoye: email };
  await updateVersion(client, "agent_actions", id, { statut: sent.mode === "resend" ? "envoyee" : "validee", payload: JSON.stringify(final) });

  // 3. Conséquences métier.
  if (compteId) await afterSend(client, str(action.agent), compteId, action.lead_id ? str(action.lead_id) : null, payload, now, who);
  return {
    ok: true,
    id,
    message: sent.mode === "resend" ? "Email envoyé." : "Envoi simulé (RESEND_API_KEY absent) : rien n'est parti, l'action est validée.",
  };
}

async function logActivite(client: DbClient, compteId: string, at: Date, type: string, resultat: string, auteur: string, next?: { action: string; at: Date | null }) {
  await insertEvent(client, "activites", [
    { id: randomUUID(), compte_id: compteId, at, type, resultat, prochaine_action: next?.action ?? null, prochaine_at: next?.at ?? null, auteur },
  ]);
}

async function afterSend(client: DbClient, agent: string, compteId: string, leadId: string | null, payload: ActionPayload, now: Date, who: string) {
  if (agent === "revenue") {
    await logActivite(client, compteId, now, "email", `Réponse au lead envoyée : « ${payload.objet} ».`, who);
    if (leadId) {
      const lead = (await run(client, "lead_courant", { id: leadId }))[0];
      if (lead && !lead.premiere_reponse_at) await updateVersion(client, "leads_entrants", leadId, { premiere_reponse_at: now });
    }
    if (payload.offre_incluse === true) {
      const c = (await run(client, "compte_courant", { id: compteId }))[0];
      if (c && ["nouveau", "contacte", "qualifie"].includes(mapCompte(c).statut)) {
        await updateVersion(client, "comptes", compteId, { statut: "offre_envoyee", modifie_par: who });
        await logActivite(client, compteId, now, "changement_statut", `Statut : ${mapCompte(c).statut} → offre_envoyee (offre envoyée).`, "system");
      }
    }
    return;
  }
  if (agent === "prospection") {
    const params = await getParams(client);
    const type = payload.relance === true ? "relance_prospection" : "email_prospection";
    await logActivite(client, compteId, now, "email", `${type === "email_prospection" ? "Email de prospection" : "Relance de prospection"} envoyé${payload.mode_test ? " (mode test : parti vers la boîte de test)" : ""} : « ${payload.objet} ».`, who, nextStep(type, params, now));
    const c = (await run(client, "compte_courant", { id: compteId }))[0];
    if (c && mapCompte(c).statut === "nouveau") {
      await updateVersion(client, "comptes", compteId, { statut: "contacte", modifie_par: who });
      await logActivite(client, compteId, now, "changement_statut", "Statut : nouveau → contacte (email de prospection envoyé).", "system");
    }
    return;
  }
  // ops : activité + prochaine date (un relevé est attendu dans suivi_sans_releve_jours jours).
  const params = await getParams(client);
  const nextDay = addDays(parisDay(now), params.values.suivi_sans_releve_jours);
  await logActivite(client, compteId, now, "email", `Relance envoyée : « ${payload.objet} ».`, who, {
    action: payload.motif === "stock" ? "Vérifier la commande de réassort" : "Obtenir un relevé de stock",
    at: parisDateToInstant(nextDay, now),
  });
}
