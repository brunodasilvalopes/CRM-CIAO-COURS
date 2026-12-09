/**
 * Couche HTTP des routes d'agents, testable sans Next : chaque fonction reçoit ses dépendances (session, client,
 * LLM, expéditeur) et renvoie une Response. Les fichiers app/api/… ne font que brancher auth() et db().
 * Règle : jamais de 500 brut — une erreur imprévue devient un JSON explicite (503).
 */
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { insertEvent, updateVersion, type DbClient } from "../db";
import { DB_MISSING, type SessionLike } from "../data/comptes";
import { mapContact, str } from "../data/rows";
import { verifyOppositionToken } from "../email";
import { run } from "../queries";
import { decideAction, type DecideDeps } from "./actions";
import { askAnalyste, type AnalysteDeps } from "./analyste";
import { runOps, type OpsDeps } from "./ops";
import { runProspection, type ProspectionDeps } from "./prospection";
import { handleLead, type RevenueDeps } from "./revenue";

type Env = Record<string, string | undefined>;

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

function unexpected(where: string, e: unknown): Response {
  console.error(`${where} :`, e instanceof Error ? e.message : e);
  return json({ ok: false, error: "Erreur de la base ou d'un service : rien n'a été envoyé. Réessayez." }, 503);
}

async function readJson(req: Request): Promise<{ ok: true; body: unknown } | { ok: false }> {
  // Formulaire HTML classique (urlencoded) : lu comme un objet de champs texte.
  if ((req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/x-www-form-urlencoded")) {
    return { ok: true, body: Object.fromEntries(new URLSearchParams(await req.text())) };
  }
  const text = await req.text();
  if (!text.trim()) return { ok: true, body: {} };
  try {
    return { ok: true, body: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

// --- POST /api/leads (formulaire public, ou email collé dans /leads) ---------------------------------------
export async function leadsPost(req: Request, client: DbClient | null, deps: RevenueDeps = {}): Promise<Response> {
  const parsed = await readJson(req);
  if (!parsed.ok) return json({ ok: false, error: "Corps JSON invalide." }, 400);
  try {
    const r = await handleLead(parsed.body, client, deps);
    return r.ok ? json(r, 201) : json(r, r.status);
  } catch (e) {
    return unexpected("POST /api/leads", e);
  }
}

// --- POST /api/actions/[id]/valider|rejeter ----------------------------------------------------------------
export async function decisionPost(
  req: Request,
  id: string,
  decision: "valider" | "rejeter",
  session: SessionLike,
  client: DbClient | null,
  deps: DecideDeps = {},
): Promise<Response> {
  // La session est contrôlée AVANT de lire le corps : sans session, rien n'est lu, écrit ni envoyé.
  if (!session?.user) return json({ ok: false, error: "Connexion requise." }, 401);
  const parsed = await readJson(req);
  if (!parsed.ok) return json({ ok: false, error: "Corps JSON invalide." }, 400);
  try {
    const r = await decideAction(session, id, decision, decision === "valider" ? parsed.body : {}, client, deps);
    return r.ok ? json(r) : json(r, r.status);
  } catch (e) {
    return unexpected(`POST /api/actions/${decision}`, e);
  }
}

// --- GET /api/cron/ops ---------------------------------------------------------------------------------------
/** Vrai seulement si CRON_SECRET est défini (non vide) et que l'en-tête vaut « Bearer <secret> » (temps constant). */
export function cronAuthorized(header: string | null, secret: string | undefined): boolean {
  if (!secret || !secret.trim() || !header) return false;
  const a = createHash("sha256").update(header).digest();
  const b = createHash("sha256").update(`Bearer ${secret}`).digest();
  return timingSafeEqual(a, b);
}

export async function cronOpsGet(req: Request, client: DbClient | null, env: Env = process.env, deps: OpsDeps = {}): Promise<Response> {
  if (!cronAuthorized(req.headers.get("authorization"), env.CRON_SECRET)) return json({ ok: false, error: "Non autorisé." }, 401);
  if (!client) return json({ ok: false, error: DB_MISSING }, 503);
  try {
    const summary = await runOps(client, { env, ...deps });
    return json({ ok: true, ...summary });
  } catch (e) {
    return unexpected("GET /api/cron/ops", e);
  }
}

// --- GET /api/cron/prospection --------------------------------------------------------------------------------
export async function cronProspectionGet(req: Request, client: DbClient | null, env: Env = process.env, deps: ProspectionDeps = {}): Promise<Response> {
  if (!cronAuthorized(req.headers.get("authorization"), env.CRON_SECRET)) return json({ ok: false, error: "Non autorisé." }, 401);
  if (!client) return json({ ok: false, error: DB_MISSING }, 503);
  try {
    const summary = await runProspection(client, { env, ...deps });
    return json({ ok: true, ...summary });
  } catch (e) {
    return unexpected("GET /api/cron/prospection", e);
  }
}

// --- /api/opposition/[token] : GET affiche une confirmation, seul POST écrit ----------------------------------
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function page(title: string, body: string, status: number): Response {
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} — Ciao Energy</title>
<style>body{font-family:system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem;line-height:1.5;color:#111;background:#fff}
@media (prefers-color-scheme:dark){body{color:#eee;background:#111}}button{font:inherit;padding:.6rem 1.2rem;border-radius:.5rem;border:1px solid currentColor;background:transparent;color:inherit;cursor:pointer}</style>
</head><body><h1>${esc(title)}</h1>${body}</body></html>`;
  return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

const INVALID = () => page("Lien invalide", "<p>Ce lien d'opposition n'est pas valide. Répondez simplement à notre email pour ne plus être contacté.</p>", 400);

/** GET : n'écrit RIEN (les scanners de liens des messageries ouvrent les liens). Affiche un bouton de confirmation. */
export function oppositionGet(token: string, env: Env = process.env): Response {
  if (!verifyOppositionToken(token, env)) return INVALID();
  return page(
    "Ne plus recevoir nos messages",
    `<p>Confirmez que vous ne souhaitez plus être contacté par Ciao Energy pour le canal Ciao Pro.</p>
<form method="post"><button type="submit">Confirmer l'opposition</button></form>`,
    200,
  );
}

export async function oppositionPost(token: string, client: DbClient | null, env: Env = process.env, now: () => Date = () => new Date()): Promise<Response> {
  const contactId = verifyOppositionToken(token, env);
  if (!contactId) return INVALID();
  if (!client) return page("Service indisponible", "<p>Votre demande n'a pas pu être enregistrée. Répondez à notre email : nous la traiterons à la main.</p>", 503);
  try {
    const row = (await run(client, "contact_courant", { id: contactId }))[0];
    if (!row) return page("Lien expiré", "<p>Ce contact n'existe plus dans nos fichiers : vous ne serez plus contacté.</p>", 404);
    if (mapContact(row).opposition) return page("Opposition déjà enregistrée", "<p>Vous ne recevrez plus nos messages.</p>", 200);
    const at = now();
    await updateVersion(client, "contacts", contactId, { opposition: true, opposition_at: at, opposition_canal: "lien_email" });
    await insertEvent(client, "activites", [
      { id: randomUUID(), compte_id: str(row.compte_id), at, type: "note", resultat: "Opposition à la prospection reçue par le lien de l'email.", prochaine_action: null, prochaine_at: null, auteur: "system" },
    ]);
    return page("Opposition enregistrée", "<p>C'est noté : vous ne recevrez plus nos messages.</p>", 200);
  } catch (e) {
    console.error("POST /api/opposition :", e instanceof Error ? e.message : e);
    return page("Service indisponible", "<p>Votre demande n'a pas pu être enregistrée. Répondez à notre email : nous la traiterons à la main.</p>", 503);
  }
}

// --- POST /api/analyste ----------------------------------------------------------------------------------------
/** Tout rôle connecté ; sans session : 401 AVANT de lire le corps (aucun appel LLM, aucune requête). */
export async function analystePost(req: Request, session: SessionLike, deps: AnalysteDeps): Promise<Response> {
  if (!session?.user) return json({ ok: false, error: "Connexion requise." }, 401);
  const parsed = await readJson(req);
  if (!parsed.ok) return json({ ok: false, error: "Corps JSON invalide." }, 400);
  try {
    const r = await askAnalyste(parsed.body, { ...deps, user: session.user.email ?? undefined });
    return r.ok ? json(r) : json({ ok: false, error: r.error }, r.status);
  } catch (e) {
    return unexpected("POST /api/analyste", e);
  }
}
