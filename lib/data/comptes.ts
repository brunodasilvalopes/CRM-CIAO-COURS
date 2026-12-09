/**
 * Logique d'écriture du CRM, testable : `fn(session, input, client, deps)`.
 * Les server actions (app/(app)/actions.ts) ne font que `auth()` puis appellent ces fonctions.
 * Ordre des contrôles : session (401) → rôle (403) → base configurée (503) → entrée (400) → existence (404).
 * Aucune écriture tant qu'un contrôle échoue. Toute modification passe par updateVersion (ligne complète).
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { insertEvent, insertVersion, updateVersion, type DbClient, type Row } from "../clickhouse";
import { ACTIVITE_TYPES, CONTACT_ROLES, GOUTS, OFFRES, POINTS_DE_VENTE, SEGMENTS, SOURCES, keysOf } from "../domain";
import { PARAM_DEFAULTS, type ParamKey } from "../params-defaults";
import { clearParamsCache, getParams, parseValue } from "../params";
import { run } from "../queries";
import { can, isRole, type Permission, type Role } from "../roles";
import { parisDateToInstant, parisDay } from "../rules/dates";
import { detectExclusion } from "../rules/exclusions";
import { isDisposableEmail, isValidEmail, normalizeText } from "../rules/quality";
import { computeScore } from "../rules/score";
import { autoStatut, validateStatutChange, type Statut } from "../rules/statuts";
import { loadUsers } from "../users";
import { getCompteView } from "./read";
import { mapCommande, mapCompte, scoreInput, type CompteRow } from "./rows";

export type SessionLike = { user?: { role?: unknown; email?: string | null } | null } | null | undefined;
export type Deps = { now?: () => Date };
export type WriteResult =
  | { ok: true; message: string; id?: string }
  | { ok: false; status: 400 | 401 | 403 | 404 | 409 | 503; error: string };

export const DB_MISSING = "Base non configurée : renseignez CLICKHOUSE_URL puis lancez pnpm db:migrate.";

type Ctx = { client: DbClient; role: Role; email: string; now: Date };

function guard(session: SessionLike, perm: Permission, client: DbClient | null, deps: Deps): Ctx | Extract<WriteResult, { ok: false }> {
  if (!session?.user) return { ok: false, status: 401, error: "Connexion requise." };
  const role = session.user.role;
  if (!isRole(role) || !can(role, perm)) return { ok: false, status: 403, error: "Action non autorisée pour votre rôle." };
  if (!client) return { ok: false, status: 503, error: DB_MISSING };
  return { client, role, email: session.user.email ?? "inconnu", now: (deps.now ?? (() => new Date()))() };
}

const isErr = (x: Ctx | WriteResult): x is Extract<WriteResult, { ok: false }> => "ok" in x && x.ok === false;
const bad = (error: string): WriteResult => ({ ok: false, status: 400, error });

// ---------------------------------------------------------------------------
// Schémas d'entrée (formulaires : tout arrive en texte, "" = absent)
// ---------------------------------------------------------------------------

const blankToUndef = (v: unknown) => (v === null || (typeof v === "string" && v.trim() === "") ? undefined : v);
const optText = (max: number) => z.preprocess(blankToUndef, z.string().trim().max(max).optional());
const reqText = (max: number, msg: string) => z.preprocess(blankToUndef, z.string({ error: msg }).trim().min(1, msg).max(max));
const intField = (min: number, max: number, msg: string) =>
  z.preprocess(blankToUndef, z.coerce.number({ error: msg }).int(msg).min(min, msg).max(max, msg));
const optInt = (min: number, max: number, msg: string) =>
  z.preprocess(blankToUndef, z.coerce.number({ error: msg }).int(msg).min(min, msg).max(max, msg).optional());
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = z.string({ error: "Identifiant manquant" }).trim().regex(UUID_RE, "Identifiant invalide").transform((s) => s.toLowerCase());
const day = z.preprocess(blankToUndef, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide (AAAA-MM-JJ)").optional());
const triBool = z.preprocess(blankToUndef, z.enum(["oui", "non"]).optional()).transform((v) => (v === undefined ? null : v === "oui"));
const enumOf = <T extends Record<string, string>>(o: T, msg: string) => z.enum(keysOf(o), { error: msg });

function parse<T extends z.ZodType>(schema: T, input: unknown): { ok: true; data: z.infer<T> } | { ok: false; error: string } {
  const r = schema.safeParse(input ?? {});
  if (r.success) return { ok: true, data: r.data };
  const issue = r.error.issues[0];
  return { ok: false, error: issue?.message ?? "Entrée invalide" };
}

/** Jour de formulaire → instant ; refuse une date inexistante ou dans le futur. */
function pastDay(d: string | undefined, now: Date, what: string): { ok: true; at: Date; day: string } | { ok: false; error: string } {
  const dd = d ?? parisDay(now);
  const at = parisDateToInstant(dd, now);
  if (!at) return { ok: false, error: `${what} : date invalide.` };
  if (dd > parisDay(now)) return { ok: false, error: `${what} : la date ne peut pas être dans le futur.` };
  return { ok: true, at, day: dd };
}

async function readCompte(client: DbClient, id: string): Promise<CompteRow | null> {
  const rows = await run(client, "compte_courant", { id });
  return rows[0] ? mapCompte(rows[0]) : null;
}

function activite(compteId: string, at: Date, type: string, resultat: string, auteur: string, next?: { action?: string; at?: Date | null }): Row {
  return {
    id: randomUUID(),
    compte_id: compteId,
    at,
    type,
    resultat,
    prochaine_action: next?.action ?? null,
    prochaine_at: next?.at ?? null,
    auteur,
  };
}

// ---------------------------------------------------------------------------
// Comptes
// ---------------------------------------------------------------------------

const compteSchema = z.object({
  nom: reqText(200, "Le nom du lieu est obligatoire."),
  segment: z.preprocess(blankToUndef, enumOf(SEGMENTS, "Segment inconnu.").default("autre")),
  ville: reqText(100, "La ville est obligatoire."),
  code_postal: z.preprocess(blankToUndef, z.string().trim().regex(/^\d{5}$/, "Code postal invalide (5 chiffres).").optional()),
  point_de_vente: z.preprocess(blankToUndef, enumOf(POINTS_DE_VENTE, "Point de vente inconnu.").default("inconnu")),
  adherents_estimes: optInt(0, 1_000_000, "Adhérents : nombre entier positif attendu."),
  public_18_34: triBool,
  mineurs: triBool,
  exclusivite: optText(200),
  source: z.preprocess(blankToUndef, enumOf(SOURCES, "Source inconnue.").default("prospection")),
  contact_prenom: optText(100),
  contact_nom: optText(100),
  contact_email: optText(200),
  contact_role: z.preprocess(blankToUndef, enumOf(CONTACT_ROLES, "Rôle du contact inconnu.").default("gerant")),
});

const STRUCTURE: Record<string, string> = { franchise: "franchise", chaine: "chaine", distributeur_auto: "societe" };

export async function createCompte(session: SessionLike, input: unknown, client: DbClient | null, deps: Deps = {}): Promise<WriteResult> {
  const ctx = guard(session, "comptes:ecrire", client, deps);
  if (isErr(ctx)) return ctx;
  const p = parse(compteSchema, input);
  if (!p.ok) return bad(p.error);
  const d = p.data;
  const email = d.contact_email?.toLowerCase();
  if (email && !isValidEmail(email)) return bad("Email du contact invalide.");
  if (email && isDisposableEmail(email)) return bad("Email jetable refusé.");

  const key = `${normalizeText(d.nom)}|${normalizeText(d.ville)}`;
  const existing = await run<{ id: string; nom: string; ville: string }>(ctx.client, "comptes_noms_villes");
  const dup = existing.find((r) => `${normalizeText(String(r.nom))}|${normalizeText(String(r.ville))}` === key);
  if (dup) return { ok: false, status: 409, error: `Ce compte existe déjà (${dup.nom}, ${dup.ville}).` };

  const params = await getParams(ctx.client);
  const id = randomUUID();
  const compte: Row = {
    id,
    nom: d.nom,
    segment: d.segment,
    structure: STRUCTURE[d.segment] ?? "independante",
    ville: d.ville,
    code_postal: d.code_postal ?? "",
    zone: "",
    adherents_estimes: d.adherents_estimes ?? null,
    public_18_34: d.public_18_34,
    mineurs: d.mineurs,
    point_de_vente: d.point_de_vente,
    exclusivite: d.exclusivite ?? null,
    prix_revente: null,
    statut: "nouveau",
    raison_perte: null,
    exclusion: null,
    responsable: ctx.role === "commercial" ? ctx.email : null,
    score_profil: 0,
    score_signaux: 0,
    source: d.source,
    parraine_par: null,
    created_at: ctx.now,
    updated_at: ctx.now,
    modifie_par: ctx.email,
  };
  const row = mapCompte({ ...compte, created_at: ctx.now });
  compte.exclusion = detectExclusion(row);
  const score = computeScore(scoreInput(row, 0, 0), params.values.score_poids, params.values.score_seuils, ctx.now);
  compte.score_profil = score?.profil ?? 0;
  compte.score_signaux = score?.signaux ?? 0;

  await insertVersion(ctx.client, "comptes", [compte]);
  if (d.contact_prenom || d.contact_nom || email) {
    await insertVersion(ctx.client, "contacts", [
      {
        id: randomUUID(),
        compte_id: id,
        prenom: d.contact_prenom ?? "",
        nom: d.contact_nom ?? "",
        role: d.contact_role,
        email: email ?? null,
        telephone: null,
        principal: true,
        opposition: false,
        opposition_at: null,
        opposition_canal: null,
        created_at: ctx.now,
      },
    ]);
  }
  await insertEvent(ctx.client, "activites", [activite(id, ctx.now, "note", "Compte créé.", ctx.email)]);
  return { ok: true, id, message: compte.exclusion ? `Compte créé (exclu : ${compte.exclusion}).` : "Compte créé." };
}

/**
 * Recalcule statut automatique et score d'un compte après une commande, et écrit une nouvelle version
 * seulement si quelque chose change.
 */
async function refreshCompte(ctx: Ctx, compte: CompteRow): Promise<Statut | null> {
  const params = await getParams(ctx.client);
  const commandes = (await run(ctx.client, "commandes_du_compte", { compte_id: compte.id })).map(mapCommande).filter((c) => c !== null);
  const leads = await run(ctx.client, "leads_du_compte", { compte_id: compte.id });
  const statut = autoStatut({
    statut: compte.statut,
    commandes_at: commandes.map((c) => c.commande_at),
    today: ctx.now,
    seuil_a_risque_jours: params.values.seuil_a_risque_jours,
  });
  const score = computeScore(scoreInput(compte, commandes.length, leads.length), params.values.score_poids, params.values.score_seuils, ctx.now);
  const patch: Row = { score_profil: score?.profil ?? 0, score_signaux: score?.signaux ?? 0, modifie_par: ctx.email };
  if (statut) patch.statut = statut;
  await updateVersion(ctx.client, "comptes", compte.id, patch);
  if (statut) {
    await insertEvent(ctx.client, "activites", [
      activite(compte.id, ctx.now, "changement_statut", `Statut : ${compte.statut} → ${statut} (automatique).`, "system"),
    ]);
  }
  return statut;
}

// ---------------------------------------------------------------------------
// Commandes
// ---------------------------------------------------------------------------

const commandeSchema = z.object({
  compte_id: uuid,
  cartons: intField(1, 10_000, "Nombre de cartons : entier de 1 à 10 000."),
  commande_le: day,
  livree_le: day,
  offre: z.preprocess(blankToUndef, enumOf(OFFRES, "Offre inconnue.").default("grille_pro")),
});

export async function addCommande(session: SessionLike, input: unknown, client: DbClient | null, deps: Deps = {}): Promise<WriteResult> {
  const ctx = guard(session, "comptes:ecrire", client, deps);
  if (isErr(ctx)) return ctx;
  const p = parse(commandeSchema, input);
  if (!p.ok) return bad(p.error);
  const d = p.data;
  const cmd = pastDay(d.commande_le, ctx.now, "Commandée le");
  if (!cmd.ok) return bad(cmd.error);
  let livree: Date | null = null;
  if (d.livree_le) {
    const l = pastDay(d.livree_le, ctx.now, "Livrée le");
    if (!l.ok) return bad(l.error);
    if (l.day < cmd.day) return bad("Livrée le : la livraison ne peut pas précéder la commande.");
    livree = l.at;
  }
  const compte = await readCompte(ctx.client, d.compte_id);
  if (!compte) return { ok: false, status: 404, error: "Compte introuvable." };

  const params = await getParams(ctx.client);
  const canettes = d.cartons * params.values.canettes_par_carton;
  const id = randomUUID();
  await insertVersion(ctx.client, "commandes", [
    {
      id,
      compte_id: compte.id,
      commande_at: cmd.at,
      cartons: d.cartons,
      canettes,
      montant_ht: Math.round(canettes * params.values.prix_pro_ht * 100) / 100,
      offre: d.offre,
      livree_at: livree,
    },
  ]);
  await insertEvent(ctx.client, "activites", [
    activite(compte.id, cmd.at, "note", `Commande de ${d.cartons} cartons${livree ? `, livrée le ${parisDay(livree)}` : ""}.`, ctx.email),
  ]);
  const statut = await refreshCompte(ctx, compte);
  return { ok: true, id, message: `Commande enregistrée${statut ? ` ; statut : ${statut}` : ""}.` };
}

const livraisonSchema = z.object({ commande_id: uuid, livree_le: day });

export async function markLivree(session: SessionLike, input: unknown, client: DbClient | null, deps: Deps = {}): Promise<WriteResult> {
  const ctx = guard(session, "comptes:ecrire", client, deps);
  if (isErr(ctx)) return ctx;
  const p = parse(livraisonSchema, input);
  if (!p.ok) return bad(p.error);
  const l = pastDay(p.data.livree_le, ctx.now, "Livrée le");
  if (!l.ok) return bad(l.error);
  const rows = await run(ctx.client, "commande_courante", { id: p.data.commande_id });
  const cmd = rows[0] ? mapCommande(rows[0]) : null;
  if (!cmd) return { ok: false, status: 404, error: "Commande introuvable." };
  if (l.day < parisDay(cmd.commande_at)) return bad("Livrée le : la livraison ne peut pas précéder la commande.");
  await updateVersion(ctx.client, "commandes", cmd.id, { livree_at: l.at });
  await insertEvent(ctx.client, "activites", [activite(cmd.compte_id, ctx.now, "note", `Commande livrée le ${l.day}.`, ctx.email)]);
  return { ok: true, id: cmd.id, message: `Commande marquée livrée le ${l.day}.` };
}

// ---------------------------------------------------------------------------
// Relevés et activités
// ---------------------------------------------------------------------------

const releveSchema = z.object({
  compte_id: uuid,
  canettes_vendues: intField(0, 1_000_000, "Canettes vendues : entier positif ou nul."),
  stock_restant: intField(0, 1_000_000, "Stock restant : entier positif ou nul."),
  gout_top: z.preprocess(blankToUndef, enumOf(GOUTS, "Goût inconnu.").optional()),
  releve_le: day,
});

export async function addReleve(session: SessionLike, input: unknown, client: DbClient | null, deps: Deps = {}): Promise<WriteResult> {
  const ctx = guard(session, "comptes:ecrire", client, deps);
  if (isErr(ctx)) return ctx;
  const p = parse(releveSchema, input);
  if (!p.ok) return bad(p.error);
  const d = p.data;
  const at = pastDay(d.releve_le, ctx.now, "Relevé du");
  if (!at.ok) return bad(at.error);
  const compte = await readCompte(ctx.client, d.compte_id);
  if (!compte) return { ok: false, status: 404, error: "Compte introuvable." };
  const id = randomUUID();
  await insertEvent(ctx.client, "releves", [
    {
      id,
      compte_id: compte.id,
      releve_at: at.at,
      canettes_vendues: d.canettes_vendues,
      stock_restant: d.stock_restant,
      gout_top: d.gout_top ?? "",
      saisi_par: ctx.email,
    },
  ]);
  const view = await getCompteView(ctx.client, compte.id, ctx.now);
  const plan = view?.plan;
  let message = `Relevé enregistré pour ${compte.nom}.`;
  if (plan?.action === "alerte") message += ` Attention : ${plan.raison}`;
  else if (plan?.jours_de_stock !== null && plan?.jours_de_stock !== undefined) {
    message += ` Environ ${Math.floor(plan.jours_de_stock)} jours de stock, relance le ${plan.date_relance}.`;
  }
  return { ok: true, id, message };
}

const activiteSchema = z.object({
  compte_id: uuid,
  type: enumOf(ACTIVITE_TYPES, "Type d'activité inconnu."),
  resultat: reqText(2000, "Le résultat est obligatoire."),
  prochaine_action: optText(300),
  prochaine_le: day,
});

export async function addActivite(session: SessionLike, input: unknown, client: DbClient | null, deps: Deps = {}): Promise<WriteResult> {
  const ctx = guard(session, "comptes:ecrire", client, deps);
  if (isErr(ctx)) return ctx;
  const p = parse(activiteSchema, input);
  if (!p.ok) return bad(p.error);
  const d = p.data;
  let prochaine: Date | null = null;
  if (d.prochaine_le) {
    prochaine = parisDateToInstant(d.prochaine_le, ctx.now);
    if (!prochaine) return bad("Prochaine action : date invalide.");
  }
  const compte = await readCompte(ctx.client, d.compte_id);
  if (!compte) return { ok: false, status: 404, error: "Compte introuvable." };
  const id = randomUUID();
  const row = activite(compte.id, ctx.now, d.type, d.resultat, ctx.email, { action: d.prochaine_action, at: prochaine });
  row.id = id;
  await insertEvent(ctx.client, "activites", [row]);
  return { ok: true, id, message: "Activité ajoutée." };
}

// ---------------------------------------------------------------------------
// Statut (pipeline) : perdu toujours humain, avec raison
// ---------------------------------------------------------------------------

const statutSchema = z.object({ compte_id: uuid, statut: z.string().trim(), raison_perte: optText(50) });

export async function changeStatut(session: SessionLike, input: unknown, client: DbClient | null, deps: Deps = {}): Promise<WriteResult> {
  // Même normalisation que le schéma (trim) : « perdu » avec espaces exige aussi le droit comptes:perdu.
  const statutVoulu = String((input as Record<string, unknown> | null)?.statut ?? "").trim();
  const ctx = guard(session, statutVoulu === "perdu" ? "comptes:perdu" : "comptes:ecrire", client, deps);
  if (isErr(ctx)) return ctx;
  const p = parse(statutSchema, input);
  if (!p.ok) return bad(p.error);
  const d = p.data;
  const err = validateStatutChange(d.statut, d.raison_perte ?? null);
  if (err) return bad(err);
  const compte = await readCompte(ctx.client, d.compte_id);
  if (!compte) return { ok: false, status: 404, error: "Compte introuvable." };
  if (compte.statut === d.statut && (d.statut !== "perdu" || compte.raison_perte === d.raison_perte)) {
    return { ok: true, id: compte.id, message: "Aucun changement." };
  }
  await updateVersion(ctx.client, "comptes", compte.id, {
    statut: d.statut,
    raison_perte: d.statut === "perdu" ? d.raison_perte : null,
    modifie_par: ctx.email,
  });
  await insertEvent(ctx.client, "activites", [
    activite(
      compte.id,
      ctx.now,
      "changement_statut",
      `Statut : ${compte.statut} → ${d.statut}${d.statut === "perdu" ? ` (raison : ${d.raison_perte})` : ""}.`,
      ctx.email,
    ),
  ]);
  return { ok: true, id: compte.id, message: `Statut changé : ${d.statut}.` };
}

// ---------------------------------------------------------------------------
// Paramètres (admin seulement)
// ---------------------------------------------------------------------------

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Enregistre les paramètres soumis : `<cle>` = valeur, `hypothese_<cle>` présent = hypothèse cochée.
 * Tout ou rien : une seule valeur invalide → 400, aucune écriture. Seules les clés modifiées (valeur ou
 * hypothèse) reçoivent une nouvelle version, toujours complète.
 */
export async function saveParams(session: SessionLike, input: unknown, client: DbClient | null, deps: Deps = {}): Promise<WriteResult> {
  const ctx = guard(session, "parametres:modifier", client, deps);
  if (isErr(ctx)) return ctx;
  const raw = (input ?? {}) as Record<string, unknown>;
  const keys = Object.keys(PARAM_DEFAULTS) as ParamKey[];
  for (const k of Object.keys(raw)) {
    const base = k.startsWith("hypothese_") ? k.slice("hypothese_".length) : k;
    if (!keys.includes(base as ParamKey)) return bad(`Paramètre inconnu : ${k}`);
  }
  const current = await getParams(ctx.client);
  const rows: Row[] = [];
  for (const k of keys) {
    if (!(k in raw)) continue;
    const valeur = String(raw[k] ?? "").trim();
    const parsed = parseValue(k, valeur);
    if (!parsed.ok) return bad(`Valeur invalide pour ${k} : « ${valeur} ».`);
    const hypothese = raw[`hypothese_${k}`] !== undefined && raw[`hypothese_${k}`] !== "" && raw[`hypothese_${k}`] !== false;
    if (sameValue(parsed.value, current.values[k]) && hypothese === current.hypothese[k]) continue;
    rows.push({
      cle: k,
      valeur: typeof parsed.value === "object" ? JSON.stringify(parsed.value) : valeur,
      hypothese,
      modifie_par: ctx.email,
      updated_at: ctx.now,
    });
  }
  if (rows.length === 0) return { ok: true, message: "Aucun changement." };
  await insertVersion(ctx.client, "parametres", rows);
  clearParamsCache();
  return { ok: true, message: `${rows.length} paramètre(s) enregistré(s).` };
}

// ---------------------------------------------------------------------------
// Leads : attribution
// ---------------------------------------------------------------------------

const leadSchema = z.object({ lead_id: uuid, responsable: z.string().trim().toLowerCase() });

/** Responsables possibles d'un lead : commerciaux et admins de l'équipe. */
export function assignableUsers(): { email: string; name: string }[] {
  return loadUsers()
    .users.filter((u) => u.role === "commercial" || u.role === "admin")
    .map((u) => ({ email: u.email, name: u.name }));
}

export async function assignLead(session: SessionLike, input: unknown, client: DbClient | null, deps: Deps = {}): Promise<WriteResult> {
  const ctx = guard(session, "leads:attribuer", client, deps);
  if (isErr(ctx)) return ctx;
  const p = parse(leadSchema, input);
  if (!p.ok) return bad(p.error);
  if (!assignableUsers().some((u) => u.email === p.data.responsable)) return bad("Responsable inconnu.");
  const rows = await run(ctx.client, "lead_courant", { id: p.data.lead_id });
  if (!rows[0]) return { ok: false, status: 404, error: "Lead introuvable." };
  await updateVersion(ctx.client, "leads_entrants", p.data.lead_id, { responsable: p.data.responsable });
  return { ok: true, id: p.data.lead_id, message: `Lead attribué à ${p.data.responsable}.` };
}
