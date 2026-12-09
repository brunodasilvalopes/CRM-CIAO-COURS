/**
 * Emails : lien d'opposition signé (HMAC-SHA256 avec AUTH_SECRET), corps final construit par le code, envoi par
 * l'API HTTP de Resend, ou « envoi simulé » sans RESEND_API_KEY (rien ne part, c'est affiché comme tel).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { authSecret } from "./auth-secret";

type Env = Record<string, string | undefined>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function sign(contactId: string, secret: string): string {
  return createHmac("sha256", secret).update(`opposition:${contactId}`).digest("base64url");
}

/** Jeton « <contact_id>.<signature> » (le contact_id est un UUID : sûr dans une URL). */
export function oppositionToken(contactId: string, env: Env = process.env): string {
  const secret = authSecret(env);
  if (!secret) throw new Error("AUTH_SECRET manquant : impossible de signer le lien d'opposition.");
  const id = contactId.toLowerCase();
  if (!UUID_RE.test(id)) throw new Error("Identifiant de contact invalide pour le lien d'opposition.");
  return `${id}.${sign(id, secret)}`;
}

/** contact_id si le jeton est authentique, sinon null (comparaison en temps constant). */
export function verifyOppositionToken(token: string, env: Env = process.env): string | null {
  const secret = authSecret(env);
  if (!secret || typeof token !== "string") return null;
  const [id, sig, ...rest] = token.split(".");
  if (rest.length || !id || !sig || !UUID_RE.test(id)) return null;
  const expected = Buffer.from(sign(id, secret));
  const given = Buffer.from(sig);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return id;
}

export function appUrl(env: Env = process.env): string {
  return (env.APP_URL || "http://localhost:3000").replace(/\/+$/, "");
}

export function oppositionUrl(contactId: string, env: Env = process.env): string {
  return `${appUrl(env)}/api/opposition/${oppositionToken(contactId, env)}`;
}

export type Email = { to: string; subject: string; text: string };

/** Corps final : texte validé + pied avec le lien d'opposition, toujours ajouté par le code. */
export function buildEmail(m: { to: string; objet: string; corps: string; contactId: string }, env: Env = process.env): Email {
  const lien = oppositionUrl(m.contactId, env);
  const text = `${m.corps.trim()}\n\n—\nCiao Energy · canal Ciao Pro\nVous ne souhaitez plus recevoir nos messages ? ${lien}`;
  return { to: m.to, subject: m.objet.trim(), text };
}

export type SendResult = { mode: "resend"; id: string } | { mode: "simule" };

export type Sender = (email: Email) => Promise<SendResult>;

/** Envoi réel par Resend si la clé est là, sinon simulé (aucun envoi). Lève une erreur si Resend refuse. */
export function getSender(env: Env = process.env, fetchFn: typeof fetch = fetch): Sender {
  return async (email) => {
    if (!env.RESEND_API_KEY) return { mode: "simule" };
    if (!env.EMAIL_FROM) throw new Error("EMAIL_FROM manquant : impossible d'envoyer par Resend.");
    const res = await fetchFn("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [email.to], subject: email.subject, text: email.text }),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok || !body.id) throw new Error(`Resend a refusé l'envoi (${res.status}) : ${body.message ?? "réponse inattendue"}`);
    return { mode: "resend", id: body.id };
  };
}
